const {
  createOperationHandler,
  OPERATION_TYPES,
} = require('./operationHandler');

function patch(model, options = {}, modelOptions = {}, instanceConfig = {}) {
  const { router, handlers } = createOperationHandler(
    model,
    OPERATION_TYPES.PATCH,
    options,
    modelOptions,
    instanceConfig
  );

  router.patch('/:id', handlers);
  return router;
}

module.exports = patch;
