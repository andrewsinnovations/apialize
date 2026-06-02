const {
  createOperationHandler,
  OPERATION_TYPES,
} = require('./operationHandler');

/**
 * Creates a list endpoint for the given model.
 * @param {Object} model - The model to list.
 * @param {Object} [options={}] - Route-specific options.
 * @param {Object} [modelOptions={}] - Model-level options.
 * @param {Object} [instanceConfig={}] - Instance-level configuration.
 * @returns {Object} Express router configured for list operations.
 */
function list(model, options = {}, modelOptions = {}, instanceConfig = {}) {
  const { router, handlers } = createOperationHandler(
    model,
    OPERATION_TYPES.LIST,
    options,
    modelOptions,
    instanceConfig
  );

  const filteringMiddleware = function (req, _res, next) {
    req._apializeDisableQueryFilters = true;
    next();
  };

  router.get('/', filteringMiddleware, ...handlers);
  return router;
}

module.exports = list;
