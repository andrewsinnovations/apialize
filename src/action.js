const {
  express,
  ensureFn,
  buildHandlers,
  ensureLeadingSlash,
  firstParamName,
  ROUTE_HTTP_METHODS,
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
  normalizeId,
} = require('./operationUtils');

const ALLOWED_METHODS = ROUTE_HTTP_METHODS;
const WRITE_METHODS = ['post', 'put', 'patch', 'delete'];

const ACTION_DEFAULTS = {
  method: 'post',
  id_mapping: 'id',
  status_field: 'status',
  public: false,
  load: null,
  from: undefined,
  to: undefined,
  middleware: [],
  pre: null,
  post: null,
};

/**
 * Resolves a value that may be supplied directly or as a `(ctx) => value`
 * function. Used for `load.where` / `load.include` / `load.attributes`.
 * @param {*} value - A value or a resolver function
 * @param {Object} context - The operation context
 * @returns {*} The resolved value
 */
function resolveLoadValue(value, context) {
  if (typeof value === 'function') {
    return value(context);
  }
  return value;
}

/**
 * Reads the status field off a loaded record, preferring the Sequelize
 * getter when present.
 * @param {Object} record - The loaded instance
 * @param {String} statusField - The status column name
 * @returns {*} The current status value
 */
function readStatus(record, statusField) {
  if (record && typeof record.get === 'function') {
    return record.get(statusField);
  }
  return record ? record[statusField] : undefined;
}

/**
 * Converts a loaded Sequelize instance into a plain, id-normalized object
 * for the default response envelope.
 * @param {Object} record - The loaded instance
 * @param {String} idMapping - The configured id mapping
 * @returns {Object} A plain, normalized record
 */
function recordToPlain(record, idMapping) {
  let plain = record;
  if (record && typeof record.get === 'function') {
    plain = record.get({ plain: true });
  } else if (record && typeof record === 'object') {
    plain = Object.assign({}, record);
  }
  return normalizeId(plain, idMapping);
}

/**
 * Builds the merged action configuration from built-in defaults, instance
 * defaults, model apialize config and call-site options. The precedence chain
 * matches every other operation:
 *
 *   built-in defaults < instance defaults < model apialize config < options
 *
 * @param {Object} model - The Sequelize model
 * @param {Object} options - Call-site options
 * @param {Object} instanceConfig - Instance-level defaults
 * @returns {Object} The resolved config
 */
function buildActionConfig(model, options, instanceConfig) {
  const instanceOptions = resolveInstanceConfig(instanceConfig, 'action');
  const context = resolveApializeContext(options, instanceOptions);
  const merged = mergeModelAndUserOptions(
    model,
    options,
    'action',
    context,
    instanceOptions
  );

  const config = Object.assign({}, ACTION_DEFAULTS, merged);

  config.method = String(config.method || 'post').toLowerCase();
  config.path = config.path
    ? ensureLeadingSlash(String(config.path))
    : config.path;
  config.param_name =
    config.param_name ||
    (config.path ? firstParamName(config.path) : null) ||
    'id';
  config.is_resource = config.path
    ? firstParamName(config.path) !== null
    : false;
  config.load = config.load || {};

  const isWriteMethod = WRITE_METHODS.indexOf(config.method) !== -1;
  if (typeof config.transaction !== 'boolean') {
    config.transaction = isWriteMethod;
  }

  config.entity = (model && model.name) || 'record';

  return config;
}

/**
 * Validates the resolved action configuration, failing fast with clear,
 * `[action]`-prefixed errors at construction time.
 * @param {Object} config - The resolved config
 * @param {Object} model - The Sequelize model
 */
function validateActionConfig(config, model) {
  if (typeof config.path !== 'string' || config.path.trim() === '') {
    throw new Error('[action] requires a non-empty path string');
  }

  if (typeof config.handler !== 'function') {
    throw new Error('[action] requires a handler function');
  }

  if (ALLOWED_METHODS.indexOf(config.method) === -1) {
    throw new Error(
      `[action] method must be one of ${ALLOWED_METHODS.join(', ')}`
    );
  }

  const hasGate = typeof config.authorize === 'function';
  if (!hasGate && config.public !== true) {
    throw new Error('[action] requires an authorize gate or public: true');
  }

  if (config.authorize && typeof config.authorize !== 'function') {
    throw new Error('[action] authorize must be a function');
  }

  if (config.middleware && !Array.isArray(config.middleware)) {
    throw new Error('[action] middleware must be an array');
  }

  if (config.error && typeof config.error !== 'function') {
    throw new Error('[action] error must be a function');
  }

  if (config.serialize && typeof config.serialize !== 'function') {
    throw new Error('[action] serialize must be a function');
  }

  if (
    config.serialize_record &&
    typeof config.serialize_record !== 'function'
  ) {
    throw new Error('[action] serialize_record must be a function');
  }

  if (config.id_mapping && typeof config.id_mapping !== 'string') {
    throw new Error('[action] id_mapping must be a string');
  }

  const hasTransition = Array.isArray(config.from) || config.to !== undefined;
  if (hasTransition && !config.is_resource) {
    throw new Error(
      '[action] from/to require a resource action (a path with a route param)'
    );
  }

  if (hasTransition && typeof config.status_field !== 'string') {
    throw new Error(
      '[action] status_field must be a string when from/to are used'
    );
  }

  if (
    config.load &&
    config.load.lock === true &&
    config.transaction === false
  ) {
    throw new Error(
      '[action] load.lock requires a transaction (transaction: true)'
    );
  }

  // Reuse the id_mapping existence check used by the CRUD operations.
  if (config.id_mapping && config.id_mapping !== 'id' && model) {
    const hasRawAttributes =
      model.rawAttributes && typeof model.rawAttributes === 'object';
    if (hasRawAttributes && !(config.id_mapping in model.rawAttributes)) {
      const availableFields = Object.keys(model.rawAttributes).join(', ');
      throw new Error(
        `[action] id_mapping field '${config.id_mapping}' does not exist on model. Available fields: ${availableFields}`
      );
    }
  }
}

