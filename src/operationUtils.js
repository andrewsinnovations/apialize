const utils = require('./utils');
const { createHelpers } = require('./contextHelpers');
const { OPTION_ALIASES, normalizeOptions } = require('./optionAliases');
const { defineDeprecatedProperty } = require('./requestAliases');
const defaultNotFound = utils.defaultNotFound;
const { ERROR_CODES, tagError } = require('./errorResponses');

function isValidModelOptions(modelOptions) {
  const hasModelOptions = modelOptions && typeof modelOptions === 'object';
  return hasModelOptions;
}

function convertScopeToSequelizeFormat(scope) {
  const isStringScope = typeof scope === 'string';
  if (isStringScope) {
    return scope;
  }

  const isObjectScope = scope && typeof scope === 'object' && scope.name;
  if (isObjectScope) {
    const hasArgs = scope.args;
    if (hasArgs) {
      return { method: [scope.name, ...scope.args] };
    }
    return scope.name;
  }

  return scope;
}

function convertScopesToSequelizeFormat(scopes) {
  const scopesToApply = [];

  for (let i = 0; i < scopes.length; i++) {
    const scope = scopes[i];
    const convertedScope = convertScopeToSequelizeFormat(scope);
    scopesToApply.push(convertedScope);
  }

  return scopesToApply;
}

function applyScopesToModel(effectiveModel, scopes) {
  const hasScopes = scopes && Array.isArray(scopes);
  if (!hasScopes) {
    return effectiveModel;
  }

  try {
    const scopesToApply = convertScopesToSequelizeFormat(scopes);
    return effectiveModel.scope(scopesToApply);
  } catch (error) {
    const isDevelopment = process.env.NODE_ENV === 'development';
    if (isDevelopment) {
      console.warn(`[Apialize] Failed to apply scopes ${JSON.stringify(scopes)}: ${error.message}`);
    }
    throw error;
  }
}

function applySchemaToModel(effectiveModel, schema) {
  const hasSchema = schema && typeof schema === 'string';
  if (!hasSchema) {
    return effectiveModel;
  }

  try {
    return effectiveModel.schema(schema);
  } catch (error) {
    const isDevelopment = process.env.NODE_ENV === 'development';
    if (isDevelopment) {
      console.warn(`[Apialize] Failed to apply schema '${schema}': ${error.message}`);
    }
    return effectiveModel;
  }
}

function isPlainWhere(where) {
  if (!where || typeof where !== 'object') {
    return false;
  }
  const proto = Object.getPrototypeOf(where);
  return proto === Object.prototype || proto === null;
}

function whereKeyList(where) {
  return Object.keys(where).concat(Object.getOwnPropertySymbols(where));
}

/**
 * ANDs the model's scope `where` into a query's `where` when Sequelize would
 * otherwise let the query replace it.
 *
 * Sequelize 6 merges a scope's `where` into the query's key by key, and the
 * query's condition wins (its default `whereMergeStrategy`, 'overwrite'). So a
 * client filter, or an applyWhere fallback, on the field a scope restricts,
 * such as `tenant_id`, would replace the scope's condition instead of
 * narrowing it. When the two share a key, or either is not a plain object (a
 * `sequelize.where(...)` value, which Sequelize merges by replacing), the query
 * becomes `{ [Op.and]: [scopeWhere, queryWhere] }`, which keeps every
 * condition whichever way Sequelize then merges it. Disjoint plain objects are
 * left alone: Sequelize keeps both.
 *
 * @param {Object} model - The (scoped) model running the query
 * @param {Object} options - The query options Sequelize is about to scope
 *   (Sequelize's own copy)
 */
function andScopeWhere(model, options) {
  const scopeWhere = model._scope && model._scope.where;
  if (!options || !scopeWhere || !options.where) {
    return;
  }
  const queryWhere = options.where;
  if (isPlainWhere(queryWhere) && whereKeyList(queryWhere).length === 0) {
    return;
  }
  if (isPlainWhere(scopeWhere) && isPlainWhere(queryWhere)) {
    const shared = whereKeyList(scopeWhere).some(key =>
      Object.prototype.hasOwnProperty.call(queryWhere, key),
    );
    if (!shared) {
      return;
    }
  }
  const Sequelize = (model.sequelize && model.sequelize.constructor) || require('sequelize');
  const Utils = Sequelize.Utils || require('sequelize').Utils;
  options.where = {
    [getSequelizeOperator(model).and]: [Utils.cloneDeep(scopeWhere), queryWhere],
  };
}

/** Models already wrapped by withScopeWhereAnded, so they are wrapped once. */
const scopeGuardedModels = new WeakMap();

/**
 * Returns `model` as a subclass whose queries AND the scope's `where` into the
 * query's (see andScopeWhere), so no condition from the query can replace a
 * condition from the model's default scope or a scope applied with
 * `modelOptions.scopes`. Sequelize's own `Model.scope()` returns a subclass the
 * same way, and scopes applied to the returned model later are guarded too.
 * A model without a scope `where` is returned unchanged.
 *
 * @param {Object} model - A Sequelize model, possibly scoped
 * @returns {Object} The model to query with
 */
function withScopeWhereAnded(model) {
  const scopeWhere = model && model._scope && model._scope.where;
  if (!scopeWhere || typeof model._injectScope !== 'function' || model._apializeScopeGuard) {
    return model;
  }
  const cached = scopeGuardedModels.get(model);
  if (cached) {
    return cached;
  }
  const Guarded = class extends model {
    static _injectScope(options) {
      andScopeWhere(this, options);
      return super._injectScope(options);
    }
  };
  Object.defineProperty(Guarded, 'name', { value: model.name });
  Object.defineProperty(Guarded, '_apializeScopeGuard', { value: true });
  scopeGuardedModels.set(model, Guarded);
  return Guarded;
}

function applyEndpointConfiguration(model, modelOptions) {
  const hasValidOptions = isValidModelOptions(modelOptions);
  if (!hasValidOptions) {
    return withScopeWhereAnded(model);
  }

  let effectiveModel = model;
  effectiveModel = applyScopesToModel(effectiveModel, modelOptions.scopes);
  effectiveModel = applySchemaToModel(effectiveModel, modelOptions.schema);

  if (model.apialize && !effectiveModel.apialize) {
    effectiveModel.apialize = model.apialize;
  }

  return withScopeWhereAnded(effectiveModel);
}

const READ_ONLY_WHERE_MESSAGE =
  'context.where is read-only: changing it does not change the query. ' +
  'Use context.applyWhere() (or replaceWhere/removeWhere) to change the where clause.';

function throwReadOnlyWhere() {
  throw new Error(READ_ONLY_WHERE_MESSAGE);
}

/**
 * Whether a value inside a where clause gets a read-only view: plain objects
 * and arrays only. Dates, Buffers and Sequelize objects (literal, fn, col,
 * where) are left as they are, since a Proxy would break their methods.
 *
 * @param {*} value - The value to check
 * @returns {boolean} True for plain objects and arrays
 */
