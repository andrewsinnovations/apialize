const express = require('express');
const { createHelpers, getOp, whereKeys } = require('./contextHelpers');
const { ERROR_CODES, sendErrorResponse, sendContextError } = require('./errorResponses');
const { QUERY_PARAM_ALIASES, normalizeQuery, normalizeSearchBody } = require('./requestAliases');

function safeGetObject(source, fallback = {}) {
  if (source && typeof source === 'object') {
    return source;
  }
  return fallback;
}

/** @const {Set} The `api:*` query parameters apialize reads, never filters. */
const RESERVED_QUERY_KEYS = new Set([
  'api:page',
  'api:pageSize',
  'api:orderBy',
  'api:orderDir',
  'api:includeDeleted',
  'api:force',
  'api:countOnly',
  ...Object.keys(QUERY_PARAM_ALIASES),
]);

function isReservedQueryKey(key) {
  if (RESERVED_QUERY_KEYS.has(key)) {
    return true;
  }
  if (key.indexOf('.') !== -1) {
    return true;
  }
  if (key.indexOf(':') !== -1) {
    return true;
  }
  return false;
}

function toTruthyFlag(value) {
  if (value === true) {
    return true;
  }
  if (value === undefined || value === null || value === false) {
    return false;
  }
  const normalized = String(value).toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes';
}

function isParanoidModel(model) {
  return !!(model && model.options && model.options.paranoid === true);
}

function shouldIncludeDeleted(req) {
  if (!req) {
    return false;
  }
  const query = normalizeQuery(req.query);
  if (toTruthyFlag(query['api:includeDeleted'])) {
    return true;
  }
  const body = req.body || {};
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    if (toTruthyFlag(normalizeSearchBody(body).includeDeleted)) {
      return true;
    }
  }
  return false;
}

function shouldForceDestroy(req) {
  if (!req) {
    return false;
  }
  const query = req.query || {};
  if (toTruthyFlag(query['api:force'])) {
    return true;
  }
  const body = req.body || {};
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    if (toTruthyFlag(body.force)) {
      return true;
    }
  }
  return false;
}

/**
 * POST, PUT and PATCH carry their input in the body. Their query parameters
 * are never copied into the where clause, so a client cannot add conditions to
 * a write (or a member route or action using these methods).
 */
const BODY_METHODS = ['POST', 'PUT', 'PATCH'];

function isBodyMethod(req) {
  const method = req && typeof req.method === 'string' ? req.method.toUpperCase() : '';
  return BODY_METHODS.indexOf(method) !== -1;
}

/** Keys that would change an object's prototype rather than set a field. */
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Copies `source`'s own fields onto `target`, skipping `__proto__`,
 * `constructor` and `prototype`. `JSON.parse` turns a `"__proto__"` key into an
 * own property, and copying that with Object.assign would replace the target's
 * prototype instead of setting a field.
 * @param {Object} target - The object to copy onto (modified)
 * @param {Object} source - The object to copy from
 * @returns {Object} target
 */
function copyOwnFields(target, source) {
  Object.keys(source).forEach(key => {
    if (!UNSAFE_KEYS.has(key)) {
      target[key] = source[key];
    }
  });
  return target;
}

function apializeContext(req, res, next) {
  const existing = safeGetObject(req && req.apialize);
  const existingOptions = safeGetObject(existing.options);
  const existingValues = safeGetObject(existing.values);
  const existingWhere = safeGetObject(existingOptions.where);

  const mergedWhere = Object.assign({}, existingWhere);

  if (!req._apializeDisableQueryFilters && !isBodyMethod(req)) {
    const query = safeGetObject(req && req.query);
    for (const key in query) {
      if (!Object.prototype.hasOwnProperty.call(query, key)) {
        continue;
      }
      if (isReservedQueryKey(key)) {
        continue;
      }
      if (typeof mergedWhere[key] === 'undefined') {
        mergedWhere[key] = query[key];
        // Checked against the operation's allow/block lists before it runs.
        // Required here, not at the top: queryFilters depends on this module.
        require('./queryFilters').recordQueryFilterKey(req, key);
      }
    }
  }

  const options = {};
  for (const key in existingOptions) {
    if (Object.prototype.hasOwnProperty.call(existingOptions, key) && key !== 'where') {
      options[key] = existingOptions[key];
    }
  }
  options.where = mergedWhere;

  const values = Object.assign({}, existingValues);

  const body = safeGetObject(req && req.body);

  if (Array.isArray(body)) {
    req.apialize = req.apialize || {};
    req.apialize.values = body;
    req.apialize.options = options;
    for (const key in existing) {
      if (
        Object.prototype.hasOwnProperty.call(existing, key) &&
        key !== 'options' &&
        key !== 'values'
      ) {
        req.apialize[key] = existing[key];
      }
    }
    return next();
  }

  copyOwnFields(values, body);

  const apialize = {};
  for (const key in existing) {
    if (
      Object.prototype.hasOwnProperty.call(existing, key) &&
      key !== 'options' &&
      key !== 'values'
    ) {
      apialize[key] = existing[key];
    }
  }
  apialize.options = options;
  apialize.values = values;

  if (req && typeof req.body !== 'undefined') {
    apialize.body = req.body;
  }

  const helpers = createHelpers(req);
  Object.assign(apialize, helpers);

  req.apialize = apialize;
  next();
}

