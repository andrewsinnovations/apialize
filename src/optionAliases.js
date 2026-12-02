/**
 * @fileoverview The canonical camelCase option names apialize exposes, and the
 * deprecated snake_case spellings that are still accepted for them.
 *
 * Apialize's own configuration API is camelCase, matching the JavaScript it sits
 * in. Snake_case names are legacy: a caller may still supply one, it is
 * normalized to its camelCase equivalent before any option is read, and the
 * caller is warned once per name (see `warnOnce` in `logger.js`). Nothing else
 * in the library reads a snake_case name, so the mapping below is the single
 * place the legacy spelling is understood.
 *
 * When both spellings of one option are supplied the camelCase value wins — the
 * documented form is the one that takes effect.
 */

const { warnOnce, resetWarnings } = require('./logger');

/**
 * Options accepted wherever operation options are read: at the call site, in a
 * `createApialize` block, in `Model.options.apialize`, and in the nested
 * `related` / `actions` / `member_routes` entries that reuse the same names.
 * @type {Object} Deprecated option name -> canonical camelCase name
 */
const OPTION_ALIASES = {
  allow_bulk_create: 'allowBulkCreate',
  allow_bulk_delete: 'allowBulkDelete',
  allow_filtering: 'allowFiltering',
  allow_filtering_on: 'allowFilteringOn',
  allow_force_destroy: 'allowForceDestroy',
  allow_include_deleted: 'allowIncludeDeleted',
  allow_ordering: 'allowOrdering',
  allow_ordering_on: 'allowOrderingOn',
  allowed_fields: 'allowedFields',
  apialize_context: 'apializeContext',
  apialize_id: 'apializeId',
  auto_relation_id_mapping: 'autoRelationIdMapping',
  block_filtering_on: 'blockFilteringOn',
  block_ordering_on: 'blockOrderingOn',
  blocked_fields: 'blockedFields',
  default_order_by: 'defaultOrderBy',
  default_order_dir: 'defaultOrderDir',
  default_page_size: 'defaultPageSize',
  // The camelCase name kept its full historical meaning: the flag disables the
  // subquery apialize wraps around an `include` request.
  disable_subquery: 'disableSubqueryOnIncludeRequest',
  id_mapping: 'idMapping',
  max_page_size: 'maxPageSize',
  member_routes: 'memberRoutes',
  meta_show_filters: 'metaShowFilters',
  meta_show_ordering: 'metaShowOrdering',
  model_options: 'modelOptions',
  // The `Model.apialize` paging/ordering knobs. The `api:*` query parameters
  // have their own table in `requestAliases.js`.
  orderby: 'orderBy',
  orderdir: 'orderDir',
  page_size: 'pageSize',
  param_name: 'paramName',
  relation_id_mapping: 'relationIdMapping',
  serialize_record: 'serializeRecord',
  status_field: 'statusField',
};

/**
 * Keys of an entry in a `relation_id_mapping` array.
 * @type {Object} Deprecated key -> canonical camelCase key
 */
const RELATION_ID_MAPPING_ALIASES = {
  id_field: 'idField',
  pk_field: 'pkField',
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
 * Reports a deprecated option name through `warnOnce`, which de-duplicates by
 * name so a model or instance default read on every request produces one line.
 * @param {String} legacy - The snake_case name the caller used
 * @param {String} canonical - The camelCase name that replaces it
 */
function reportDeprecated(legacy, canonical) {
  warnOnce(
    `option:${legacy}`,
    `[Apialize] The '${legacy}' option is deprecated, use '${canonical}' instead. ` +
      'Snake_case option names will stop being read in a future release.',
  );
}

/**
 * Returns `source` with every deprecated key renamed to its camelCase
 * equivalent. The caller's object is never mutated: a copy is made the first
 * time a deprecated key is found, and the deprecated key is dropped from that
 * copy, so no other code has to consider the legacy spelling.
 *
 * A camelCase key that is already present wins, which keeps precedence correct
 * when the same option is supplied twice in different spellings.
 *
 * @param {Object} [source] - The options as the caller wrote them
 * @param {Object} [aliases] - Deprecated -> canonical map, `OPTION_ALIASES` by default
 * @returns {Object} A normalized copy, or the same object when it had no
 *   deprecated keys
 */
function normalizeOptions(source, aliases = OPTION_ALIASES) {
  const isPlainObject = source && typeof source === 'object' && !Array.isArray(source);
  if (!isPlainObject) {
    return {};
  }

  const legacyNames = Object.keys(aliases);
  let normalized = null;

  for (let i = 0; i < legacyNames.length; i++) {
    const legacy = legacyNames[i];
    if (!hasOwn(source, legacy)) {
      continue;
    }

    const canonical = aliases[legacy];
    if (!normalized) {
      normalized = { ...source };
    }

    const hasCanonical = hasOwn(normalized, canonical) && normalized[canonical] !== undefined;
    if (!hasCanonical) {
      normalized[canonical] = source[legacy];
    }
    delete normalized[legacy];

    reportDeprecated(legacy, canonical);
  }

  return normalized || source;
}

/**
 * Normalizes every object in a list of option objects, such as the entries of
 * `related`, `actions` or `member_routes`.
 * @param {Array} [list] - The option objects as the caller wrote them
 * @param {Object} [aliases] - Deprecated -> canonical map
 * @returns {Array} Normalized entries, empty when `list` is not an array
 */
function normalizeOptionsArray(list, aliases = OPTION_ALIASES) {
  if (!Array.isArray(list)) {
    return [];
  }

  const normalized = [];
  for (let i = 0; i < list.length; i++) {
    normalized.push(normalizeOptions(list[i], aliases));
  }
  return normalized;
}

/**
 * Normalizes a `relationIdMapping` option. An array of `{ model, idField }`
 * entries has its keys renamed; the object shorthand (model name -> field) is
 * a map of user field names and is returned as supplied.
 * @param {Array|Object|null} [mapping] - The mapping as the caller wrote it
 * @returns {Array|Object|null} The normalized mapping
 */
function normalizeRelationIdMapping(mapping) {
  if (!Array.isArray(mapping)) {
    return mapping;
  }
  return normalizeOptionsArray(mapping, RELATION_ID_MAPPING_ALIASES);
}

module.exports = {
  OPTION_ALIASES,
  RELATION_ID_MAPPING_ALIASES,
  normalizeOptions,
  normalizeOptionsArray,
  normalizeRelationIdMapping,
  // Re-exported so a test can reset deprecation state through the module that
  // produces the warnings.
  resetDeprecationWarnings: resetWarnings,
};
