const { express, ensureFn, isRecordProvider, buildHandlers } = require('./utils');
const { resolveErrorLogger } = require('./logger');
const { ERROR_CODES, sendErrorResponse, sendThrownError, logError } = require('./errorResponses');
const { normalizeOptions, normalizeRelationIdMapping } = require('./optionAliases');
const {
  withTransactionAndHooks,
  withHooksOnly,
  applyEndpointConfiguration,
  combineWithModelWhere,
  mergeModelAndUserOptions,
  mergeModelAndUserModelOptions,
  resolveInstanceConfig,
  resolveInstanceModelOptions,
  resolveApializeContext,
} = require('./operationUtils');

const { processCreateRequest } = require('./operations/createProcessor');
const { processUpdateRequest } = require('./operations/updateProcessor');
const { processPatchRequest } = require('./operations/patchProcessor');
const {
  processDestroyRequest,
  processBulkDestroyRequest,
  isBulkDeleteConfirmed,
  buildDestroyWhere,
  buildBulkWhere,
  BULK_FILTER_WHERE,
} = require('./operations/destroyProcessor');
const { processListRequest } = require('./operations/listProcessor');
const { processSearchRequest } = require('./operations/searchProcessor');
const { processSingleRequest } = require('./operations/singleProcessor');

const { assertQueryFiltersAllowed, buildListStyleFilterWhere } = require('./queryFilters');
const { validateLimitOptions } = require('./filterLimits');
const { assertFieldListsKnown, CHECKED_OPTIONS } = require('./fieldAliasUtils');

const INHERITED_FIELD_LISTS = Symbol('apialize.inheritedFieldLists');

/**
 * Checks create's allowedClientKeys: each name must be a key field (the
 * primary key or the idMapping field). A key named in allowedFields but not in
 * allowedClientKeys throws too, so the config does not look like it works.
 */
function assertClientKeysConfig(model, config, operationType) {
  const list = config.allowedClientKeys;
  if (!Array.isArray(list) || list.some(name => typeof name !== 'string')) {
    throw new Error(`[${operationType}] allowedClientKeys must be an array of field names`);
  }
  if (!model || !model.rawAttributes) {
    return;
  }
  const { keyFieldNames } = require('./operations/createProcessor');
  const names = keyFieldNames(model, config);

  if (!config[INHERITED_FIELD_LISTS].has('allowedClientKeys')) {
    const unknown = list.filter(name => !names.has(name));
    if (unknown.length > 0) {
      throw new Error(
        `[${operationType}] allowedClientKeys names '${unknown.join("', '")}', which ` +
          `${unknown.length === 1 ? 'is not a key field' : 'are not key fields'} of ${model.name} ` +
          '(its primary key or idMapping field)',
      );
    }
  }

  if (Array.isArray(config.allowedFields)) {
    const allowed = new Set(list.map(name => names.get(name)));
    const listed = config.allowedFields.find(
      name => names.has(name) && !allowed.has(names.get(name)),
    );
    if (listed) {
      throw new Error(
        `[${operationType}] allowedFields names the key field '${listed}', which clients ` +
          'cannot set on create unless allowedClientKeys names it',
      );
    }
  }
}

/**
 * Throws unless `relationIdMapping` is unset or an array of `{ model, idField }`
 * entry objects. Any other value would be ignored, and setting it also turns off
 * autoRelationIdMapping, so foreign keys would silently stop being mapped.
 * @param {*} mapping - The configured relationIdMapping
 * @param {String} operationType - For the error message
 */
function assertRelationIdMappingShape(mapping, operationType) {
  if (mapping === null || mapping === undefined) {
    return;
  }
  // An entry whose model is missing is skipped, not refused.
  const valid =
    Array.isArray(mapping) && mapping.every(entry => entry && typeof entry === 'object');
  if (!valid) {
    throw new Error(
      `[${operationType}] relationIdMapping must be an array of { model, idField } entries, ` +
        "for example [{ model: Category, idField: 'external_id' }]",
    );
  }
}

