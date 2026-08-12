/**
 * @fileoverview Centralized error logging for apialize.
 */

/** @type {import('pino').Logger|null|undefined} */
let defaultPinoLogger;

/**
 * Resolves the shared logger's level. `APIALIZE_LOG_LEVEL` opts into the
 * lower-severity output (`debug`, `trace`); the default is pino's own, so error
 * logging behaves exactly as before when the variable is unset.
 * @returns {String} The pino level name
 */
function getLogLevel() {
  return process.env.APIALIZE_LOG_LEVEL || 'info';
}

/**
 * Returns the shared pino logger instance, initializing it on first call.
 * Falls back to null if pino cannot be loaded.
 * @returns {import('pino').Logger|null}
 */
function getDefaultPinoLogger() {
  if (defaultPinoLogger === undefined) {
    try {
      const pino = require('pino');
      defaultPinoLogger = pino(
        { name: 'apialize', level: getLogLevel() },
        pino.destination(2)
      );
    } catch (_err) {
      defaultPinoLogger = null;
    }
  }
  return defaultPinoLogger;
}

/**
 * Logs a diagnostic trace through the shared logger at `debug` level. Silent
 * unless the level opts in (see `APIALIZE_LOG_LEVEL`), and a no-op when pino is
 * unavailable — internal diagnostics must never write to the console on their
 * own.
 * @param {Object} details - Structured details attached to the entry
 * @param {String} message - The human-readable message
 */
function debugLog(details, message) {
  const logger = getDefaultPinoLogger();
  if (!logger) {
    return;
  }
  logger.debug(details, message);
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
  debugLog,
};
