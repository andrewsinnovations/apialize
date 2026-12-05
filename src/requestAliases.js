/**
 * @fileoverview The camelCase names apialize reads from an HTTP request — the
 * `api:*` query parameters, the search request body, the `ordering` items and
 * the filter operators — and the deprecated snake_case spellings that are still
 * accepted for them.
 *
 * Every request is normalized here before anything reads it, so the rest of the
 * library only ever sees the camelCase names. A deprecated name still works; the
 * first time it is seen the process logs one warning for it (see `warnOnce` in
 * `logger.js`), so a client sending it on every request produces one line, not
 * one per request. When one object carries both spellings the camelCase value
 * wins.
 *
 * Also home to `defineDeprecatedProperty`, which keeps a deprecated snake_case
 * property readable on an object handed to user code (the operation context, a
 * records function's `ordering` items) while reporting it.
 */

const { warnOnce } = require('./logger');

/**
 * The `api:*` query parameters. `api:page` and `api:force` have no separate
 * camelCase form.
 * @type {Object} Deprecated parameter -> canonical parameter
 */
const QUERY_PARAM_ALIASES = {
  'api:count_only': 'api:countOnly',
  'api:include_deleted': 'api:includeDeleted',
  'api:order_by': 'api:orderBy',
  'api:order_dir': 'api:orderDir',
  'api:page_size': 'api:pageSize',
};

/**
 * Top-level keys of a search request body.
 * @type {Object} Deprecated key -> canonical key
 */
const SEARCH_BODY_ALIASES = {
  count_only: 'countOnly',
  include_deleted: 'includeDeleted',
};

/**
 * Keys of the search body's `paging` object. `size` matches the `size` reported
 * back in `meta.paging`.
 * @type {Object} Deprecated key -> canonical key
 */
const PAGING_ALIASES = {
  page_size: 'size',
};

/**
 * Keys of one `ordering` item. `column`, `field` and `dir` remain accepted
 * synonyms; they are not snake_case.
 * @type {Object} Deprecated key -> canonical key
 */
const ORDERING_ALIASES = {
  order_by: 'orderBy',
  orderby: 'orderBy',
};

/**
 * Filter operators, in a search body's `filtering` and in a list query's
 * `field:operator` keys.
 * @type {Object} Deprecated operator -> canonical operator
 */
const FILTER_OPERATOR_ALIASES = {
  ends_with: 'endsWith',
  is_empty: 'isEmpty',
  is_false: 'isFalse',
  is_null: 'isNull',
  is_true: 'isTrue',
  not_contains: 'notContains',
  not_empty: 'notEmpty',
  not_ends_with: 'notEndsWith',
  not_icontains: 'notIcontains',
  not_in: 'notIn',
  not_null: 'notNull',
  not_starts_with: 'notStartsWith',
  starts_with: 'startsWith',
};

/**
 * Whether `obj` owns `key` directly.
 * @param {Object} obj - The object to test
 * @param {String} key - The key to test
 * @returns {Boolean} True when the object owns the key
 */
function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/**
 * Whether `value` is a plain, non-array object.
 * @param {*} value - The value to test
 * @returns {Boolean} True for a plain object
 */
function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Reports a deprecated name once per process (`warnOnce` de-duplicates by
 * kind and name, so a name read on every request produces one line).
 * @param {String} kind - What the name is, e.g. `'query parameter'` or `'option'`
 * @param {String} legacy - The snake_case name that was used
 * @param {String} canonical - The camelCase name that replaces it
 * @param {String} [family='request'] - Which names stop being read, for the message
 */
function reportDeprecated(kind, legacy, canonical, family = 'request') {
  warnOnce(
    `${kind}:${legacy}`,
    `[Apialize] The '${legacy}' ${kind} is deprecated, use '${canonical}' instead. ` +
      `Snake_case ${family} names will stop being read in a future release.`,
  );
}

/**
 * Returns `source` with every deprecated key renamed. The caller's object is
 * never mutated: a copy is made the first time a deprecated key is found. A
 * canonical key that is already present wins.
 * @param {Object} source - The object as the client sent it
 * @param {Object} aliases - Deprecated -> canonical map
 * @param {String} kind - What the keys are, for the warning
 * @returns {Object} A normalized copy, or `source` when nothing was renamed
 */
function renameKeys(source, aliases, kind) {
  if (!isPlainObject(source)) {
    return source;
  }

  let normalized = null;
  const legacyNames = Object.keys(aliases);

  for (let i = 0; i < legacyNames.length; i++) {
    const legacy = legacyNames[i];
    if (!hasOwn(source, legacy)) {
      continue;
    }

    const canonical = aliases[legacy];
    if (!normalized) {
      normalized = { ...source };
    }
    if (!hasOwn(normalized, canonical) || normalized[canonical] === undefined) {
      normalized[canonical] = source[legacy];
    }
    delete normalized[legacy];

    reportDeprecated(kind, legacy, canonical);
  }

  return normalized || source;
}

