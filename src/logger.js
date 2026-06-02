/**
 * @fileoverview Centralized error logging for apialize.
 */

/** @type {import('pino').Logger|null|undefined} */
let defaultPinoLogger;

/**
 * Returns the shared pino logger instance, initializing it on first call.
 * Falls back to null if pino cannot be loaded.
 * @returns {import('pino').Logger|null}
 */
function getDefaultPinoLogger() {
  if (defaultPinoLogger === undefined) {
    try {
      const pino = require('pino');
      defaultPinoLogger = pino({ name: 'apialize' }, pino.destination(2));
    } catch (_err) {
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
    const { req: _req, res: _res, ...rest } = info;
    logger.error({ err: error, ...rest }, message);
    return;
  }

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
