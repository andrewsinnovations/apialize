const { express } = require('./utils');
const list = require('./list');
const single = require('./single');
const create = require('./create');
const update = require('./update');
const patch = require('./patch');
const destroy = require('./destroy');
const search = require('./search');
const { mount } = require('./openapi');

function extractMiddleware(options) {
  if (options && Array.isArray(options.middleware)) {
    return options.middleware;
  }
  return [];
}

function extractRoutes(options) {
  if (options && options.routes && typeof options.routes === 'object') {
    return options.routes;
  }
  return {};
}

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
  authorizeOption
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
    routeOptions.serialize_record = serializeRecordOption;
  }
  if (typeof authorizeOption === 'function') {
    routeOptions.authorize = authorizeOption;
  }
  const routeInstance = routeHandler(
    model,
    routeOptions,
    modelOptions,
    instanceConfig
  );
  // Use mount() so the sub-router is recorded for openapi.fromApp discovery
  // — behavior is identical to router.use(routeInstance) for HTTP routing.
  mount(router, routeInstance);
}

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
  const sr = options.serialize_record;
  const a = options.authorize;
  mountRoute(router, list, model, middleware, routes.list, m, c, e, s, sr, a);
  mountRoute(
    router,
    search,
    model,
    middleware,
    routes.search,
    m,
    c,
    e,
    s,
    sr,
    a
  );
  mountRoute(
    router,
    single,
    model,
    middleware,
    routes.single,
    m,
    c,
    e,
    s,
    sr,
    a
  );
  mountRoute(
    router,
    create,
    model,
    middleware,
    routes.create,
    m,
    c,
    e,
    s,
    sr,
    a
  );
  mountRoute(
    router,
    update,
    model,
    middleware,
    routes.update,
    m,
    c,
    e,
    s,
    sr,
    a
  );
  mountRoute(router, patch, model, middleware, routes.patch, m, c, e, s, sr, a);
  mountRoute(
    router,
    destroy,
    model,
    middleware,
    routes.destroy,
    m,
    c,
    e,
    s,
    sr,
    a
  );

  return router;
}

module.exports = crud;
