const {
  getProvidedValues,
  getIdFromInstance,
  mergeReqOptionsIntoModelOptions,
  ensureFn,
  extractRequestBody,
  handleValidationError,
} = require('../utils');
const { validateData } = require('../validationMiddleware');
const { optionsWithTransaction } = require('../operationUtils');
const { respondWithError, prepareWriteRequest } = require('./validateAndMapFields');
const { ERROR_CODES } = require('../errorResponses');
const { checkBulkCreateLimit } = require('../filterLimits');

/**
 * Validates that bulk create is allowed when an array is provided.
 * @param {Array|Object} rawBody - The request body
 * @param {boolean} allowBulkCreate - Whether bulk creation is enabled
 * @param {Object} context - The operation context
 * @returns {Promise<boolean>} True if request is valid
 */
async function validateBulkCreateRequest(rawBody, allowBulkCreate, context) {
  const isArrayRequest = Array.isArray(rawBody);
  const bulkCreateNotAllowed = !allowBulkCreate;

  if (isArrayRequest && bulkCreateNotAllowed) {
    await respondWithError(
      context,
      400,
      'Cannot insert multiple records.',
      ERROR_CODES.BULK_NOT_ALLOWED,
    );
    return false;
  }

  return true;
}

/**
 * Extracts IDs from created instances using the configured ID mapping.
 * @param {Array} createdArray - Array of created model instances
 * @param {string} idMapping - The property name to extract as ID
 * @returns {Array} Array of extracted ID values
 */
function extractIdsFromInstances(createdArray, idMapping) {
  const ids = [];
  const effectiveIdMapping = idMapping || 'id';

  for (let i = 0; i < createdArray.length; i++) {
    const instance = createdArray[i];
    const idValue = getIdFromInstance(instance, effectiveIdMapping);
    ids.push(idValue);
  }

  return ids;
}

/**
 * Builds options for bulk create operation with sensible defaults.
 * @param {Object} createOptions - Base create options
 * @returns {Object} Bulk create options
 */
function createBulkOptions(createOptions) {
  const bulkOptions = Object.assign({}, createOptions);
  bulkOptions.returning = true;
  if (typeof bulkOptions.validate === 'undefined') {
    bulkOptions.validate = true;
  }
  bulkOptions.individualHooks = true;

  return bulkOptions;
}

/**
 * Handles bulk creation of multiple records.
 * @param {Object} model - Sequelize model
 * @param {Array} rawBody - Array of records to create
 * @param {Object} createOptions - Create options
 * @param {Object} context - Operation context
 * @param {string} idMapping - ID field mapping
 * @returns {Promise<Object>} Payload with success status and IDs
 */
function handleBulkCreate(model, rawBody, createOptions, context, idMapping) {
  ensureFn(model, 'bulkCreate');

  const bulkOptions = createBulkOptions(createOptions);

  return model.bulkCreate(rawBody, bulkOptions).then(createdArray => {
    context.created = createdArray;
    const ids = extractIdsFromInstances(createdArray, idMapping);
    context.payload = { success: true, ids: ids };
    return context.payload;
  });
}

/**
 * Handles single record creation.
 * @param {Object} model - Sequelize model
 * @param {Object} req - Express request object
 * @param {Object} createOptions - Create options
 * @param {Object} context - Operation context
 * @param {string} idMapping - ID field mapping
 * @returns {Promise<Object>} Payload with success status and ID
 */
function handleSingleCreate(model, req, createOptions, context, idMapping) {
  const values = getProvidedValues(req);

  return model.create(values, createOptions).then(created => {
    context.created = created;
    const idValue = getIdFromInstance(created, idMapping);
    context.payload = { success: true, id: idValue };
    return context.payload;
  });
}

/**
 * Determines what data should be validated based on operation type.
 * Prefers processed values from middleware when available for single creates.
 * @param {Array|Object} rawBody - The request body
 * @param {Object} req - Express request object
 * @returns {Array|Object} Data to validate
 */
