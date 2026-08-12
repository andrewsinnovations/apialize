const {
  mergeReqOptionsIntoModelOptions,
  sanitizeForError,
  isParanoidModel,
  shouldIncludeDeleted,
} = require('../utils');
const { normalizeRowsWithForeignKeys } = require('../operationUtils');
const {
  validateColumnExists,
  validateDataType,
  buildResponse,
  resolveIncludedAttribute,
  getModelAttributes,
  isFlattenedField,
  mapFlattenedFieldToIncludePath,
} = require('../listUtils');
const {
  resolveAliasToInternal,
  checkFieldAllowed,
} = require('../fieldAliasUtils');
const { runRecordProvider } = require('./recordProvider');

class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
    this.statusCode = 400;
  }
}

/**
 * Retrieves the Sequelize Operators object from a model instance.
 * Falls back to requiring sequelize directly if not found on the model.
 *
 * @param {Object} model - The Sequelize model instance
 * @returns {Object} The Sequelize Operators (Op) object
 */
function getSequelizeOp(model) {
  if (model && model.sequelize) {
    if (model.sequelize.constructor && model.sequelize.constructor.Op) {
      return model.sequelize.constructor.Op;
    }
    if (model.sequelize.Sequelize && model.sequelize.Sequelize.Op) {
      return model.sequelize.Sequelize.Op;
    }
  }

  try {
    return require('sequelize').Op;
  } catch (_error) {
    return {};
  }
}

/**
 * Gets the database dialect from a Sequelize model.
 *
 * @param {Object} model - The Sequelize model instance
 * @returns {string|null} The dialect string (e.g., 'postgres', 'mysql') or null
 */
function getDatabaseDialect(model) {
  if (
    model &&
    model.sequelize &&
    typeof model.sequelize.getDialect === 'function'
  ) {
    return model.sequelize.getDialect();
  }
  return null;
}

/**
 * Returns case-insensitive operators based on the database dialect.
 * PostgreSQL supports native iLike, other dialects fall back to like with patterns.
 *
 * @param {string} dialect - The database dialect
 * @param {Object} Op - The Sequelize Operators object
 * @returns {Object} Object containing like and notLike operators
 */
function getCaseInsensitiveOperators(dialect, Op) {
  const isPostgres = dialect === 'postgres';
  const caseInsensitiveLike = isPostgres ? Op.iLike || Op.like : Op.like;
  const caseInsensitiveNotLike = isPostgres
    ? Op.notILike || Op.notLike
    : Op.notLike;

  return {
    like: caseInsensitiveLike,
    notLike: caseInsensitiveNotLike,
  };
}

/**
 * Finds a relation mapping entry that matches the provided model.
 * Matches are performed by reference, name, or tableName.
 *
 * @param {Array} relationIdMapping - Array of relation mapping configurations
 * @param {Object} foundModel - The Sequelize model to find
 * @returns {Object|null} The matching relation mapping or null
 */
function findRelationMapping(relationIdMapping, foundModel) {
  if (!Array.isArray(relationIdMapping)) {
    return null;
  }

  return relationIdMapping.find((mapping) => {
    if (mapping.model === foundModel) {
      return true;
    }

    if (mapping.model && foundModel) {
      if (mapping.model.name === foundModel.name) {
        return true;
      }
      if (mapping.model.tableName === foundModel.tableName) {
        return true;
      }
    }

    return false;
  });
}

/**
 * Builds an aliased path for a column based on resolved alias information.
 *
 * @param {Object} resolved - The resolved attribute information containing aliasPath
 * @param {string} actualColumn - The actual column name
 * @returns {string} The built alias path
 */
function buildAliasPath(resolved, actualColumn) {
  const aliasPrefix = resolved.aliasPath.split('.').slice(0, -1).join('.');

  if (aliasPrefix) {
    return `${aliasPrefix}.${actualColumn}`;
  }

  return actualColumn;
}

/**
 * Resolves a column reference that targets an included/related model.
 * Handles ID field remapping through relationIdMapping.
 *
 * @param {Object} model - The base Sequelize model
 * @param {Array} includes - Array of include configurations
 * @param {string} key - The column key with dot notation
 * @param {Array} relationIdMapping - Relation ID mapping configurations
 * @returns {Object} Resolved field context or error object
 */
function resolveIncludedModelColumn(model, includes, key, relationIdMapping) {
  const resolved = resolveIncludedAttribute(model, includes, key);
  if (!resolved) {
    return { error: `Invalid column '${sanitizeForError(key)}'` };
  }

  const parts = key.split('.');
  let actualColumn = parts[parts.length - 1];
  let outKey;
  let validateColumn = actualColumn;
  let attribute = resolved.attribute;

  if (actualColumn === 'id') {
    const relationMapping = findRelationMapping(
      relationIdMapping,
      resolved.foundModel
    );

    if (relationMapping && relationMapping.id_field) {
      actualColumn = relationMapping.id_field;
      const newAliasPath = buildAliasPath(resolved, actualColumn);
      outKey = `$${newAliasPath}$`;
      validateColumn = actualColumn;
      const attrs = getModelAttributes(resolved.foundModel);
      attribute = attrs && attrs[actualColumn];
    } else {
      outKey = `$${resolved.aliasPath}$`;
    }
  } else {
    outKey = `$${resolved.aliasPath}$`;
  }

  return {
    outKey,
    validateModel: resolved.foundModel,
    validateColumn,
    attribute,
  };
}

/**
 * Processes a field that may be part of a flattened configuration.
 *
 * @param {string} key - The field key
 * @param {Object} flattening - Flattening configuration
 * @param {Object} model - The Sequelize model
 * @param {Array} includes - Array of include configurations
 * @param {Array} relationIdMapping - Relation ID mapping configurations
 * @returns {Object} Flattened field processing result
 */
