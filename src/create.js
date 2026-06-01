const {
  createOperationHandler,
  OPERATION_TYPES,
} = require('./operationHandler');

function create(model, options = {}, modelOptions = {}, instanceConfig = {}) {
  const { router, handlers } = createOperationHandler(
    model,
    OPERATION_TYPES.CREATE,
    options,
    modelOptions,
    instanceConfig
  );

  router.post('/', handlers);
  return router;
}

module.exports = create;