function isWrappableWhereValue(value) {
  if (Array.isArray(value)) {
    return true;
  }
  if (!value || typeof value !== 'object') {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

// One view per underlying object, so context.where === context.where.
const readOnlyWhereViews = new WeakMap();

const READ_ONLY_WHERE_HANDLER = {
  get(target, key, receiver) {
    return readOnlyWhereView(Reflect.get(target, key, receiver));
  },
  set: throwReadOnlyWhere,
  deleteProperty: throwReadOnlyWhere,
  defineProperty: throwReadOnlyWhere,
  setPrototypeOf: throwReadOnlyWhere,
  preventExtensions: throwReadOnlyWhere,
};

/**
 * Returns a read-only view of a where clause, all the way down: setting,
 * deleting or defining a key throws, in nested objects and arrays too (so
 * `where[Op.and].push(...)` throws as well). Reading, iterating, spreading and
 * passing it to Sequelize work as on the original. The throw does not depend
 * on strict mode, unlike Object.freeze.
 *
 * @param {*} value - The where clause, or a value inside it
 * @returns {*} The read-only view, or the value itself if it is not wrappable
 */
function readOnlyWhereView(value) {
  if (!isWrappableWhereValue(value)) {
    return value;
  }
  let view = readOnlyWhereViews.get(value);
  if (!view) {
    view = new Proxy(value, READ_ONLY_WHERE_HANDLER);
    readOnlyWhereViews.set(value, view);
  }
  return view;
}

/**
 * Defines `context.where` as read-only, all the way down. The where clause a
 * query runs with is built from req.apialize.options.where, so changing
 * context.where (assigning it, or setting a key in it) would be silently
 * ignored; for a tenant or ownership filter that means deleting or changing
 * records the filter was meant to protect. Any change throws instead.
 * Apialize itself sets it through setContextWhere.
 *
 * @param {Object} ctx - The context to define the property on
 */
function defineReadOnlyWhere(ctx) {
  Object.defineProperty(ctx, '_where', { value: undefined, writable: true });
  Object.defineProperty(ctx, 'where', {
    enumerable: true,
    get() {
      return readOnlyWhereView(this._where);
    },
    set: throwReadOnlyWhere,
  });
}

/**
 * Sets the where clause exposed to hooks as `context.where`.
 *
 * @param {Object} ctx - The operation context
 * @param {Object} where - The where clause the operation runs with
 */
function setContextWhere(ctx, where) {
  ctx._where = where;
}

/**
 * Copies operation-specific values onto the context, routing `where` through
 * setContextWhere since context.where cannot be assigned.
 *
 * @param {Object} ctx - The operation context
 * @param {Object} extras - Values to copy
 */
function applyContextExtras(ctx, extras) {
  const keys = Object.keys(extras);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (key === 'where') {
      setContextWhere(ctx, extras.where);
    } else {
      ctx[key] = extras[key];
    }
  }
}

function createBaseContext(params) {
  const ctx = {};
  ctx.req = params.req;
  ctx.request = params.req;
  ctx.res = params.res;
  ctx.model = params.model;
  ctx.options = params.options;
  ctx.modelOptions = params.modelOptions;
  ctx.idMapping = params.idMapping;
  // Read by the error responses; kept off the enumerable context hooks see.
  Object.defineProperty(ctx, '_formatError', { value: params.formatError, writable: true });
  Object.defineProperty(ctx, '_errorLogger', { value: params.errorLogger, writable: true });
  Object.defineProperty(ctx, '_next', { value: params.next, writable: true });
  // Deprecated snake_case spellings: still readable, reported once when read.
  defineDeprecatedProperty(ctx, 'model_options', 'modelOptions', 'context property');
  defineDeprecatedProperty(ctx, 'id_mapping', 'idMapping', 'context property');
  defineReadOnlyWhere(ctx);

  ctx.transaction = undefined;
  // What the pre hooks returned: every value in run order, and the last one.
  ctx.allPreResults = [];
  ctx.lastPreResult = undefined;
  defineDeprecatedProperty(
    ctx,
    'preResult',
    'lastPreResult',
    'context property',
    "'preResult' will stop being provided in a future release.",
  );
  ctx.payload = null;

  const hasApializeContext = params.req && params.req.apialize;
  if (hasApializeContext) {
    ctx.apialize = params.req.apialize;
  }

  return ctx;
}

function createContextHelpers(req, model, ctx) {
  const hasModel = model;
  if (hasModel) {
    return createHelpers(req, model, ctx);
  }
  return createHelpers(req, undefined, ctx);
}

function attachHelpersToObjects(helpers, req, ctx) {
  const helperKeys = Object.keys(helpers);

  for (let i = 0; i < helperKeys.length; i++) {
    const key = helperKeys[i];
    req.apialize[key] = helpers[key];
    ctx[key] = helpers[key];
  }
}

function addHelpersToContext(ctx, params) {
  const hasReqWithApialize = params.req && params.req.apialize;
  if (!hasReqWithApialize) {
    return;
  }

  const helpers = createContextHelpers(params.req, params.model, ctx);
  attachHelpersToObjects(helpers, params.req, ctx);
}

function buildContext(params) {
  const ctx = createBaseContext(params);
  addHelpersToContext(ctx, params);
  return ctx;
}

function hasSequelize(model) {
  if (!model) {
    return false;
  }
  if (!model.sequelize) {
    return false;
  }
  if (typeof model.sequelize.transaction !== 'function') {
    return false;
  }
  return true;
}

function optionsWithTransaction(opts, t) {
  if (!t) {
    return opts || {};
  }

  const result = Object.assign({}, opts);
  result.transaction = t;
  return result;
}

function canRollbackTransaction(transaction) {
  const hasTransaction = transaction;
  const hasRollbackMethod = hasTransaction && typeof transaction.rollback === 'function';
  return hasRollbackMethod;
}

async function rollbackTransaction(transaction) {
  const canRollback = canRollbackTransaction(transaction);
  if (!canRollback) {
    return;
  }

  try {
    await transaction.rollback();
  } catch {
    // Rollback may fail if the transaction already finished; nothing more to do
  }
}

function markContextAsRolledBack(context) {
  if (context) {
    context._rolledBack = true;
    context._responseSent = true;
  }
}

/**
 * Responds 404 for a missing record. The error response ends the operation:
 * the transaction is rolled back (after `formatError` has run) and no post
 * hook or commit follows.
 * @param {Object} context - The operation context
 * @returns {Promise<void>}
 */
async function notFoundWithRollback(context) {
  return defaultNotFound(context);
}

function isValidRowForNormalization(row) {
  const hasRow = row && typeof row === 'object';
  return hasRow;
}

function needsIdMapping(idMapping) {
  const hasIdMapping = idMapping && idMapping !== 'id';
  return hasIdMapping;
}

function rowHasIdMappingProperty(row, idMapping) {
  const hasProperty = Object.prototype.hasOwnProperty.call(row, idMapping);
  return hasProperty;
}

function normalizeId(row, idMapping) {
  const isValidRow = isValidRowForNormalization(row);
  if (!isValidRow) {
    return row;
  }

  const shouldMapId = needsIdMapping(idMapping);
  if (!shouldMapId) {
    return row;
  }

  const hasIdProperty = rowHasIdMappingProperty(row, idMapping);
  if (!hasIdProperty) {
    return row;
  }

  const normalizedRow = Object.assign({}, row);
  normalizedRow.id = row[idMapping];
  delete normalizedRow[idMapping];

  return normalizedRow;
}

function normalizeRows(rows, idMapping) {
  const isArrayOfRows = Array.isArray(rows);
  if (!isArrayOfRows) {
    return rows;
  }

  const normalized = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const normalizedRow = normalizeId(row, idMapping);
    normalized.push(normalizedRow);
  }
  return normalized;
}