function processFieldForFlattening(
  key,
  flattening,
  model,
  includes,
  relationIdMapping
) {
  if (!flattening || typeof key !== 'string') {
    return { isFlattened: false };
  }

  if (!isFlattenedField(key, flattening)) {
    return { isFlattened: false };
  }

  const includePath = mapFlattenedFieldToIncludePath(key, flattening);
  if (!includePath) {
    return { isFlattened: false };
  }

  const resolved = resolveIncludedModelColumn(
    model,
    includes,
    includePath,
    relationIdMapping
  );
  if (resolved.error) {
    return { isFlattened: true, error: resolved.error };
  }

  return {
    isFlattened: true,
    outKey: resolved.outKey,
    validateModel: resolved.validateModel,
    validateColumn: resolved.validateColumn,
    attribute: resolved.attribute,
  };
}

/**
 * Processes a field that references an included model via dot notation.
 *
 * @param {string} key - The field key with potential dot notation
 * @param {Object} model - The Sequelize model
 * @param {Array} includes - Array of include configurations
 * @param {Array} relationIdMapping - Relation ID mapping configurations
 * @returns {Object} Processing result indicating if includes were found
 */
function processFieldForIncludes(key, model, includes, relationIdMapping) {
  if (typeof key !== 'string' || !key.includes('.')) {
    return { hasIncludes: false };
  }

  const resolved = resolveIncludedModelColumn(
    model,
    includes,
    key,
    relationIdMapping
  );
  if (resolved.error) {
    return { hasIncludes: true, error: resolved.error };
  }

  return {
    hasIncludes: true,
    outKey: resolved.outKey,
    validateModel: resolved.validateModel,
    validateColumn: resolved.validateColumn,
    attribute: resolved.attribute,
  };
}

/**
 * Finds foreign key relation mapping for a field that represents a BelongsTo association.
 * Used to handle external ID filtering on foreign key fields.
 *
 * @param {string} fieldName - The field/column name
 * @param {Object} model - The Sequelize model
 * @param {Array} relationIdMapping - Relation ID mapping configurations
 * @returns {Object|null} Foreign key relation mapping or null
 */
function findForeignKeyRelationMapping(fieldName, model, relationIdMapping) {
  if (!Array.isArray(relationIdMapping) || !model || !model.associations) {
    return null;
  }

  const associationNames = Object.keys(model.associations);
  for (let i = 0; i < associationNames.length; i++) {
    const association = model.associations[associationNames[i]];

    if (
      association.associationType === 'BelongsTo' &&
      association.foreignKey === fieldName
    ) {
      const targetModel = association.target;
      const mapping = findRelationMapping(relationIdMapping, targetModel);

      if (mapping && mapping.id_field) {
        return {
          targetModel: targetModel,
          idField: mapping.id_field,
          association: association,
        };
      }
    }
  }

  return null;
}

/**
 * Resolves the full context for a field, checking flattening, includes, and base model.
 *
 * @param {string} key - The field key
 * @param {Object} model - The Sequelize model
 * @param {Array} includes - Array of include configurations
 * @param {Array} relationIdMapping - Relation ID mapping configurations
 * @param {Object} flattening - Flattening configuration
 * @returns {Object} Resolved field context
 */
function resolveFieldContext(
  key,
  model,
  includes,
  relationIdMapping,
  flattening
) {
  const flattenedResult = processFieldForFlattening(
    key,
    flattening,
    model,
    includes,
    relationIdMapping
  );
  if (flattenedResult.error) {
    return flattenedResult;
  }
  if (flattenedResult.isFlattened) {
    return flattenedResult;
  }

  const includesResult = processFieldForIncludes(
    key,
    model,
    includes,
    relationIdMapping
  );
  if (includesResult.error) {
    return includesResult;
  }
  if (includesResult.hasIncludes) {
    return includesResult;
  }

  const attrs = getModelAttributes(model);
  return {
    outKey: key,
    validateModel: model,
    validateColumn: key,
    attribute: attrs && attrs[key],
  };
}

/**
 * Builds a predicate for a field filter, handling operators and foreign key relations.
 * Validates the field is allowed and resolves aliases to internal column names.
 *
 * @param {Object} model - The Sequelize model
 * @param {string} key - The field key
 * @param {*} rawVal - The raw filter value
 * @param {Object} Op - The Sequelize Operators
 * @param {Array} includes - Array of include configurations
 * @param {Array} relationIdMapping - Relation ID mapping configurations
 * @param {Object} flattening - Flattening configuration
 * @param {Array} allowFilteringOn - Allowed fields for filtering
 * @param {Array} blockFilteringOn - Blocked fields for filtering
 * @param {Object} aliases - Field alias mappings
 * @returns {Object} The built predicate or error object
 */
