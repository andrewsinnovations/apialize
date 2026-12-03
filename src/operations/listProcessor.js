/**
 * @fileoverview List operation processor for handling list/listAll API requests.
 * Processes query parameters for pagination, filtering, and ordering.
 */

const { processSearchRequest } = require('./searchProcessor');
const { normalizeOptions } = require('../optionAliases');
const { normalizeQuery, normalizeFilterOperator } = require('../requestAliases');

/** @const {Object} Default configuration options for list operations */
const LIST_DEFAULTS = {
  middleware: [],
  allowFiltering: true,
  allowOrdering: true,
  allowFilteringOn: null,
  blockFilteringOn: null,
  allowOrderingOn: null,
  blockOrderingOn: null,
  metaShowFilters: false,
  metaShowOrdering: false,
  defaultPageSize: 100,
  maxPageSize: 1000,
  maxFilterConditions: 500,
  maxInListSize: 1000,
  defaultOrderBy: 'id',
  defaultOrderDir: 'ASC',
  pre: null,
  post: null,
  relationIdMapping: null,
  disableSubqueryOnIncludeRequest: true,
  flattening: null,
  aliases: null,
};

/**
 * Extracts a valid page number from the query.
 * @param {Object} query - The request query object
 * @param {string} query['api:page'] - The requested page number
 * @returns {number} A valid page number (minimum 1)
 */
function extractValidPage(query) {
  const page = parseInt(query['api:page'], 10);
  if (isNaN(page) || page < 1) {
    return 1;
  }
  return page;
}

/**
 * Calculates the effective page size, preferring model configuration over defaults.
 * @param {Object} modelCfg - Model-specific configuration
 * @param {number} [modelCfg.pageSize] - Configured page size
 * @param {Object} listOptions - List operation options
 * @param {number} listOptions.defaultPageSize - Default page size if not configured
 * @returns {number} The effective page size to use
 */
function calculateEffectivePageSize(modelCfg, listOptions) {
  if (Number.isInteger(modelCfg.pageSize) && modelCfg.pageSize > 0) {
    return modelCfg.pageSize;
  }
  return listOptions.defaultPageSize;
}

/**
 * Extracts and validates the page size from the query, respecting maximum limits.
 * @param {Object} query - The request query object
 * @param {string} query['api:pageSize'] - The requested page size
 * @param {number} effectivePageSize - The calculated effective page size
 * @param {number} maxPageSize - The maximum allowed page size
 * @returns {number} A valid page size (at least 1, capped at maxPageSize if positive)
 */
function extractValidPageSize(query, effectivePageSize, maxPageSize) {
  const pageSize = parseInt(query['api:pageSize'], 10);
  if (isNaN(pageSize) || pageSize < 1) {
    return effectivePageSize;
  }
  if (maxPageSize > 0) {
    return Math.min(pageSize, maxPageSize);
  }
  return pageSize;
}

/**
 * Sets up pagination parameters from the request query.
 * @param {Object} query - The request query object
 * @param {Object} modelCfg - Model configuration
 * @param {Object} listOptions - List operation options
 * @returns {Object} Object containing page and size properties
 */
function setupPagingParameters(query, modelCfg, listOptions) {
  const page = extractValidPage(query);
  const effectivePageSize = calculateEffectivePageSize(modelCfg, listOptions);
  const pageSize = extractValidPageSize(query, effectivePageSize, listOptions.maxPageSize);

  return {
    page: page,
    size: pageSize,
  };
}

/**
 * Extracts the raw order by clause from query or model configuration.
 * @param {Object} query - The request query object
 * @param {string} query['api:orderBy'] - The requested order by clause
 * @param {Object} modelCfg - Model configuration
 * @param {string} modelCfg.orderBy - Default order by from model config
 * @param {boolean} allowOrdering - Whether ordering is allowed
 * @returns {string|undefined} The raw order by clause
 */
function extractRawOrderBy(query, modelCfg, allowOrdering) {
  if (allowOrdering) {
    return query['api:orderBy'] || modelCfg.orderBy;
  }
  return modelCfg.orderBy;
}

