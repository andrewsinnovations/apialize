/**
 * @fileoverview Runs a records function — the `(context) => records` callback a
 * caller may supply to `list`/`search` in place of a Sequelize model — and
 * shapes its return value exactly like the `findAndCountAll` result the query
 * path would have produced, so the rows flow through the rest of the pipeline
 * (id mapping, flattening, aliases, serializers, post hooks) unchanged.
 */

const { ERROR_CODES } = require('../errorResponses');

const { buildResponse } = require('../listUtils');
const { normalizeRowsWithForeignKeys } = require('../operationUtils');
const { resolveAliasToInternal, checkFieldAllowed } = require('../fieldAliasUtils');
const { defineDeprecatedProperty } = require('../requestAliases');

/**
 * Builds one ordering item handed to a records function. The deprecated
 * `order_by` spelling stays readable (non-enumerable) and reports itself once.
 * @param {String} orderBy - The column ordered by
 * @param {String} direction - `'ASC'` or `'DESC'`
 * @returns {Object} `{ orderBy, direction }`
 */
function orderingItem(orderBy, direction) {
  const item = { orderBy: orderBy, direction: direction };
  defineDeprecatedProperty(item, 'order_by', 'orderBy', 'ordering key');
  return item;
}

/**
 * A rejected request. The operation handlers recognize the `ValidationError`
 * name (and the `statusCode`) and answer with a 400 instead of a 500.
 */
class ValidationError extends Error {
  /**
   * @param {String} message - The client-facing error message
   * @param {String} [reason] - The specific problem, given to `formatError`
   */
  constructor(message, reason) {
    super(message);
    this.name = 'ValidationError';
    this.statusCode = 400;
    this.apializeCode = ERROR_CODES.INVALID_QUERY;
    if (reason) {
      this.apializeReason = String(reason);
    }
  }
}

/**
 * Logs bad request details in development environment.
 * @param {string} reason - Why the request was rejected
 * @param {Object} req - The Express request object
 */
function logBadRequest(reason, req) {
  if (process.env.NODE_ENV === 'development') {
    console.warn(`[Apialize] Records function bad request: ${reason}. URL: ${req.originalUrl}`);
  }
}

/**
 * Resolves a column name to the configured id mapping when it refers to `id`,
 * mirroring how the query path rewrites `id` before it reaches the database.
 * @param {string} column - The requested column
 * @param {string} idMapping - The configured id mapping
 * @returns {string} The resolved column name
 */
function resolveIdColumn(column, idMapping) {
  if (column === 'id' && idMapping) {
    return idMapping;
  }
  return column;
}

/**
 * Normalizes one level of the filter tree: validates every field against the
 * allow/block lists and resolves external alias names to internal ones. The
 * `and` / `or` branches are walked recursively.
 * @param {Object} filters - The filter object from the request
 * @param {Object} config - The operation configuration
 * @param {Array} [config.allowFilteringOn] - Allowed fields for filtering
 * @param {Array} [config.blockFilteringOn] - Blocked fields for filtering
 * @param {Object} [config.aliases] - Field alias mappings
 * @returns {Object} `{ filtering }` or `{ error }`
 */
function normalizeFiltering(filters, config) {
  if (!filters || typeof filters !== 'object') {
    return { filtering: {} };
  }

  const normalized = {};
  const keys = Object.keys(filters);

  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const value = filters[key];

    const isCombinator = (key === 'and' || key === 'or') && Array.isArray(value);
    if (isCombinator) {
      const branch = [];
      for (let j = 0; j < value.length; j++) {
        const result = normalizeFiltering(value[j], config);
        if (result.error) {
          return result;
        }
        branch.push(result.filtering);
      }
      normalized[key] = branch;
      continue;
    }

    const fieldCheck = checkFieldAllowed(
      key,
      config.allowFilteringOn,
      config.blockFilteringOn,
      config.aliases,
    );
    if (!fieldCheck.allowed) {
      return { error: fieldCheck.error };
    }

    normalized[resolveAliasToInternal(key, config.aliases)] = value;
  }

  return { filtering: normalized };
}

/**
 * Normalizes the requested ordering into a `[{ orderBy, direction }]` array,
 * validating each field against the allow/block lists and falling back to the
 * configured defaults when nothing usable was requested.
 * @param {*} ordering - The ordering from the request
 * @param {Object} config - The operation configuration
 * @param {Array} [config.allowOrderingOn] - Allowed fields for ordering
 * @param {Array} [config.blockOrderingOn] - Blocked fields for ordering
 * @param {Object} [config.aliases] - Field alias mappings
 * @param {String} [config.defaultOrderBy] - Column ordered by when none is asked for
 * @param {String} [config.defaultOrderDir] - Direction applied when none is given
 * @param {String} [config.idMapping] - The id mapping `id` resolves to
 * @returns {Object} `{ ordering }` or `{ error }`
 */
function normalizeOrdering(ordering, config) {
  let items = [];
  if (Array.isArray(ordering)) {
    items = ordering;
  } else if (ordering) {
    items = [ordering];
  }

  const normalized = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item || typeof item !== 'object') {
      continue;
    }

    const column = item.orderBy || item.column || item.field;
    if (!column) {
      continue;
    }

    const fieldCheck = checkFieldAllowed(
      column,
      config.allowOrderingOn,
      config.blockOrderingOn,
      config.aliases,
    );
    if (!fieldCheck.allowed) {
      return { error: fieldCheck.error };
    }

    const requested = item.direction || item.dir || config.defaultOrderDir;
    const direction = String(requested || 'ASC').toUpperCase() === 'DESC' ? 'DESC' : 'ASC';

    normalized.push(
      orderingItem(
        resolveAliasToInternal(resolveIdColumn(column, config.idMapping), config.aliases),
        direction,
      ),
    );
  }

  if (normalized.length === 0) {
    normalized.push(
      orderingItem(
        resolveAliasToInternal(
          resolveIdColumn(config.defaultOrderBy, config.idMapping),
          config.aliases,
        ),
        config.defaultOrderDir || 'ASC',
      ),
    );
  }

  return { ordering: normalized };
}