function isValidBelongsToAssociation(association) {
  if (association.associationType !== 'BelongsTo') {
    return false;
  }
  if (!association.foreignKey) {
    return false;
  }
  if (!association.target) {
    return false;
  }
  return true;
}

function findMappingForTargetModel(relationIdMapping, targetModel) {
  for (let i = 0; i < relationIdMapping.length; i++) {
    const mapping = relationIdMapping[i];
    if (!mapping.model || !mapping.idField) {
      continue;
    }

    if (mapping.model === targetModel) {
      return mapping;
    }
    if (mapping.model.name === targetModel.name) {
      return mapping;
    }
    if (mapping.model.tableName === targetModel.tableName) {
      return mapping;
    }
  }
  return null;
}

function processSequelizeAssociations(model, relationIdMapping, fkMappings) {
  if (!model.associations || typeof model.associations !== 'object') {
    return;
  }

  const associationNames = Object.keys(model.associations);
  for (let i = 0; i < associationNames.length; i++) {
    const associationName = associationNames[i];
    const association = model.associations[associationName];

    if (!isValidBelongsToAssociation(association)) {
      continue;
    }

    const fkField = association.foreignKey;
    const targetModel = association.target;
    const mapping = findMappingForTargetModel(relationIdMapping, targetModel);

    if (mapping) {
      fkMappings[fkField] = {
        model: mapping.model,
        idField: mapping.idField,
        pkField: mapping.pkField || 'id',
        association: associationName,
      };
    }
  }
}

function identifyForeignKeyFields(model, relationIdMapping) {
  if (!model || !Array.isArray(relationIdMapping)) {
    return {};
  }

  const fkMappings = {};
  processSequelizeAssociations(model, relationIdMapping, fkMappings);

  function generatePossibleForeignKeyNames(modelName) {
    const lowerModelName = modelName.toLowerCase();
    return [
      `${lowerModelName}_id`,
      `${lowerModelName}Id`,
      `${lowerModelName}_key`,
      `${lowerModelName}Key`,
    ];
  }

  function addPatternBasedForeignKeys(model, relationIdMapping, fkMappings) {
    if (!model.rawAttributes) {
      return;
    }

    const attributes = model.rawAttributes;

    for (let i = 0; i < relationIdMapping.length; i++) {
      const mapping = relationIdMapping[i];
      const isValidMapping = mapping.model && mapping.idField;
      if (!isValidMapping) {
        continue;
      }

      const relatedModelName = mapping.model.name || mapping.model.tableName || '';
      const possibleFkNames = generatePossibleForeignKeyNames(relatedModelName);

      for (let j = 0; j < possibleFkNames.length; j++) {
        const fkName = possibleFkNames[j];
        const attributeExists = attributes[fkName];
        const notAlreadyMapped = !fkMappings[fkName];

        if (attributeExists && notAlreadyMapped) {
          fkMappings[fkName] = {
            model: mapping.model,
            idField: mapping.idField,
            pkField: mapping.pkField || 'id',
            association: null,
          };
        }
      }
    }
  }

  addPatternBasedForeignKeys(model, relationIdMapping, fkMappings);
  return fkMappings;
}

function getModelForAssociations(sourceModel, relationIdMapping) {
  if (sourceModel) {
    return sourceModel;
  }

  for (let i = 0; i < relationIdMapping.length; i++) {
    const mapping = relationIdMapping[i];
    if (mapping.model) {
      return mapping.model;
    }
  }
  return null;
}

function checkIfRowHasField(rows, fkField) {
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const isValidRow = row && typeof row === 'object';
    const hasField = isValidRow && Object.hasOwn(row, fkField);
    if (hasField) {
      return true;
    }
  }
  return false;
}

function filterMappingsByExistingFields(allFkMappings, rows) {
  const fkMappings = {};
  const mappingKeys = Object.keys(allFkMappings);

  for (let i = 0; i < mappingKeys.length; i++) {
    const fkField = mappingKeys[i];
    const mapping = allFkMappings[fkField];

    if (checkIfRowHasField(rows, fkField)) {
      fkMappings[fkField] = mapping;
    }
  }

  return fkMappings;
}

function getModelKey(mapping) {
  return mapping.model.name || mapping.model.tableName;
}

function initializeLookupEntry(mapping) {
  return {
    model: mapping.model,
    idField: mapping.idField,
    pkField: mapping.pkField,
    values: new Set(),
  };
}

function processRowForForeignKeys(row, mappingKeys, fkMappings, lookupsNeeded, includeNested) {
  for (let j = 0; j < mappingKeys.length; j++) {
    const fkField = mappingKeys[j];
    const mapping = fkMappings[fkField];

    const fieldHasValue = row[fkField] != null;
    if (fieldHasValue) {
      const modelKey = getModelKey(mapping);
      const lookupNotInitialized = !lookupsNeeded[modelKey];
      if (lookupNotInitialized) {
        lookupsNeeded[modelKey] = initializeLookupEntry(mapping);
      }

      lookupsNeeded[modelKey].values.add(row[fkField]);
    }
  }

  if (includeNested) {
    const keys = Object.keys(row);
    for (let k = 0; k < keys.length; k++) {
      const key = keys[k];
      const value = row[key];

      const isNestedObject = value && typeof value === 'object' && !Array.isArray(value);
      if (isNestedObject) {
        processRowForForeignKeys(value, mappingKeys, fkMappings, lookupsNeeded, includeNested);
      }
    }
  }
}

function collectForeignKeyValues(rows, fkMappings, includeNested) {
  const lookupsNeeded = {};
  const mappingKeys = Object.keys(fkMappings);

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const isValidRow = isValidRowForNormalization(row);
    if (!isValidRow) {
      continue;
    }

    processRowForForeignKeys(row, mappingKeys, fkMappings, lookupsNeeded, includeNested);
  }

  return lookupsNeeded;
}

function getSequelizeOperator(model) {
  if (model.sequelize?.constructor?.Op) {
    return model.sequelize.constructor.Op;
  }
  if (model.sequelize?.Sequelize?.Op) {
    return model.sequelize.Sequelize.Op;
  }
  return require('sequelize').Op;
}