/**
 * Operations whose where clause takes query parameters (copied in by
 * apializeContext): these check them against allowFilteringOn /
 * blockFilteringOn. list and search build their filters themselves; create,
 * update and patch (POST, PUT, PATCH) never take query parameters.
 */
const QUERY_FILTERED_OPERATIONS = ['single', 'destroy'];

const OPERATION_TYPES = {
  CREATE: 'create',
  UPDATE: 'update',
  PATCH: 'patch',
  DESTROY: 'destroy',
  LIST: 'list',
  SEARCH: 'search',
  SINGLE: 'single',
};

const OPERATION_DEFAULTS = {
  [OPERATION_TYPES.CREATE]: {
    validate: true,
    allowBulkCreate: false,
    allowedClientKeys: [],
    maxBulkCreate: 1000,
    allowedFields: null,
    blockedFields: null,
    idMapping: 'id',
    relationIdMapping: null,
    autoRelationIdMapping: true,
    relationNotFound: null,
    middleware: [],
    formatError: null,
    pre: null,
    post: null,
    aliases: null,
  },
  [OPERATION_TYPES.UPDATE]: {
    validate: true,
    allowedFields: null,
    blockedFields: null,
    idMapping: 'id',
    relationIdMapping: null,
    autoRelationIdMapping: true,
    relationNotFound: null,
    middleware: [],
    formatError: null,
    pre: null,
    post: null,
    aliases: null,
  },
  [OPERATION_TYPES.PATCH]: {
    validate: true,
    allowedFields: null,
    blockedFields: null,
    idMapping: 'id',
    relationIdMapping: null,
    autoRelationIdMapping: true,
    relationNotFound: null,
    middleware: [],
    formatError: null,
    pre: null,
    post: null,
    aliases: null,
  },
  [OPERATION_TYPES.DESTROY]: {
    idMapping: 'id',
    allowFilteringOn: null,
    blockFilteringOn: null,
    middleware: [],
    formatError: null,
    pre: null,
    post: null,
    allowForceDestroy: false,
    aliases: null,
    maxFilterConditions: 500,
    maxInListSize: 1000,
  },
  [OPERATION_TYPES.LIST]: {
    middleware: [],
    formatError: null,
    allowFiltering: true,
    allowOrdering: true,
    allowFilteringOn: null,
    blockFilteringOn: null,
    allowOrderingOn: null,
    blockOrderingOn: null,
    metaShowFilters: false,
    metaShowOrdering: false,
    defaultPageSize: 100,
    maxPageSize: 1000,
    maxFilterConditions: 500,
    maxInListSize: 1000,
    defaultOrderBy: 'id',
    defaultOrderDir: 'ASC',
    pre: null,
    post: null,
    relationIdMapping: null,
    autoRelationIdMapping: true,
    disableSubqueryOnIncludeRequest: true,
    flattening: null,
    aliases: null,
    allowIncludeDeleted: false,
  },
  [OPERATION_TYPES.SEARCH]: {
    middleware: [],
    formatError: null,
    path: '/',
    allowFilteringOn: null,
    blockFilteringOn: null,
    allowOrderingOn: null,
    blockOrderingOn: null,
    metaShowOrdering: false,
    metaShowFilters: false,
    pre: null,
    post: null,
    idMapping: 'id',
    relationIdMapping: null,
    autoRelationIdMapping: true,
    disableSubqueryOnIncludeRequest: true,
    flattening: null,
    defaultPageSize: 100,
    maxPageSize: 1000,
    maxFilterDepth: 10,
    maxFilterConditions: 500,
    maxInListSize: 1000,
    defaultOrderBy: 'id',
    defaultOrderDir: 'ASC',
    aliases: null,
    allowIncludeDeleted: false,
  },
  [OPERATION_TYPES.SINGLE]: {
    middleware: [],
    formatError: null,
    idMapping: 'id',
    allowFilteringOn: null,
    blockFilteringOn: null,
    paramName: 'id',
    pre: null,
    post: null,
    related: [],
    memberRoutes: [],
    flattening: null,
    relationIdMapping: null,
    autoRelationIdMapping: true,
    aliases: null,
    allowIncludeDeleted: false,
  },
};