function buildFieldPredicate(
  model,
  key,
  rawVal,
  Op,
  includes,
  relationIdMapping,
  flattening,
  allowFilteringOn,
  blockFilteringOn,
  aliases
) {
  const dialect = getDatabaseDialect(model);
  const operators = getCaseInsensitiveOperators(dialect, Op);

  const fieldCheck = checkFieldAllowed(
    key,
    allowFilteringOn,
    blockFilteringOn,
    aliases
  );
  if (!fieldCheck.allowed) {
    return { error: fieldCheck.error };
  }

  const internalKey = resolveAliasToInternal(key, aliases);

  const fkMapping = findForeignKeyRelationMapping(
    internalKey,
    model,
    relationIdMapping
  );
  if (fkMapping) {
    const alias =
      fkMapping.association.as || fkMapping.association.associationAccessor;

    let externalIdWhere;
    if (rawVal && typeof rawVal === 'object' && !Array.isArray(rawVal)) {
      const operatorMapping = getOperatorMapping(Op, operators);
      externalIdWhere = {};

      const opKeys = Object.keys(rawVal);

      for (let i = 0; i < opKeys.length; i++) {
        const opKey = opKeys[i];
        const opValue = rawVal[opKey];

        if (Object.prototype.hasOwnProperty.call(operatorMapping, opKey)) {
          const sequelizeOp = operatorMapping[opKey];
          const transformedValue = transformOperatorValue(opKey, opValue);
          externalIdWhere[sequelizeOp] = transformedValue;
        }
      }

      if (
        Object.keys(externalIdWhere).length === 0 &&
        Object.getOwnPropertySymbols(externalIdWhere).length === 0
      ) {
        externalIdWhere = rawVal;
      }
    } else {
      externalIdWhere = rawVal;
    }

    const hasOperators =
      typeof externalIdWhere === 'object' &&
      !Array.isArray(externalIdWhere) &&
      Object.getOwnPropertySymbols(externalIdWhere).length > 0;

    if (hasOperators) {
      const predicate = {};
      predicate.__requiredInclude = {
        model: fkMapping.targetModel,
        as: alias,
        attributes: [],
        required: false,
        where: {
          [fkMapping.idField]: externalIdWhere,
        },
      };
      return predicate;
    } else {
      const predicate = {
        [`$${alias}.${fkMapping.idField}$`]: externalIdWhere,
      };

      predicate.__requiredInclude = {
        model: fkMapping.targetModel,
        as: alias,
        attributes: [],
        required: false,
      };

      return predicate;
    }
  }

  const fieldContext = resolveFieldContext(
    internalKey,
    model,
    includes,
    relationIdMapping,
    flattening
  );
  if (fieldContext.error) {
    return fieldContext;
  }

  const { outKey, validateModel, validateColumn, attribute } = fieldContext;

  if (rawVal && typeof rawVal === 'object' && !Array.isArray(rawVal)) {
    return buildObjectPredicate(
      rawVal,
      key,
      outKey,
      validateModel,
      validateColumn,
      Op,
      operators,
      attribute
    );
  }

  return buildEqualityPredicate(
    rawVal,
    key,
    outKey,
    validateModel,
    validateColumn,
    attribute,
    operators
  );
}

/**
 * Returns a mapping of external filter operators to Sequelize operators.
 *
 * @param {Object} Op - The Sequelize Operators
 * @param {Object} operators - Case-insensitive operators
 * @returns {Object} Operator mapping from external names to Sequelize symbols
 */
function getOperatorMapping(Op, operators) {
  return {
    eq: Op.eq,
    '=': Op.eq,
    ieq: operators.like,
    neq: Op.ne,
    '!=': Op.ne,
    gt: Op.gt,
    '>': Op.gt,
    gte: Op.gte,
    '>=': Op.gte,
    lt: Op.lt,
    '<': Op.lt,
    lte: Op.lte,
    '<=': Op.lte,
    in: Op.in,
    not_in: Op.notIn,
    contains: Op.like,
    icontains: operators.like,
    not_contains: Op.notLike,
    not_icontains: operators.notLike,
    starts_with: Op.like,
    ends_with: Op.like,
    not_starts_with: Op.notLike,
    not_ends_with: Op.notLike,
    is_true: Op.eq,
    is_false: Op.eq,
    is_null: Op.is,
    not_null: Op.not,
  };
}

/**
 * Escapes special LIKE pattern characters in a value.
 *
 * @param {*} value - The value to escape
 * @returns {string} The escaped value
 */
function escapeLikeValue(value) {
  return String(value).replace(/[%_\\]/g, '\\$&');
}

/**
 * Transforms an external operator value for use in SQL queries.
 * Handles LIKE patterns and boolean/null transformations.
 *
 * @param {string} operatorKey - The operator key
 * @param {*} value - The raw operator value
 * @returns {*} The transformed value
 */
function transformOperatorValue(operatorKey, value) {
  if (operatorKey === 'contains' || operatorKey === 'not_contains') {
    return `%${escapeLikeValue(value)}%`;
  }
  if (operatorKey === 'icontains' || operatorKey === 'not_icontains') {
    return `%${escapeLikeValue(value)}%`;
  }
  if (operatorKey === 'starts_with' || operatorKey === 'not_starts_with') {
    return `${escapeLikeValue(value)}%`;
  }
  if (operatorKey === 'ends_with' || operatorKey === 'not_ends_with') {
    return `%${escapeLikeValue(value)}`;
  }
  if (operatorKey === 'is_true') {
    return true;
  }
  if (operatorKey === 'is_false') {
    return false;
  }
  if (operatorKey === 'is_null' || operatorKey === 'not_null') {
    return null;
  }
  return value;
}

/**
 * Builds a predicate for object-style filter values with operators.
 * Validates that is_empty/not_empty only apply to string types.
 *
 * @param {Object} rawVal - The raw filter value object with operators
 * @param {string} key - The original field key
 * @param {string} outKey - The output column key
 * @param {Object} validateModel - The model to validate against
 * @param {string} validateColumn - The column to validate
 * @param {Object} Op - The Sequelize Operators
 * @param {Object} operators - Case-insensitive operators
 * @param {Object} attribute - The Sequelize attribute definition
 * @returns {Object} The built predicate or error object
 */
function buildObjectPredicate(
  rawVal,
  key,
  outKey,
  validateModel,
  validateColumn,
  Op,
  operators,
  attribute
) {
  if (!validateColumnExists(validateModel, validateColumn)) {
    return { error: `Invalid column '${sanitizeForError(key)}'` };
  }

  const operatorMapping = getOperatorMapping(Op, operators);
  const sequelizeOperators = {};

  for (const operatorKey of Object.keys(rawVal)) {
    const value = rawVal[operatorKey];

    if (operatorKey === 'is_empty' || operatorKey === 'not_empty') {
      if (!isStringType(attribute)) {
        return {
          error: `'${operatorKey}' operator only applies to string fields ('${sanitizeForError(key)}')`,
        };
      }
      if (operatorKey === 'is_empty') {
        sequelizeOperators[Op.or] = [{ [Op.is]: null }, { [Op.eq]: '' }];
      } else {
        sequelizeOperators[Op.and] = [{ [Op.not]: null }, { [Op.ne]: '' }];
      }
      continue;
    }

    if (!Object.prototype.hasOwnProperty.call(operatorMapping, operatorKey)) {
      continue;
    }

    const sequelizeOp = operatorMapping[operatorKey];
    const transformedValue = transformOperatorValue(operatorKey, value);
    sequelizeOperators[sequelizeOp] = transformedValue;
  }

  if (Reflect.ownKeys(sequelizeOperators).length === 0) {
    return {};
  }

  if (!Array.isArray(rawVal.in) && rawVal.in !== undefined) {
    const valueToValidate = (rawVal && rawVal.in && rawVal.in[0]) || rawVal.in;
    if (!validateDataType(validateModel, validateColumn, valueToValidate)) {
      return { error: `Invalid value for '${sanitizeForError(key)}'` };
    }
  }

  return { [outKey]: sequelizeOperators };
}