/**
 * Combines a where clause built from the request with the endpoint's
 * modelOptions.where using AND, so the request can only narrow the configured
 * where, never override it. Returns `where` unchanged when there is no
 * modelOptions.where.
 *
 * @param {Object} model - Sequelize model
 * @param {Object} where - Where built from the request
 * @param {Object} modelOptions - Endpoint model options
 * @returns {Object} The combined where clause
 */
function combineWithModelWhere(model, where, modelOptions) {
  const modelWhere = modelOptions && modelOptions.where;
  const hasModelWhere =
    modelWhere &&
    typeof modelWhere === 'object' &&
    (Object.keys(modelWhere).length > 0 || Object.getOwnPropertySymbols(modelWhere).length > 0);
  if (!hasModelWhere) {
    return where;
  }

  const Op = getSequelizeOperator(model || {});
  return { [Op.and]: [modelWhere, where] };
}

function createIdMapping(records, pkField, idField) {
  const mapping = {};
  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    mapping[record[pkField]] = record[idField];
  }
  return mapping;
}

async function performSingleModelLookup(lookup, modelKey) {
  const values = Array.from(lookup.values);
  if (values.length === 0) {
    return {};
  }

  try {
    const Op = getSequelizeOperator(lookup.model);
    const records = await lookup.model.findAll({
      where: {
        [lookup.pkField]: { [Op.in]: values },
      },
      attributes: [lookup.pkField, lookup.idField],
      raw: true,
    });

    return createIdMapping(records, lookup.pkField, lookup.idField);
  } catch (lookupError) {
    throw new Error(
      `[Apialize] Failed to lookup external IDs for ${modelKey}: ${lookupError.message}`,
      { cause: lookupError },
    );
  }
}

async function performBulkLookups(lookupsNeeded) {
  const modelKeys = Object.keys(lookupsNeeded);
  const results = await Promise.all(
    modelKeys.map(key => performSingleModelLookup(lookupsNeeded[key], key)),
  );
  const lookupResults = {};
  for (let i = 0; i < modelKeys.length; i++) {
    lookupResults[modelKeys[i]] = results[i];
  }
  return lookupResults;
}

function applyMappingToSingleField(mappedRow, fkField, mapping, lookupResults) {
  const fieldHasValue = mappedRow[fkField] != null;
  if (!fieldHasValue) {
    return;
  }

  const modelKey = getModelKey(mapping);
  const lookupMap = lookupResults[modelKey] || {};
  const externalId = lookupMap[mappedRow[fkField]];

  const hasExternalId = externalId != null;
  if (hasExternalId) {
    mappedRow[fkField] = externalId;
  }
}

function normalizeNestedIncludedModels(
  row,
  relationIdMapping,
  fkMappings,
  lookupResults,
  includeConfig,
) {
  if (!row || typeof row !== 'object') {
    return;
  }

  const keys = Object.keys(row);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const value = row[key];

    if (value == null) {
      continue;
    }

    const isNestedObject = typeof value === 'object' && !Array.isArray(value);
    if (!isNestedObject) {
      continue;
    }

    if (fkMappings && lookupResults) {
      const mappingKeys = Object.keys(fkMappings);
      for (let j = 0; j < mappingKeys.length; j++) {
        const fkField = mappingKeys[j];
        const mapping = fkMappings[fkField];
        applyMappingToSingleField(value, fkField, mapping, lookupResults);
      }
    }

    let nestedModel = null;
    let nestedIncludeConfig = null;
    if (includeConfig && Array.isArray(includeConfig)) {
      for (let j = 0; j < includeConfig.length; j++) {
        const inc = includeConfig[j];

        if ((inc.as && inc.as === key) || (!inc.as && inc.model)) {
          nestedModel = inc.model;
          nestedIncludeConfig = inc.include;
          break;
        }
      }
    }

    let nestedIdMapping = null;
    if (nestedModel && nestedModel.options && nestedModel.options.apialize) {
      const apializeConfig = nestedModel.options.apialize;
      if (apializeConfig.default) {
        nestedIdMapping = normalizeOptions(apializeConfig.default).idMapping;
      }
    }

    if (nestedIdMapping && nestedIdMapping !== 'id') {
      const hasIdField = Object.hasOwn(value, nestedIdMapping);
      if (hasIdField) {
        value.id = value[nestedIdMapping];
        delete value[nestedIdMapping];
      }
    } else {
      for (let j = 0; j < relationIdMapping.length; j++) {
        const mapping = relationIdMapping[j];
        if (!mapping.model || !mapping.idField) {
          continue;
        }

        const hasIdField = Object.hasOwn(value, mapping.idField);
        if (hasIdField && value.id !== undefined) {
          value.id = value[mapping.idField];
          delete value[mapping.idField];
        }
      }
    }

    normalizeNestedIncludedModels(
      value,
      relationIdMapping,
      fkMappings,
      lookupResults,
      nestedIncludeConfig,
    );
  }
}

function applyAllMappingsToRow(row, fkMappings, lookupResults) {
  const isValidRow = isValidRowForNormalization(row);
  if (!isValidRow) {
    return row;
  }

  const mappedRow = Object.assign({}, row);

  const mappingKeys = Object.keys(fkMappings);
  for (let i = 0; i < mappingKeys.length; i++) {
    const fkField = mappingKeys[i];
    const mapping = fkMappings[fkField];
    applyMappingToSingleField(mappedRow, fkField, mapping, lookupResults);
  }

  return mappedRow;
}

function applyMappingsToAllRows(rows, fkMappings, lookupResults) {
  const mappedRows = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const mappedRow = applyAllMappingsToRow(row, fkMappings, lookupResults);
    mappedRows.push(mappedRow);
  }

  return mappedRows;
}

async function normalizeRowsWithForeignKeys(
  rows,
  idMapping,
  relationIdMapping,
  sourceModel,
  includeConfig,
) {
  if (!Array.isArray(rows)) {
    return rows;
  }

  const normalized = normalizeRows(rows, idMapping);

  const hasForeignKeyMapping = Array.isArray(relationIdMapping) && relationIdMapping.length > 0;
  if (hasForeignKeyMapping) {
    const modelForAssociations = getModelForAssociations(sourceModel, relationIdMapping);
    const allFkMappings = modelForAssociations
      ? identifyForeignKeyFields(modelForAssociations, relationIdMapping)
      : {};
    const fkMappings = filterMappingsByExistingFields(allFkMappings, normalized);

    const lookupsNeeded = collectForeignKeyValues(normalized, fkMappings, true);
    const lookupResults =
      Object.keys(lookupsNeeded).length > 0 ? await performBulkLookups(lookupsNeeded) : {};

    const mapped = applyMappingsToAllRows(normalized, fkMappings, lookupResults);

    for (let i = 0; i < mapped.length; i++) {
      normalizeNestedIncludedModels(
        mapped[i],
        relationIdMapping,
        fkMappings,
        lookupResults,
        includeConfig,
      );
    }

    return mapped;
  }

  if (includeConfig && Array.isArray(includeConfig)) {
    for (let i = 0; i < normalized.length; i++) {
      normalizeNestedIncludedModels(normalized[i], relationIdMapping || [], {}, {}, includeConfig);
    }
  }

  return normalized;
}

