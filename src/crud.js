const { express } = require('./utils');
const list = require('./list');
const single = require('./single');
const create = require('./create');
const update = require('./update');
const patch = require('./patch');
const destroy = require('./destroy');
const search = require('./search');
const { mount } = require('./openapi');

/**
 * Extracts middleware array from options, defaulting to empty array.
 * @param {Object} options - Configuration options
 * @returns {Array} - Middleware array
 */
function extractMiddleware(options) {
  if (options && Array.isArray(options.middleware)) {
    return options.middleware;
  }
  return [];
}

/**
 * Extracts custom routes configuration from options.
 * @param {Object} options - Configuration options
 * @returns {Object} - Routes configuration object
 */
function extractRoutes(options) {
  if (options && options.routes && typeof options.routes === 'object') {
    return options.routes;
  }
  return {};
}

/**
 * Combines base middleware with route-specific middleware.
 * @param {Array} baseMiddleware - Global middleware for all routes
 * @param {Array} routeMiddleware - Route-specific middleware
 * @returns {Array} - Combined middleware array
 */
function collectMiddleware(baseMiddleware, routeMiddleware) {
  const collected = [];

  for (let i = 0; i < baseMiddleware.length; i++) {
    collected.push(baseMiddleware[i]);
  }

  if (routeMiddleware && Array.isArray(routeMiddleware)) {
    for (let i = 0; i < routeMiddleware.length; i++) {
      collected.push(routeMiddleware[i]);
    }
  }

  return collected;
}

/**
 * Mounts a single CRUD route handler onto the router.
 * @param {Object} router - Express router instance
 * @param {Function} routeHandler - Handler function for the route (list, single, create, etc.)
 * @param {Object} model - Data model
 * @param {Array} baseMiddleware - Global middleware array
 * @param {Array} routeMiddleware - Route-specific middleware
 * @param {Object} modelOptions - Model-specific options
 * @param {Object} instanceConfig - Instance configuration
 * @param {Function} errorOption - Error handler function
 * @param {Function} serializeOption - Serialization function for responses
 * @param {Function} serializeRecordOption - Record-specific serialization function
 * @param {Function} authorizeOption - Authorization middleware function
 * @param {Object} hooks - crud's `pre` and `post` hooks, run on every operation
 */
function mountRoute(
  router,
  routeHandler,
  model,
  baseMiddleware,
  routeMiddleware,
  modelOptions,
  instanceConfig,
  errorOption,
  serializeOption,
  serializeRecordOption,
  authorizeOption,
  hooks,
) {
  const combinedMiddleware = collectMiddleware(baseMiddleware, routeMiddleware);
  const routeOptions = { middleware: combinedMiddleware };
  if (typeof errorOption === 'function') {
    routeOptions.error = errorOption;
  }
  if (typeof serializeOption === 'function') {
    routeOptions.serialize = serializeOption;
  }
  if (typeof serializeRecordOption === 'function') {
    routeOptions.serializeRecord = serializeRecordOption;
  }
  if (typeof authorizeOption === 'function') {
    routeOptions.authorize = authorizeOption;
  }
  if (hooks.pre) {
    routeOptions.pre = hooks.pre;
  }
  if (hooks.post) {
    routeOptions.post = hooks.post;
  }
  const routeInstance = routeHandler(model, routeOptions, modelOptions, instanceConfig);
  mount(router, routeInstance);
}

/**
 * Creates a CRUD router with all standard REST endpoints.
 * @param {Object} model - Data model for CRUD operations
 * @param {Object} options - Route options including middleware, error handlers, serializers
 * @param {Object} modelOptions - Model-specific configuration
 * @param {Object} instanceConfig - Instance-wide configuration
 * @returns {Object} - Configured Express router with CRUD routes
 */
function crud(model, options, modelOptions, instanceConfig) {
  if (!options) {
    options = {};
  }
  if (!modelOptions) {
    modelOptions = {};
  }
  if (!instanceConfig) {
    instanceConfig = {};
  }

  const middleware = extractMiddleware(options);
  const routes = extractRoutes(options);
  const router = express.Router({ mergeParams: true });

  const m = modelOptions;
  const c = instanceConfig;
  const e = options.error;
  const s = options.serialize;
  const sr = options.serializeRecord;
  const a = options.authorize;
  const h = { pre: options.pre, post: options.post };
  mountRoute(router, list, model, middleware, routes.list, m, c, e, s, sr, a, h);
  mountRoute(router, search, model, middleware, routes.search, m, c, e, s, sr, a, h);
  mountRoute(router, single, model, middleware, routes.single, m, c, e, s, sr, a, h);
  mountRoute(router, create, model, middleware, routes.create, m, c, e, s, sr, a, h);
  mountRoute(router, update, model, middleware, routes.update, m, c, e, s, sr, a, h);
  mountRoute(router, patch, model, middleware, routes.patch, m, c, e, s, sr, a, h);
  mountRoute(router, destroy, model, middleware, routes.destroy, m, c, e, s, sr, a, h);

  return router;
}

module.exports = crud;
