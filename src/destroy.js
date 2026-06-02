const {
  createOperationHandler,
  OPERATION_TYPES,
} = require('./operationHandler');

/**
 * Creates a DELETE route for destroying a model instance by ID.
 *
 * @param {Object} model - The model to create the destroy endpoint for
 * @param {Object} [options={}] - Route-specific options
 * @param {Object} [modelOptions={}] - Model-level options
 * @param {Object} [instanceConfig={}] - Instance configuration settings
 * @returns {Object} Express router configured with the DELETE /:id endpoint
 */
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
