const {
  createOperationHandler,
  OPERATION_TYPES,
} = require('./operationHandler');

function update(model, options = {}, modelOptions = {}, instanceConfig = {}) {
  const { router, handlers } = createOperationHandler(
    model,
    OPERATION_TYPES.UPDATE,
    options,
    modelOptions,
    instanceConfig
  );

  router.put('/:id', handlers);
  return router;
}

module.exports = update;