function extractConfigParams(config) {
  return {
    model: config && config.model,
    req: config && config.req,
    res: config && config.res,
    options: (config && config.options) || {},
    modelOptions: (config && config.modelOptions) || {},
    idMapping: (config && config.idMapping) || 'id',
    useReqOptionsTransaction: !!(config && config.useReqOptionsTransaction),
    contextExtras: (config && config.contextExtras) || null,
    serialize: (config && config.serialize) || null,
    serializeRecord: (config && config.serializeRecord) || null,
    authorize: (config && config.authorize) || null,
    formatError: (config && config.formatError) || null,
    errorLogger: (config && config.errorLogger) || null,
    next: (config && config.next) || null,
  };
}

/**
 * Runs the configured `authorize` gate. Returns `true` when the call is allowed
 * (including when no `authorize` function is configured). The gate is denied on
 * any falsy return value, so an accidental `undefined` fails closed.
 * @param {Object} params - Resolved config params (includes `authorize`, `req`)
 * @param {Object} context - The operation context
 * @returns {Promise<boolean>} - Whether the call is authorized
 */
async function runAuthorize(params, context) {
  if (typeof params.authorize !== 'function') {
    return true;
  }
  const allowed = await params.authorize(params.req, context);
  return !!allowed;
}

/**
 * The payload returned when `authorize` denies a request. The operation
 * handlers recognize the `_apializeForbidden` marker and respond with 403.
 * @returns {Object} - The forbidden payload
 */
function buildForbiddenPayload(context) {
  const payload = { success: false, error: 'Forbidden', _apializeForbidden: true };
  // Lets the handler give `formatError` the context; never serialized.
  Object.defineProperty(payload, '_apializeContext', { value: context });
  return payload;
}

/**
 * Applies a per-record serializer to the records in the default envelope:
 * each row of `data` (list/search) and the `record` (single). Each record is
 * replaced by `serializeRecord(record, context)`. The envelope itself is
 * left intact — use `serialize` to reshape the envelope.
 * @param {Object} params - Resolved config params (includes `serializeRecord`)
 * @param {Object} context - The operation context
 * @param {*} payload - The default envelope
 * @returns {Promise<*>} - The payload with its records transformed
 */
async function applyRecordSerializer(params, context, payload) {
  const fn = params.serializeRecord;
  if (typeof fn !== 'function') {
    return payload;
  }
  if (!payload || typeof payload !== 'object') {
    return payload;
  }
  if (context._responseSent || context._rolledBack) {
    return payload;
  }
  if (params.res && params.res.headersSent) {
    return payload;
  }

  if (Array.isArray(payload.data)) {
    payload.data = await Promise.all(payload.data.map(row => fn(row, context)));
  }

  if (payload.record !== undefined && payload.record !== null) {
    payload.record = await fn(payload.record, context);
  }

  return payload;
}

/**
 * Applies a custom `serialize` function to produce the final response envelope.
 * The serializer receives `(req, context)` — with `context.payload` holding the
 * default envelope — and returns the object that becomes the response body.
 * When no serializer is configured, the default payload is returned unchanged.
 * @param {Object} params - Resolved config params (includes `serialize`, `req`)
 * @param {Object} context - The operation context
 * @param {*} defaultPayload - The default envelope the endpoint would return
 * @returns {Promise<*>} - The (possibly serialized) response body
 */
async function applySerialize(params, context, defaultPayload) {
  if (typeof params.serialize !== 'function') {
    return defaultPayload;
  }

  if (context._responseSent || context._rolledBack) {
    return defaultPayload;
  }
  if (params.res && params.res.headersSent) {
    return defaultPayload;
  }

  context.payload = defaultPayload;
  return await params.serialize(params.req, context);
}

async function setupTransaction(model, context, useReqOptionsTransaction, req) {
  if (!hasSequelize(model)) {
    return null;
  }

  const transaction = await model.sequelize.transaction();
  context.transaction = transaction;

  const shouldAddToReqOptions = useReqOptionsTransaction && req && req.apialize;
  if (shouldAddToReqOptions) {
    if (!req.apialize.options) {
      req.apialize.options = {};
    }
    req.apialize.options.transaction = transaction;
  }

  return transaction;
}

// Every pre hook's return value is added to context.allPreResults, in run
// order, and context.lastPreResult is the last hook's, even when it returned
// nothing.
async function executeSinglePreHook(preHook, context) {
  const isFunction = typeof preHook === 'function';
  if (isFunction) {
    const result = await preHook(context);
    context.allPreResults.push(result);
    context.lastPreResult = result;
  }
}

async function executePreHookArray(preHooks, context) {
  for (let i = 0; i < preHooks.length; i++) {
    const preHook = preHooks[i];
    await executeSinglePreHook(preHook, context);

    if (context._cancelled) {
      return;
    }
  }
}

async function executePreHooks(context, options) {
  const hasPreHooks = options.pre;
  if (!hasPreHooks) {
    return;
  }

  const isSingleFunction = typeof options.pre === 'function';
  if (isSingleFunction) {
    await executeSinglePreHook(options.pre, context);
    return;
  }

  const isArrayOfHooks = Array.isArray(options.pre);
  if (isArrayOfHooks) {
    await executePreHookArray(options.pre, context);
  }
}

async function executeSinglePostHook(postHook, context) {
  const isFunction = typeof postHook === 'function';
  if (isFunction) {
    await postHook(context);
  }
}

async function executePostHookArray(postHooks, context) {
  for (let i = 0; i < postHooks.length; i++) {
    const postHook = postHooks[i];
    await executeSinglePostHook(postHook, context);

    if (context._cancelled) {
      return;
    }
  }
}

async function executePostHooks(context, options) {
  const responseNotSent = !context._responseSent;
  const hasPostHooks = options.post;

  if (!responseNotSent || !hasPostHooks) {
    return;
  }

  const isSingleFunction = typeof options.post === 'function';
  if (isSingleFunction) {
    await options.post(context);
    return;
  }

  const isArrayOfHooks = Array.isArray(options.post);
  if (isArrayOfHooks) {
    await executePostHookArray(options.post, context);
  }
}

function canCommitTransaction(context, transaction) {
  const notRolledBack = !context._rolledBack;
  const hasTransaction = transaction;
  const hasCommitMethod = hasTransaction && typeof transaction.commit === 'function';

  return notRolledBack && hasCommitMethod;
}

async function commitTransaction(context, transaction) {
  const shouldCommit = canCommitTransaction(context, transaction);
  if (shouldCommit) {
    await transaction.commit();
  }
}