/**
 * Builds the Sequelize `findOne` options for a resource action's scoped load,
 * composing the model-level where, the configured `load` scoping and anything
 * `pre` hooks applied via `apply_where` / `apply_include` (mirroring how
 * `single` composes `req.apialize.options`).
 * @param {Object} context - The operation context
 * @param {Object} config - The resolved config
 * @param {Object} effectiveModelOptions - Endpoint model options
 * @returns {Object} The findOne options
 */
function buildLoadOptions(context, config, effectiveModelOptions) {
  const req = context.req;
  const load = config.load || {};

  const paramValue = req.params[config.param_name];
  const modelWhere =
    (effectiveModelOptions && effectiveModelOptions.where) || {};
  const loadWhere = resolveLoadValue(load.where, context) || {};
  const reqOptionsWhere =
    (req.apialize && req.apialize.options && req.apialize.options.where) || {};

  const where = Object.assign({}, modelWhere, loadWhere, reqOptionsWhere, {
    [config.id_mapping]: paramValue,
  });

  const findOptions = { where };

  // A `pre` hook include (via apply_include) replaces the configured include,
  // matching how config includes are replaced elsewhere.
  const reqInclude =
    req.apialize && req.apialize.options && req.apialize.options.include;
  const loadInclude = resolveLoadValue(load.include, context);
  const include = reqInclude || loadInclude;
  if (include) {
    findOptions.include = include;
  }

  const attributes = resolveLoadValue(load.attributes, context);
  if (attributes) {
    findOptions.attributes = attributes;
  }

  if (context.transaction) {
    findOptions.transaction = context.transaction;
    if (load.lock === true) {
      findOptions.lock = true;
    }
  }

  return findOptions;
}

/**
 * Builds the default success envelope when the handler returns nothing.
 * @param {Object} context - The operation context
 * @param {*} handlerResult - The handler's return value
 * @param {Object} config - The resolved config
 * @returns {*} The response body
 */
function buildSuccessPayload(context, handlerResult, config) {
  const handlerReturnedValue = typeof handlerResult !== 'undefined';
  if (handlerReturnedValue) {
    return handlerResult;
  }

  if (context.record) {
    return {
      success: true,
      record: recordToPlain(context.record, config.id_mapping),
    };
  }

  return { success: true };
}

/**
 * Rejects the request before the handler runs (a missing record or a failed
 * `from` guard). Rolls back the transaction, marks the response handled — so
 * `post` hooks are skipped, mirroring the CRUD not-found path — and sends the
 * status directly. Returns `undefined` so the engine commits nothing.
 * @param {Object} context - The operation context
 * @param {Number} statusCode - The HTTP status to send
 * @param {Object} payload - The response body
 * @returns {Promise<undefined>}
 */
async function rejectAction(context, statusCode, payload) {
  const transaction = context.transaction;
  if (transaction && typeof transaction.rollback === 'function') {
    try {
      await transaction.rollback();
    } catch (_error) {
      // Intentionally ignore rollback errors during rejection.
    }
  }

  // Mark the context the same way the engine's not-found path does, so the
  // surrounding lifecycle skips post hooks and the commit.
  context._rolledBack = true;
  context._responseSent = true;

  if (!context.res.headersSent) {
    context.res.status(statusCode).json(payload);
  }

  return undefined;
}

/**
 * The `run(context)` executed inside the engine lifecycle: performs the scoped
 * record load, the `from` transition guard, the handler call and the `to`
 * write. Authorize, transaction, hooks, serialization and the error funnel are
 * all provided by the surrounding engine.
 * @param {Object} context - The operation context
 * @param {Object} config - The resolved config
 * @param {Object} effectiveModelOptions - Endpoint model options
 * @returns {Promise<*>} The response body (or a cancel response)
 */