/**
 * Extracts and normalizes the global sort direction.
 * @param {Object} query - The request query object
 * @param {string} query['api:orderDir'] - The requested order direction
 * @param {Object} modelCfg - Model configuration
 * @param {string} modelCfg.orderDir - Default order direction from model config
 * @param {boolean} allowOrdering - Whether ordering is allowed
 * @param {string} defaultOrderDir - Fallback default direction
 * @returns {string} Normalized direction ('ASC' or 'DESC')
 */
function extractGlobalDirection(query, modelCfg, allowOrdering, defaultOrderDir) {
  let direction = defaultOrderDir;

  if (modelCfg.orderDir) {
    direction = modelCfg.orderDir;
  }

  if (allowOrdering && query['api:orderDir']) {
    direction = query['api:orderDir'];
  }

  const normalized = direction.toString().toUpperCase();
  return normalized === 'DESC' ? 'DESC' : 'ASC';
}

/**
 * Parses a single order by field, extracting column name and direction.
 * Supports +/- prefixes for explicit direction override.
 * @param {string} field - The field specification (may include +/- prefix)
 * @param {string} globalDir - The global sort direction
 * @returns {Object|null} Object with orderBy and direction, or null if empty
 */
function parseOrderByField(field, globalDir) {
  const trimmed = field.toString().trim();
  if (!trimmed) {
    return null;
  }

  const firstChar = trimmed.charAt(0);
  let columnName = trimmed;
  let direction;

  if (firstChar === '-') {
    columnName = trimmed.slice(1);
    direction = 'DESC';
  } else if (firstChar === '+') {
    columnName = trimmed.slice(1);
    direction = 'ASC';
  } else {
    direction = globalDir === 'DESC' ? 'DESC' : 'ASC';
  }

  return {
    orderBy: columnName,
    direction: direction,
  };
}

/**
 * Builds an array of ordering specifications from a comma-separated string.
 * @param {string} rawOrderBy - Comma-separated list of fields
 * @param {string} globalDir - The global sort direction
 * @returns {Array|null} Array of ordering objects, or null if empty
 */
function buildOrderingArray(rawOrderBy, globalDir) {
  if (!rawOrderBy) {
    return null;
  }

  const splitFields = rawOrderBy.split(',');
  const orderingArray = [];

  for (let i = 0; i < splitFields.length; i++) {
    const field = splitFields[i];
    const parsedField = parseOrderByField(field, globalDir);
    if (parsedField) {
      orderingArray.push(parsedField);
    }
  }

  if (orderingArray.length > 0) {
    return orderingArray;
  }
  return null;
}

/**
 * Sets up ordering parameters from the request query.
 * @param {Object} query - The request query object
 * @param {Object} modelCfg - Model configuration
 * @param {Object} listOptions - List operation options
 * @returns {Array} Array of ordering specifications
 */
function setupOrderingParameters(query, modelCfg, listOptions) {
  const rawOrderBy = extractRawOrderBy(query, modelCfg, listOptions.allowOrdering);
  const globalDir = extractGlobalDirection(
    query,
    modelCfg,
    listOptions.allowOrdering,
    listOptions.defaultOrderDir,
  );

  const orderingArray = buildOrderingArray(rawOrderBy, globalDir);

  if (orderingArray) {
    return orderingArray;
  }

  return [
    {
      orderBy: listOptions.defaultOrderBy,
      direction: listOptions.defaultOrderDir,
    },
  ];
}

/**
 * Processes values for in/notIn operators, splitting comma-separated strings.
 * @param {*} value - The raw filter value
 * @returns {string[]} Array of trimmed, non-empty values
 */
function processInOperatorValue(value) {
  const stringValue = String(value);
  const splitValues = stringValue.split(',');
  const trimmedValues = [];

  for (let i = 0; i < splitValues.length; i++) {
    const trimmed = splitValues[i].trim();
    if (trimmed.length > 0) {
      trimmedValues.push(trimmed);
    }
  }

  return trimmedValues;
}

/**
 * Processes a filter value based on the operator type.
 * @param {string} operator - The filter operator
 * @param {*} value - The raw filter value
 * @returns {string[]|*} Processed value (array for in/notIn, original otherwise)
 */
function processFilterValue(operator, value) {
  if (operator === 'in' || operator === 'notIn') {
    return processInOperatorValue(value);
  }
  return value;
}

/**
 * Processes a field:operator style filter key.
 * @param {string} key - The filter key (e.g., 'name:like')
 * @param {*} value - The filter value
 * @param {Object} filtering - The accumulating filter object
 */
