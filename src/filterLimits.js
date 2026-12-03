/**
 * @fileoverview Size limits on client filters and bulk create bodies.
 *
 * A search body can nest `and` / `or` groups without end, and the code that
 * reads it recurses, so a deep enough body overflows the stack. A wide one (a
 * long `in` list, thousands of `or` branches) builds a huge SQL statement.
 * The check here walks a filter without recursion and rejects it before
 * anything else reads it.
 */

/** @const {Object} Default limits. 0 means no limit. */
const DEFAULT_LIMITS = Object.freeze({
  maxFilterDepth: 10,
  maxFilterConditions: 500,
  maxInListSize: 1000,
  maxBulkCreate: 1000,
});

const LIMIT_OPTION_NAMES = Object.keys(DEFAULT_LIMITS);

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function limitOf(config, name) {
  const value = config ? config[name] : undefined;
  return value === undefined || value === null ? DEFAULT_LIMITS[name] : value;
}

function exceeds(count, max) {
  return max > 0 && count > max;
}

/**
 * Checks a filter tree against the depth, condition and list-size limits.
 *
 * - Depth counts `and` / `or` groups, plus any object or array nested inside a
 *   condition's value beyond its operator map and an `in` list.
 * - A condition is one field comparison: `name: 'x'` is one,
 *   `price: { gt: 1, lt: 5 }` is two.
 * - Every array value in a condition (an `in` / `notIn` list, a repeated query
 *   parameter) is held to the list size.
 *
 * @param {*} filtering - The filter tree as the client sent it
 * @param {Object} [config] - Operation config carrying the limits
 * @returns {String|null} The problem, or null when the filter is within limits
 */
function checkFilterLimits(filtering, config) {
  if (!isPlainObject(filtering)) {
    return null;
  }

  const maxDepth = limitOf(config, 'maxFilterDepth');
  const maxConditions = limitOf(config, 'maxFilterConditions');
  const maxList = limitOf(config, 'maxInListSize');

  let conditions = 0;
  const depthError = `Filter nesting exceeds ${maxDepth} levels`;
  const conditionsError = `Filter has more than ${maxConditions} conditions`;
  const listError = `A filter list has more than ${maxList} values`;

  // Each entry: { node, depth, group }. A group is a filter object whose keys
  // are fields or `and` / `or`; anything else is part of a condition's value.
  const stack = [{ node: filtering, depth: 0, group: true }];

  while (stack.length > 0) {
    const { node, depth, group } = stack.pop();

    if (Array.isArray(node)) {
      if (exceeds(node.length, maxList)) {
        return listError;
      }
      for (let i = 0; i < node.length; i++) {
        const item = node[i];
        if (item && typeof item === 'object') {
          if (exceeds(depth + 1, maxDepth)) {
            return depthError;
          }
          stack.push({ node: item, depth: depth + 1, group: false });
        }
      }
      continue;
    }

    if (!isPlainObject(node)) {
      continue;
    }

    const keys = Object.keys(node);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      const value = node[key];

      if (group && (key === 'and' || key === 'or') && Array.isArray(value)) {
        if (exceeds(depth + 1, maxDepth)) {
          return depthError;
        }
        for (let j = 0; j < value.length; j++) {
          stack.push({ node: value[j], depth: depth + 1, group: true });
        }
        continue;
      }

      if (!group) {
        // Inside a condition's value: every further level counts.
        if (value && typeof value === 'object') {
          if (exceeds(depth + 1, maxDepth)) {
            return depthError;
          }
          stack.push({ node: value, depth: depth + 1, group: false });
        }
        continue;
      }

      // A field condition: a plain value, an array, or a map of operators.
      const operands = isPlainObject(value) ? Object.values(value) : [value];
      conditions += operands.length;
      if (exceeds(conditions, maxConditions)) {
        return conditionsError;
      }
      for (let j = 0; j < operands.length; j++) {
        const operand = operands[j];
        if (Array.isArray(operand)) {
          // The list itself is free; objects inside it are one level down.
          stack.push({ node: operand, depth, group: false });
        } else if (operand && typeof operand === 'object') {
          if (exceeds(depth + 1, maxDepth)) {
            return depthError;
          }
          stack.push({ node: operand, depth: depth + 1, group: false });
        }
      }
    }
  }

  return null;
}

/**
 * Checks the length of a bulk create body.
 * @param {Array} items - The bulk create body
 * @param {Object} [config] - Operation config carrying `maxBulkCreate`
 * @returns {String|null} The problem, or null when within the limit
 */
function checkBulkCreateLimit(items, config) {
  const max = limitOf(config, 'maxBulkCreate');
  if (Array.isArray(items) && exceeds(items.length, max)) {
    return `Bulk create is limited to ${max} records`;
  }
  return null;
}

/**
 * Throws at setup when a limit option is not a non-negative integer.
 * @param {Object} config - Operation config
 * @param {String} operationType - For the error message
 */
function validateLimitOptions(config, operationType) {
  for (let i = 0; i < LIMIT_OPTION_NAMES.length; i++) {
    const name = LIMIT_OPTION_NAMES[i];
    const value = config[name];
    if (value === undefined || value === null) {
      continue;
    }
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      throw new Error(
        `[${operationType}] ${name} must be a non-negative integer (0 means no limit)`,
      );
    }
  }
}

module.exports = {
  DEFAULT_LIMITS,
  checkFilterLimits,
  checkBulkCreateLimit,
  validateLimitOptions,
};