function determineReturnValue(context, result) {
  const hasPayload = typeof context.payload !== 'undefined';
  if (hasPayload) {
    return context.payload;
  }
  return result;
}

async function withTransactionAndHooks(config, run) {
  const params = extractConfigParams(config);

  const context = buildContext({
    req: params.req,
    res: params.res,
    model: params.model,
    options: params.options,
    modelOptions: params.modelOptions,
    idMapping: params.idMapping,
    formatError: params.formatError,
    errorLogger: params.errorLogger,
    next: params.next,
  });

  if (params.contextExtras) {
    applyContextExtras(context, params.contextExtras);
  }

  const authorized = await runAuthorize(params, context);
  if (!authorized) {
    return buildForbiddenPayload(context);
  }

  const transaction = await setupTransaction(
    params.model,
    context,
    params.useReqOptionsTransaction,
    params.req,
  );

  try {
    await executePreHooks(context, params.options);

    if (context._cancelled && !context._responseSent) {
      await rollbackTransaction(transaction);
      markContextAsRolledBack(context);
      return context._cancelResponse;
    }

    if (context._responseSent) {
      await rollbackTransaction(transaction);
      markContextAsRolledBack(context);
      return undefined;
    }

    const result = await run(context);

    // An error response (or hand-off to Express) ended the operation.
    if (context._responseSent) {
      if (!context._rolledBack) {
        await rollbackTransaction(transaction);
        markContextAsRolledBack(context);
      }
      return undefined;
    }

    await executePostHooks(context, params.options);

    if (context._cancelled && !context._responseSent) {
      await rollbackTransaction(transaction);
      markContextAsRolledBack(context);
      return context._cancelResponse;
    }

    await commitTransaction(context, transaction);

    const finalPayload = determineReturnValue(context, result);
    const recordSerialized = await applyRecordSerializer(params, context, finalPayload);
    return await applySerialize(params, context, recordSerialized);
  } catch (err) {
    await rollbackTransaction(transaction);
    throw err;
  }
}

async function withHooksOnly(config, run) {
  const params = extractConfigParams(config);

  const context = buildContext({
    req: params.req,
    res: params.res,
    model: params.model,
    options: params.options,
    modelOptions: params.modelOptions,
    idMapping: params.idMapping,
    formatError: params.formatError,
    errorLogger: params.errorLogger,
    next: params.next,
  });

  if (params.contextExtras) {
    applyContextExtras(context, params.contextExtras);
  }

  const authorized = await runAuthorize(params, context);
  if (!authorized) {
    return buildForbiddenPayload(context);
  }

  await executePreHooks(context, params.options);

  if (context._cancelled && !context._responseSent) {
    context._responseSent = true;
    return context._cancelResponse;
  }

  if (context._responseSent) {
    return undefined;
  }

  const result = await run(context);

  // An error response (or hand-off to Express) ended the operation.
  if (context._responseSent) {
    return undefined;
  }

  if (typeof context.payload === 'undefined' || context.payload === null) {
    context.payload = result;
  }
  await executePostHooks(context, params.options);

  if (context._cancelled && !context._responseSent) {
    context._responseSent = true;
    return context._cancelResponse;
  }

  const recordSerialized = await applyRecordSerializer(params, context, context.payload);
  return await applySerialize(params, context, recordSerialized);
}

/**
 * Finds the relationIdMapping entry for a model, matched by reference, model
 * name or table name.
 * @param {Array} relationIdMapping - The relation id mapping entries
 * @param {Object} targetModel - The Sequelize model to find
 * @returns {Object|undefined} The matching entry
 */
function findRelationMapping(relationIdMapping, targetModel) {
  if (!Array.isArray(relationIdMapping)) {
    return null;
  }

  return relationIdMapping.find(mapping => {
    if (mapping.model === targetModel) {
      return true;
    }

    if (mapping.model && targetModel) {
      if (mapping.model.name === targetModel.name) {
        return true;
      }
      if (mapping.model.tableName === targetModel.tableName) {
        return true;
      }
    }

    return false;
  });
}

/**
 * Checks if a field is a foreign key and has relationIdMapping configured
 * Returns mapping info if found, null otherwise
 */
function findForeignKeyMapping(fieldName, model, relationIdMapping) {
  if (!Array.isArray(relationIdMapping) || !model || !model.associations) {
    return null;
  }

  const associationNames = Object.keys(model.associations);
  for (let i = 0; i < associationNames.length; i++) {
    const association = model.associations[associationNames[i]];

    if (association.associationType === 'BelongsTo' && association.foreignKey === fieldName) {
      const targetModel = association.target;
      const mapping = findRelationMapping(relationIdMapping, targetModel);

      if (mapping && mapping.idField) {
        return {
          targetModel: targetModel,
          idField: mapping.idField,
          association: association,
        };
      }
    }
  }

  return null;
}

/**
 * Builds the error thrown when a foreign key value does not resolve to a
 * related record. The field and value are attached so the caller can swap in a
 * configured `relationNotFound` message.
 * @param {String} field - The internal foreign key column
 * @param {*} value - The external id that was supplied
 * @returns {Error} Error tagged `RELATION_NOT_FOUND` with the field and value
 */
function createRelationNotFoundError(field, value) {
  const error = new Error(
    `Related record not found for ${utils.sanitizeForError(field)} = '${utils.sanitizeForError(value)}'`,
  );
  return tagError(error, ERROR_CODES.RELATION_NOT_FOUND, { field, value });
}

/**
 * Looks up the internal ID for a related model using the external ID
 */
async function lookupInternalId(targetModel, externalIdField, externalIdValue, transaction) {
  const findOptions = {
    where: { [externalIdField]: externalIdValue },
    attributes: ['id'],
  };

  if (transaction) {
    findOptions.transaction = transaction;
  }

  const record = await targetModel.findOne(findOptions);
  if (!record) return null;
  return coerceIdValue(record.id);
}

/**
 * Reverse-maps foreign key fields from external IDs to internal IDs
 * Modifies the provided object in place
 */
async function reverseMapForeignKeys(provided, model, relationIdMapping, transaction) {
  if (!Array.isArray(relationIdMapping) || relationIdMapping.length === 0) {
    return;
  }

  const providedKeys = Object.keys(provided);
  const lookupPromises = [];

  for (let i = 0; i < providedKeys.length; i++) {
    const key = providedKeys[i];
    const value = provided[key];

    if (value == null) {
      continue;
    }

    const fkMapping = findForeignKeyMapping(key, model, relationIdMapping);
    if (fkMapping) {
      lookupPromises.push(
        lookupInternalId(fkMapping.targetModel, fkMapping.idField, value, transaction).then(
          internalId => ({ key, internalId, value }),
        ),
      );
    }
  }

  if (lookupPromises.length > 0) {
    const results = await Promise.all(lookupPromises);

    for (const result of results) {
      if (result.internalId === null) {
        throw createRelationNotFoundError(result.key, result.value);
      }
      provided[result.key] = result.internalId;
    }
  }
}

