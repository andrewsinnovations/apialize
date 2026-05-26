const {
  createOperationHandler,
  OPERATION_TYPES,
} = require('./operationHandler');

function disableQueryFilters(req, res, next) {
  req._apializeDisableQueryFilters = true;
  next();
}

function search(model, options = {}, modelOptions = {}) {
  const { router, handlers } = createOperationHandler(
    model,
    OPERATION_TYPES.SEARCH,
    options,
    modelOptions
  );

  const mountPath = options.path || '/search';
  router.post(mountPath, disableQueryFilters, ...handlers);
  // Surface the mount path on the descriptor so OpenAPI generation can use it.
  if (router.apialize && router.apialize._descriptor) {
    router.apialize._descriptor.config = Object.assign(
      {},
      router.apialize._descriptor.config,
      { path: mountPath }
    );
  }
  return router;
}

module.exports = search;
