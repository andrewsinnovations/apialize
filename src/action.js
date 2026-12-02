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
  ERROR_CODES,
  sendContextError,
  sendErrorResponse,
  sendThrownError,
} = require('./errorResponses');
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
  idMapping: 'id',
  statusField: 'status',
  public: false,
  load: null,
  from: undefined,
  to: undefined,
  middleware: [],
  formatError: null,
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
  const merged = mergeModelAndUserOptions(model, options, 'action', context, instanceOptions);

  const config = Object.assign({}, ACTION_DEFAULTS, merged);

  config.method = String(config.method || 'post').toLowerCase();
  config.path = config.path ? ensureLeadingSlash(String(config.path)) : config.path;
  config.paramName = config.paramName || (config.path ? firstParamName(config.path) : null) || 'id';
  config.isResource = config.path ? firstParamName(config.path) !== null : false;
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
    throw new Error(`[action] method must be one of ${ALLOWED_METHODS.join(', ')}`);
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

  if (config.formatError && typeof config.formatError !== 'function') {
    throw new Error('[action] formatError must be a function');
  }

  if (config.serialize && typeof config.serialize !== 'function') {
    throw new Error('[action] serialize must be a function');
  }

  if (config.serializeRecord && typeof config.serializeRecord !== 'function') {
    throw new Error('[action] serializeRecord must be a function');
  }

  if (config.idMapping && typeof config.idMapping !== 'string') {
    throw new Error('[action] idMapping must be a string');
  }

  const hasTransition = Array.isArray(config.from) || config.to !== undefined;
  if (hasTransition && !config.isResource) {
    throw new Error('[action] from/to require a resource action (a path with a route param)');
  }

  if (hasTransition && typeof config.statusField !== 'string') {
    throw new Error('[action] statusField must be a string when from/to are used');
  }

  if (config.load && config.load.lock === true && config.transaction === false) {
    throw new Error('[action] load.lock requires a transaction (transaction: true)');
  }

  if (config.idMapping && config.idMapping !== 'id' && model) {
    const hasRawAttributes = model.rawAttributes && typeof model.rawAttributes === 'object';
    if (hasRawAttributes && !(config.idMapping in model.rawAttributes)) {
      const availableFields = Object.keys(model.rawAttributes).join(', ');
      throw new Error(
        `[action] idMapping field '${config.idMapping}' does not exist on model. Available fields: ${availableFields}`,
      );
    }
  }
}

/**
 * Builds the Sequelize `findOne` options for a resource action's scoped load,
 * composing the model-level where, the configured `load` scoping and anything
 * `pre` hooks applied via `applyWhere` / `applyInclude` (mirroring how
 * `single` composes `req.apialize.options`).
 * @param {Object} context - The operation context
 * @param {Object} config - The resolved config
 * @param {Object} effectiveModelOptions - Endpoint model options
 * @returns {Object} The findOne options
 */
function buildLoadOptions(context, config, effectiveModelOptions) {
  const req = context.req;
  const load = config.load || {};

  const paramValue = req.params[config.paramName];
  const modelWhere = (effectiveModelOptions && effectiveModelOptions.where) || {};
  const loadWhere = resolveLoadValue(load.where, context) || {};
  const reqOptionsWhere =
    (req.apialize && req.apialize.options && req.apialize.options.where) || {};

  const where = Object.assign({}, modelWhere, loadWhere, reqOptionsWhere, {
    [config.idMapping]: paramValue,
  });

  const findOptions = { where };

  const reqInclude = req.apialize && req.apialize.options && req.apialize.options.include;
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
      record: recordToPlain(context.record, config.idMapping),
    };
  }

  return { success: true };
}

/**
 * Rejects the request before the handler runs (a missing record or a failed
 * `from` guard). Like every error response it ends the operation: the
 * transaction is rolled back, the response is marked handled so `post` hooks
 * are skipped, and the error is sent (or handed to Express when `formatError`
 * returns an `Error`). Returns `undefined` so the engine commits nothing.
 * @param {Object} context - The operation context
 * @param {Object} info - `status`, `code` and `message` of the rejection
 * @returns {Promise<undefined>}
 */
