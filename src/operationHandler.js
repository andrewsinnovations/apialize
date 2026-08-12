const {
  express,
  ensureFn,
  isRecordProvider,
  buildHandlers,
} = require('./utils');
const { resolveErrorLogger } = require('./logger');
const {
  withTransactionAndHooks,
  withHooksOnly,
  applyEndpointConfiguration,
  mergeModelAndUserOptions,
  mergeModelAndUserModelOptions,
  resolveInstanceConfig,
  resolveInstanceModelOptions,
  resolveApializeContext,
} = require('./operationUtils');

const { processCreateRequest } = require('./operations/createProcessor');
const { processUpdateRequest } = require('./operations/updateProcessor');
const { processPatchRequest } = require('./operations/patchProcessor');
const { processDestroyRequest } = require('./operations/destroyProcessor');
const { processListRequest } = require('./operations/listProcessor');
const { processSearchRequest } = require('./operations/searchProcessor');
const { processSingleRequest } = require('./operations/singleProcessor');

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
    allow_bulk_create: false,
    allowed_fields: null,
    blocked_fields: null,
    id_mapping: 'id',
    relation_id_mapping: null,
    auto_relation_id_mapping: true,
    middleware: [],
    pre: null,
    post: null,
    aliases: null,
  },
  [OPERATION_TYPES.UPDATE]: {
    validate: true,
    allowed_fields: null,
    blocked_fields: null,
    id_mapping: 'id',
    relation_id_mapping: null,
    auto_relation_id_mapping: true,
    middleware: [],
    pre: null,
    post: null,
    aliases: null,
  },
  [OPERATION_TYPES.PATCH]: {
    validate: true,
    allowed_fields: null,
    blocked_fields: null,
    id_mapping: 'id',
    relation_id_mapping: null,
    auto_relation_id_mapping: true,
    middleware: [],
    pre: null,
    post: null,
    aliases: null,
  },
  [OPERATION_TYPES.DESTROY]: {
    id_mapping: 'id',
    middleware: [],
    pre: null,
    post: null,
    allowForceDestroy: false,
  },
  [OPERATION_TYPES.LIST]: {
    middleware: [],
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
    defaultOrderBy: 'id',
    defaultOrderDir: 'ASC',
    pre: null,
    post: null,
    relation_id_mapping: null,
    auto_relation_id_mapping: true,
    disableSubqueryOnIncludeRequest: true,
    flattening: null,
    aliases: null,
    allowIncludeDeleted: false,
  },
  [OPERATION_TYPES.SEARCH]: {
    middleware: [],
    path: '/',
    allowFilteringOn: null,
    blockFilteringOn: null,
    allowOrderingOn: null,
    blockOrderingOn: null,
    metaShowOrdering: false,
    metaShowFilters: false,
    pre: null,
    post: null,
    id_mapping: 'id',
    relation_id_mapping: null,
    auto_relation_id_mapping: true,
    disableSubqueryOnIncludeRequest: true,
    flattening: null,
    defaultPageSize: 100,
    maxPageSize: 1000,
    defaultOrderBy: 'id',
    defaultOrderDir: 'ASC',
    aliases: null,
    allowIncludeDeleted: false,
  },
  [OPERATION_TYPES.SINGLE]: {
    middleware: [],
    id_mapping: 'id',
    param_name: 'id',
    pre: null,
    post: null,
    related: [],
    member_routes: [],
    flattening: null,
    relation_id_mapping: null,
    auto_relation_id_mapping: true,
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
        'be given a records function in place of a model'
    );
  }
}