const REQUIRED_MODEL_METHODS = {
  [OPERATION_TYPES.CREATE]: ['create'],
  [OPERATION_TYPES.UPDATE]: ['update'],
  [OPERATION_TYPES.PATCH]: ['update'],
  [OPERATION_TYPES.DESTROY]: ['destroy'],
  [OPERATION_TYPES.LIST]: ['findAndCountAll'],
  [OPERATION_TYPES.SEARCH]: ['findAndCountAll'],
  [OPERATION_TYPES.SINGLE]: ['findOne'],
};

const OPERATION_PROCESSORS = {
  [OPERATION_TYPES.CREATE]: processCreateRequest,
  [OPERATION_TYPES.UPDATE]: processUpdateRequest,
  [OPERATION_TYPES.PATCH]: processPatchRequest,
  [OPERATION_TYPES.DESTROY]: processDestroyRequest,
  [OPERATION_TYPES.LIST]: processListRequest,
  [OPERATION_TYPES.SEARCH]: processSearchRequest,
  [OPERATION_TYPES.SINGLE]: processSingleRequest,
};

/**
 * @const {String[]} The operations that accept a records function in place of
 * a model. The other operations act on a single record and have no equivalent
 * contract.
 */
const PROVIDER_OPERATIONS = [OPERATION_TYPES.LIST, OPERATION_TYPES.SEARCH];

function validateModelForOperation(model, operationType) {
  const requiredMethods = REQUIRED_MODEL_METHODS[operationType];
  if (!requiredMethods) {
    throw new Error(`Unknown operation type: ${operationType}`);
  }

  for (let i = 0; i < requiredMethods.length; i++) {
    const methodName = requiredMethods[i];
    ensureFn(model, methodName);
  }
}

/**
 * Fails fast when a records function is supplied to an operation that cannot
 * use one.
 * @param {String} operationType - The operation being built
 */
function validateProviderForOperation(operationType) {
  if (PROVIDER_OPERATIONS.indexOf(operationType) === -1) {
    throw new Error(
      `[${operationType}] does not accept a function; only list and search may ` +
        'be given a records function in place of a model',
    );
  }
}

/**
 * Automatically generates relationIdMapping from belongsTo associations where
 * the related model has `apializeId` configured.
 */
function generateAutoRelationIdMapping(model) {
  if (!model || !model.associations) {
    return [];
  }

  const autoMapping = [];
  const associationNames = Object.keys(model.associations);

  for (let i = 0; i < associationNames.length; i++) {
    const associationName = associationNames[i];
    const association = model.associations[associationName];

    if (association.associationType !== 'BelongsTo') {
      continue;
    }

    const targetModel = association.target;
    if (!targetModel) {
      continue;
    }

    const modelApialize = targetModel.options && targetModel.options.apialize;
    // Read straight off the model, so this block is normalized by hand.
    const apializeId = modelApialize && normalizeOptions(modelApialize).apializeId;

    if (apializeId) {
      autoMapping.push({
        model: targetModel,
        idField: apializeId,
      });
    }
  }

  return autoMapping;
}

/**
 * Sends the 403 for a request `authorize` denied, through `formatError`.
 * @param {Object} payload - The forbidden payload from the engine
 * @param {Object} req - Express request
 * @param {Object} res - Express response
 * @param {Function} next - Express `next`, for an `Error` from `formatError`
 * @param {Object} config - Operation config (`formatError`, `error`)
 * @param {String} operation - The operation type
 * @returns {Promise<void>}
 */
function sendForbidden(payload, req, res, next, config, operation) {
  const body = Object.assign({}, payload);
  delete body._apializeForbidden;
  return sendErrorResponse({
    res,
    req,
    next,
    context: payload._apializeContext,
    formatError: config.formatError,
    logger: resolveErrorLogger(config.error),
    operation,
    status: 403,
    code: ERROR_CODES.FORBIDDEN,
    message: 'Forbidden',
    body,
  });
}

