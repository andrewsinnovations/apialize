/**
 * Public entry point for apialize. Re-exports every operation builder
 * (`crud`, `list`, `single`, `create`, `update`, `patch`, `destroy`, `search`,
 * `action`), the `openapi` generator and its `mount` helper, the
 * `apializeContext` middleware, and the `createApialize` instance factory. The
 * factory is also exported as `create_apialize`, which is deprecated and only
 * kept so existing code keeps running.
 * @module apialize
 */

const crud = require('./crud');
const list = require('./list');
const single = require('./single');
const create = require('./create');
const update = require('./update');
const patch = require('./patch');
const destroy = require('./destroy');
const search = require('./search');
const action = require('./action');
const openapi = require('./openapi');
const createApialize = require('./createApialize');
const { apializeContext } = require('./utils');
const { warnOnce } = require('./logger');

/**
 * Deprecated spelling of {@link createApialize}, kept for existing callers.
 * @param {Object} [rawConfig] - Instance-level defaults
 * @returns {Object} An apialize-like object bound to the defaults
 */
function create_apialize(rawConfig) {
  warnOnce(
    'function:create_apialize',
    "[Apialize] The 'create_apialize' factory is deprecated, use 'createApialize' instead. " +
      'The snake_case name will stop being exported in a future release.',
  );
  return createApialize(rawConfig);
}

module.exports = {
  crud,
  list,
  single,
  create,
  update,
  patch,
  destroy,
  search,
  action,
  openapi,
  mount: openapi.mount,
  apializeContext,
  createApialize,
  /** @deprecated Use `createApialize`. */
  create_apialize,
};