/**
 * Reverse-maps foreign key fields in an array of objects (for bulk operations)
 * Modifies the provided array in place
 */
function coerceIdValue(id) {
  if (typeof id === 'string') {
    const parsedInt = parseInt(id, 10);
    if (!isNaN(parsedInt) && String(parsedInt) === id) {
      return parsedInt;
    }
    const parsedFloat = parseFloat(id);
    if (!isNaN(parsedFloat)) {
      return parsedFloat;
    }
  }
  return id;
}

async function reverseMapForeignKeysInBulk(providedArray, model, relationIdMapping, transaction) {
  if (!Array.isArray(providedArray) || providedArray.length === 0) {
    return;
  }
  if (!Array.isArray(relationIdMapping) || relationIdMapping.length === 0) {
    return;
  }

  const fkFieldsByModelKey = {};
  const lookups = {};

  for (let i = 0; i < providedArray.length; i++) {
    const provided = providedArray[i];
    const keys = Object.keys(provided);

    for (let j = 0; j < keys.length; j++) {
      const key = keys[j];
      const value = provided[key];
      if (value == null) continue;

      const fkMapping = findForeignKeyMapping(key, model, relationIdMapping);
      if (!fkMapping) continue;

      const modelKey = fkMapping.targetModel.name || fkMapping.targetModel.tableName;
      if (!lookups[modelKey]) {
        lookups[modelKey] = {
          targetModel: fkMapping.targetModel,
          idField: fkMapping.idField,
          values: new Set(),
        };
        fkFieldsByModelKey[modelKey] = [];
      }
      lookups[modelKey].values.add(value);

      if (!fkFieldsByModelKey[modelKey].includes(key)) {
        fkFieldsByModelKey[modelKey].push(key);
      }
    }
  }

  const modelKeys = Object.keys(lookups);
  if (modelKeys.length === 0) return;

  const Op = getSequelizeOperator(model);
  const reverseMaps = {};

  await Promise.all(
    modelKeys.map(async modelKey => {
      const lookup = lookups[modelKey];
      const externalValues = Array.from(lookup.values);

      const findOptions = {
        where: { [lookup.idField]: { [Op.in]: externalValues } },
        attributes: ['id', lookup.idField],
        raw: true,
      };
      if (transaction) {
        findOptions.transaction = transaction;
      }

      const records = await lookup.targetModel.findAll(findOptions);

      const map = {};
      for (let i = 0; i < records.length; i++) {
        const extVal = records[i][lookup.idField];
        const intVal = coerceIdValue(records[i].id);
        map[extVal] = intVal;
      }
      reverseMaps[modelKey] = map;
    }),
  );

  for (let i = 0; i < providedArray.length; i++) {
    const provided = providedArray[i];

    for (let m = 0; m < modelKeys.length; m++) {
      const modelKey = modelKeys[m];
      const fields = fkFieldsByModelKey[modelKey];
      const map = reverseMaps[modelKey];

      for (let f = 0; f < fields.length; f++) {
        const key = fields[f];
        const value = provided[key];
        if (value == null) continue;

        const internalId = map[value];
        if (internalId === undefined) {
          throw createRelationNotFoundError(key, value);
        }
        provided[key] = internalId;
      }
    }
  }
}

/**
 * Extracts apialize configuration from a Sequelize model
 * @param {Object} model - Sequelize model
 * @param {String} operationType - The operation type (e.g., 'list', 'single', 'create')
 * @param {String} context - Optional context name within the operation (e.g., 'default', 'other_context')
 * @returns {Object} - Configuration object or empty object if not found
 */
function extractModelApializeConfig(model, operationType, context = 'default') {
  if (!model || !model.options || !model.options.apialize) {
    return {};
  }

  const apializeConfig = model.options.apialize;
  const config = {};

  // Each block is normalized before it is merged, never the merged result, so a
  // snake_case name in a higher-precedence block still beats a camelCase name in
  // a lower one.
  if (apializeConfig.default && typeof apializeConfig.default === 'object') {
    assignOptions(config, normalizeOptions(apializeConfig.default, OPTION_ALIASES));
  }

  if (apializeConfig[operationType]) {
    const operationConfig = apializeConfig[operationType];

    if (operationConfig.default && typeof operationConfig.default === 'object') {
      assignOptions(config, normalizeOptions(operationConfig.default, OPTION_ALIASES));
    }

    if (
      context !== 'default' &&
      operationConfig[context] &&
      typeof operationConfig[context] === 'object'
    ) {
      assignOptions(config, normalizeOptions(operationConfig[context], OPTION_ALIASES));
    }
  }

  delete config.modelOptions;

  return config;
}

/**
/**
 * Extracts `modelOptions` from apialize configuration
 * @param {Object} model - Sequelize model
 * @param {String} operationType - The operation type (e.g., 'list', 'single', 'create')
 * @param {String} context - Optional context name within the operation (e.g., 'default', 'other_context')
 * @returns {Object} - modelOptions object or empty object if not found
 */
function extractModelApializeModelOptions(model, operationType, context = 'default') {
  if (!model || !model.options || !model.options.apialize) {
    return {};
  }

  const apializeConfig = model.options.apialize;
  const modelOptions = {};

  // Model configuration is read here rather than through the option merge, so it
  // is normalized by hand — which is also what reports a deprecated name.
  const blockModelOptions = function (block) {
    if (!block || typeof block !== 'object') {
      return null;
    }
    const modelOptions = normalizeOptions(block).modelOptions;
    return modelOptions && typeof modelOptions === 'object' ? modelOptions : null;
  };

  const fromDefault = blockModelOptions(apializeConfig.default);
  if (fromDefault) {
    Object.assign(modelOptions, fromDefault);
  }

  if (apializeConfig[operationType]) {
    const operationConfig = apializeConfig[operationType];

    const fromOperationDefault = blockModelOptions(operationConfig.default);
    if (fromOperationDefault) {
      Object.assign(modelOptions, fromOperationDefault);
    }

    if (context !== 'default') {
      const fromContext = blockModelOptions(operationConfig[context]);
      if (fromContext) {
        Object.assign(modelOptions, fromContext);
      }
    }
  }

  return modelOptions;
}

/**
 * Options that accumulate across configuration levels instead of the more
 * specific level replacing them: each level's entries run after the earlier
 * levels'.
 */
const ACCUMULATED_OPTIONS = ['middleware', 'pre', 'post'];

/**
 * A hook option (a function or an array of them) as an array.
 * @param {Function|Array} value - The option value
 * @returns {Array} The value as an array
 */
function asHookList(value) {
  return Array.isArray(value) ? value : [value];
}

/**
 * Copies option values onto `target` like Object.assign, except that
 * `middleware`, `pre` and `post` accumulate: a later level's entries run after
 * the earlier levels' instead of replacing them, so adding middleware or a hook
 * at one level never drops one set at another.
 * @param {Object} target - Options merged so far (modified)
 * @param {Object} source - Options from the next, more specific level
 * @returns {Object} target
 */