/**
 * Normalizes the `api:*` query parameters of a request query.
 * @param {Object} [query] - `req.query`
 * @returns {Object} The query with canonical parameter names
 */
function normalizeQuery(query) {
  if (!isPlainObject(query)) {
    return {};
  }
  return renameKeys(query, QUERY_PARAM_ALIASES, 'query parameter');
}

/**
 * Returns the canonical name of one filter operator, reporting a deprecated one.
 * @param {String} operator - The operator as the client sent it
 * @returns {String} The canonical operator name
 */
function normalizeFilterOperator(operator) {
  if (typeof operator === 'string' && hasOwn(FILTER_OPERATOR_ALIASES, operator)) {
    const canonical = FILTER_OPERATOR_ALIASES[operator];
    reportDeprecated('filter operator', operator, canonical);
    return canonical;
  }
  return operator;
}

/**
 * Normalizes the operator names throughout a `filtering` tree. `and` / `or`
 * branches are walked; a field's object value is a map of operators.
 * @param {*} filtering - The filter tree as the client sent it
 * @returns {*} The tree with canonical operator names
 */
function normalizeFiltering(filtering) {
  if (!isPlainObject(filtering)) {
    return filtering;
  }

  const normalized = {};
  const keys = Object.keys(filtering);

  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const value = filtering[key];

    const isCombinator = (key === 'and' || key === 'or') && Array.isArray(value);
    if (isCombinator) {
      normalized[key] = value.map(normalizeFiltering);
      continue;
    }

    if (isPlainObject(value)) {
      normalized[key] = renameKeys(value, FILTER_OPERATOR_ALIASES, 'filter operator');
      continue;
    }

    normalized[key] = value;
  }

  return normalized;
}

/**
 * Normalizes an `ordering` value: one item or an array of items.
 * @param {*} ordering - The ordering as the client sent it
 * @returns {*} The ordering with canonical item keys
 */
function normalizeOrdering(ordering) {
  if (Array.isArray(ordering)) {
    return ordering.map(item => renameKeys(item, ORDERING_ALIASES, 'ordering key'));
  }
  return renameKeys(ordering, ORDERING_ALIASES, 'ordering key');
}

/**
 * Normalizes a whole search request body: its top-level flags, `paging`,
 * `ordering` and the operators inside `filtering`.
 * @param {*} body - The search request body
 * @returns {*} The body with canonical names, or `body` when it is not an object
 */
function normalizeSearchBody(body) {
  if (!isPlainObject(body)) {
    return body;
  }

  const normalized = { ...renameKeys(body, SEARCH_BODY_ALIASES, 'search body key') };

  if (normalized.paging !== undefined) {
    normalized.paging = renameKeys(normalized.paging, PAGING_ALIASES, 'paging key');
  }
  if (normalized.ordering !== undefined) {
    normalized.ordering = normalizeOrdering(normalized.ordering);
  }
  if (normalized.filtering !== undefined) {
    normalized.filtering = normalizeFiltering(normalized.filtering);
  }

  return normalized;
}

/**
 * Attaches a deprecated, non-enumerable alias of `canonical` to `target`.
 * Reading or writing it reports the deprecation once and otherwise behaves
 * exactly like the canonical property. Being non-enumerable, it does not show
 * up in `Object.keys`, a spread or `JSON.stringify`.
 * @param {Object} target - The object to extend
 * @param {String} legacy - The deprecated property name
 * @param {String} canonical - The property it stands for
 * @param {String} kind - What the property belongs to, e.g. `'context property'`
 * @param {String} [note] - The warning's last sentence; defaults to the
 *   snake_case notice
 */
function defineDeprecatedProperty(
  target,
  legacy,
  canonical,
  kind,
  note = 'Snake_case names will stop being provided in a future release.',
) {
  const report = () => {
    warnOnce(
      `${kind}:${legacy}`,
      `[Apialize] The '${legacy}' ${kind} is deprecated, use '${canonical}' instead. ${note}`,
    );
  };

  Object.defineProperty(target, legacy, {
    configurable: true,
    enumerable: false,
    get() {
      report();
      return target[canonical];
    },
    set(value) {
      report();
      target[canonical] = value;
    },
  });
}

module.exports = {
  QUERY_PARAM_ALIASES,
  SEARCH_BODY_ALIASES,
  PAGING_ALIASES,
  ORDERING_ALIASES,
  FILTER_OPERATOR_ALIASES,
  normalizeQuery,
  normalizeFilterOperator,
  normalizeFiltering,
  normalizeOrdering,
  normalizeSearchBody,
  defineDeprecatedProperty,
  hasOwn,
  reportDeprecated,
};