function getDataToValidate(rawBody, req) {
  const isBulkOperation = Array.isArray(rawBody);
  if (isBulkOperation) {
    return rawBody;
  }
  const processedValues = getProvidedValues(req);
  const hasProcessedValues =
    processedValues !== undefined &&
    processedValues !== null &&
    Object.keys(processedValues || {}).length > 0;
  if (hasProcessedValues) {
    return processedValues;
  }

  return rawBody;
}

/**
 * Performs validation on data before creation.
 * @param {Object} model - Sequelize model
 * @param {Array|Object} rawBody - Data to validate
 * @param {Object} req - Express request object
 * @param {Object} context - Operation context
 * @returns {Promise<Object>} Validation result with isValid flag
 */
async function performCreateValidation(model, rawBody, req, context) {
  try {
    const dataToValidate = getDataToValidate(rawBody, req);
    await validateData(model, dataToValidate, { isPartial: false });
    return { isValid: true };
  } catch (error) {
    const wasHandled = await handleValidationError(error, context);
    if (!wasHandled) {
      throw error;
    }
    return { isValid: false };
  }
}

/**
 * Executes the appropriate create operation based on request type.
 * @param {Object} model - Sequelize model
 * @param {Object} req - Express request object
 * @param {Array|Object} rawBody - Data to create
 * @param {Object} createOptions - Create options
 * @param {Object} context - Operation context
 * @param {string} idMapping - ID field mapping
 * @returns {Promise<Object>} Operation result payload
 */
async function executeCreateOperation(model, req, rawBody, createOptions, context, idMapping) {
  const isBulkOperation = Array.isArray(rawBody);

  if (isBulkOperation) {
    return await handleBulkCreate(model, rawBody, createOptions, context, idMapping);
  }

  return await handleSingleCreate(model, req, createOptions, context, idMapping);
}

/**
 * Processes a create request, handling both single and bulk creation.
 * @param {Object} context - Operation context
 * @param {Object} config - Configuration for the create operation
 * @param {Object} req - Express request object
 * @param {Object} _res - Express response object (unused)
 * @returns {Promise<Object|undefined>} Operation result payload or undefined if error occurred
 */
async function processCreateRequest(context, config, req, _res) {
  const rawBody = extractRequestBody(req);

  const isValidRequest = await validateBulkCreateRequest(rawBody, config.allowBulkCreate, context);
  if (!isValidRequest) {
    return;
  }

  const bulkLimitError = checkBulkCreateLimit(rawBody, config);
  if (bulkLimitError) {
    await respondWithError(context, 400, bulkLimitError, ERROR_CODES.BULK_TOO_LARGE);
    return;
  }

  if (Array.isArray(rawBody)) {
    for (const item of rawBody) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        await respondWithError(
          context,
          400,
          'Each item in bulk create must be an object',
          ERROR_CODES.INVALID_BODY,
        );
        return;
      }
    }
  } else if (rawBody != null && (typeof rawBody !== 'object' || Array.isArray(rawBody))) {
    await respondWithError(
      context,
      400,
      'Request body must be an object',
      ERROR_CODES.INVALID_BODY,
    );
    return;
  }

  const prepared = await prepareWriteRequest(req, context, config, rawBody);
  if (!prepared) {
    return;
  }

  let mappedBody = req.body || rawBody;

  if (config.validate) {
    const validationResult = await performCreateValidation(context.model, mappedBody, req, context);
    if (!validationResult.isValid) {
      return;
    }
  }

  const mergedCreateOptions = mergeReqOptionsIntoModelOptions(req, context.modelOptions);

  if (typeof config.validate !== 'undefined') {
    mergedCreateOptions.validate = config.validate;
  }

  const createOptions = optionsWithTransaction(mergedCreateOptions, context.transaction);

  return await executeCreateOperation(
    context.model,
    req,
    mappedBody,
    createOptions,
    context,
    config.idMapping,
  );
}

module.exports = {
  processCreateRequest,
};
