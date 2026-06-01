// Centralized error logging for apialize.
//
// Every operation accepts an `error` option: a function invoked with
// (error, info) whenever the operation throws. `info` carries contextual
// details such as `{ operation, source, req, res }`.
//
// When no `error` function is configured, apialize falls back to a shared
// pino logger that writes the error to stderr.

let defaultPinoLogger;

function getDefaultPinoLogger() {
  if (defaultPinoLogger === undefined) {
    try {
      const pino = require('pino');
      // Errors go to stderr (fd 2), matching conventional error-stream behavior.
      defaultPinoLogger = pino({ name: 'apialize' }, pino.destination(2));
    } catch (_err) {
      // pino ships as a dependency, but degrade gracefully if it can't load.
      defaultPinoLogger = null;
    }
  }
  return defaultPinoLogger;
}

/**
 * The default error handler. Logs the error via pino (or `console.error` as a
 * fallback when pino is unavailable).
 * @param {Error|*} error - The thrown error
 * @param {Object} [info] - Contextual details (operation, source, req, res)
 */
function defaultErrorLogger(error, info = {}) {
  const message =
    (error && error.message) ||
    (error != null ? String(error) : 'Unknown error');

  const logger = getDefaultPinoLogger();
  if (logger) {
    // Strip req/res — they're large and circular; keep the lightweight context.
    const { req: _req, res: _res, ...rest } = info;
    logger.error({ err: error, ...rest }, message);
    return;
  }

  // Fallback when pino cannot be loaded.
  console.error('[Apialize] Error:', message);
}

/**
 * Resolves the effective error handler. Returns the supplied function when it
 * is callable, otherwise the default pino-backed logger.
 * @param {Function|*} errorOption - A user-supplied `error` option
 * @returns {Function} - The error handler to use
 */
function resolveErrorLogger(errorOption) {
  if (typeof errorOption === 'function') {
    return errorOption;
  }
  return defaultErrorLogger;
}

module.exports = {
  defaultErrorLogger,
  resolveErrorLogger,
  getDefaultPinoLogger,
};