function buildOperationConfig(model, options = {}, operationType, instanceConfig = {}) {
  const defaults = OPERATION_DEFAULTS[operationType];
  if (!defaults) {
    throw new Error(`Unknown operation type: ${operationType}`);
  }

  const instanceOptions = resolveInstanceConfig(instanceConfig, operationType);
  const context = resolveApializeContext(options, instanceOptions);
  const mergedOptions = mergeModelAndUserOptions(
    model,
    options,
    operationType,
    context,
    instanceOptions,
  );

  // Every deprecated snake_case name has already been folded into its camelCase
  // equivalent by the merge, so the config object below is camelCase throughout.
  const config = { ...defaults, ...mergedOptions };

  // Field lists, aliases and flattening inherited from createApialize defaults
  // are shared by every model, so they may name columns this model lacks; only
  // the model's own and the call site's are checked against it.
  const inheritedLists = new Set(
    CHECKED_OPTIONS.concat(['allowedClientKeys']).filter(
      name => config[name] !== undefined && config[name] === instanceOptions[name],
    ),
  );
  Object.defineProperty(config, INHERITED_FIELD_LISTS, { value: inheritedLists });

  config.relationIdMapping = normalizeRelationIdMapping(config.relationIdMapping);

  const shouldAutoGenerateMapping =
    config.autoRelationIdMapping === true && !config.relationIdMapping;

  if (shouldAutoGenerateMapping) {
    const autoMapping = generateAutoRelationIdMapping(model);
    if (autoMapping.length > 0) {
      config.relationIdMapping = autoMapping;
    }
  }

  return config;
}

function validateOperationConfig(config, operationType, model) {
  assertRelationIdMappingShape(config.relationIdMapping, operationType);

  if (config.middleware && !Array.isArray(config.middleware)) {
    throw new Error(`[${operationType}] middleware must be an array`);
  }

  if (config.error && typeof config.error !== 'function') {
    throw new Error(`[${operationType}] error must be a function`);
  }

  if (config.formatError && typeof config.formatError !== 'function') {
    throw new Error(`[${operationType}] formatError must be a function`);
  }

  if (config.serialize && typeof config.serialize !== 'function') {
    throw new Error(`[${operationType}] serialize must be a function`);
  }

  if (config.serializeRecord && typeof config.serializeRecord !== 'function') {
    throw new Error(`[${operationType}] serializeRecord must be a function`);
  }

  if (config.authorize && typeof config.authorize !== 'function') {
    throw new Error(`[${operationType}] authorize must be a function`);
  }

  if (config.idMapping && typeof config.idMapping !== 'string') {
    throw new Error(`[${operationType}] idMapping must be a string`);
  }

  if (config.idMapping && config.idMapping !== 'id' && model) {
    const hasRawAttributes = model.rawAttributes && typeof model.rawAttributes === 'object';
    if (hasRawAttributes && !(config.idMapping in model.rawAttributes)) {
      const availableFields = Object.keys(model.rawAttributes).join(', ');
      throw new Error(
        `[${operationType}] idMapping field '${config.idMapping}' does not exist on model. Available fields: ${availableFields}`,
      );
    }
  }

  if (config.relationNotFound != null) {
    const messages = config.relationNotFound;
    const isPlainObject = typeof messages === 'object' && !Array.isArray(messages);
    if (!isPlainObject) {
      throw new Error(
        `[${operationType}] relationNotFound must be an object mapping field names to messages`,
      );
    }
    const fields = Object.keys(messages);
    for (let i = 0; i < fields.length; i++) {
      const entry = messages[fields[i]];
      if (typeof entry !== 'string' && typeof entry !== 'function') {
        throw new Error(
          `[${operationType}] relationNotFound message for '${fields[i]}' must be a string or a function`,
        );
      }
    }
  }

  validateLimitOptions(config, operationType);
  assertFieldListsKnown(model, config, operationType, config[INHERITED_FIELD_LISTS]);

  if (config.pre && typeof config.pre !== 'function' && !Array.isArray(config.pre)) {
    throw new Error(`[${operationType}] pre hook must be a function or array of functions`);
  }

  if (config.post && typeof config.post !== 'function' && !Array.isArray(config.post)) {
    throw new Error(`[${operationType}] post hook must be a function or array of functions`);
  }

  if (operationType === OPERATION_TYPES.CREATE) {
    if (typeof config.validate !== 'boolean') {
      throw new Error(`[${operationType}] validate must be a boolean`);
    }
    if (typeof config.allowBulkCreate !== 'boolean') {
      throw new Error(`[${operationType}] allowBulkCreate must be a boolean`);
    }
    assertClientKeysConfig(model, config, operationType);
  }

  const isListOrSearch =
    operationType === OPERATION_TYPES.LIST || operationType === OPERATION_TYPES.SEARCH;

  if (isListOrSearch) {
    if (typeof config.defaultPageSize !== 'number' || config.defaultPageSize <= 0) {
      throw new Error(`[${operationType}] defaultPageSize must be a positive number`);
    }
  }
}