function processFieldOperatorFilter(key, value, filtering) {
  const lastColonIndex = key.lastIndexOf(':');
  const fieldName = key.slice(0, lastColonIndex);
  const operator = normalizeFilterOperator(key.slice(lastColonIndex + 1));

  if (!filtering[fieldName]) {
    filtering[fieldName] = {};
  }

  const searchValue = processFilterValue(operator, value);
  filtering[fieldName][operator] = searchValue;
}

/**
 * Determines if a query parameter is a valid filter key.
 * @param {string} key - The query parameter key
 * @param {*} value - The query parameter value
 * @returns {boolean} True if this is a valid filter (not api: prefixed, not undefined)
 */
function isValidFilterKey(key, value) {
  const isApiKey = key.startsWith('api:');
  const hasUndefinedValue = value === undefined;

  return !isApiKey && !hasUndefinedValue;
}

/**
 * Extracts filtering parameters from the request query.
 * @param {Object} query - The request query object
 * @param {boolean} allowFiltering - Whether filtering is allowed
 * @returns {Object} Object containing filter criteria
 */
function setupFilteringParameters(query, allowFiltering) {
  const filtering = {};

  if (!allowFiltering) {
    return filtering;
  }

  const queryKeys = Object.keys(query);
  for (let i = 0; i < queryKeys.length; i++) {
    const key = queryKeys[i];
    const value = query[key];

    if (!isValidFilterKey(key, value)) {
      continue;
    }

    const hasOperator = key.includes(':');
    if (hasOperator) {
      processFieldOperatorFilter(key, value, filtering);
    } else {
      filtering[key] = value;
    }
  }

  return filtering;
}

/**
 * Checks if the request is for count-only mode.
 * @param {Object} query - The request query object
 * @param {string} query['api:countOnly'] - The count only flag
 * @returns {boolean} True if countOnly is enabled
 */
function isCountOnly(query) {
  const value = query['api:countOnly'];
  if (!value) {
    return false;
  }
  const normalized = String(value).toLowerCase();
  return normalized === 'true' || normalized === '1';
}

/**
 * Converts list query parameters to a search request body format.
 * @param {Object} query - The request query object
 * @param {Object} modelCfg - Model configuration
 * @param {Object} listOptions - List operation options
 * @returns {Object} Search body object with filtering, ordering, and paging
 */
function convertListQueryToSearchBody(query, modelCfg, listOptions) {
  const searchBody = {
    filtering: {},
    ordering: null,
    paging: {},
  };

  searchBody.paging = setupPagingParameters(query, modelCfg, listOptions);
  searchBody.ordering = setupOrderingParameters(query, modelCfg, listOptions);
  searchBody.filtering = setupFilteringParameters(query, listOptions.allowFiltering);

  if (isCountOnly(query)) {
    searchBody.countOnly = true;
  }

  return searchBody;
}

/**
 * Merges provided options with default list options.
 * @param {Object} [options] - User-provided options
 * @returns {Object} Merged options with defaults applied
 */
function extractListOptions(options) {
  const mergedOptions = {};
  const defaultKeys = Object.keys(LIST_DEFAULTS);

  for (let i = 0; i < defaultKeys.length; i++) {
    const key = defaultKeys[i];
    mergedOptions[key] = LIST_DEFAULTS[key];
  }

  if (options) {
    const optionKeys = Object.keys(options);
    for (let i = 0; i < optionKeys.length; i++) {
      const key = optionKeys[i];
      mergedOptions[key] = options[key];
    }
  }

  return mergedOptions;
}

/**
 * Extracts the ID mapping configuration from merged options.
 * @param {Object} mergedOptions - The merged list options
 * @returns {string} The ID mapping field name
 */
function extractIdMapping(mergedOptions) {
  return mergedOptions.idMapping || 'id';
}

/**
 * Creates search options object from merged list options.
 * @param {Object} mergedOptions - The merged list options
 * @param {string} idMapping - The ID mapping field name
 * @returns {Object} Search options for the search processor
 */
