/**
 * Public entry point for apialize. Re-exports every operation builder
 * (`crud`, `list`, `single`, `create`, `update`, `patch`, `destroy`, `search`,
 * `action`), the `openapi` generator and its `mount` helper, the
 * `apializeContext` middleware, and the `createApialize` instance factory.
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
};