/**
 * Builds the router and request handlers for an operation: resolves the option
 * precedence chain, applies the endpoint's model configuration, and runs the
 * operation's processor inside the shared request lifecycle (the authorize
 * gate, a transaction for write operations, pre/post hooks, serialization and
 * the error funnel).
 *
 * For `list` and `search`, `model` may instead be a records function
 * `(context) => records`, in which case there is no model to validate, scope or
 * introspect: the function is placed on the context as `context.provider` and
 * supplies the rows the query would have returned.
 *
 * @param {Object|Function} model - The Sequelize model, or a records function
 * @param {String} operationType - One of OPERATION_TYPES
 * @param {Object} [options={}] - Call-site options
 * @param {Object} [modelOptions={}] - Endpoint model options (scopes/schema)
 * @param {Object} [instanceConfig={}] - Instance-level defaults
 * @param {Object} [handlerOptions={}] - Internal handler variants
 * @param {boolean} [handlerOptions.bulk=false] - For destroy: delete every
 *   record matching the request's filters instead of one record by :id
 * @returns {Object} `{ router, handlers, config }` for the operation builder
 */
function createOperationHandler(
  model,
  operationType,
  options = {},
  modelOptions = {},
  instanceConfig = {},
  handlerOptions = {},
) {
  const isBulkDestroy = handlerOptions.bulk === true && operationType === OPERATION_TYPES.DESTROY;
  const provider = isRecordProvider(model) ? model : null;
  if (provider) {
    validateProviderForOperation(operationType);
  } else {
    validateModelForOperation(model, operationType);
  }

  const configModel = provider ? null : model;

  const config = buildOperationConfig(configModel, options, operationType, instanceConfig);
  validateOperationConfig(config, operationType, configModel);

  const processor = isBulkDestroy ? processBulkDestroyRequest : OPERATION_PROCESSORS[operationType];
  if (!processor) {
    throw new Error(`No processor found for operation type: ${operationType}`);
  }

  const context = resolveApializeContext(
    options,
    resolveInstanceConfig(instanceConfig, operationType),
  );
  const instanceModelOptions = resolveInstanceModelOptions(instanceConfig, operationType);
  const effectiveModelOptions = mergeModelAndUserModelOptions(
    configModel,
    modelOptions,
    operationType,
    context,
    instanceModelOptions,
  );

  const router = express.Router({ mergeParams: true });
  const handlers = buildHandlers(config.middleware, async (req, res, next) => {
    try {
      const effectiveModel = provider
        ? null
        : applyEndpointConfiguration(model, effectiveModelOptions);

      const effectiveOptions = {
        ...options,
        pre: config.pre,
        post: config.post,
      };

      const isReadOnlyOperation =
        operationType === OPERATION_TYPES.SEARCH ||
        operationType === OPERATION_TYPES.LIST ||
        operationType === OPERATION_TYPES.SINGLE;
      const executeWithContext = isReadOnlyOperation ? withHooksOnly : withTransactionAndHooks;

      let contextExtras = { operationType };
      if (provider) {
        contextExtras.provider = provider;
      }
      // Pre hooks see the where the delete will run with. It is rebuilt after
      // them, so conditions they add with applyWhere are included.
      // Bulk delete reads the query string as list does (?field:operator=value).
      // A bad filter is reported after authorize and the pre hooks, as list does.
      let bulkFilter = null;
      if (isBulkDestroy) {
        const { getOwnershipWhere } = require('./utils');
        bulkFilter = buildListStyleFilterWhere(configModel, req, config, ['confirm']);
        Object.defineProperty(req, BULK_FILTER_WHERE, {
          value: bulkFilter.where,
          writable: true,
          configurable: true,
        });
        const where = buildBulkWhere(
          model,
          getOwnershipWhere(req),
          effectiveModelOptions,
          bulkFilter.where,
        );
        contextExtras = {
          operationType,
          bulk: true,
          dryRun: !isBulkDeleteConfirmed(req),
          where,
        };
      } else if (operationType === OPERATION_TYPES.DESTROY) {
        const { extractIdFromRequest, getOwnershipWhere } = require('./utils');
        const id = extractIdFromRequest(req);
        const where = buildDestroyWhere(
          model,
          getOwnershipWhere(req),
          config.idMapping,
          id,
          effectiveModelOptions,
        );
        contextExtras = { operationType, id, where };
      }

      const payload = await executeWithContext(
        {
          model: effectiveModel,
          options: effectiveOptions,
          req,
          res,
          modelOptions: effectiveModelOptions,
          idMapping: config.idMapping,
          contextExtras,
          serialize: config.serialize,
          serializeRecord: config.serializeRecord,
          authorize: config.authorize,
          formatError: config.formatError,
          errorLogger: resolveErrorLogger(config.error),
          next,
        },
        async context => {
          if (bulkFilter && bulkFilter.error) {
            throw bulkFilter.error;
          }
          if (QUERY_FILTERED_OPERATIONS.indexOf(operationType) !== -1) {
            assertQueryFiltersAllowed(configModel, req, config);
          }
          return await processor(context, config, req, res);
        },
      );

      if (!res.headersSent) {
        if (payload && payload._apializeForbidden === true) {
          await sendForbidden(payload, req, res, next, config, operationType);
          return;
        }
        if (payload) {
          const isCancelled = payload._apializeCancelled === true;

          let statusCode = 200;
          if (!isCancelled && operationType === OPERATION_TYPES.CREATE) {
            statusCode = 201;
          }

          if (isCancelled) {
            delete payload._apializeCancelled;

            if (payload._cancelStatusCode !== undefined) {
              statusCode = payload._cancelStatusCode;
              delete payload._cancelStatusCode;
            } else {
              statusCode = 400;
            }
          }

          res.status(statusCode).json(payload);
        }
      }
    } catch (error) {
      await logError(resolveErrorLogger(config.error), error, {
        operation: operationType,
        req,
        res,
      });

      await sendThrownError(
        {
          res,
          req,
          next,
          formatError: config.formatError,
          logger: resolveErrorLogger(config.error),
          operation: operationType,
        },
        error,
        { operation: operationType },
      );
    }
  });

  router.apialize = {
    _descriptor: { model: configModel, operationType, config, provider },
  };

  // Bulk delete parses its query string itself, as list does, so the plain
  // ?key=value copy into the where clause is turned off.
  if (isBulkDestroy) {
    handlers.unshift(function disableAutomaticQueryFilters(req, _res, next) {
      req._apializeDisableQueryFilters = true;
      next();
    });
  }

  return { router, handlers, config };
}