/**
 * Automatically generates relation_id_mapping from belongsTo associations
 * where the related model has apialize_id configured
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

    // Only process BelongsTo associations
    if (association.associationType !== 'BelongsTo') {
      continue;
    }

    const targetModel = association.target;
    if (!targetModel) {
      continue;
    }

    // Check if target model has apialize_id configured
    const hasApializeConfig =
      targetModel.options &&
      targetModel.options.apialize &&
      targetModel.options.apialize.apialize_id;

    if (hasApializeConfig) {
      const idField = targetModel.options.apialize.apialize_id;
      autoMapping.push({
        model: targetModel,
        id_field: idField,
      });
    }
  }

  return autoMapping;
}

function buildOperationConfig(
  model,
  options = {},
  operationType,
  instanceConfig = {}
) {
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
    instanceOptions
  );

  const config = { ...defaults, ...mergedOptions };

  const isListOrSearch =
    operationType === OPERATION_TYPES.LIST ||
    operationType === OPERATION_TYPES.SEARCH;

  if (mergedOptions.allow_include_deleted !== undefined) {
    config.allowIncludeDeleted = mergedOptions.allow_include_deleted;
  }
  if (mergedOptions.allow_force_destroy !== undefined) {
    config.allowForceDestroy = mergedOptions.allow_force_destroy;
  }

  if (isListOrSearch) {
    if (mergedOptions.default_page_size !== undefined) {
      config.defaultPageSize = mergedOptions.default_page_size;
    }
    if (mergedOptions.default_order_by !== undefined) {
      config.defaultOrderBy = mergedOptions.default_order_by;
    }
    if (mergedOptions.default_order_dir !== undefined) {
      config.defaultOrderDir = mergedOptions.default_order_dir;
    }
    if (mergedOptions.meta_show_ordering !== undefined) {
      config.metaShowOrdering = mergedOptions.meta_show_ordering;
    }
    if (mergedOptions.meta_show_filters !== undefined) {
      config.metaShowFilters = mergedOptions.meta_show_filters;
    }
    if (mergedOptions.disable_subquery !== undefined) {
      config.disableSubqueryOnIncludeRequest = mergedOptions.disable_subquery;
    }
    if (mergedOptions.max_page_size !== undefined) {
      config.maxPageSize = mergedOptions.max_page_size;
    }
  }

  if (operationType === OPERATION_TYPES.LIST) {
    if (mergedOptions.allow_filtering !== undefined) {
      config.allowFiltering = mergedOptions.allow_filtering;
    }
    if (mergedOptions.allow_ordering !== undefined) {
      config.allowOrdering = mergedOptions.allow_ordering;
    }
    if (mergedOptions.allow_filtering_on !== undefined) {
      config.allowFilteringOn = mergedOptions.allow_filtering_on;
    }
    if (mergedOptions.block_filtering_on !== undefined) {
      config.blockFilteringOn = mergedOptions.block_filtering_on;
    }
    if (mergedOptions.allow_ordering_on !== undefined) {
      config.allowOrderingOn = mergedOptions.allow_ordering_on;
    }
    if (mergedOptions.block_ordering_on !== undefined) {
      config.blockOrderingOn = mergedOptions.block_ordering_on;
    }
  }

  if (operationType === OPERATION_TYPES.SEARCH) {
    if (mergedOptions.allow_filtering_on !== undefined) {
      config.allowFilteringOn = mergedOptions.allow_filtering_on;
    }
    if (mergedOptions.block_filtering_on !== undefined) {
      config.blockFilteringOn = mergedOptions.block_filtering_on;
    }
    if (mergedOptions.allow_ordering_on !== undefined) {
      config.allowOrderingOn = mergedOptions.allow_ordering_on;
    }
    if (mergedOptions.block_ordering_on !== undefined) {
      config.blockOrderingOn = mergedOptions.block_ordering_on;
    }
  }

  const isCreateUpdatePatch =
    operationType === OPERATION_TYPES.CREATE ||
    operationType === OPERATION_TYPES.UPDATE ||
    operationType === OPERATION_TYPES.PATCH;

  if (isCreateUpdatePatch) {
    if (mergedOptions.allowed_fields !== undefined) {
      config.allowedFields = mergedOptions.allowed_fields;
    }
    if (mergedOptions.blocked_fields !== undefined) {
      config.blockedFields = mergedOptions.blocked_fields;
    }
  }

  // Apply auto_relation_id_mapping if enabled and no manual relation_id_mapping provided
  const shouldAutoGenerateMapping =
    config.auto_relation_id_mapping === true && !config.relation_id_mapping;

  if (shouldAutoGenerateMapping) {
    const autoMapping = generateAutoRelationIdMapping(model);
    if (autoMapping.length > 0) {
      config.relation_id_mapping = autoMapping;
    }
  }

  return config;
}

function validateOperationConfig(config, operationType, model) {
  if (config.middleware && !Array.isArray(config.middleware)) {
    throw new Error(`[${operationType}] middleware must be an array`);
  }

  if (config.error && typeof config.error !== 'function') {
    throw new Error(`[${operationType}] error must be a function`);
  }

  if (config.serialize && typeof config.serialize !== 'function') {
    throw new Error(`[${operationType}] serialize must be a function`);
  }

  if (
    config.serialize_record &&
    typeof config.serialize_record !== 'function'
  ) {
    throw new Error(`[${operationType}] serialize_record must be a function`);
  }

  if (config.authorize && typeof config.authorize !== 'function') {
    throw new Error(`[${operationType}] authorize must be a function`);
  }

  if (config.id_mapping && typeof config.id_mapping !== 'string') {
    throw new Error(`[${operationType}] id_mapping must be a string`);
  }

  if (config.id_mapping && config.id_mapping !== 'id' && model) {
    const hasRawAttributes =
      model.rawAttributes && typeof model.rawAttributes === 'object';
    if (hasRawAttributes && !(config.id_mapping in model.rawAttributes)) {
      const availableFields = Object.keys(model.rawAttributes).join(', ');
      throw new Error(
        `[${operationType}] id_mapping field '${config.id_mapping}' does not exist on model. Available fields: ${availableFields}`
      );
    }
  }

  if (
    config.pre &&
    typeof config.pre !== 'function' &&
    !Array.isArray(config.pre)
  ) {
    throw new Error(
      `[${operationType}] pre hook must be a function or array of functions`
    );
  }

  if (
    config.post &&
    typeof config.post !== 'function' &&
    !Array.isArray(config.post)
  ) {
    throw new Error(
      `[${operationType}] post hook must be a function or array of functions`
    );
  }

  if (operationType === OPERATION_TYPES.CREATE) {
    if (typeof config.validate !== 'boolean') {
      throw new Error(`[${operationType}] validate must be a boolean`);
    }
    if (typeof config.allow_bulk_create !== 'boolean') {
      throw new Error(`[${operationType}] allow_bulk_create must be a boolean`);
    }
  }

  const isListOrSearch =
    operationType === OPERATION_TYPES.LIST ||
    operationType === OPERATION_TYPES.SEARCH;

  if (isListOrSearch) {
    if (
      typeof config.defaultPageSize !== 'number' ||
      config.defaultPageSize <= 0
    ) {
      throw new Error(
        `[${operationType}] defaultPageSize must be a positive number`
      );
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
 * @returns {Object} `{ router, handlers, config }` for the operation builder
 */
