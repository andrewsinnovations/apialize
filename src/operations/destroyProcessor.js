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

function buildDestroyOptions(modelOptions, where, transaction, force) {
  const txModelOptions = Object.assign({}, modelOptions);
  txModelOptions.where = where;
  if (force) {
    txModelOptions.force = true;
  }

  return optionsWithTransaction(txModelOptions, transaction);
}

function handleDestroyResult(affected, id, context) {
  const recordWasDestroyed = affected > 0;
  if (!recordWasDestroyed) {
    return notFoundWithRollback(context);
  }

  context.payload = { success: true, id: id };
  return context.payload;
}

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

  // Populate context with id and where for use in hooks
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

async function processDestroyRequest(context, config, req, _res) {
  const id = extractIdFromRequest(req);
  const ownershipWhere = getOwnershipWhere(req);

  // Populate context with id and where BEFORE calling executeDestroy
  // This ensures pre hooks have access to these values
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
