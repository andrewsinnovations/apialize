const { validateAllowedFields } = require('../utils');
const {
  checkFieldAllowed,
  mapFieldsToInternal,
} = require('../fieldAliasUtils');

/**
 * Sends a standardized error response.
 *
 * @param {Object} context - Operation context with res
 * @param {number} statusCode - HTTP status code
 * @param {string} message - Error message
 */
function respondWithError(context, statusCode, message) {
  context.res.status(statusCode).json({ success: false, error: message });
}

/**
 * Validates that all fields in the request data are allowed by the
 * configured allowedFields/blockedFields lists, with alias support.
 *
 * @param {Object|Array} data - Request body (single object or array for bulk)
 * @param {Object} config - Must contain aliases, allowedFields, blockedFields
 * @param {Object} context - Operation context with res for error responses
 * @returns {boolean} true if all fields are valid, false if a 400 was sent
 */
function validateFields(data, config, context) {
  const items = Array.isArray(data) ? data : [data];

  for (const item of items) {
    if (config.aliases) {
      const fieldNames = Object.keys(item || {});
      for (const fieldName of fieldNames) {
        const fieldCheck = checkFieldAllowed(
          fieldName,
          config.allowedFields,
          config.blockedFields,
          config.aliases
        );
        if (!fieldCheck.allowed) {
          respondWithError(context, 400, fieldCheck.error);
          return false;
        }
      }
    } else {
      const fieldValidation = validateAllowedFields(
        item,
        config.allowedFields,
        config.blockedFields
      );
      if (!fieldValidation.valid) {
        respondWithError(context, 400, fieldValidation.error);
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
    ? req.body.map((item) => mapFieldsToInternal(item, aliases))
    : mapFieldsToInternal(req.body, aliases);

  if (req.apialize) {
    req.apialize.values = req.body;
  }

  return req.body;
}

module.exports = {
  respondWithError,
  validateFields,
  applyAliasMapping,
};