function create(model, options, modelOptions) {
  const { router, handlers } = createOperationHandler(
    model,
    OPERATION_TYPES.CREATE,
    options,
    modelOptions,
  );

  router.post('/', ...handlers);
  return router;
}

function update(model, options, modelOptions) {
  const { router, handlers } = createOperationHandler(
    model,
    OPERATION_TYPES.UPDATE,
    options,
    modelOptions,
  );

  router.put('/:id', ...handlers);
  return router;
}

function patch(model, options, modelOptions) {
  const { router, handlers } = createOperationHandler(
    model,
    OPERATION_TYPES.PATCH,
    options,
    modelOptions,
  );

  router.patch('/:id', ...handlers);
  return router;
}

function destroy(model, options, modelOptions) {
  const { router, handlers } = createOperationHandler(
    model,
    OPERATION_TYPES.DESTROY,
    options,
    modelOptions,
  );

  router.delete('/:id', ...handlers);
  return router;
}

function list(model, options, modelOptions) {
  const { router, handlers } = createOperationHandler(
    model,
    OPERATION_TYPES.LIST,
    options,
    modelOptions,
  );

  const disableAutomaticFiltering = function (req, _res, next) {
    req._apializeDisableQueryFilters = true;
    next();
  };

  router.get('/', disableAutomaticFiltering, ...handlers);
  return router;
}