/**
 * Determines if a Sequelize attribute is a string type.
 * Used to validate operators that only apply to strings.
 *
 * @param {Object} attribute - The Sequelize attribute definition
 * @returns {boolean} True if the attribute is a string type
 */
function isStringType(attribute) {
  if (!attribute || !attribute.type || !attribute.type.constructor) {
    return false;
  }

  const typeName = String(attribute.type.constructor.name).toLowerCase();
  const stringTypes = ['string', 'text', 'char', 'varchar'];

  return stringTypes.includes(typeName);
}

/**
 * Builds an equality predicate for simple (non-object) filter values.
 * For string fields, uses case-insensitive LIKE matching.
 *
 * @param {*} rawVal - The raw filter value
 * @param {string} key - The original field key
 * @param {string} outKey - The output column key
 * @param {Object} validateModel - The model to validate against
 * @param {string} validateColumn - The column to validate
 * @param {Object} attribute - The Sequelize attribute definition
 * @param {Object} operators - Case-insensitive operators
 * @returns {Object} The built predicate or error object
 */
function buildEqualityPredicate(
  rawVal,
  key,
  outKey,
  validateModel,
  validateColumn,
  attribute,
  operators
) {
  if (!validateColumnExists(validateModel, validateColumn)) {
    return { error: `Invalid column '${sanitizeForError(key)}'` };
  }

  if (!validateDataType(validateModel, validateColumn, rawVal)) {
    return { error: `Invalid value for '${sanitizeForError(key)}'` };
  }

  if (isStringType(attribute)) {
    return { [outKey]: { [operators.like]: rawVal } };
  }

  return { [outKey]: rawVal };
}

/**
 * Merges source properties into target, handling both string and symbol keys.
 *
 * @param {Object} target - The target object to merge into
 * @param {Object} source - The source object to merge from
 */
function mergeObjectProperties(target, source) {
  const stringKeys = Object.keys(source);
  const symbolKeys = Object.getOwnPropertySymbols(source);
  const allKeys = [...stringKeys, ...symbolKeys];

  for (const key of allKeys) {
    if (
      target[key] &&
      typeof target[key] === 'object' &&
      typeof source[key] === 'object'
    ) {
      target[key] = Object.assign({}, target[key], source[key]);
    } else {
      target[key] = source[key];
    }
  }
}

/**
 * Processes AND-combined filters by building predicates for each sub-filter.
 * Errors from nested calls are propagated to the caller.
 *
 * @param {Object} filters - The filters object containing 'and' array
 * @param {Object} model - The Sequelize model
 * @param {Object} Op - The Sequelize Operators
 * @param {Array} includes - Array of include configurations
 * @param {Array} relationIdMapping - Relation ID mapping configurations
 * @param {Object} flattening - Flattening configuration
 * @param {Array} allowFilteringOn - Allowed fields for filtering
 * @param {Array} blockFilteringOn - Blocked fields for filtering
 * @param {Object} aliases - Field alias mappings
 * @returns {Object} The combined WHERE predicate
 */
function processAndFilters(
  filters,
  model,
  Op,
  includes,
  relationIdMapping,
  flattening,
  allowFilteringOn,
  blockFilteringOn,
  aliases
) {
  const parts = [];

  for (const item of filters.and) {
    const subWhere = buildWhere(
      model,
      item,
      Op,
      includes,
      relationIdMapping,
      flattening,
      allowFilteringOn,
      blockFilteringOn,
      aliases
    );

    if (subWhere && subWhere.__error) {
      return subWhere;
    }

    if (subWhere && Reflect.ownKeys(subWhere).length) {
      parts.push(subWhere);
    }
  }

  if (parts.length === 0) {
    return {};
  }

  if (parts.length === 1) {
    return parts[0];
  }

  return { [Op.and]: parts };
}

/**
 * Processes OR-combined filters by building predicates for each sub-filter.
 * Errors from nested calls are propagated to the caller.
 *
 * @param {Object} filters - The filters object containing 'or' array
 * @param {Object} model - The Sequelize model
 * @param {Object} Op - The Sequelize Operators
 * @param {Array} includes - Array of include configurations
 * @param {Array} relationIdMapping - Relation ID mapping configurations
 * @param {Object} flattening - Flattening configuration
 * @param {Array} allowFilteringOn - Allowed fields for filtering
 * @param {Array} blockFilteringOn - Blocked fields for filtering
 * @param {Object} aliases - Field alias mappings
 * @returns {Object} The combined WHERE predicate
 */
function processOrFilters(
  filters,
  model,
  Op,
  includes,
  relationIdMapping,
  flattening,
  allowFilteringOn,
  blockFilteringOn,
  aliases
) {
  const parts = [];

  for (const item of filters.or) {
    const subWhere = buildWhere(
      model,
      item,
      Op,
      includes,
      relationIdMapping,
      flattening,
      allowFilteringOn,
      blockFilteringOn,
      aliases
    );

    if (subWhere && subWhere.__error) {
      return subWhere;
    }

    if (subWhere && Reflect.ownKeys(subWhere).length) {
      parts.push(subWhere);
    }
  }

  if (parts.length === 0) {
    return {};
  }

  return { [Op.or]: parts };
}

