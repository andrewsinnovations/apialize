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
  setContextWhere,
  combineWithModelWhere,
  getSequelizeOperator,
} = require('../operationUtils');

/**
 * Where the operation handler keeps a bulk delete's client filters (built from
 * the query string by buildListStyleFilterWhere) for the processor.
 */
const BULK_FILTER_WHERE = '_apializeBulkFilterWhere';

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
function executeDestroy(model, id, idMapping, ownershipWhere, modelOptions, context, force) {
  const where = buildDestroyWhere(model, ownershipWhere, idMapping, id, modelOptions);

  context.id = id;
  setContextWhere(context, where);

  const destroyOptions = buildDestroyOptions(modelOptions, where, context.transaction, force);

  return model.destroy(destroyOptions).then(affected => {
    return handleDestroyResult(affected, id, context);
  });
}

/**
 * Builds the where clause for DELETE /:id: the request's filters plus the id,
 * ANDed with modelOptions.where. buildDestroyOptions replaces modelOptions'
 * where with this one, so without the AND a configured where would be ignored.
 * The handler also uses this to show pre hooks the same where the delete runs
 * with.
 *
 * @param {Object} model - Sequelize model
 * @param {Object} ownershipWhere - Where built from the request
 * @param {string} idMapping - The id field
 * @param {*} id - The id from the URL
 * @param {Object} modelOptions - Endpoint model options
 * @returns {Object} The where clause
 */
function buildDestroyWhere(model, ownershipWhere, idMapping, id, modelOptions) {
  return combineWithModelWhere(
    model,
    buildWhereClause(ownershipWhere, idMapping, id),
    modelOptions,
  );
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

  const force =
    isParanoidModel(context.model) && config.allowForceDestroy === true && shouldForceDestroy(req);

  return await executeDestroy(
    context.model,
    id,
    config.idMapping,
    ownershipWhere,
    context.modelOptions,
    context,
    force,
  );
}

const CONFIRM_VALUES = ['true', '1', 'yes', 'y'];

/**
 * Whether the request confirms a bulk delete (?confirm=true|1|yes|y).
 *
 * @param {Object} req - Express request object
 * @returns {boolean} True when the delete is confirmed
 */
function isBulkDeleteConfirmed(req) {
  const query = (req && req.query) || {};
  if (query.confirm === undefined) {
    return false;
  }
  return CONFIRM_VALUES.indexOf(String(query.confirm).toLowerCase()) !== -1;
}

/**
 * Builds the where clause for a bulk delete. The request's where (parent
 * filter, applyWhere conditions) and the client's list-style query filters are
 * combined with the endpoint's modelOptions.where using AND, so a request can
 * only narrow the configured where, never override it. Neither input object is
 * mutated.
 *
 * @param {Object} model - Sequelize model
 * @param {Object} ownershipWhere - Where built from the request
 * @param {Object} modelOptions - Endpoint model options
 * @param {Object|null} [filterWhere] - The client's query filters, from buildListStyleFilterWhere
 * @returns {Object} The combined where clause
 */
function buildBulkWhere(model, ownershipWhere, modelOptions, filterWhere) {
  let requestWhere = Object.assign({}, ownershipWhere);
  if (filterWhere && Reflect.ownKeys(filterWhere).length > 0) {
    const Op = getSequelizeOperator(model);
    requestWhere = { [Op.and]: [requestWhere, filterWhere] };
  }

  return combineWithModelWhere(model, requestWhere, modelOptions);
}

/**
 * Processes a bulk delete on a collection (DELETE without :id). Runs inside the
 * same lifecycle as a single destroy: authorize, transaction, pre/post hooks,
 * serialization and error handling, with the endpoint's scopes applied to
 * context.model.
 *
 * Without confirmation it is a dry run: the matching ids are returned and
 * nothing is deleted. Hooks can tell the two apart with `context.dryRun`.
 *
 * @param {Object} context - The operation context
 * @param {Object} config - Operation configuration
 * @param {Object} req - Express request object
 * @param {Object} _res - Express response object (unused)
 * @returns {Promise<Object>} The bulk delete payload
 */
async function processBulkDestroyRequest(context, config, req, _res) {
  const model = context.model;
  const modelOptions = context.modelOptions || {};
  const idMapping = config.idMapping;

  const where = buildBulkWhere(model, getOwnershipWhere(req), modelOptions, req[BULK_FILTER_WHERE]);
  setContextWhere(context, where);

  const findOptions = Object.assign({}, modelOptions, { where, attributes: [idMapping] });
  const rows = await model.findAll(optionsWithTransaction(findOptions, context.transaction));
  const ids = rows.map(row =>
    row && typeof row.get === 'function' ? row.get(idMapping) : row[idMapping],
  );
  context.ids = ids;

  if (context.dryRun) {
    context.payload = { success: true, confirmRequired: true, ids };
    return context.payload;
  }

  if (ids.length === 0) {
    context.payload = { success: true, deleted: 0, ids };
    return context.payload;
  }

  // Delete exactly the records found above, in the same transaction, so the
  // ids reported are the ones deleted. (A filter may also be an expression on
  // a table-qualified column, which a plain DELETE could not run.)
  const Op = getSequelizeOperator(model);
  const force =
    isParanoidModel(model) && config.allowForceDestroy === true && shouldForceDestroy(req);
  const destroyOptions = buildDestroyOptions(
    modelOptions,
    { [idMapping]: { [Op.in]: ids } },
    context.transaction,
    force,
  );
  const deleted = await model.destroy(destroyOptions);

  context.payload = { success: true, deleted, ids };
  return context.payload;
}

module.exports = {
  processDestroyRequest,
  processBulkDestroyRequest,
  isBulkDeleteConfirmed,
  buildDestroyWhere,
  buildBulkWhere,
  BULK_FILTER_WHERE,
};
