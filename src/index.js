const crud = require('./crud');
const list = require('./list');
const single = require('./single');
const create = require('./create');
const update = require('./update');
const patch = require('./patch');
const destroy = require('./destroy');
const search = require('./search');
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
  openapi,
  mount: openapi.mount,
  apializeContext,
  createApialize,
};
