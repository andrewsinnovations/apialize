const {
  createOperationHandler,
  OPERATION_TYPES,
} = require('./operationHandler');

function destroy(model, options = {}, modelOptions = {}, instanceConfig = {}) {
  const { router, handlers } = createOperationHandler(
    model,
    OPERATION_TYPES.DESTROY,
    options,
    modelOptions,
    instanceConfig
  );

  router.delete('/:id', handlers);
  return router;
}

module.exports = destroy;