/**
 * Processes implicit AND filters - object keys at the top level that are ANDed together.
 * Handles field predicates and collects required includes for foreign key relations.
 *
 * @param {Object} filters - The filters object
 * @param {Object} model - The Sequelize model
 * @param {Object} Op - The Sequelize Operators
 * @param {Array} includes - Array of include configurations
 * @param {Array} relationIdMapping - Relation ID mapping configurations
 * @param {Object} flattening - Flattening configuration
 * @param {Array} allowFilteringOn - Allowed fields for filtering
 * @param {Array} blockFilteringOn - Blocked fields for filtering
 * @param {Object} aliases - Field alias mappings
 * @returns {Object} The combined WHERE predicate
 */
function processImplicitAndFilters(
  filters,
  model,
  Op,
  includes,
  relationIdMapping,
  flattening,
  allowFilteringOn,
  blockFilteringOn,
  aliases
) {
  const keys = Object.keys(filters);
  const andParts = [];
  const requiredIncludes = [];

  for (const key of keys) {
    if (key === 'and' || key === 'or') {
      continue;
    }

    const value = filters[key];

    if (key === 'and' && Array.isArray(value)) {
      continue;
    }
    if (key === 'or' && Array.isArray(value)) {
      continue;
    }

    const predicate = buildFieldPredicate(
      model,
      key,
      value,
      Op,
      includes,
      relationIdMapping,
      flattening,
      allowFilteringOn,
      blockFilteringOn,
      aliases
    );

    if (predicate && predicate.error) {
      return { __error: predicate.error };
    }

    if (predicate && Reflect.ownKeys(predicate).length) {
      if (predicate.__requiredInclude) {
        requiredIncludes.push(predicate.__requiredInclude);
        delete predicate.__requiredInclude;
      }

      andParts.push(predicate);
    }
  }

  if (andParts.length === 0) {
    return requiredIncludes.length > 0
      ? { __whereTree: {}, __requiredIncludes: requiredIncludes }
      : {};
  }

  let result;
  if (andParts.length === 1) {
    result = andParts[0];
  } else {
    const merged = {};
    for (const part of andParts) {
      mergeObjectProperties(merged, part);
    }
    result = merged;
  }

  if (requiredIncludes.length > 0) {
    return {
      __whereTree: result,
      __requiredIncludes: requiredIncludes,
    };
  }

  return result;
}

/**
 * Builds the WHERE clause from filter input, handling AND/OR/explicit operators.
 * Delegates to specialized processor functions based on filter structure.
 *
 * @param {Object} model - The Sequelize model
 * @param {Object} filters - The filter object from the request
 * @param {Object} Op - The Sequelize Operators
 * @param {Array} includes - Array of include configurations
 * @param {Array} relationIdMapping - Relation ID mapping configurations
 * @param {Object} flattening - Flattening configuration
 * @param {Array} allowFilteringOn - Allowed fields for filtering
 * @param {Array} blockFilteringOn - Blocked fields for filtering
 * @param {Object} aliases - Field alias mappings
 * @returns {Object} The built WHERE predicate
 */
function buildWhere(
  model,
  filters,
  Op,
  includes,
  relationIdMapping,
  flattening,
  allowFilteringOn,
  blockFilteringOn,
  aliases
) {
  if (!filters || typeof filters !== 'object') {
    return {};
  }

  if (Array.isArray(filters.and)) {
    return processAndFilters(
      filters,
      model,
      Op,
      includes,
      relationIdMapping,
      flattening,
      allowFilteringOn,
      blockFilteringOn,
      aliases
    );
  }

  if (Array.isArray(filters.or)) {
    return processOrFilters(
      filters,
      model,
      Op,
      includes,
      relationIdMapping,
      flattening,
      allowFilteringOn,
      blockFilteringOn,
      aliases
    );
  }

  return processImplicitAndFilters(
    filters,
    model,
    Op,
    includes,
    relationIdMapping,
    flattening,
    allowFilteringOn,
    blockFilteringOn,
    aliases
  );
}

/**
 * Normalizes ordering input to always return an array of ordering items.
 *
 * @param {*} ordering - The ordering input (array, object, or null/undefined)
 * @returns {Array} Array of ordering items
 */
function normalizeOrderingItems(ordering) {
  if (!ordering) {
    return [];
  }

  if (Array.isArray(ordering)) {
    return ordering;
  }

  return [ordering];
}

/**
 * Extracts the column name from an ordering item.
 *
 * @param {Object} item - The ordering item object
 * @returns {string|undefined} The column name or undefined
 */
function extractOrderColumn(item) {
  return item.order_by || item.orderby || item.column || item.field;
}

/**
 * Normalizes the order direction to ASC or DESC.
 *
 * @param {Object} item - The ordering item object
 * @param {string} defaultOrderDir - The default direction if not specified
 * @returns {string} 'ASC' or 'DESC'
 */
function normalizeOrderDirection(item, defaultOrderDir) {
  const direction = item.direction || item.dir || defaultOrderDir || 'ASC';
  return String(direction).toUpperCase() === 'DESC' ? 'DESC' : 'ASC';
}

/**
 * Resolves a column name to an internal ID mapping if applicable.
 *
 * @param {string} column - The column name
 * @param {string} idMapping - The ID mapping to substitute if column is 'id'
 * @returns {string} The resolved column name
 */
function resolveOrderColumnName(column, idMapping) {
  if (column === 'id' && idMapping) {
    return idMapping;
  }
  return column;
}

/**
 * Builds the include chain for ordering on related models.
 *
 * @param {Object} resolved - The resolved attribute information
 * @param {Array} parts - The split column path parts
 * @returns {Array} Include chain for ordering
 */
function buildIncludeChain(resolved, parts) {
  if (Array.isArray(resolved.includeChain)) {
    return resolved.includeChain.map((c) => ({ model: c.model, as: c.as }));
  }

  return [
    {
      model: resolved.foundModel,
      as: parts.slice(0, -1).join('.') || parts[0],
    },
  ];
}

