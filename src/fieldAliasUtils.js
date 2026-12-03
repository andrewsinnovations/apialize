/**
 * Utility functions for handling field aliases
 *
 * Field aliases allow mapping external API field names to internal database column names.
 * For example: { "name": "person_name" } maps the external "name" to database column "person_name"
 */

/**
 * Resolves an external field name to its internal database column name
 * @param {string} externalName - The external field name (e.g., "name")
 * @param {Object} aliases - Map of external names to internal names
 * @returns {string} The internal column name or the original if no alias exists
 */
/**
 * Resolves an external field name to its internal database column name
 * @param {string} externalName - The external field name (e.g., "name")
 * @param {Object} aliases - Map of external names to internal names
 * @returns {string} The internal column name or the original if no alias exists
 */
const { sanitizeForError } = require('./utils');

function resolveAliasToInternal(externalName, aliases) {
  if (!aliases || typeof aliases !== 'object') {
    return externalName;
  }

  if (Object.prototype.hasOwnProperty.call(aliases, externalName)) {
    return aliases[externalName];
  }

  return externalName;
}

/**
 * Resolves an internal database column name to its external field name
 * @param {string} internalName - The internal column name (e.g., "person_name")
 * @param {Object} aliases - Map of external names to internal names
 * @returns {string} The external field name or the original if no alias exists
 */
function resolveAliasToExternal(internalName, aliases) {
  if (!aliases || typeof aliases !== 'object') {
    return internalName;
  }

  const entries = Object.entries(aliases);
  for (let i = 0; i < entries.length; i++) {
    const [externalName, internalColumn] = entries[i];
    if (internalColumn === internalName) {
      return externalName;
    }
  }

  return internalName;
}

/**
 * Transforms an object's keys from external names to internal names
 * @param {Object} data - Object with external field names
 * @param {Object} aliases - Map of external names to internal names
 * @returns {Object} New object with internal field names
 */
function mapFieldsToInternal(data, aliases) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return data;
  }

  if (!aliases || typeof aliases !== 'object') {
    return data;
  }

  const result = {};
  const keys = Object.keys(data);

  for (let i = 0; i < keys.length; i++) {
    const externalKey = keys[i];
    const internalKey = resolveAliasToInternal(externalKey, aliases);
    result[internalKey] = data[externalKey];
  }

  return result;
}

/**
 * Transforms an object's keys from internal names to external names
 * @param {Object} data - Object with internal field names
 * @param {Object} aliases - Map of external names to internal names
 * @returns {Object} New object with external field names
 */
function mapFieldsToExternal(data, aliases) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return data;
  }

  if (!aliases || typeof aliases !== 'object') {
    return data;
  }

  const result = {};
  const keys = Object.keys(data);

  for (let i = 0; i < keys.length; i++) {
    const internalKey = keys[i];
    const externalKey = resolveAliasToExternal(internalKey, aliases);
    result[externalKey] = data[internalKey];
  }

  return result;
}

/**
 * Transforms an array of objects from internal names to external names
 * @param {Array} dataArray - Array of objects with internal field names
 * @param {Object} aliases - Map of external names to internal names
 * @returns {Array} Array of objects with external field names
 */
function mapArrayFieldsToExternal(dataArray, aliases) {
  if (!Array.isArray(dataArray)) {
    return dataArray;
  }

  if (!aliases || typeof aliases !== 'object') {
    return dataArray;
  }

  const result = [];
  for (let i = 0; i < dataArray.length; i++) {
    result.push(mapFieldsToExternal(dataArray[i], aliases));
  }

  return result;
}

/**
 * Checks if a field name (external or internal) is allowed based on configuration
 * @param {string} fieldName - The field name to check (can be external or internal)
 * @param {Array} allowedFields - List of allowed field names
 * @param {Array} blockedFields - List of blocked field names
 * @param {Object} aliases - Map of external names to internal names
 * @returns {Object} { allowed: boolean, error: string }
 */
function checkFieldAllowed(fieldName, allowedFields, blockedFields, aliases) {
  const internalName = resolveAliasToInternal(fieldName, aliases);
  const externalName = resolveAliasToExternal(fieldName, aliases);

  if (Array.isArray(blockedFields)) {
    if (
      blockedFields.includes(fieldName) ||
      blockedFields.includes(internalName) ||
      blockedFields.includes(externalName)
    ) {
      return {
        allowed: false,
        error: `Field '${sanitizeForError(fieldName)}' is not allowed`,
      };
    }
  }

  if (Array.isArray(allowedFields)) {
    if (
      !allowedFields.includes(fieldName) &&
      !allowedFields.includes(internalName) &&
      !allowedFields.includes(externalName)
    ) {
      return {
        allowed: false,
        error: `Field '${sanitizeForError(fieldName)}' is not allowed`,
      };
    }
  }

  return { allowed: true };
}

/** @const {Array<String>} Option lists checked against the model at setup. */
const WRITE_FIELD_LISTS = ['allowedFields', 'blockedFields'];
const QUERY_FIELD_LISTS = [
  'allowFilteringOn',
  'blockFilteringOn',
  'allowOrderingOn',
  'blockOrderingOn',
];
/** @const {Array<String>} Every option checked against the model at setup. */
const CHECKED_OPTIONS = WRITE_FIELD_LISTS.concat(QUERY_FIELD_LISTS, ['aliases', 'flattening']);

function flatteningConfigs(flattening) {
  if (!flattening) {
    return [];
  }
  return Array.isArray(flattening) ? flattening : [flattening];
}

/**
 * The names a model's fields go by: attribute names and database columns.
 * @param {Object} model - Sequelize model
 * @returns {Set<String>|null} The names, or null when the model has no attributes
 */