function single(model, options, modelOptions, instanceConfig) {
  const { router, handlers, config } = createOperationHandler(
    model,
    OPERATION_TYPES.SINGLE,
    options,
    modelOptions,
    instanceConfig,
  );

  const {
    buildWhereClause,
    getOwnershipWhere,
    buildHandlers,
    isParanoidModel,
    shouldIncludeDeleted,
  } = require('./utils');

  const headContext = resolveApializeContext(
    options,
    resolveInstanceConfig(instanceConfig, OPERATION_TYPES.SINGLE),
  );
  const headInstanceModelOptions = resolveInstanceModelOptions(
    instanceConfig,
    OPERATION_TYPES.SINGLE,
  );
  const headModelOptions = mergeModelAndUserModelOptions(
    model,
    modelOptions,
    OPERATION_TYPES.SINGLE,
    headContext,
    headInstanceModelOptions,
  );

  const headHandlers = buildHandlers(config.middleware, async (req, res) => {
    try {
      const effectiveModel = applyEndpointConfiguration(model, headModelOptions);

      const effectiveOptions = {
        ...options,
        pre: config.pre,
        post: config.post,
      };

      const payload = await withHooksOnly(
        {
          model: effectiveModel,
          options: effectiveOptions,
          req,
          res,
          modelOptions: headModelOptions,
          idMapping: config.idMapping,
          authorize: config.authorize,
        },
        async context => {
          assertQueryFiltersAllowed(model, req, config);
          const paramValue = req.params[config.paramName];
          const ownershipWhere = getOwnershipWhere(req);
          const where = buildWhereClause(ownershipWhere, config.idMapping, paramValue);

          const reqOptionsWhere =
            (req.apialize && req.apialize.options && req.apialize.options.where) || {};
          const fullWhere = combineWithModelWhere(
            effectiveModel,
            Object.assign({}, reqOptionsWhere, where),
            headModelOptions,
          );

          const countOptions = { where: fullWhere };
          if (isParanoidModel(effectiveModel) && config.allowIncludeDeleted !== false) {
            if (shouldIncludeDeleted(req)) {
              countOptions.paranoid = false;
            }
          }

          const count = await effectiveModel.count(countOptions);

          context.exists = count > 0;
          context.payload = { exists: context.exists };
          return context.payload;
        },
      );

      if (!res.headersSent) {
        if (payload && payload._apializeForbidden) {
          res.status(403).end();
        } else if (payload && payload._apializeCancelled) {
          const statusCode = payload._cancelStatusCode || 400;
          res.status(statusCode).end();
        } else if (payload && payload.exists) {
          res.status(200).end();
        } else {
          res.status(404).end();
        }
      }
    } catch (error) {
      await logError(resolveErrorLogger(config.error), error, {
        operation: OPERATION_TYPES.SINGLE,
        source: 'HEAD',
        req,
        res,
      });

      if (!res.headersSent) {
        // A rejected query filter is the client's error; HEAD has no body.
        res.status(error && error.statusCode === 400 ? 400 : 500).end();
      }
    }
  });

  router.head(`/:${config.paramName}`, ...headHandlers);
  router.get(`/:${config.paramName}`, ...handlers);

  return router;
}

module.exports = {
  createOperationHandler,
  OPERATION_TYPES,
  create,
  update,
  patch,
  destroy,
  list,
  single,
};