/**
 * Processes an order column that references an included/related model.
 * Handles ID field remapping through relationIdMapping.
 *
 * @param {Object} model - The base Sequelize model
 * @param {string} columnName - The column name with dot notation
 * @param {Array} includes - Array of include configurations
 * @param {Array} relationIdMapping - Relation ID mapping configurations
 * @returns {Object} Processing result with includeChain and attribute
 */
function processIncludedOrderColumn(
  model,
  columnName,
  includes,
  relationIdMapping
) {
  const resolved = resolveIncludedAttribute(model, includes || [], columnName);
  if (!resolved) {
    return { error: `Invalid order column '${sanitizeForError(columnName)}'` };
  }

  const parts = columnName.split('.');
  let attribute = parts[parts.length - 1];

  if (attribute === 'id') {
    const relationMapping = findRelationMapping(
      relationIdMapping,
      resolved.foundModel
    );
    if (relationMapping && relationMapping.id_field) {
      attribute = relationMapping.id_field;
    }
  }

  const includeChain = buildIncludeChain(resolved, parts);
  return { includeChain, attribute };
}

/**
 * Processes an ordering item that may be a flattened field.
 *
 * @param {string} columnName - The column name
 * @param {Object} flattening - Flattening configuration
 * @param {Object} model - The Sequelize model
 * @param {Array} includes - Array of include configurations
 * @param {Array} relationIdMapping - Relation ID mapping configurations
 * @param {string} direction - The sort direction
 * @returns {Object} Processing result
 */
function processOrderItemForFlattening(
  columnName,
  flattening,
  model,
  includes,
  relationIdMapping,
  direction
) {
  if (!flattening || typeof columnName !== 'string') {
    return { processed: false };
  }

  if (!isFlattenedField(columnName, flattening)) {
    return { processed: false };
  }

  const includePath = mapFlattenedFieldToIncludePath(columnName, flattening);
  if (!includePath) {
    return { processed: false };
  }

  const result = processIncludedOrderColumn(
    model,
    includePath,
    includes,
    relationIdMapping
  );
  if (result.error) {
    return { processed: true, error: result.error };
  }

  return {
    processed: true,
    orderClause: [...result.includeChain, result.attribute, direction],
  };
}

/**
 * Processes an ordering item that references an included model.
 *
 * @param {string} columnName - The column name
 * @param {Object} model - The Sequelize model
 * @param {Array} includes - Array of include configurations
 * @param {Array} relationIdMapping - Relation ID mapping configurations
 * @param {string} direction - The sort direction
 * @returns {Object} Processing result
 */
function processOrderItemForIncludes(
  columnName,
  model,
  includes,
  relationIdMapping,
  direction
) {
  if (typeof columnName !== 'string' || !columnName.includes('.')) {
    return { processed: false };
  }

  const result = processIncludedOrderColumn(
    model,
    columnName,
    includes,
    relationIdMapping
  );
  if (result.error) {
    return { processed: true, error: result.error };
  }

  return {
    processed: true,
    orderClause: [...result.includeChain, result.attribute, direction],
  };
}

/**
 * Builds the ordering array for Sequelize find options.
 * Validates fields against allow/block lists and resolves aliases.
 *
 * @param {Object} model - The Sequelize model
 * @param {*} ordering - The ordering configuration
 * @param {string} defaultOrderBy - Default column to order by
 * @param {string} defaultOrderDir - Default sort direction
 * @param {string} idMapping - ID field mapping
 * @param {Array} includes - Array of include configurations
 * @param {Array} relationIdMapping - Relation ID mapping configurations
 * @param {Object} flattening - Flattening configuration
 * @param {Array} allowOrderingOn - Allowed fields for ordering
 * @param {Array} blockOrderingOn - Blocked fields for ordering
 * @param {Object} aliases - Field alias mappings
 * @returns {Array} Array of Sequelize order clauses
 */
function buildOrdering(
  model,
  ordering,
  defaultOrderBy,
  defaultOrderDir,
  idMapping,
  includes,
  relationIdMapping,
  flattening,
  allowOrderingOn,
  blockOrderingOn,
  aliases
) {
  const items = normalizeOrderingItems(ordering);
  const orderClauses = [];

  for (const item of items) {
    if (!item || typeof item !== 'object') {
      continue;
    }

    const column = extractOrderColumn(item);
    if (!column) {
      continue;
    }

    const fieldCheck = checkFieldAllowed(
      column,
      allowOrderingOn,
      blockOrderingOn,
      aliases
    );
    if (!fieldCheck.allowed) {
      return { error: fieldCheck.error };
    }

    const direction = normalizeOrderDirection(item, defaultOrderDir);

    const resolvedColumn = resolveOrderColumnName(column, idMapping);
    const internalColumn = resolveAliasToInternal(resolvedColumn, aliases);

    const flattenedResult = processOrderItemForFlattening(
      internalColumn,
      flattening,
      model,
      includes,
      relationIdMapping,
      direction
    );
    if (flattenedResult.error) {
      return flattenedResult;
    }
    if (flattenedResult.processed) {
      orderClauses.push(flattenedResult.orderClause);
      continue;
    }

    const includesResult = processOrderItemForIncludes(
      internalColumn,
      model,
      includes,
      relationIdMapping,
      direction
    );
    if (includesResult.error) {
      return includesResult;
    }
    if (includesResult.processed) {
      orderClauses.push(includesResult.orderClause);
      continue;
    }

    if (!validateColumnExists(model, internalColumn)) {
      return { error: `Invalid order column '${sanitizeForError(column)}'` };
    }
    orderClauses.push([internalColumn, direction]);
  }

  if (orderClauses.length === 0) {
    const effectiveOrderBy = resolveOrderColumnName(defaultOrderBy, idMapping);
    const internalOrderBy = resolveAliasToInternal(effectiveOrderBy, aliases);
    orderClauses.push([internalOrderBy, defaultOrderDir || 'ASC']);
  }

  return orderClauses;
}