async function runAction(context, config, effectiveModelOptions) {
  const res = context.res;

  if (config.is_resource) {
    const findOptions = buildLoadOptions(
      context,
      config,
      effectiveModelOptions
    );
    const record = await context.model.findOne(findOptions);

    if (!record) {
      return rejectAction(context, 404, {
        success: false,
        error: 'not found',
      });
    }

    context.record = record;

    if (Array.isArray(config.from)) {
      const current = readStatus(record, config.status_field);
      if (config.from.indexOf(current) === -1) {
        return rejectAction(context, 409, {
          success: false,
          error: `${config.entity} is ${current}; expected one of: ${config.from.join(', ')}`,
        });
      }
    }
  }

  const handlerResult = await config.handler(context);

  // Handler cancelled or sent its own response — let the engine finish.
  if (context._cancelled) {
    return context._cancelResponse;
  }
  if (res.headersSent || context._responseSent) {
    return undefined;
  }

  // The builder owns the status field: stamp `to` then persist, which also
  // saves any other fields the handler set on the record in the same write.
  if (config.to !== undefined && context.record) {
    if (typeof context.record.set === 'function') {
      context.record.set(config.status_field, config.to);
    } else {
      context.record[config.status_field] = config.to;
    }
    const saveOptions = {};
    if (context.transaction) {
      saveOptions.transaction = context.transaction;
    }
    await context.record.save(saveOptions);
  }

  const payload = buildSuccessPayload(context, handlerResult, config);
  context.payload = payload;
  return payload;
}

/**
 * Maps the engine's returned payload to an HTTP status and sends it. Mirrors
 * `createOperationHandler`, except the success default is 200 (not 201).
 * @param {Object} res - The Express response
 * @param {*} payload - The engine payload
 */
function sendActionPayload(res, payload) {
  if (res.headersSent || !payload) {
    return;
  }

  const isCancelled = payload._apializeCancelled === true;
  const isForbidden = payload._apializeForbidden === true;

  let statusCode = 200;

  if (isForbidden) {
    delete payload._apializeForbidden;
    statusCode = 403;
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

/**
 * Creates an Express router exposing a single custom action route that runs
 * through the same request lifecycle as the CRUD operations: the authorize
 * gate, an optional scoped record load, a managed transaction, pre/post hooks,
 * the error funnel and response serialization.
 *
 * @param {Object} model - The Sequelize model the action operates on
 * @param {Object} [options={}] - Action options (method, path, handler, ...)
 * @param {Object} [modelOptions={}] - Endpoint model options (scopes/schema)
 * @param {Object} [instanceConfig={}] - Instance-level defaults
 * @returns {import('express').Router} The configured router
 */
function action(model, options = {}, modelOptions = {}, instanceConfig = {}) {
  ensureFn(model, 'findOne');

  const config = buildActionConfig(model, options, instanceConfig);
  validateActionConfig(config, model);

  const context = resolveApializeContext(
    options,
    resolveInstanceConfig(instanceConfig, 'action')
  );
  const instanceModelOptions = resolveInstanceModelOptions(
    instanceConfig,
    'action'
  );
  const effectiveModelOptions = mergeModelAndUserModelOptions(
    model,
    modelOptions,
    'action',
    context,
    instanceModelOptions
  );

  const router = express.Router({ mergeParams: true });

  const handlers = buildHandlers(config.middleware, async (req, res) => {
    try {
      const effectiveModel = applyEndpointConfiguration(
        model,
        effectiveModelOptions
      );

      const effectiveOptions = Object.assign({}, options, {
        pre: config.pre,
        post: config.post,
      });

      const executeWithContext = config.transaction
        ? withTransactionAndHooks
        : withHooksOnly;

      const payload = await executeWithContext(
        {
          model: effectiveModel,
          options: effectiveOptions,
          req,
          res,
          modelOptions: effectiveModelOptions,
          idMapping: config.id_mapping,
          contextExtras: { operationType: 'action' },
          serialize: config.serialize,
          serializeRecord: config.serialize_record,
          authorize: config.authorize,
        },
        async (ctx) => runAction(ctx, config, effectiveModelOptions)
      );

      sendActionPayload(res, payload);
    } catch (error) {
      try {
        await resolveErrorLogger(config.error)(error, {
          operation: 'action',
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
          operation: 'action',
        });
      }
    }
  });

  router[config.method](config.path, ...handlers);

  router.apialize = {
    _descriptor: {
      model,
      operationType: 'action',
      config: {
        method: config.method,
        path: config.path,
        id_mapping: config.id_mapping,
        param_name: config.param_name,
        from: config.from,
        to: config.to,
        status_field: config.status_field,
        is_resource: config.is_resource,
        transaction: config.transaction,
      },
    },
  };

  return router;
}

module.exports = action;
