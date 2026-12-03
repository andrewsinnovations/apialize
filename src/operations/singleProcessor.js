const { ERROR_CODES } = require('../errorResponses');
const {
  buildWhereClause,
  isParanoidModel,
  shouldIncludeDeleted,
  getOwnershipWhere,
  getIncludesFromContext,
} = require('../utils');
const {
  optionsWithTransaction,
  notFoundWithRollback,
  normalizeId,
  normalizeRowsWithForeignKeys,
  combineWithModelWhere,
} = require('../operationUtils');
const { flattenResponseData, validateFlatteningConfig } = require('../listUtils');
const { mapFieldsToExternal } = require('../fieldAliasUtils');

/**
 * Converts a record to a plain JavaScript object.
 *
 * @param {Object} recordPayload - The record to convert.
 * @returns {Object} Plain object representation of the record.
 */
function convertToPlainObject(recordPayload) {
  const isObject = recordPayload && typeof recordPayload === 'object';
  if (!isObject) {
    return recordPayload;
  }

  const hasGetMethod = recordPayload.get;
  if (hasGetMethod) {
    return recordPayload.get({ plain: true });
  }

  return Object.assign({}, recordPayload);
}

/**
 * Builds query options for single record lookup.
 *
 * @param {Object} req - Express request object.
 * @param {Object} modelOptions - Model-specific options.
 * @param {Object} ownershipWhere - Ownership filtering criteria.
 * @param {Object} idMapping - ID field mapping configuration.
 * @param {string|number} paramValue - ID parameter from request.
 * @returns {Object} Complete query options for Sequelize findOne.
 */
function buildQueryOptions(req, model, modelOptions, ownershipWhere, idMapping, paramValue) {
  const where = buildWhereClause(ownershipWhere, idMapping, paramValue);

  const reqOptionsWhere =
    (req.apialize && req.apialize.options && req.apialize.options.where) || {};

  // modelOptions.where is ANDed in, so a query parameter can narrow it but
  // never replace it.
  const fullWhere = combineWithModelWhere(
    model,
    Object.assign({}, reqOptionsWhere, where),
    modelOptions,
  );

  const baseOptions = Object.assign({}, modelOptions, req.apialize?.options || {});
  baseOptions.where = fullWhere;

  return baseOptions;
}

/**
 * Main single request processor.
 *
 * @param {Object} context - Transaction and hooks context.
 * @param {Object} config - Operation configuration.
 * @param {Object} req - Express request.
 * @param {Object} _res - Express response (unused).
 * @returns {Object} Response payload with the retrieved record.
 * @throws {Error} ValidationError if flattening config is invalid.
 */
async function processSingleRequest(context, config, req, _res) {
  const paramValue = req.params[config.paramName];
  const ownershipWhere = getOwnershipWhere(req);

  if (config.flattening) {
    const includes = getIncludesFromContext(req, context.model, context.modelOptions);
    const validation = validateFlatteningConfig(config.flattening, context.model, includes);

    if (!validation.isValid) {
      const error = new Error(validation.error || 'Bad request');
      error.name = 'ValidationError';
      error.statusCode = 400;
      error.apializeCode = ERROR_CODES.INVALID_QUERY;
      throw error;
    }

    if (validation.autoCreated) {
      req.apialize.options.include = includes;
    }
  }

  const queryOptions = buildQueryOptions(
    req,
    context.model,
    context.modelOptions,
    ownershipWhere,
    config.idMapping,
    paramValue,
  );

  if (isParanoidModel(context.model) && config.allowIncludeDeleted !== false) {
    if (shouldIncludeDeleted(req)) {
      queryOptions.paranoid = false;
    }
  }

  const findOptions = optionsWithTransaction(queryOptions, context.transaction);

  const result = await context.model.findOne(findOptions);

  const hasResult = result != null;
  if (!hasResult) {
    return notFoundWithRollback(context);
  }

  context.record = result;
  let recordPayload = convertToPlainObject(result);
  recordPayload = normalizeId(recordPayload, config.idMapping);

  const includes = getIncludesFromContext(req, context.model, context.modelOptions);

  if (config.relationIdMapping) {
    const normalizedRows = await normalizeRowsWithForeignKeys(
      [recordPayload],
      config.idMapping,
      config.relationIdMapping,
      context.model,
      includes,
    );
    recordPayload = normalizedRows[0];
  } else if (includes && includes.length > 0) {
    const normalizedRows = await normalizeRowsWithForeignKeys(
      [recordPayload],
      config.idMapping,
      [],
      context.model,
      includes,
    );
    recordPayload = normalizedRows[0];
  }

  if (config.flattening) {
    const flattenedArray = flattenResponseData([recordPayload], config.flattening);
    recordPayload = flattenedArray[0];
  }

  if (config.aliases) {
    recordPayload = mapFieldsToExternal(recordPayload, config.aliases);
  }

  context.payload = { success: true, record: recordPayload };
  return context.payload;
}

module.exports = {
  processSingleRequest,
};