function fieldNames(model) {
  const attributes = model && (model.rawAttributes || model.getAttributes?.());
  if (!attributes) {
    return null;
  }
  const names = new Set(Object.keys(attributes));
  Object.keys(attributes).forEach(name => {
    const column = attributes[name] && attributes[name].field;
    if (column) {
      names.add(column);
    }
  });
  return names;
}

/**
 * The names flattening exposes on the parent record. A renamed attribute
 * (`['last_name', 'surname']`) is exposed, filtered and ordered by its new
 * name only.
 * @param {Object|Array} flattening - A flattening config, or an array of them
 * @returns {Set<String>} The exposed names
 */
function flattenedNames(flattening) {
  const names = new Set();
  flatteningConfigs(flattening).forEach(entry => {
    ((entry && entry.attributes) || []).forEach(attribute => {
      if (typeof attribute === 'string') {
        names.add(attribute);
      } else if (Array.isArray(attribute) && attribute.length === 2) {
        names.add(attribute[1]);
      }
    });
  });
  return names;
}

const isPath = name => name.includes('.') || name.startsWith('$');

/**
 * Finds the names in a field list that are not a field of the model. A name
 * is known when it is an attribute, an attribute's database column or an
 * alias. Filtering and ordering lists may also name a flattened field (by the
 * name it is exposed as) or a related model path (`Author.name`); paths are
 * not checked.
 *
 * @param {Object} model - Sequelize model
 * @param {Array<String>} fieldList - The names from the option
 * @param {Object} options
 * @param {Object} [options.aliases] - External name -> attribute name
 * @param {Object} [options.flattening] - Flattening config
 * @param {Boolean} [options.allowPaths] - Accept dotted paths and flattened names
 * @returns {Array<String>} The unknown names
 */
function findUnknownFields(model, fieldList, { aliases, flattening, allowPaths } = {}) {
  const known = fieldNames(model);
  if (!Array.isArray(fieldList) || !known) {
    return [];
  }

  Object.keys(aliases || {}).forEach(external => known.add(external));
  const flattened = allowPaths ? flattenedNames(flattening) : new Set();

  return fieldList.filter(name => {
    if (typeof name !== 'string') {
      return true;
    }
    if (known.has(name) || flattened.has(name)) {
      return false;
    }
    return !(allowPaths && isPath(name));
  });
}

function describeUnknown(names) {
  const list = names.map(name => `'${name}'`).join(', ');
  return `${list}, which ${names.length === 1 ? 'is not a field' : 'are not fields'}`;
}

/**
 * Throws when an alias maps to a name that is not a field of the model, a
 * flattened field or a related model path.
 */
function assertAliasTargetsKnown(model, config, operationType) {
  const known = fieldNames(model);
  const aliases = config.aliases;
  if (!known || !aliases || typeof aliases !== 'object') {
    return;
  }
  const flattened = flattenedNames(config.flattening);
  Object.keys(aliases).forEach(external => {
    const target = aliases[external];
    const ok =
      typeof target === 'string' && (known.has(target) || flattened.has(target) || isPath(target));
    if (!ok) {
      throw new Error(
        `[${operationType}] aliases maps '${external}' to '${target}', which is not a field of ${model.name}`,
      );
    }
  });
}

/**
 * Throws when a flattening config names an attribute its model does not have.
 */
function assertFlattenedAttributesKnown(config, operationType) {
  flatteningConfigs(config.flattening).forEach(entry => {
    const known = fieldNames(entry && entry.model);
    if (!known) {
      return;
    }
    const unknown = ((entry && entry.attributes) || [])
      .map(attribute => (Array.isArray(attribute) ? attribute[0] : attribute))
      .filter(name => !known.has(name));
    if (unknown.length > 0) {
      throw new Error(
        `[${operationType}] flattening names ${describeUnknown(unknown)} of ${entry.model.name}`,
      );
    }
  });
}

/**
 * Throws when an allow/block list, an alias or a flattened attribute names a
 * field the model does not have. A misspelled entry in a block list would
 * otherwise block nothing.
 *
 * @param {Object} model - Sequelize model (skipped when absent)
 * @param {Object} config - Operation config
 * @param {String} operationType - For the error message
 * @param {Set<String>} [skip] - Options not to check (inherited app-wide defaults)
 */
function assertFieldListsKnown(model, config, operationType, skip) {
  const skipped = name => skip && skip.has(name);

  if (!skipped('flattening')) {
    assertFlattenedAttributesKnown(config, operationType);
  }
  if (!skipped('aliases')) {
    assertAliasTargetsKnown(model, config, operationType);
  }

  const lists = WRITE_FIELD_LISTS.concat(QUERY_FIELD_LISTS);
  for (let i = 0; i < lists.length; i++) {
    const listName = lists[i];
    if (skipped(listName)) {
      continue;
    }
    const unknown = findUnknownFields(model, config[listName], {
      aliases: config.aliases,
      flattening: config.flattening,
      allowPaths: QUERY_FIELD_LISTS.includes(listName),
    });
    if (unknown.length > 0) {
      const modelName = (model && model.name) || 'the model';
      throw new Error(
        `[${operationType}] ${listName} names ${describeUnknown(unknown)} of ${modelName}`,
      );
    }
  }
}

module.exports = {
  resolveAliasToInternal,
  resolveAliasToExternal,
  mapFieldsToInternal,
  mapFieldsToExternal,
  mapArrayFieldsToExternal,
  checkFieldAllowed,
  findUnknownFields,
  assertFieldListsKnown,
  CHECKED_OPTIONS,
};
