const {
  createOperationHandler,
  OPERATION_TYPES,
} = require('./operationHandler');

/**
 * Creates a REST API endpoint for creating new model instances.
 * Configures a POST route that handles creation requests.
 *
 * @param {Object} model - The database model to create instances with
 * @param {Object} [options={}] - Operation-level configuration options
 * @param {Object} [modelOptions={}] - Additional model configuration options
 * @param {Object} [instanceConfig={}] - Instance-specific configuration for the endpoint
 * @returns {import('express').Router} Configured Express router with POST handler
 */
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