function createSearchOptions(mergedOptions, idMapping) {
  const searchOptions = {};

  searchOptions.defaultPageSize = mergedOptions.defaultPageSize;
  searchOptions.maxPageSize = mergedOptions.maxPageSize;
  searchOptions.defaultOrderBy = mergedOptions.defaultOrderBy;
  searchOptions.defaultOrderDir = mergedOptions.defaultOrderDir;
  searchOptions.metaShowOrdering = mergedOptions.metaShowOrdering;
  searchOptions.idMapping = idMapping;
  searchOptions.relationIdMapping = mergedOptions.relationIdMapping;
  searchOptions.disableSubqueryOnIncludeRequest = mergedOptions.disableSubqueryOnIncludeRequest;
  searchOptions.flattening = mergedOptions.flattening;
  searchOptions.allowFilteringOn = mergedOptions.allowFilteringOn;
  searchOptions.blockFilteringOn = mergedOptions.blockFilteringOn;
  searchOptions.allowOrderingOn = mergedOptions.allowOrderingOn;
  searchOptions.blockOrderingOn = mergedOptions.blockOrderingOn;
  searchOptions.aliases = mergedOptions.aliases;
  searchOptions.allowIncludeDeleted = mergedOptions.allowIncludeDeleted;
  searchOptions.maxFilterDepth = mergedOptions.maxFilterDepth;
  searchOptions.maxFilterConditions = mergedOptions.maxFilterConditions;
  searchOptions.maxInListSize = mergedOptions.maxInListSize;

  return searchOptions;
}

/**
 * Checks if a value is an operator object (plain object, not array or null).
 * @param {*} value - The value to check
 * @returns {boolean} True if the value is an operator object
 */
function isOperatorObject(value) {
  return typeof value === 'object' && !Array.isArray(value) && value !== null;
}

/**
 * Converts search body filters back to list format for response metadata.
 * @param {Object} searchBody - The search request body
 * @returns {Object} Filters in list format
 */
function convertSearchFiltersToListFormat(searchBody) {
  const filters = {};

  if (!searchBody.filtering) {
    return filters;
  }

  const filteringKeys = Object.keys(searchBody.filtering);
  for (let i = 0; i < filteringKeys.length; i++) {
    const key = filteringKeys[i];
    const value = searchBody.filtering[key];

    if (isOperatorObject(value)) {
      filters[key] = value;
    } else {
      filters[key] = value;
    }
  }

  return filters;
}

/**
 * Adds filter metadata to the response payload if configured.
 * @param {Object} payload - The response payload
 * @param {Object} searchBody - The search request body
 * @param {boolean} metaShowFilters - Whether to show filters in metadata
 * @param {boolean} allowFiltering - Whether filtering is allowed
 */
function addListMetaFilters(payload, searchBody, metaShowFilters, allowFiltering) {
  if (payload.meta && metaShowFilters && allowFiltering) {
    payload.meta.filtering = convertSearchFiltersToListFormat(searchBody);
  }
}

/**
 * Main entry point for processing list requests.
 * Converts query parameters to search format and delegates to search processor.
 * @param {Object} context - The request context
 * @param {Object} context.model - The model being queried
 * @param {Object} config - List operation configuration
 * @param {Object} req - The Express request object
 * @param {Object} res - The Express response object
 * @returns {Promise<Object>} The processed list response
 */
async function processListRequest(context, config, req, res) {
  const query = normalizeQuery(req.query);
  // `Model.apialize` is written by users, so it may still use the deprecated
  // snake_case names; normalize it before reading.
  const modelConfiguration = normalizeOptions((context.model && context.model.apialize) || {});

  const mergedOptions = extractListOptions(config);
  const searchBody = convertListQueryToSearchBody(query, modelConfiguration, mergedOptions);
  const idMapping = extractIdMapping(mergedOptions);
  const searchOptions = createSearchOptions(mergedOptions, idMapping);

  const searchConfig = {
    ...searchOptions,
    metaShowOrdering: mergedOptions.metaShowOrdering,
    metaShowFilters: false,
  };

  const originalBody = req.body;
  req.body = searchBody;

  let payload;
  try {
    payload = await processSearchRequest(context, searchConfig, req, res);
  } finally {
    req.body = originalBody;
  }

  if (payload) {
    addListMetaFilters(payload, searchBody, config.metaShowFilters, config.allowFiltering);
  }

  return payload;
}

module.exports = {
  setupFilteringParameters,
  processListRequest,
};