function createOperationHandler(
  model,
  operationType,
  options = {},
  modelOptions = {},
  instanceConfig = {}
) {
  // `model` may be a records function supplying the rows directly. When it is,
  // there is no model to validate, scope or introspect.
  const provider = isRecordProvider(model) ? model : null;
  if (provider) {
    validateProviderForOperation(operationType);
  } else {
    validateModelForOperation(model, operationType);
  }

  const configModel = provider ? null : model;

  const config = buildOperationConfig(
    configModel,
    options,
    operationType,
    instanceConfig
  );
  validateOperationConfig(config, operationType, configModel);

  const processor = OPERATION_PROCESSORS[operationType];
  if (!processor) {
    throw new Error(`No processor found for operation type: ${operationType}`);
  }

  // Merge modelOptions from apialize context with provided modelOptions
  const context = resolveApializeContext(
    options,
    resolveInstanceConfig(instanceConfig, operationType)
  );
  const instanceModelOptions = resolveInstanceModelOptions(
    instanceConfig,
    operationType
  );
  const effectiveModelOptions = mergeModelAndUserModelOptions(
    configModel,
    modelOptions,
    operationType,
    context,
    instanceModelOptions
  );

  const router = express.Router({ mergeParams: true });
  const handlers = buildHandlers(config.middleware, async (req, res) => {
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
      const executeWithContext = isReadOnlyOperation
        ? withHooksOnly
        : withTransactionAndHooks;

      let contextExtras = { operationType };
      if (provider) {
        contextExtras.provider = provider;
      }
      if (operationType === OPERATION_TYPES.DESTROY) {
        const {
          extractIdFromRequest,
          getOwnershipWhere,
          buildWhereClause,
        } = require('./utils');
        const id = extractIdFromRequest(req);
        const ownershipWhere = getOwnershipWhere(req);
        const where = buildWhereClause(ownershipWhere, config.id_mapping, id);
        contextExtras = { operationType, id, where };
      }

      const payload = await executeWithContext(
        {
          model: effectiveModel,
          options: effectiveOptions,
          req,
          res,
          modelOptions: effectiveModelOptions,
          idMapping: config.id_mapping,
          contextExtras,
          serialize: config.serialize,
          serializeRecord: config.serialize_record,
          authorize: config.authorize,
        },
        async (context) => {
          return await processor(context, config, req, res);
        }
      );

      if (!res.headersSent) {
        if (payload) {
          const isCancelled = payload._apializeCancelled === true;
          const isForbidden = payload._apializeForbidden === true;

          let statusCode = 200;
          if (
            !isCancelled &&
            !isForbidden &&
            operationType === OPERATION_TYPES.CREATE
          ) {
            statusCode = 201;
          }

          if (isForbidden) {
            delete payload._apializeForbidden;
            statusCode = 403;
          }

          if (isCancelled) {
            delete payload._apializeCancelled;
            // Use the custom statusCode from cancel_operation if provided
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
      try {
        await resolveErrorLogger(config.error)(error, {
          operation: operationType,
          req,
          res,
        });
      } catch (_loggingError) {
        // Never let a failing error handler mask the original error.
      }

      if (!res.headersSent) {
        const isDevelopment = process.env.NODE_ENV === 'development';
        let statusCode = 500;
        let errorMessage = isDevelopment
          ? error.message
          : 'Internal Server Error';

        if (error.name === 'ValidationError' || error.statusCode === 400) {
          statusCode = 400;
          errorMessage = isDevelopment ? error.message : 'Bad request';
        }

        res.status(statusCode).json({
          success: false,
          error: errorMessage,
          operation: operationType,
        });
      }
    }
  });

  router.apialize = {
    _descriptor: { model: configModel, operationType, config, provider },
  };

  return { router, handlers, config };
}

function create(model, options, modelOptions) {
  const { router, handlers } = createOperationHandler(
    model,
    OPERATION_TYPES.CREATE,
    options,
    modelOptions
  );

  router.post('/', ...handlers);
  return router;
}

function update(model, options, modelOptions) {
  const { router, handlers } = createOperationHandler(
    model,
    OPERATION_TYPES.UPDATE,
    options,
    modelOptions
  );

  router.put('/:id', ...handlers);
  return router;
}

function patch(model, options, modelOptions) {
  const { router, handlers } = createOperationHandler(
    model,
    OPERATION_TYPES.PATCH,
    options,
    modelOptions
  );

  router.patch('/:id', ...handlers);
  return router;
}

function destroy(model, options, modelOptions) {
  const { router, handlers } = createOperationHandler(
    model,
    OPERATION_TYPES.DESTROY,
    options,
    modelOptions
  );

  router.delete('/:id', ...handlers);
  return router;
}

function list(model, options, modelOptions) {
  const { router, handlers } = createOperationHandler(
    model,
    OPERATION_TYPES.LIST,
    options,
    modelOptions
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
    instanceConfig
  );

  // Register the optimized HEAD route BEFORE GET, because Express
  // matches HEAD requests against GET routes. Registering HEAD first
  // ensures it takes priority over the GET handler.
  // instead of loading the full record. HEAD is required by HTTP spec
  // (RFC 9110 §9.1) whenever GET is supported.
  const {
    buildWhereClause,
    getOwnershipWhere,
    buildHandlers,
    isParanoidModel,
    shouldIncludeDeleted,
  } = require('./utils');

  const headContext = resolveApializeContext(
    options,
    resolveInstanceConfig(instanceConfig, OPERATION_TYPES.SINGLE)
  );
  const headInstanceModelOptions = resolveInstanceModelOptions(
    instanceConfig,
    OPERATION_TYPES.SINGLE
  );
  const headModelOptions = mergeModelAndUserModelOptions(
    model,
    modelOptions,
    OPERATION_TYPES.SINGLE,
    headContext,
    headInstanceModelOptions
  );

  const headHandlers = buildHandlers(config.middleware, async (req, res) => {
    try {
      const effectiveModel = applyEndpointConfiguration(
        model,
        headModelOptions
      );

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
          idMapping: config.id_mapping,
          authorize: config.authorize,
        },
        async (context) => {
          const paramValue = req.params[config.param_name];
          const ownershipWhere = getOwnershipWhere(req);
          const where = buildWhereClause(
            ownershipWhere,
            config.id_mapping,
            paramValue
          );

          const modelWhere = (headModelOptions && headModelOptions.where) || {};
          const reqOptionsWhere =
            (req.apialize &&
              req.apialize.options &&
              req.apialize.options.where) ||
            {};
          const fullWhere = Object.assign(
            {},
            modelWhere,
            reqOptionsWhere,
            where
          );

          const countOptions = { where: fullWhere };
          if (
            isParanoidModel(effectiveModel) &&
            config.allowIncludeDeleted !== false
          ) {
            if (shouldIncludeDeleted(req)) {
              countOptions.paranoid = false;
            }
          }

          const count = await effectiveModel.count(countOptions);

          context.exists = count > 0;
          context.payload = { exists: context.exists };
          return context.payload;
        }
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
      try {
        await resolveErrorLogger(config.error)(error, {
          operation: OPERATION_TYPES.SINGLE,
          source: 'HEAD',
          req,
          res,
        });
      } catch (_loggingError) {
        // Never let a failing error handler mask the original error.
      }

      if (!res.headersSent) {
        res.status(500).end();
      }
    }
  });

  router.head(`/:${config.param_name}`, ...headHandlers);
  router.get(`/:${config.param_name}`, ...handlers);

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