function ensureFn(obj, name) {
  if (!obj || typeof obj[name] !== 'function') {
    throw new Error(`Model is missing required method: ${name}()`);
  }
}

/**
 * Detects whether the first argument of an operation builder is a records
 * function rather than a Sequelize model. Sequelize models are classes — and
 * therefore functions too — so the two are told apart by the query surface a
 * model always exposes.
 * @param {*} source - The value passed where a model is expected
 * @returns {boolean} True when the value is a records function
 */
function isRecordProvider(source) {
  if (typeof source !== 'function') {
    return false;
  }
  if (typeof source.findAndCountAll === 'function') {
    return false;
  }
  if (typeof source.findAll === 'function') {
    return false;
  }
  if (typeof source.findOne === 'function') {
    return false;
  }
  if (source.rawAttributes) {
    return false;
  }
  return true;
}

function asyncHandler(fn) {
  return function wrapped(req, res, next) {
    try {
      const result = fn(req, res, next);
      if (result && typeof result.then === 'function') {
        result.catch(next);
      }
    } catch (error) {
      next(error);
    }
  };
}

/**
 * Sends the 404 for a missing record. With an operation context the response
 * goes through the configured `formatError`; with a bare response it does not.
 * @param {Object} resOrContext - Express response, or an operation context
 * @param {Object} [errorOptions] - `formatError`, `logger`, `req` for a bare response
 * @returns {Promise<void>}
 */
function defaultNotFound(resOrContext, errorOptions) {
  const info = { status: 404, code: ERROR_CODES.NOT_FOUND, message: 'Not Found' };
  if (resOrContext && resOrContext.res && !resOrContext.status) {
    return sendContextError(resOrContext, info);
  }
  return sendErrorResponse(Object.assign({ res: resOrContext }, errorOptions || {}, info));
}

module.exports = {
  express,
  apializeContext,
  ensureFn,
  isRecordProvider,
  asyncHandler,
  defaultNotFound,
};

function filterMiddlewareFns(middlewareArray) {
  const result = [];
  if (Array.isArray(middlewareArray)) {
    for (let i = 0; i < middlewareArray.length; i += 1) {
      if (typeof middlewareArray[i] === 'function') {
        result.push(middlewareArray[i]);
      }
    }
  }
  return result;
}

function buildHandlers(middleware, handler) {
  const middlewareFunctions = filterMiddlewareFns(middleware);
  const wrappedHandler = asyncHandler(handler);
  return [apializeContext].concat(middlewareFunctions).concat([wrappedHandler]);
}

function getOwnershipWhere(req) {
  if (req && req.apialize && req.apialize.options && req.apialize.options.where) {
    const where = req.apialize.options.where;
    if (where && typeof where === 'object') {
      return where;
    }
  }
  return {};
}

/**
 * Gets the includes for a query: those added to `req.apialize.options`, then
 * the endpoint's `modelOptions.include` (when given), then the model scope's.
 *
 * @param {Object} req - Express request object.
 * @param {Object} model - Sequelize model.
 * @param {Object} [modelOptions] - Endpoint model options.
 * @returns {Array} Combined include array from all sources.
 */
function getIncludesFromContext(req, model, modelOptions) {
  if (!req.apialize) {
    req.apialize = {};
  }
  if (!req.apialize.options) {
    req.apialize.options = {};
  }

  let includes = req.apialize.options.include || [];

  if (modelOptions && modelOptions.include) {
    const modelOptionsIncludes = Array.isArray(modelOptions.include)
      ? modelOptions.include
      : [modelOptions.include];

    if (Array.isArray(includes)) {
      includes = [...includes, ...modelOptionsIncludes];
    } else {
      includes = [...modelOptionsIncludes, includes];
    }
  }

  if (model && model._scope && model._scope.include) {
    const scopeIncludes = Array.isArray(model._scope.include)
      ? model._scope.include
      : [model._scope.include];

    if (Array.isArray(includes)) {
      includes = [...includes, ...scopeIncludes];
    } else {
      includes = [...scopeIncludes, includes];
    }
  }

  return includes;
}

