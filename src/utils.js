const express = require('express');
const { createHelpers } = require('./contextHelpers');

function safeGetObject(source, fallback = {}) {
  if (source && typeof source === 'object') {
    return source;
  }
  return fallback;
}

function isReservedQueryKey(key) {
  if (key === 'api:page') {
    return true;
  }
  if (key === 'api:page_size') {
    return true;
  }
  if (key === 'api:order_by') {
    return true;
  }
  if (key === 'api:order_dir') {
    return true;
  }
  if (key === 'api:include_deleted') {
    return true;
  }
  if (key === 'api:force') {
    return true;
  }
  if (key === 'api:count_only') {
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
  const query = req.query || {};
  if (toTruthyFlag(query['api:include_deleted'])) {
    return true;
  }
  const body = req.body || {};
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    if (toTruthyFlag(body.include_deleted)) {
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

function apializeContext(req, res, next) {
  const existing = safeGetObject(req && req.apialize);
  const existingOptions = safeGetObject(existing.options);
  const existingValues = safeGetObject(existing.values);
  const existingWhere = safeGetObject(existingOptions.where);

  const mergedWhere = Object.assign({}, existingWhere);

  if (!req._apializeDisableQueryFilters) {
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
      }
    }
  }

  const options = {};
  for (const key in existingOptions) {
    if (
      Object.prototype.hasOwnProperty.call(existingOptions, key) &&
      key !== 'where'
    ) {
      options[key] = existingOptions[key];
    }
  }
  options.where = mergedWhere;

  const values = Object.assign({}, existingValues);

  const body = safeGetObject(req && req.body);
  // If body is an array, keep it as an array (for bulk create)
  if (Array.isArray(body)) {
    // Store the array directly as values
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

  Object.assign(values, body);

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

function defaultNotFound(res) {
  res.status(404).json({ success: false, error: 'Not Found' });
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
  if (
    req &&
    req.apialize &&
    req.apialize.options &&
    req.apialize.options.where
  ) {
    const where = req.apialize.options.where;
    if (where && typeof where === 'object') {
      return where;
    }
  }
  return {};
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
  if (
    instance &&
    instance.dataValues &&
    typeof instance.dataValues[key] !== 'undefined'
  ) {
    return instance.dataValues[key];
  }
  return undefined;
}

function getIdFromInstance(instance, idMapping) {
  const primaryKey = idMapping || 'id';
  return tryGetValueFromInstance(instance, primaryKey);
}

function mergeReqOptionsIntoModelOptions(req, baseModelOptions) {
  const merged = Object.assign({}, baseModelOptions || {});
  if (
    req &&
    req.apialize &&
    req.apialize.options &&
    typeof req.apialize.options === 'object'
  ) {
    const requestOptions = req.apialize.options;

    // Handle where clause specially to avoid overwriting
    const baseWhere = merged.where;
    const requestWhere = requestOptions.where;

    // Copy all properties except where
    for (const key in requestOptions) {
      if (
        Object.prototype.hasOwnProperty.call(requestOptions, key) &&
        key !== 'where'
      ) {
        merged[key] = requestOptions[key];
      }
    }

    // Merge where clauses
    if (
      baseWhere &&
      typeof baseWhere === 'object' &&
      Object.keys(baseWhere).length > 0
    ) {
      if (
        requestWhere &&
        typeof requestWhere === 'object' &&
        Object.keys(requestWhere).length > 0
      ) {
        // Both have where clauses - merge them
        merged.where = Object.assign({}, baseWhere, requestWhere);
      } else {
        // Only base has where clause - keep it
        merged.where = baseWhere;
      }
    } else if (requestWhere) {
      // Only request has where clause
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

function handleValidationError(error, resOrContext) {
  const isValidationError = error && error.name === 'ValidationError';
  if (!isValidationError) return false;

  const res =
    resOrContext && resOrContext.res ? resOrContext.res : resOrContext;
  if (res && typeof res.status === 'function') {
    res
      .status(400)
      .json({ success: false, error: error.message, details: error.details });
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

  // Check allowed fields list
  if (Array.isArray(allowedFields)) {
    for (const field of fields) {
      if (!allowedFields.includes(field)) {
        return {
          valid: false,
          error: `Field '${sanitizeForError(field)}' is not allowed`,
        };
      }
    }
  }

  // Check blocked fields list (takes precedence)
  if (Array.isArray(blockedFields)) {
    for (const field of fields) {
      if (blockedFields.includes(field)) {
        return {
          valid: false,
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
module.exports.getProvidedValues = getProvidedValues;
module.exports.getIdFromInstance = getIdFromInstance;
module.exports.mergeReqOptionsIntoModelOptions =
  mergeReqOptionsIntoModelOptions;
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
  const match =
    typeof path === 'string' ? path.match(/:([A-Za-z0-9_]+)/) : null;
  return match ? match[1] : null;
}

module.exports.ROUTE_HTTP_METHODS = ROUTE_HTTP_METHODS;
module.exports.ensureLeadingSlash = ensureLeadingSlash;
module.exports.firstParamName = firstParamName;
