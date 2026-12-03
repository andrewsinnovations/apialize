const { resolveAliasToInternal, resolveAliasToExternal } = require('./fieldAliasUtils');
const { ERROR_CODES, tagError } = require('./errorResponses');
const { sanitizeForError } = require('./utils');

/**
 * Query parameters that single, update, patch and destroy (and related bulk
 * delete) copy into the where clause are client-chosen conditions. These
 * helpers record which where keys came from the query string and check them
 * against the operation's allowFilteringOn / blockFilteringOn lists, the same
 * lists list and search apply to their filters.
 */

const QUERY_FILTER_KEYS = '_apializeQueryFilterKeys';

/**
 * Records that `key` was copied from the query string into the where clause.
 * Kept on the request, since req.apialize is rebuilt by each apializeContext.
 *
 * @param {Object} req - Express request
 * @param {String} key - The query parameter name
 */
function recordQueryFilterKey(req, key) {
  if (!req) {
    return;
  }
  if (!req[QUERY_FILTER_KEYS]) {
    Object.defineProperty(req, QUERY_FILTER_KEYS, { value: new Set(), writable: true });
  }
  req[QUERY_FILTER_KEYS].add(key);
}

/**
 * The query parameters copied into the where clause for this request.
 *
 * @param {Object} req - Express request
 * @returns {String[]} The keys
 */
function getQueryFilterKeys(req) {
  return req && req[QUERY_FILTER_KEYS] ? Array.from(req[QUERY_FILTER_KEYS]) : [];
}

/**
 * Finds the model attribute a query key refers to: by alias, attribute name
 * or database column name.
 *
 * @param {Object} attributes - The model's raw attributes
 * @param {String} key - The query parameter name
 * @param {String} internal - The key after alias resolution
 * @returns {String|null} The attribute name, or null if there is none
 */
function findAttribute(attributes, key, internal) {
  if (Object.prototype.hasOwnProperty.call(attributes, internal)) {
    return internal;
  }
  if (Object.prototype.hasOwnProperty.call(attributes, key)) {
    return key;
  }
  const names = Object.keys(attributes);
  for (let i = 0; i < names.length; i++) {
    const field = attributes[names[i]] && attributes[names[i]].field;
    if (field === key || field === internal) {
      return names[i];
    }
  }
  return null;
}

/**
 * Every name a column goes by, so an allow/block list entry matches it
 * whichever one the client or the developer used.
 *
 * @param {String} key - The query parameter name
 * @param {String} internal - The key after alias resolution
 * @param {String} attributeName - The model attribute name
 * @param {Object} attribute - The model attribute definition
 * @param {Object} aliases - External -> internal field aliases
 * @returns {String[]} The names
 */
function columnNames(key, internal, attributeName, attribute, aliases) {
  const names = [key, internal, attributeName, resolveAliasToExternal(attributeName, aliases)];
  if (attribute && attribute.field) {
    names.push(attribute.field);
  }
  return names;
}

function badQueryFilter(key, reason) {
  const error = new Error('Bad request');
  error.statusCode = 400;
  return tagError(error, ERROR_CODES.INVALID_QUERY, { field: key, reason });
}

/**
 * Checks the query parameters copied into the where clause: each must name a
 * column of the model and be allowed by allowFilteringOn / blockFilteringOn.
 * A key given as an alias or a database column name is renamed to the
 * attribute name in the where clause, unless that key is already set.
 *
 * @param {Object} model - Sequelize model
 * @param {Object} req - Express request
 * @param {Object} config - Operation config (allowFilteringOn, blockFilteringOn, aliases)
 * @param {String[]} [ignoreKeys] - Query parameters that are not filters (bulk delete's `confirm`)
 * @throws {Error} 400 INVALID_QUERY for an unknown or disallowed column
 */
function assertQueryFiltersAllowed(model, req, config, ignoreKeys) {
  const keys = getQueryFilterKeys(req);
  if (keys.length === 0 || !model) {
    return;
  }

  const attributes = model.rawAttributes || {};
  const aliases = config.aliases;
  const allow = config.allowFilteringOn;
  const block = config.blockFilteringOn;
  const where =
    req.apialize && req.apialize.options && req.apialize.options.where
      ? req.apialize.options.where
      : null;

  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (ignoreKeys && ignoreKeys.indexOf(key) !== -1) {
      continue;
    }

    const internal = resolveAliasToInternal(key, aliases);
    const attributeName = findAttribute(attributes, key, internal);
    if (!attributeName) {
      throw badQueryFilter(key, `Invalid column '${sanitizeForError(key)}'`);
    }

    const names = columnNames(key, internal, attributeName, attributes[attributeName], aliases);
    const isBlocked = Array.isArray(block) && names.some(name => block.indexOf(name) !== -1);
    const isAllowed = !Array.isArray(allow) || names.some(name => allow.indexOf(name) !== -1);
    if (isBlocked || !isAllowed) {
      throw badQueryFilter(key, `Field '${sanitizeForError(key)}' is not allowed`);
    }

    const hasKey = where && Object.prototype.hasOwnProperty.call(where, key);
    const hasTarget = where && Object.prototype.hasOwnProperty.call(where, attributeName);
    if (attributeName !== key && hasKey && !hasTarget) {
      where[attributeName] = where[key];
      delete where[key];
    }
  }
}