/**
 * Logs why a request was rejected, in the development environment only.
 * @param {String} label - What rejected it, e.g. `'Search bad request'`
 * @param {*} reason - The problem
 * @param {Object} req - The Express request
 *
 * The request body is never logged: it can carry passwords and tokens.
 */
function logBadRequest(label, reason, req) {
  if (process.env.NODE_ENV !== 'development') {
    return;
  }
  console.warn(`[Apialize] ${label}: ${reason}. URL: ${req && req.originalUrl}`);
}

function getProvidedValues(req) {
  if (req && req.apialize) {
    if (req.apialize.values && typeof req.apialize.values === 'object') {
      return req.apialize.values;
    }
    if (typeof req.apialize.body !== 'undefined') {
      return req.apialize.body;
    }
  }
  if (req && req.body) {
    return req.body;
  }
  return {};
}

function tryGetValueFromInstance(instance, key) {
  if (instance && typeof instance.get === 'function') {
    return instance.get(key);
  }
  if (instance && typeof instance[key] !== 'undefined') {
    return instance[key];
  }
  if (instance && instance.dataValues && typeof instance.dataValues[key] !== 'undefined') {
    return instance.dataValues[key];
  }
  return undefined;
}

function getIdFromInstance(instance, idMapping) {
  const primaryKey = idMapping || 'id';
  return tryGetValueFromInstance(instance, primaryKey);
}

/**
 * True when `where` is an object with at least one condition (string or symbol
 * key: Sequelize operators such as Op.and are symbols).
 * @param {*} where - A where clause
 * @returns {boolean} Whether it has conditions
 */
function hasWhereConditions(where) {
  return Boolean(where) && typeof where === 'object' && whereKeys(where).length > 0;
}

/**
 * The endpoint's modelOptions with the request's options (req.apialize.options)
 * on top. Request options replace modelOptions, except `where`: the two are
 * ANDed, so neither a request condition on the same key nor applyWhere's Op.and
 * list replaces modelOptions.where. The request's conditions stay at the top
 * level, where later steps look for query filters by key, and modelOptions.where
 * is added to the top-level Op.and list.
 *
 * @param {Object} req - Express request
 * @param {Object} baseModelOptions - The endpoint's modelOptions
 * @param {Object} [model] - The model, for its Sequelize operators
 * @returns {Object} The merged options (a new object)
 */
function mergeReqOptionsIntoModelOptions(req, baseModelOptions, model) {
  const merged = Object.assign({}, baseModelOptions || {});
  if (req && req.apialize && req.apialize.options && typeof req.apialize.options === 'object') {
    const requestOptions = req.apialize.options;

    const baseWhere = merged.where;
    const requestWhere = requestOptions.where;

    for (const key in requestOptions) {
      if (Object.prototype.hasOwnProperty.call(requestOptions, key) && key !== 'where') {
        merged[key] = requestOptions[key];
      }
    }

    if (hasWhereConditions(baseWhere) && hasWhereConditions(requestWhere)) {
      const Op = getOp(model);
      const where = Object.assign({}, requestWhere);
      const existing = where[Op.and];
      let list = [];
      if (Array.isArray(existing)) {
        list = existing.slice();
      } else if (existing !== undefined) {
        list = [existing];
      }
      where[Op.and] = [baseWhere].concat(list);
      merged.where = where;
    } else if (hasWhereConditions(baseWhere)) {
      merged.where = baseWhere;
    } else if (requestWhere) {
      merged.where = requestWhere;
    }
  }
  return merged;
}

// Shared option extraction functions
function extractOption(options, optionName, defaultValue) {
  if (options && typeof options[optionName] !== 'undefined') {
    return options[optionName];
  }
  return defaultValue;
}

function extractBooleanOption(options, optionName, defaultValue) {
  if (options && Object.prototype.hasOwnProperty.call(options, optionName)) {
    return !!options[optionName];
  }
  return defaultValue;
}

function extractMiddleware(options) {
  if (options && Array.isArray(options.middleware)) {
    return options.middleware;
  }
  return [];
}

// Shared where clause building function
function buildWhereClause(ownershipWhere, idMapping, id) {
  const where = Object.assign({}, ownershipWhere);
  where[idMapping] = id;
  return where;
}

// Instance conversion utility
function convertInstanceToPlainObject(instance) {
  if (instance && typeof instance.get === 'function') {
    return instance.get({ plain: true });
  }
  return instance;
}