function assignOptions(target, source) {
  if (!source || typeof source !== 'object') {
    return target;
  }
  Object.keys(source).forEach(key => {
    const accumulates =
      ACCUMULATED_OPTIONS.indexOf(key) !== -1 &&
      target[key] !== undefined &&
      target[key] !== null &&
      source[key] !== undefined &&
      source[key] !== null;
    if (accumulates) {
      target[key] = asHookList(target[key]).concat(asHookList(source[key]));
    } else {
      target[key] = source[key];
    }
  });
  return target;
}

/**
 * Resolves the flat option object for an operation from an instance-level
 * configuration created via `createApialize`. The instance config mirrors the
 * model-level apialize shape but is flat: a global `default` block applied to
 * every operation plus an optional per-operation block.
 *
 *   { default: { idMapping: 'uuid' }, search: { defaultPageSize: 25 } }
 *
 * `modelOptions` is resolved separately (see resolveInstanceModelOptions) and
 * is therefore stripped from the returned object.
 * @param {Object} instanceConfig - Instance-level defaults
 * @param {String} operationType - The operation type
 * @returns {Object} - Flat option object for the operation
 */
function resolveInstanceConfig(instanceConfig, operationType) {
  const out = {};
  if (!instanceConfig || typeof instanceConfig !== 'object') {
    return out;
  }

  if (instanceConfig.default && typeof instanceConfig.default === 'object') {
    assignOptions(out, normalizeOptions(instanceConfig.default, OPTION_ALIASES));
  }

  const operationBlock = operationType && instanceConfig[operationType];
  if (operationBlock && typeof operationBlock === 'object') {
    assignOptions(out, normalizeOptions(operationBlock, OPTION_ALIASES));
  }

  delete out.modelOptions;

  return out;
}

/**
 * Resolves which per-context block of a model's apialize configuration applies.
 * The context may be named at the call site or come from an instance-level
 * default, so it has to be read from both — the call site is more specific and
 * wins. The model's own configuration cannot name it, since the context is what
 * selects the block being read.
 * @param {Object} options - Call-site options
 * @param {Object} instanceOptions - Resolved instance-level option defaults
 * @returns {String} - The context name, or 'default'
 */
function resolveApializeContext(options, instanceOptions) {
  // Resolved before the option merge, so these objects are normalized here.
  const fromCallSite = options && normalizeOptions(options).apializeContext;
  if (fromCallSite) {
    return fromCallSite;
  }

  const fromInstance = instanceOptions && normalizeOptions(instanceOptions).apializeContext;
  if (fromInstance) {
    return fromInstance;
  }

  return 'default';
}

/**
 * Resolves the `modelOptions` for an operation from an instance-level
 * configuration. Global `default.modelOptions` is applied first, then the
 * per-operation `modelOptions`.
 * @param {Object} instanceConfig - Instance-level defaults
 * @param {String} operationType - The operation type
 * @returns {Object} - Merged modelOptions
 */
function resolveInstanceModelOptions(instanceConfig, operationType) {
  const out = {};
  if (!instanceConfig || typeof instanceConfig !== 'object') {
    return out;
  }

  const blockModelOptions = function (block) {
    if (!block || typeof block !== 'object') {
      return null;
    }
    const modelOptions = normalizeOptions(block).modelOptions;
    return modelOptions && typeof modelOptions === 'object' ? modelOptions : null;
  };

  const defaultModelOptions = blockModelOptions(instanceConfig.default);
  if (defaultModelOptions) {
    Object.assign(out, defaultModelOptions);
  }

  const operationBlock = operationType && instanceConfig[operationType];
  const operationModelOptions = blockModelOptions(operationBlock);
  if (operationModelOptions) {
    Object.assign(out, operationModelOptions);
  }

  return out;
}

/**
 * Merges model-based apialize configuration with user-provided options
 * Instance-level defaults are applied first, then model configuration, then
 * user options (most specific wins, except `middleware`, `pre` and `post`,
 * which accumulate in that order; see assignOptions):
 *
 *   instance defaults < model apialize config < call-site options
 *
 * @param {Object} model - Sequelize model
 * @param {Object} userOptions - User-provided options
 * @param {String} operationType - The operation type
 * @param {String} context - Optional context name
 * @param {Object} instanceOptions - Resolved instance-level option defaults
 * @returns {Object} - Merged configuration
 */
function mergeModelAndUserOptions(
  model,
  userOptions = {},
  operationType,
  context = 'default',
  instanceOptions = {},
) {
  const modelConfig = extractModelApializeConfig(model, operationType, context);
  const merged = {};

  assignOptions(merged, instanceOptions);

  assignOptions(merged, modelConfig);

  assignOptions(merged, normalizeOptions(userOptions, OPTION_ALIASES));

  return merged;
}

/**
 * Merges model-based `modelOptions` with user-provided `modelOptions`
 * Model configuration is applied first, then user options override
 * @param {Object} model - Sequelize model
 * @param {Object} userModelOptions - User-provided modelOptions
 * @param {String} operationType - The operation type
 * @param {String} context - Optional context name
 * @returns {Object} - Merged modelOptions
 */
function mergeModelAndUserModelOptions(
  model,
  userModelOptions = {},
  operationType,
  context = 'default',
  instanceModelOptions = {},
) {
  const modelLevelOptions = extractModelApializeModelOptions(model, operationType, context);
  const merged = {};

  Object.assign(merged, instanceModelOptions);

  Object.assign(merged, modelLevelOptions);

  Object.assign(merged, userModelOptions);

  return merged;
}

module.exports = {
  buildContext: buildContext,
  withTransactionAndHooks: withTransactionAndHooks,
  optionsWithTransaction: optionsWithTransaction,
  notFoundWithRollback: notFoundWithRollback,
  normalizeId: normalizeId,
  normalizeRows: normalizeRows,
  normalizeRowsWithForeignKeys: normalizeRowsWithForeignKeys,
  applyEndpointConfiguration: applyEndpointConfiguration,
  setContextWhere: setContextWhere,
  combineWithModelWhere: combineWithModelWhere,
  getSequelizeOperator: getSequelizeOperator,
  withHooksOnly: withHooksOnly,
  findRelationMapping: findRelationMapping,
  findForeignKeyMapping: findForeignKeyMapping,
  lookupInternalId: lookupInternalId,
  reverseMapForeignKeys: reverseMapForeignKeys,
  reverseMapForeignKeysInBulk: reverseMapForeignKeysInBulk,
  extractModelApializeConfig: extractModelApializeConfig,
  extractModelApializeModelOptions: extractModelApializeModelOptions,
  mergeModelAndUserOptions: mergeModelAndUserOptions,
  mergeModelAndUserModelOptions: mergeModelAndUserModelOptions,
  resolveInstanceConfig: resolveInstanceConfig,
  resolveInstanceModelOptions: resolveInstanceModelOptions,
  resolveApializeContext: resolveApializeContext,
  assignOptions: assignOptions,
};
