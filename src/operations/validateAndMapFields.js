const { getProvidedValues, validateAllowedFields } = require('../utils');
const {
  checkFieldAllowed,
  mapFieldsToInternal,
  resolveAliasToExternal,
} = require('../fieldAliasUtils');
const { reverseMapForeignKeys, reverseMapForeignKeysInBulk } = require('../operationUtils');
const { ERROR_CODES, sendContextError } = require('../errorResponses');

/**
 * Sends a standardized error response through the configured `formatError`.
 *
 * @param {Object} context - Operation context with res
 * @param {number} statusCode - HTTP status code
 * @param {string} message - Error message
 * @param {string} code - One of `ERROR_CODES`
 * @param {Object} [extra] - `field`, `value` for `formatError`
 * @returns {Promise<void>}
 */
function respondWithError(context, statusCode, message, code, extra) {
  return sendContextError(
    context,
    Object.assign({ status: statusCode, code: code || ERROR_CODES.BAD_REQUEST, message }, extra),
  );
}

/**
 * Validates that all fields in the request data are allowed by the
 * configured allowedFields/blockedFields lists, with alias support.
 *
 * @param {Object|Array} data - Request body (single object or array for bulk)
 * @param {Object} config - Must contain aliases, allowedFields, blockedFields
 * @param {Object} context - Operation context with res for error responses
 * @returns {Promise<boolean>} true if all fields are valid, false if a 400 was sent
 */
async function validateFields(data, config, context) {
  const items = Array.isArray(data) ? data : [data];

  for (const item of items) {
    if (config.aliases) {
      for (const fieldName of Object.keys(item || {})) {
        const fieldCheck = checkFieldAllowed(
          fieldName,
          config.allowedFields,
          config.blockedFields,
          config.aliases,
        );
        if (!fieldCheck.allowed) {
          await respondWithError(context, 400, fieldCheck.error, ERROR_CODES.FIELD_NOT_ALLOWED, {
            field: fieldName,
          });
          return false;
        }
      }
    } else {
      const fieldValidation = validateAllowedFields(
        item,
        config.allowedFields,
        config.blockedFields,
      );
      if (!fieldValidation.valid) {
        await respondWithError(context, 400, fieldValidation.error, ERROR_CODES.FIELD_NOT_ALLOWED, {
          field: fieldValidation.field,
        });
        return false;
      }
    }
  }

  return true;
}

/**
 * Maps external field names to internal database column names using aliases.
 * Updates req.body and req.apialize.values in place.
 *
 * @param {Object} req - Express request object
 * @param {Object} aliases - Alias configuration map
 * @returns {Object|Array} The mapped body (also set on req.body)
 */
function applyAliasMapping(req, aliases) {
  if (!aliases || !req.body) return req.body;

  req.body = Array.isArray(req.body)
    ? req.body.map(item => mapFieldsToInternal(item, aliases))
    : mapFieldsToInternal(req.body, aliases);

  if (req.apialize) {
    req.apialize.values = req.body;
  }

  return req.body;
}

/**
 * Returns the configured `relationNotFound` message for a failed foreign key
 * lookup. The entry may be keyed by the internal column or by the external
 * (aliased) field name the client sent; the internal column is checked first.
 * An entry is either a string or a function `(value, field, req, context)` returning
 * one (it may be async). A function that returns anything but a non-empty
 * string falls back to the default message.
 *
 * @param {Error} error - Error thrown by the foreign key reverse mapping
 * @param {Object} config - Operation config with relationNotFound and aliases
 * @param {Object} req - Express request object
 * @param {Object} context - Operation context, as hooks receive it
 * @returns {Promise<string|null>} The configured message, or null when none applies
 */
async function resolveRelationNotFoundMessage(error, config, req, context) {
  const messages = config.relationNotFound;
  if (!error || error.apializeCode !== ERROR_CODES.RELATION_NOT_FOUND || !messages) {
    return null;
  }

  const hasOwn = key => Object.prototype.hasOwnProperty.call(messages, key);

  let fieldName = null;
  if (hasOwn(error.apializeField)) {
    fieldName = error.apializeField;
  } else {
    const externalName = resolveAliasToExternal(error.apializeField, config.aliases);
    if (hasOwn(externalName)) {
      fieldName = externalName;
    }
  }

  if (fieldName === null) {
    return null;
  }

  const entry = messages[fieldName];
  const message =
    typeof entry === 'function' ? await entry(error.apializeValue, fieldName, req, context) : entry;

  return typeof message === 'string' && message.length > 0 ? message : null;
}

/**
 * Shared pre-processing for all write operations (create, update, patch).
 * Validates allowed/blocked fields, applies alias mapping, and reverse-maps
 * foreign key fields from external IDs to internal IDs.
 *
 * @param {Object} req - Express request object
 * @param {Object} context - Operation context with model, transaction, res
 * @param {Object} config - Operation config with aliases, relationIdMapping,
 *                          allowedFields, blockedFields
 * @param {Object|Array} data - Request body to validate (before alias mapping)
 * @returns {Promise<boolean>} true if pre-processing succeeded, false if an
 *                             error response was sent
 */
async function prepareWriteRequest(req, context, config, data) {
  if (!(await validateFields(data, config, context))) {
    return false;
  }

  applyAliasMapping(req, config.aliases);

  try {
    if (Array.isArray(req.body)) {
      await reverseMapForeignKeysInBulk(
        req.body,
        context.model,
        config.relationIdMapping,
        context.transaction,
      );
    } else {
      const provided = getProvidedValues(req);
      await reverseMapForeignKeys(
        provided,
        context.model,
        config.relationIdMapping,
        context.transaction,
      );
    }
  } catch (error) {
    const message =
      (await resolveRelationNotFoundMessage(error, config, req, context)) ||
      error.message ||
      'Invalid foreign key reference';
    const isRelationError = error && error.apializeCode === ERROR_CODES.RELATION_NOT_FOUND;
    await respondWithError(
      context,
      400,
      message,
      isRelationError ? ERROR_CODES.RELATION_NOT_FOUND : ERROR_CODES.BAD_REQUEST,
      isRelationError ? { field: error.apializeField, value: error.apializeValue } : undefined,
    );
    return false;
  }

  return true;
}

module.exports = {
  respondWithError,
  resolveRelationNotFoundMessage,
  validateFields,
  applyAliasMapping,
  prepareWriteRequest,
};
