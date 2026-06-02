const {
  getOwnershipWhere,
  buildWhereClause,
  extractIdFromRequest,
  isParanoidModel,
  shouldForceDestroy,
} = require('../utils');
const {
  optionsWithTransaction,
  notFoundWithRollback,
} = require('../operationUtils');

/**
 * Builds the options object for the destroy operation.
 *
 * @param {Object} modelOptions - Base model options
 * @param {Object} where - Where clause for the destroy
 * @param {Object} transaction - Sequelize transaction object
 * @param {boolean} force - Whether to force destroy (for paranoid models)
 * @returns {Object} The destroy options with transaction
 */
function buildDestroyOptions(modelOptions, where, transaction, force) {
  const txModelOptions = Object.assign({}, modelOptions);
  txModelOptions.where = where;
  if (force) {
    txModelOptions.force = true;
  }

  return optionsWithTransaction(txModelOptions, transaction);
}

/**
 * Handles the result of the destroy operation.
 *
 * @param {number} affected - Number of affected rows
 * @param {*} id - The ID of the destroyed record
 * @param {Object} context - The operation context
 * @returns {Object} The payload with success status and ID, or not found result
 */
function handleDestroyResult(affected, id, context) {
  const recordWasDestroyed = affected > 0;
  if (!recordWasDestroyed) {
    return notFoundWithRollback(context);
  }

  context.payload = { success: true, id: id };
  return context.payload;
}

/**
 * Executes the destroy operation on the model.
 *
 * @param {Object} model - Sequelize model instance
 * @param {*} id - The ID to destroy
 * @param {Object} idMapping - ID mapping configuration
 * @param {Object} ownershipWhere - Ownership-based where clause
 * @param {Object} modelOptions - Base model options
 * @param {Object} context - The operation context
 * @param {boolean} force - Whether to force destroy
 * @returns {Promise<Object>} The result of the destroy operation
 */
function executeDestroy(
  model,
  id,
  idMapping,
  ownershipWhere,
  modelOptions,
  context,
  force
) {
  const where = buildWhereClause(ownershipWhere, idMapping, id);

  context.id = id;
  context.where = where;

  const destroyOptions = buildDestroyOptions(
    modelOptions,
    where,
    context.transaction,
    force
  );

  return model.destroy(destroyOptions).then((affected) => {
    return handleDestroyResult(affected, id, context);
  });
}

/**
 * Processes a destroy request by extracting parameters and executing the destroy.
 *
 * @param {Object} context - The operation context
 * @param {Object} config - Operation configuration
 * @param {Object} req - Express request object
 * @param {Object} _res - Express response object (unused)
 * @returns {Promise<Object>} The result of the destroy operation
 */
async function processDestroyRequest(context, config, req, _res) {
  const id = extractIdFromRequest(req);
  const ownershipWhere = getOwnershipWhere(req);

  context.id = id;
  const where = buildWhereClause(ownershipWhere, config.id_mapping, id);
  context.where = where;

  const force =
    isParanoidModel(context.model) &&
    config.allowForceDestroy === true &&
    shouldForceDestroy(req);

  return await executeDestroy(
    context.model,
    id,
    config.id_mapping,
    ownershipWhere,
    context.modelOptions,
    context,
    force
  );
}

module.exports = {
  processDestroyRequest,
};
