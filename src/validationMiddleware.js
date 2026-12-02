const { ERROR_CODES } = require('./errorResponses');
const { checkValue } = require('./dataTypeChecks');

/**
 * Validates that provided data is not empty
 *
 * @param {Object|Array} data - The data to validate
 * @param {boolean} isPartial - Whether this is a partial update (PATCH), allowing empty objects
 * @throws {Error} Throws ValidationError with 400 statusCode if data is empty or not an object
 */
function validateDataNotEmpty(data, isPartial = false) {
  if (!data || typeof data !== 'object') {
    const error = new Error('Request body cannot be empty');
    error.apializeCode = ERROR_CODES.EMPTY_BODY;
    error.name = 'ValidationError';
    error.statusCode = 400;
    throw error;
  }

  if (!isPartial && !Array.isArray(data) && Object.keys(data).length === 0) {
    const error = new Error('Request body cannot be empty');
    error.apializeCode = ERROR_CODES.EMPTY_BODY;
    error.name = 'ValidationError';
    error.statusCode = 400;
    throw error;
  }
}

/**
 * Checks every written value against its column's data type (see
 * `dataTypeChecks.js`) and converts accepted forms in place, so the converted
 * value is what gets saved: e.g. `"5"` becomes `5` for an integer column and
 * `5` becomes `"5"` for a string column.
 *
 * @param {Object} model - The Sequelize model with rawAttributes definition
 * @param {Object|Array} data - The data to check; converted in place
 * @throws {Error} Throws ValidationError with 400 statusCode for the first mismatch
 */
function validateDataTypes(model, data) {
  if (!model.rawAttributes) {
    return;
  }

  const items = Array.isArray(data) ? data : [data];

  for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
    const item = items[itemIndex];
    if (!item || typeof item !== 'object') {
      continue;
    }

    for (const fieldName in item) {
      if (!Object.hasOwn(item, fieldName)) {
        continue;
      }

      const attribute = model.rawAttributes[fieldName];
      if (!attribute) {
        continue;
      }

      const value = item[fieldName];
      if (value === null || value === undefined) {
        continue;
      }

      const result = checkValue(attribute, value);
      if (result.error) {
        const error = new Error(`Validation error: Field '${fieldName}' ${result.error}`);
        error.apializeCode = ERROR_CODES.VALIDATION_FAILED;
        error.apializeField = fieldName;
        error.apializeValue = value;
        error.name = 'ValidationError';
        error.statusCode = 400;
        throw error;
      }

      if (result.value !== value) {
        item[fieldName] = result.value;
      }
    }
  }
}

/**
 * Validates data against a Sequelize model
 *
 * @param {Object} model - The Sequelize model to validate against
 * @param {Object|Array} data - The data to validate
 * @param {Object} options - Validation options
 * @param {boolean} options.isPartial - Whether to do partial validation (for PATCH operations)
 * @returns {Promise<void>} - Resolves if validation passes, rejects with validation errors if not
 * @throws {Error} Throws ValidationError with 400 statusCode and details array on validation failure
 */
async function validateData(model, data, options = {}) {
  const { isPartial = false } = options;

  try {
    validateDataNotEmpty(data, isPartial);

    validateDataTypes(model, data);

    if (Array.isArray(data)) {
      for (let i = 0; i < data.length; i++) {
        const item = data[i];
        if (item && typeof item === 'object') {
          const instance = model.build(item);
          await instance.validate();
        }
      }
    } else if (data && typeof data === 'object' && Object.keys(data).length > 0) {
      if (isPartial) {
        const fieldsToValidate = Object.keys(data);
        const instance = model.build(data);

        await instance.validate({ fields: fieldsToValidate });
      } else {
        const instance = model.build(data);
        await instance.validate();
      }
    }
  } catch (error) {
    if (error.name === 'ValidationError') {
      throw error;
    }

    if (error.name === 'SequelizeValidationError') {
      const validationErrors = error.errors.map(err => ({
        field: err.path,
        message: err.message,
        value: err.value,
      }));

      const validationError = new Error('Validation failed');
      validationError.name = 'ValidationError';
      validationError.apializeCode = ERROR_CODES.VALIDATION_FAILED;
      validationError.details = validationErrors;
      throw validationError;
    }

    if (error.name && error.name.startsWith('Sequelize')) {
      const validationError = new Error(error.message || 'Validation error');
      validationError.name = 'ValidationError';
      validationError.apializeCode = ERROR_CODES.VALIDATION_FAILED;
      validationError.details = [];
      throw validationError;
    }

    throw error;
  }
}

module.exports = {
  validateData,
};