const COMPARISON_OPERATORS = [
  'eq',
  '=',
  'neq',
  '!=',
  'gt',
  '>',
  'gte',
  '>=',
  'lt',
  '<',
  'lte',
  '<=',
];

/**
 * Checks the values of list-style filters, which list does not: a value of the
 * wrong type for an equality or comparison (`?views:gt=abc`) is compared as
 * given there, which on a delete could match more than intended. Here it is a
 * 400.
 *
 * @param {Object} model - Sequelize model
 * @param {Object} filters - Filters from setupFilteringParameters
 * @param {Object} aliases - External -> internal field aliases
 * @returns {Error|null} A 400 INVALID_QUERY error, or null
 */
function checkFilterValues(model, filters, aliases) {
  const { validateDataType } = require('./listUtils');
  const fields = Object.keys(filters);
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i];
    const value = filters[field];
    const column = resolveAliasToInternal(field, aliases);
    const isOperatorMap = value && typeof value === 'object' && !Array.isArray(value);
    const checked = isOperatorMap
      ? Object.keys(value)
          .filter(operator => COMPARISON_OPERATORS.indexOf(operator) !== -1)
          .map(operator => value[operator])
      : [].concat(value);
    for (let j = 0; j < checked.length; j++) {
      if (!validateDataType(model, column, checked[j])) {
        return badQueryFilter(field, `Invalid value for '${sanitizeForError(field)}'`);
      }
    }
  }
  return null;
}

/**
 * Builds the where clause for a client's list-style query filters, as `list`
 * reads them: `?field=value` and `?field:operator=value` (`gt`, `in`,
 * `icontains`, `isNull` and the rest), checked against allowFilteringOn /
 * blockFilteringOn and resolved through aliases. Used by related bulk delete.
 * Only the model's own columns can be filtered on.
 *
 * Returns the error instead of throwing it, so the caller can build the where
 * early (for the context pre hooks see) and report the error later in the
 * request lifecycle, after `authorize`.
 *
 * @param {Object} model - Sequelize model
 * @param {Object} req - Express request
 * @param {Object} config - Operation config (allowFilteringOn, blockFilteringOn, aliases)
 * @param {String[]} [ignoreKeys] - Query parameters that are not filters (`confirm`)
 * @returns {{ where: Object|null, error: Error|null }} The where (null when
 *   there are no filters) or a 400 INVALID_QUERY error
 */
function buildListStyleFilterWhere(model, req, config, ignoreKeys) {
  // Required here: these modules depend on this one through utils.
  const { normalizeQuery } = require('./requestAliases');
  const { setupFilteringParameters } = require('./operations/listProcessor');
  const { buildWhere, getSequelizeOp } = require('./operations/searchProcessor');

  const query = Object.assign({}, normalizeQuery((req && req.query) || {}));
  (ignoreKeys || []).forEach(key => delete query[key]);

  const filters = setupFilteringParameters(query, true);
  if (Object.keys(filters).length === 0) {
    return { where: null, error: null };
  }

  const valueError = checkFilterValues(model, filters, config.aliases);
  if (valueError) {
    return { where: null, error: valueError };
  }

  // A repeated parameter (?status=a&status=b) means `in`.
  Object.keys(filters).forEach(field => {
    if (Array.isArray(filters[field])) {
      filters[field] = { in: filters[field] };
    }
  });

  const { checkFilterLimits } = require('./filterLimits');
  const limitError = checkFilterLimits(filters, config);
  if (limitError) {
    return { where: null, error: badQueryFilter(null, limitError) };
  }

  const result = buildWhere(
    model,
    filters,
    getSequelizeOp(model),
    [],
    null,
    null,
    config.allowFilteringOn,
    config.blockFilteringOn,
    config.aliases,
  );

  const tree = result && result.__whereTree ? result.__whereTree : result;
  if (tree && tree.__error) {
    return { where: null, error: badQueryFilter(null, tree.__error) };
  }
  const needsIncludes = result && result.__requiredIncludes && result.__requiredIncludes.length > 0;
  if (needsIncludes) {
    return {
      where: null,
      error: badQueryFilter(null, 'Filtering on related models is not supported here'),
    };
  }
  return { where: tree, error: null };
}

module.exports = {
  buildListStyleFilterWhere,
  recordQueryFilterKey,
  getQueryFilterKeys,
  assertQueryFiltersAllowed,
};