/**
 * Extracts search parameters from the request body.
 *
 * @param {Object} body - The request body
 * @returns {Object} Object containing filters, ordering, and paging
 */
function extractSearchParameters(body) {
  return {
    filters: body.filtering || {},
    ordering: body.ordering || null,
    paging: body.paging || {},
  };
}

/**
 * Processes pagination parameters from the request.
 * Enforces maximum page size limits.
 *
 * @param {Object} paging - The paging configuration
 * @param {number} defaultPageSize - Default page size if not specified
 * @param {number} maxPageSize - Maximum allowed page size
 * @returns {Object} Object with page and pageSize
 */
function processPaging(paging, defaultPageSize, maxPageSize) {
  let page = parseInt(paging.page, 10);
  if (isNaN(page) || page < 1) {
    page = 1;
  }

  let pageSize = parseInt(paging.size ?? paging.page_size, 10);
  if (isNaN(pageSize) || pageSize < 1) {
    pageSize = defaultPageSize;
  }
  if (maxPageSize > 0) {
    pageSize = Math.min(pageSize, maxPageSize);
  }

  return { page, pageSize };
}

/**
 * Gets includes from the request context, merging with model scope includes.
 *
 * @param {Object} req - The Express request object
 * @param {Object} model - The Sequelize model
 * @returns {Array} Array of include configurations
 */
function getIncludesFromContext(req, model) {
  let includes = req.apialize.options.include || [];

  if (model && model._scope && model._scope.include) {
    const scopeIncludes = Array.isArray(model._scope.include)
      ? model._scope.include
      : [model._scope.include];

    if (Array.isArray(includes)) {
      includes = [...includes, ...scopeIncludes];
    } else {
      includes = [...scopeIncludes, includes];
    }
  }

  return includes;
}

/**
 * Logs bad request details in development environment.
 *
 * @param {string} message - The warning message
 * @param {Error} error - The error object
 * @param {Object} body - The request body
 * @param {Object} req - The Express request object
 */
function logBadRequest(message, error, body, req) {
  if (process.env.NODE_ENV === 'development') {
    console.warn(
      `[Apialize] ${message}: ${error}. Body:`,
      JSON.stringify(body, null, 2),
      `URL: ${req.originalUrl}`
    );
  }
}

/**
 * Checks if any filters reference included/related model fields.
 *
 * @param {Object} filters - The filters object
 * @returns {boolean} True if included fields are referenced
 */
function hasIncludedFieldsInFilters(filters) {
  if (!filters || typeof filters !== 'object') {
    return false;
  }

  if (Array.isArray(filters.and)) {
    return filters.and.some((item) => hasIncludedFieldsInFilters(item));
  }

  if (Array.isArray(filters.or)) {
    return filters.or.some((item) => hasIncludedFieldsInFilters(item));
  }

  const keys = Object.keys(filters);
  for (const key of keys) {
    if (key === 'and' || key === 'or') {
      continue;
    }
    if (typeof key === 'string' && key.includes('.')) {
      return true;
    }
  }

  return false;
}

/**
 * Checks if any ordering items reference included/related model fields.
 *
 * @param {*} ordering - The ordering configuration
 * @returns {boolean} True if included fields are referenced
 */
function hasIncludedFieldsInOrdering(ordering) {
  if (!ordering) {
    return false;
  }

  const items = Array.isArray(ordering) ? ordering : [ordering];

  for (const item of items) {
    if (!item || typeof item !== 'object') {
      continue;
    }

    const column = item.order_by || item.orderby || item.column || item.field;
    if (typeof column === 'string' && column.includes('.')) {
      return true;
    }
  }

  return false;
}

/**
 * Configures subquery options based on filtering/flattening requirements.
 * Disables subqueries when ordering/filtering on included fields.
 *
 * @param {Object} config - The search configuration
 * @param {Object} filters - The filters object
 * @param {*} ordering - The ordering configuration
 * @param {Object} req - The Express request object
 */
function configureSubqueryOptions(config, filters, ordering, req) {
  if (!config.disableSubqueryOnIncludeRequest) {
    return;
  }

  const hasIncludedFiltering = hasIncludedFieldsInFilters(filters);
  const hasIncludedOrdering = hasIncludedFieldsInOrdering(ordering);
  const hasFlattening = !!config.flattening;

  if (hasIncludedFiltering || hasIncludedOrdering || hasFlattening) {
    req.apialize.options.subQuery = false;
  }
}

/**
 * Processes a search request, building query options and executing the search.
 * Handles filters, ordering, pagination, and result normalization.
 *
 * When the endpoint was built from a records function rather than a model
 * (`context.provider`), the resolved paging is handed to that function instead
 * and the response is built from the records it returns — see
 * `./recordProvider`.
 *
 * @param {Object} context - The operation context
 * @param {Object} context.provider - A records function standing in for the model
 * @param {Object} config - The search configuration
 * @param {Object} req - The Express request object
 * @param {Object} _res - The Express response object (unused)
 * @returns {Object} The search response with results and metadata
 * @throws {ValidationError} If the request is invalid
 */
