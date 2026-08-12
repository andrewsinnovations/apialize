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
const { apializeContext } = require('./utils');

const VALID_CONFIG_KEYS = [
  'default',
  'list',
  'search',
  'single',
  'create',
  'update',
  'patch',
  'destroy',
  'action',
];

/**
 * Validates the create_apialize configuration object.
 * @param {Object} config - The configuration object to validate
 * @throws {Error} When config is not an object or contains invalid keys
 */
function validateInstanceConfig(config) {
  const isObject =
    config && typeof config === 'object' && !Array.isArray(config);
  if (!isObject) {
    throw new Error(
      'create_apialize(config): config must be an object, e.g. ' +
        "create_apialize({ default: { id_mapping: 'uuid' } })"
    );
  }

  const keys = Object.keys(config);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];

    if (key === 'error') {
      if (typeof config.error !== 'function') {
        throw new Error('create_apialize(config): error must be a function');
      }
      continue;
    }

    if (VALID_CONFIG_KEYS.indexOf(key) === -1) {
      throw new Error(
        `create_apialize(config): unknown key '${key}'. ` +
          `Valid keys are: ${VALID_CONFIG_KEYS.join(', ')}, error`
      );
    }

    const block = config[key];
    const isValidBlock =
      block && typeof block === 'object' && !Array.isArray(block);
    if (!isValidBlock) {
      throw new Error(
        `create_apialize(config): '${key}' must be an object of option defaults`
      );
    }
  }
}

/**
 * Normalizes the configuration by folding a top-level `error` into the `default`
 * block so it applies to every operation. An `error` set directly on `default`
 * takes precedence.
 * @param {Object} config - The validated config
 * @returns {Object} Normalized config without a top-level `error`
 */
function normalizeInstanceConfig(config) {
  if (typeof config.error !== 'function') {
    return config;
  }

  const { error, ...rest } = config;
  return {
    ...rest,
    default: { error, ...(rest.default || {}) },
  };
}

/**
 * Builds an apialize instance with application-wide default options.
 *
 * The returned object mirrors the top-level apialize module (crud, list,
 * single, create, update, patch, destroy, search, mount, ...) but every
 * builder is pre-bound to the supplied defaults. Precedence, lowest to
 * highest:
 *
 *   built-in defaults < instance defaults < model apialize config < call-site options
 *
 * @example
 *   const apialize = create_apialize({
 *     default: { id_mapping: 'uuid' },
 *     search: { defaultPageSize: 25, maxPageSize: 200 },
 *   });
 *   app.use('/users', apialize.crud(User));
 *
 * @param {Object} [rawConfig={}] - Instance-level defaults
 * @returns {Object} An apialize-like object bound to the defaults
 */
function create_apialize(rawConfig = {}) {
  validateInstanceConfig(rawConfig);
  const config = normalizeInstanceConfig(rawConfig);

  return {
    crud: (model, options, modelOptions) =>
      crud(model, options, modelOptions, config),
    list: (model, options, modelOptions) =>
      list(model, options, modelOptions, config),
    single: (model, options, modelOptions) =>
      single(model, options, modelOptions, config),
    create: (model, options, modelOptions) =>
      create(model, options, modelOptions, config),
    update: (model, options, modelOptions) =>
      update(model, options, modelOptions, config),
    patch: (model, options, modelOptions) =>
      patch(model, options, modelOptions, config),
    destroy: (model, options, modelOptions) =>
      destroy(model, options, modelOptions, config),
    search: (model, options, modelOptions) =>
      search(model, options, modelOptions, config),
    action: (model, options, modelOptions) =>
      action(model, options, modelOptions, config),
    openapi,
    mount: openapi.mount,
    apializeContext,
    defaults: config,
  };
}

module.exports = create_apialize;