/**
 * Reads back the Sequelize-style `order` a pre hook placed on the options as
 * the `[{ orderBy, direction }]` form the records function is handed.
 * @param {*} order - The `order` from `req.apialize.options`
 * @returns {Array|null} The ordering items, or null when none were readable
 */
function orderingFromOptions(order) {
  if (!Array.isArray(order)) {
    return null;
  }

  const items = [];

  for (let i = 0; i < order.length; i++) {
    const entry = order[i];

    if (typeof entry === 'string') {
      items.push(orderingItem(entry, 'ASC'));
      continue;
    }

    const isUsableArray = Array.isArray(entry) && typeof entry[0] === 'string';
    if (!isUsableArray) {
      continue;
    }

    const last = entry[entry.length - 1];
    const direction = String(last || 'ASC').toUpperCase() === 'DESC' ? 'DESC' : 'ASC';
    items.push(orderingItem(entry[0], direction));
  }

  if (items.length === 0) {
    return null;
  }
  return items;
}

/**
 * Coerces whatever the records function returned into the `{ count, rows }`
 * shape `findAndCountAll` produces. An array is the common case; the full
 * `{ rows, count }` shape is accepted so a function that pages server-side can
 * report the unpaged total.
 * @param {*} value - The records function's return value
 * @returns {Object} `{ count, rows }`
 * @throws {Error} When the return value is not a usable record set
 */
function normalizeProviderResult(value) {
  if (Array.isArray(value)) {
    return { count: value.length, rows: value };
  }

  if (value === undefined || value === null) {
    return { count: 0, rows: [] };
  }

  const isCountedShape = typeof value === 'object' && Array.isArray(value.rows);
  if (isCountedShape) {
    const hasCount = typeof value.count === 'number' && !isNaN(value.count);
    return {
      count: hasCount ? value.count : value.rows.length,
      rows: value.rows,
    };
  }

  throw new Error(
    '[apialize] the records function must return an array of records (or { rows, count })',
  );
}

/**
 * Runs the configured records function and builds the standard list/search
 * response from the records it returned.
 *
 * The function is called with the operation context — the same object an
 * `action` handler receives — extended with the resolved request intent:
 *
 *   context.filtering — the requested filters, alias-resolved
 *   context.ordering  — `[{ orderBy, direction }]`
 *   context.paging    — `{ page, size, limit, offset }`
 *   context.countOnly — true when only a count was requested
 *
 * `context.count_only` and each ordering item's `order_by` remain readable as
 * deprecated aliases.
 *
 * @param {Object} context - The operation context
 * @param {Function} context.provider - The records function to run
 * @param {Object} config - The operation configuration
 * @param {Object} req - The Express request object
 * @param {Object} request - The resolved request intent
 * @param {Object} request.filters - The requested filters, as given
 * @param {*} request.ordering - The requested ordering, as given
 * @param {Boolean} request.countOnly - Whether only a count was requested
 * @param {Number} request.page - The effective page number
 * @param {Number} request.pageSize - The effective page size
 * @returns {Promise<Object|undefined>} The response payload, or undefined when
 *   the records function sent its own response
 */
async function runRecordProvider(context, config, req, request) {
  const filteringResult = normalizeFiltering(request.filters, config);
  if (filteringResult.error) {
    logBadRequest(filteringResult.error, req);
    throw new ValidationError('Bad request', filteringResult.error);
  }

  const orderingResult = normalizeOrdering(request.ordering, config);
  if (orderingResult.error) {
    logBadRequest(orderingResult.error, req);
    throw new ValidationError('Bad request', orderingResult.error);
  }

  let ordering = orderingResult.ordering;
  if (req.apialize.options.order === undefined) {
    req.apialize.options.order = ordering.map(item => [item.orderBy, item.direction]);
  } else {
    ordering = orderingFromOptions(req.apialize.options.order) || ordering;
  }

  context.filtering = filteringResult.filtering;
  context.ordering = ordering;
  context.paging = {
    page: request.page,
    size: request.pageSize,
    limit: req.apialize.options.limit,
    offset: req.apialize.options.offset,
  };
  context.countOnly = !!request.countOnly;
  defineDeprecatedProperty(context, 'count_only', 'countOnly', 'context property');

  const returned = await context.provider(context);

  if (context._cancelled) {
    return context._cancelResponse;
  }
  if (context.res.headersSent || context._responseSent) {
    return undefined;
  }

  const result = normalizeProviderResult(returned);

  if (request.countOnly) {
    return {
      success: true,
      meta: {
        paging: {
          count: result.count,
        },
      },
    };
  }

  const normalizeRowsFn = async (rows, idMappingParam) => {
    return await normalizeRowsWithForeignKeys(
      rows,
      idMappingParam,
      config.relationIdMapping,
      null,
      req.apialize.options.include,
    );
  };

  return await buildResponse(
    result,
    request.page,
    request.pageSize,
    undefined,
    config.metaShowFilters || false,
    config.metaShowOrdering,
    false,
    req,
    config.idMapping,
    normalizeRowsFn,
    config.flattening,
    config.aliases,
  );
}

module.exports = {
  runRecordProvider,
};