async function processSearchRequest(context, config, req, _res) {
  const body = (req && req.body) || {};
  const { filters, ordering, paging } = extractSearchParameters(body);

  const mergedReqOptions = mergeReqOptionsIntoModelOptions(
    req,
    context.modelOptions
  );
  req.apialize.options = mergedReqOptions;

  const { page, pageSize } = processPaging(
    paging,
    config.defaultPageSize,
    config.maxPageSize
  );

  // Paging precedence: defaults -> model config -> endpoint config -> user input
  // -> pre hook. The pre hook is the most specific layer, so only apply the
  // resolved paging when the pre hook did not already set it.
  if (req.apialize.options.limit === undefined) {
    req.apialize.options.limit = pageSize;
  }
  if (req.apialize.options.offset === undefined) {
    req.apialize.options.offset = (page - 1) * pageSize;
  }

  // Report the paging that was actually applied (which may have been overridden
  // by a pre hook) in the response metadata.
  const effectivePageSize = req.apialize.options.limit;
  const effectiveOffset = req.apialize.options.offset || 0;
  const effectivePage =
    effectivePageSize > 0
      ? Math.floor(effectiveOffset / effectivePageSize) + 1
      : page;

  // A records function stands in for the model: it supplies the rows the query
  // would have returned, and the response is built from those instead.
  if (context.provider) {
    return await runRecordProvider(context, config, req, {
      filters: filters,
      ordering: ordering,
      countOnly: !!body.count_only,
      page: effectivePage,
      pageSize: effectivePageSize,
    });
  }

  const includes = getIncludesFromContext(req, context.model);

  if (config.flattening) {
    const { validateFlatteningConfig } = require('../listUtils');
    const validation = validateFlatteningConfig(
      config.flattening,
      context.model,
      includes
    );

    if (!validation.isValid) {
      logBadRequest(
        'Flattening validation failed',
        validation.error,
        body,
        req
      );
      throw new ValidationError('Bad request');
    }

    if (validation.autoCreated) {
      req.apialize.options.include = includes;
    }
  }

  const Op = getSequelizeOp(context.model);

  if (isParanoidModel(context.model) && config.allowIncludeDeleted !== false) {
    if (shouldIncludeDeleted(req)) {
      req.apialize.options.paranoid = false;
    }
  }

  configureSubqueryOptions(config, filters, ordering, req);

  const whereResult = buildWhere(
    context.model,
    filters || {},
    Op,
    includes,
    config.relation_id_mapping,
    config.flattening,
    config.allowFilteringOn,
    config.blockFilteringOn,
    config.aliases
  );

  let whereTree = whereResult;
  let requiredIncludes = [];

  if (whereResult && whereResult.__whereTree) {
    whereTree = whereResult.__whereTree;
    requiredIncludes = whereResult.__requiredIncludes || [];
  }

  if (whereTree && whereTree.__error) {
    logBadRequest('Search bad request', whereTree.__error, body, req);
    throw new ValidationError('Bad request');
  }

  if (requiredIncludes.length > 0) {
    const currentIncludes = req.apialize.options.include || [];
    const includeMap = new Map();

    currentIncludes.forEach((inc) => {
      const key = inc.as || (inc.association && inc.association.as);
      if (key) {
        includeMap.set(key, inc);
      }
    });

    requiredIncludes.forEach((reqInc) => {
      const key = reqInc.as || (reqInc.association && reqInc.association.as);
      if (key) {
        const existing = includeMap.get(key);
        if (existing) {
          if (reqInc.where) {
            if (existing.where) {
              existing.where = Object.assign({}, existing.where, reqInc.where);
            } else {
              existing.where = reqInc.where;
            }
          }
          if (reqInc.attributes && reqInc.attributes.length === 0) {
            existing.attributes = [];
          }
        } else {
          currentIncludes.push(reqInc);
          includeMap.set(key, reqInc);
        }
      }
    });

    req.apialize.options.include = currentIncludes;

    if (config.disableSubqueryOnIncludeRequest) {
      req.apialize.options.subQuery = false;
    }
  }

  if (Reflect.ownKeys(whereTree).length) {
    const existingWhere = req.apialize.options.where || {};

    if (config.flattening) {
      const cleanedWhere = {};
      for (const [key, value] of Object.entries(existingWhere)) {
        const isFlattened = isFlattenedField(key, config.flattening);
        if (!isFlattened) {
          cleanedWhere[key] = value;
        }
      }

      const hasExistingConstraints = Reflect.ownKeys(cleanedWhere).length > 0;
      if (hasExistingConstraints) {
        req.apialize.options.where = {
          [Op.and]: [cleanedWhere, whereTree],
        };
      } else {
        req.apialize.options.where = whereTree;
      }
    } else {
      const hasExistingConstraints = Reflect.ownKeys(existingWhere).length > 0;
      if (hasExistingConstraints) {
        req.apialize.options.where = {
          [Op.and]: [existingWhere, whereTree],
        };
      } else {
        req.apialize.options.where = whereTree;
      }
    }
  }

  // Count-only mode: skip ordering, pagination, and row fetching
  if (body.count_only) {
    const countOptions = {};
    if (req.apialize.options.where) {
      countOptions.where = req.apialize.options.where;
    }
    if (req.apialize.options.include) {
      countOptions.include = req.apialize.options.include;
    }

    const count = await context.model.count(countOptions);

    return {
      success: true,
      meta: {
        paging: {
          count: count,
        },
      },
    };
  }

  // Ordering precedence: defaults -> model config -> endpoint config -> user input
  // -> pre hook. The pre hook is the most specific layer, so only resolve and apply
  // ordering from user input / config defaults when the pre hook did not set it.
  if (req.apialize.options.order === undefined) {
    const orderArray = buildOrdering(
      context.model,
      ordering,
      config.defaultOrderBy,
      config.defaultOrderDir,
      config.id_mapping,
      includes,
      config.relation_id_mapping,
      config.flattening,
      config.allowOrderingOn,
      config.blockOrderingOn,
      config.aliases
    );

    if (orderArray && orderArray.error) {
      logBadRequest('Search bad request', orderArray.error, body, req);
      throw new ValidationError('Bad request');
    }

    req.apialize.options.order = orderArray;
  }

  const result = await context.model.findAndCountAll(req.apialize.options);

  const normalizeRowsFn = async (rows, idMappingParam) => {
    return await normalizeRowsWithForeignKeys(
      rows,
      idMappingParam,
      config.relation_id_mapping,
      context.model,
      req.apialize.options.include
    );
  };

  const response = await buildResponse(
    result,
    effectivePage,
    effectivePageSize,
    undefined,
    config.metaShowFilters || false,
    config.metaShowOrdering,
    false,
    req,
    config.id_mapping,
    normalizeRowsFn,
    config.flattening,
    config.aliases
  );

  return response;
}

module.exports = {
  processSearchRequest,
};