// Additional shared helpers moved from processors
function extractIdFromRequest(req) {
  if (req && req.params && typeof req.params.id !== 'undefined') {
    return req.params.id;
  }
  return undefined;
}

function extractRequestBody(req) {
  if (req && req.body) return req.body;
  return undefined;
}

async function handleValidationError(error, context) {
  const isValidationError = error && error.name === 'ValidationError';
  if (!isValidationError) return false;

  if (context && context.res && typeof context.res.status === 'function') {
    await sendContextError(context, {
      status: 400,
      code: error.apializeCode || ERROR_CODES.VALIDATION_FAILED,
      message: error.message,
      body: { success: false, error: error.message, details: error.details },
      field: error.apializeField,
      value: error.apializeValue,
      details: error.details,
    });
    return true;
  }

  return false;
}

function extractRawAttributes(model) {
  if (model && model.rawAttributes) return model.rawAttributes;
  if (model && model.prototype && model.prototype.rawAttributes)
    return model.prototype.rawAttributes;
  return {};
}

function extractAffectedCount(updateResult) {
  if (Array.isArray(updateResult)) return updateResult[0];
  return updateResult;
}

function validateAllowedFields(data, allowedFields, blockedFields) {
  if (!data || typeof data !== 'object') {
    return { valid: true };
  }

  const fields = Object.keys(data);

  if (Array.isArray(allowedFields)) {
    for (const field of fields) {
      if (!allowedFields.includes(field)) {
        return {
          valid: false,
          field,
          error: `Field '${sanitizeForError(field)}' is not allowed`,
        };
      }
    }
  }

  if (Array.isArray(blockedFields)) {
    for (const field of fields) {
      if (blockedFields.includes(field)) {
        return {
          valid: false,
          field,
          error: `Field '${sanitizeForError(field)}' is not allowed`,
        };
      }
    }
  }

  return { valid: true };
}

function sanitizeForError(value) {
  return String(value)
    .slice(0, 100)
    .replace(/[<>&"']/g, '');
}

module.exports.filterMiddlewareFns = filterMiddlewareFns;
module.exports.buildHandlers = buildHandlers;
module.exports.getOwnershipWhere = getOwnershipWhere;
module.exports.getIncludesFromContext = getIncludesFromContext;
module.exports.logBadRequest = logBadRequest;
module.exports.getProvidedValues = getProvidedValues;
module.exports.getIdFromInstance = getIdFromInstance;
module.exports.mergeReqOptionsIntoModelOptions = mergeReqOptionsIntoModelOptions;
module.exports.extractOption = extractOption;
module.exports.extractBooleanOption = extractBooleanOption;
module.exports.extractMiddleware = extractMiddleware;
module.exports.buildWhereClause = buildWhereClause;
module.exports.convertInstanceToPlainObject = convertInstanceToPlainObject;
module.exports.extractIdFromRequest = extractIdFromRequest;
module.exports.extractRequestBody = extractRequestBody;
module.exports.handleValidationError = handleValidationError;
module.exports.extractRawAttributes = extractRawAttributes;
module.exports.extractAffectedCount = extractAffectedCount;
module.exports.validateAllowedFields = validateAllowedFields;
module.exports.isParanoidModel = isParanoidModel;
module.exports.shouldIncludeDeleted = shouldIncludeDeleted;
module.exports.shouldForceDestroy = shouldForceDestroy;
module.exports.toTruthyFlag = toTruthyFlag;
module.exports.sanitizeForError = sanitizeForError;

// The HTTP verbs apialize sub-routes (actions, member routes) may bind.
const ROUTE_HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete'];

/**
 * Normalizes a sub-path to begin with a single leading slash, returning null
 * for an empty or non-string path (so callers can validate).
 * @param {string} path - The sub-path (with or without a leading slash)
 * @returns {string|null} The normalized path, or null when invalid
 */
function ensureLeadingSlash(path) {
  const isValidString = typeof path === 'string' && path.length > 0;
  if (!isValidString) {
    return null;
  }
  return path.charAt(0) === '/' ? path : '/' + path;
}

/**
 * Extracts the first Express route parameter name from a path
 * (e.g. `/:external_id/pay` → `external_id`), or null when the path has none.
 * @param {string} path - The route path
 * @returns {string|null} The first param name, or null
 */
function firstParamName(path) {
  const match = typeof path === 'string' ? path.match(/:([A-Za-z0-9_]+)/) : null;
  return match ? match[1] : null;
}

module.exports.ROUTE_HTTP_METHODS = ROUTE_HTTP_METHODS;
module.exports.ensureLeadingSlash = ensureLeadingSlash;
module.exports.firstParamName = firstParamName;