async function rejectAction(context, info) {
  // Rolls back, marks the response handled and sends (or hands off) the error.
  await sendContextError(context, info);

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

  if (config.isResource) {
    const findOptions = buildLoadOptions(context, config, effectiveModelOptions);
    const record = await context.model.findOne(findOptions);

    if (!record) {
      return rejectAction(context, {
        status: 404,
        code: ERROR_CODES.NOT_FOUND,
        message: 'not found',
      });
    }

    context.record = record;

    if (Array.isArray(config.from)) {
      const current = readStatus(record, config.statusField);
      if (config.from.indexOf(current) === -1) {
        return rejectAction(context, {
          status: 409,
          code: ERROR_CODES.INVALID_STATE,
          message: `${config.entity} is ${current}; expected one of: ${config.from.join(', ')}`,
          value: current,
        });
      }
    }
  }

  const handlerResult = await config.handler(context);

  if (context._cancelled) {
    return context._cancelResponse;
  }
  if (res.headersSent || context._responseSent) {
    return undefined;
  }

  if (config.to !== undefined && context.record) {
    if (typeof context.record.set === 'function') {
      context.record.set(config.statusField, config.to);
    } else {
      context.record[config.statusField] = config.to;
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
 * @param {Object} req - The Express request
 * @param {Object} res - The Express response
 * @param {Function} next - Express `next`, for an `Error` from `formatError`
 * @param {*} payload - The engine payload
 * @param {Object} config - The resolved config (`formatError`, `error`)
 * @returns {Promise<void>}
 */
async function sendActionPayload(req, res, next, payload, config) {
  if (res.headersSent || !payload) {
    return;
  }

  if (payload._apializeForbidden === true) {
    const body = Object.assign({}, payload);
    delete body._apializeForbidden;
    await sendErrorResponse({
      res,
      req,
      next,
      context: payload._apializeContext,
      formatError: config.formatError,
      logger: resolveErrorLogger(config.error),
      operation: 'action',
      status: 403,
      code: ERROR_CODES.FORBIDDEN,
      message: 'Forbidden',
      body,
    });
    return;
  }

  const isCancelled = payload._apializeCancelled === true;

  let statusCode = 200;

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

  const context = resolveApializeContext(options, resolveInstanceConfig(instanceConfig, 'action'));
  const instanceModelOptions = resolveInstanceModelOptions(instanceConfig, 'action');
  const effectiveModelOptions = mergeModelAndUserModelOptions(
    model,
    modelOptions,
    'action',
    context,
    instanceModelOptions,
  );

  const router = express.Router({ mergeParams: true });

  const handlers = buildHandlers(config.middleware, async (req, res, next) => {
    try {
      const effectiveModel = applyEndpointConfiguration(model, effectiveModelOptions);

      const effectiveOptions = Object.assign({}, options, {
        pre: config.pre,
        post: config.post,
      });

      const executeWithContext = config.transaction ? withTransactionAndHooks : withHooksOnly;

      const payload = await executeWithContext(
        {
          model: effectiveModel,
          options: effectiveOptions,
          req,
          res,
          modelOptions: effectiveModelOptions,
          idMapping: config.idMapping,
          contextExtras: { operationType: 'action' },
          serialize: config.serialize,
          serializeRecord: config.serializeRecord,
          authorize: config.authorize,
          formatError: config.formatError,
          errorLogger: resolveErrorLogger(config.error),
          next,
        },
        async ctx => runAction(ctx, config, effectiveModelOptions),
      );

      await sendActionPayload(req, res, next, payload, config);
    } catch (error) {
      try {
        await resolveErrorLogger(config.error)(error, {
          operation: 'action',
          req,
          res,
        });
      } catch (_loggingError) {}

      await sendThrownError(
        {
          res,
          req,
          next,
          formatError: config.formatError,
          logger: resolveErrorLogger(config.error),
          operation: 'action',
        },
        error,
        { operation: 'action' },
      );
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
        idMapping: config.idMapping,
        paramName: config.paramName,
        from: config.from,
        to: config.to,
        statusField: config.statusField,
        isResource: config.isResource,
        transaction: config.transaction,
      },
    },
  };

  return router;
}

module.exports = action;
