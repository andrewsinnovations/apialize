/**
 * @fileoverview The one place apialize sends an error response.
 *
 * Every error apialize produces carries a stable `code`. When an operation has
 * a `formatError(error, req, context)` option, it is called with the code, the
 * HTTP status and the real (never masked) message, and whatever it returns is
 * sent as-is in every environment:
 *
 * - a string replaces the `error` text of the default body;
 * - an `Error` is logged and passed, unchanged, to Express's `next`, so the
 *   application's error middleware (or Express's default handler) responds;
 * - any other object replaces the whole body;
 * - `undefined` / `null` keeps the default body, which for unexpected errors is
 *   masked outside `NODE_ENV=development` exactly as it is without the option.
 *
 * Only a returned `Error` can lead to a different status, chosen by whatever
 * handles it. If `formatError` throws, the default body is sent and the hook's
 * error goes to the operation's `error` logger.
 *
 * An error raised inside an operation ends it: the transaction is rolled back
 * and no post hook, commit or serializer runs.
 */

const { types } = require('util');

/**
 * Codes passed to `formatError` as `error.code`.
 * @type {Object<string, string>}
 */
const ERROR_CODES = Object.freeze({
  /** A thrown 400 (`ValidationError`) with no more specific code. */
  BAD_REQUEST: 'BAD_REQUEST',
  /** An unexpected error (500). */
  INTERNAL: 'INTERNAL',
  /** The record (or the parent of a related route) does not exist (404). */
  NOT_FOUND: 'NOT_FOUND',
  /** `authorize` denied the request (403). */
  FORBIDDEN: 'FORBIDDEN',
  /** A body field is excluded by `allowedFields` / `blockedFields` (400). */
  FIELD_NOT_ALLOWED: 'FIELD_NOT_ALLOWED',
  /** A foreign key value does not resolve to a related record (400). */
  RELATION_NOT_FOUND: 'RELATION_NOT_FOUND',
  /** Type checks or Sequelize model validation failed (400). */
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  /** The request body is missing or empty (400). */
  EMPTY_BODY: 'EMPTY_BODY',
  /** The request body (or a bulk item) is not an object (400). */
  INVALID_BODY: 'INVALID_BODY',
  /** An array body was sent to a create without `allowBulkCreate` (400). */
  BULK_NOT_ALLOWED: 'BULK_NOT_ALLOWED',
  /** A bulk create has more items than `maxBulkCreate` (400). */
  BULK_TOO_LARGE: 'BULK_TOO_LARGE',
  /** A filter, ordering or flattening request could not be applied (400). */
  INVALID_QUERY: 'INVALID_QUERY',
  /** An action's record is not in one of its `from` states (409). */
  INVALID_STATE: 'INVALID_STATE',
});

/**
 * Tags an error with an apialize code and extra fields for `formatError`. A
 * separate property is used so a driver error's own `code` is never mistaken
 * for one of ours.
 * @param {Error} error - The error to tag
 * @param {String} code - One of `ERROR_CODES`
 * @param {Object} [extra] - `field`, `value`, `reason` or `details`
 * @returns {Error} The same error
 */
function tagError(error, code, extra) {
  error.apializeCode = code;
  if (extra) {
    const keys = Object.keys(extra);
    for (let i = 0; i < keys.length; i++) {
      if (extra[keys[i]] !== undefined) {
        error[`apialize${keys[i].charAt(0).toUpperCase()}${keys[i].slice(1)}`] = extra[keys[i]];
      }
    }
  }
  return error;
}

/**
 * Builds the object passed to `formatError`. Only fields that apply are set.
 * @param {Object} info - Status, code, message and optional extras
 * @returns {Object} The error description
 */
function buildErrorInfo(info) {
  const result = {
    status: info.status,
    code: info.code,
    message: info.message,
  };
  const optional = ['field', 'value', 'reason', 'details', 'operation', 'cause'];
  for (let i = 0; i < optional.length; i++) {
    const key = optional[i];
    if (info[key] !== undefined) {
      result[key] = info[key];
    }
  }
  return result;
}

/**
 * Errors already handed to Express by `sendErrorResponse`. Apialize's own
 * route error middleware passes these straight on instead of handling them a
 * second time.
 * @type {WeakSet<Error>}
 */
const handedOffErrors = new WeakSet();

/**
 * Whether apialize has already handed this error to Express.
 * @param {*} error - The error an error middleware received
 * @returns {Boolean} True when it came from `formatError`
 */
function wasHandedOff(error) {
  return error !== null && typeof error === 'object' && handedOffErrors.has(error);
}

/**
 * Whether a value is an `Error`, including one created in another realm.
 * @param {*} value - The value to test
 * @returns {Boolean} True for an Error instance
 */
function isError(value) {
  return value instanceof Error || types.isNativeError(value);
}

function formatErrorLogInfo(params) {
  return { operation: params.operation, source: 'formatError', req: params.req, res: params.res };
}

/**
 * Passes an error to the operation's `error` logger, never letting a failing
 * logger interrupt the response.
 * @param {Function} [logger] - The resolved error logger
 * @param {*} error - The error to log
 * @param {Object} info - Passed to the logger: `operation`, `source`, `req`, `res`
 * @returns {Promise<void>}
 */
async function logError(logger, error, info) {
  if (typeof logger !== 'function') {
    return;
  }
  try {
    await logger(error, info);
  } catch {
    // A broken logger must not stop the error response.
  }
}

/**
 * Ends the operation an error occurred in, exactly as a missing record does:
 * the transaction is rolled back and the context is marked handled, so no
 * post hook, commit or serializer runs afterwards. Safe to call twice.
 * @param {Object} [operationContext] - The operation context, if any
 * @returns {Promise<void>}
 */
async function endOperation(operationContext) {
  if (!operationContext || operationContext._rolledBack) {
    return;
  }

  const transaction = operationContext.transaction;
  if (transaction && typeof transaction.rollback === 'function') {
    try {
      await transaction.rollback();
    } catch (_rollbackError) {
      // Already finished; nothing left to undo.
    }
  }

  operationContext._rolledBack = true;
  operationContext._responseSent = true;
}

/**
 * Sends an error response, giving a configured `formatError` the final say.
 *
 * `formatError` runs first, while any transaction is still open. The operation
 * is then ended (see `endOperation`). Finally, either the body is sent or,
 * when `formatError` returned an `Error`, that exact error is logged and handed
 * to Express through `next`, for the application's error middleware (or
 * Express's own handler) to respond.
 *
 * @param {Object} params - What to send
 * @param {Object} params.res - Express response
 * @param {Object} [params.req] - Express request
 * @param {Function} [params.next] - Express `next`, for a returned `Error`
 * @param {Object} [params.context] - Context given to `formatError`
 * @param {Object} [params.operationContext] - Operation to end on error
 * @param {Function} [params.formatError] - The configured hook
 * @param {Function} [params.logger] - The operation's `error` logger
 * @param {Number} params.status - HTTP status
 * @param {String} params.code - One of `ERROR_CODES`
 * @param {String} params.message - The real message, given to `formatError`
 * @param {Object} [params.body] - The default body; `{ success: false, error:
 *   message }` (plus `details`) when omitted
 * @returns {Promise<void>}
 */
async function sendErrorResponse(params) {
  const { res, req, next, context, formatError, logger } = params;
  if (!res || res.headersSent) {
    await endOperation(params.operationContext);
    return;
  }

  const defaultBody = params.body || { success: false, error: params.message };
  if (!params.body && params.details !== undefined) {
    defaultBody.details = params.details;
  }

  let body = defaultBody;
  let handOff = null;

  if (typeof formatError === 'function') {
    try {
      const result = await formatError(buildErrorInfo(params), req, context);
      if (typeof result === 'string') {
        body = Object.assign({}, defaultBody, { error: result });
      } else if (isError(result)) {
        handOff = result;
      } else if (result && typeof result === 'object') {
        body = result;
      }
    } catch (hookError) {
      await logError(logger, hookError, formatErrorLogInfo(params));
    }
  }

  await endOperation(params.operationContext);

  if (handOff && typeof next === 'function') {
    await logError(logger, handOff, formatErrorLogInfo(params));
    handedOffErrors.add(handOff);
    next(handOff);
    return;
  }

  if (res.headersSent) {
    return;
  }
  res.status(params.status).json(body);
}

/**
 * Sends an error response for an operation context: reads the hook, logger,
 * request, `next` and operation from the context, and ends the operation.
 * @param {Object} context - Operation context
 * @param {Object} info - `status`, `code`, `message` and optional extras
 * @returns {Promise<void>}
 */
function sendContextError(context, info) {
  return sendErrorResponse(
    Object.assign(
      {
        res: context.res,
        req: context.req,
        next: context._next,
        context,
        operationContext: context,
        formatError: context._formatError,
        logger: context._errorLogger,
        operation: context.operationType,
      },
      info,
    ),
  );
}

/**
 * Describes an error that escaped an operation: its status, code, the real
 * message for `formatError`, and the message the default body carries (the
 * real one only when `NODE_ENV=development`).
 * @param {Error} error - The thrown error
 * @param {Object} [defaults] - Production messages for 400 and 500
 * @returns {Object} `{ status, code, message, defaultMessage, ...extras }`
 */
function describeThrownError(error, defaults) {
  const messages = Object.assign(
    { badRequest: 'Bad request', internal: 'Internal Server Error' },
    defaults,
  );
  const err = error || {};
  const isDevelopment = process.env.NODE_ENV === 'development';
  const isBadRequest = err.name === 'ValidationError' || err.statusCode === 400;
  const status = isBadRequest ? 400 : 500;
  const realMessage = err.message || (error != null ? String(error) : 'Unknown error');

  let defaultMessage = isBadRequest ? messages.badRequest : messages.internal;
  if (isDevelopment) {
    defaultMessage = realMessage;
  }

  let code = err.apializeCode;
  if (!code) {
    code = isBadRequest ? ERROR_CODES.BAD_REQUEST : ERROR_CODES.INTERNAL;
  }

  return {
    status,
    code,
    message: err.apializeReason || realMessage,
    defaultMessage,
    field: err.apializeField,
    value: err.apializeValue,
    reason: err.apializeReason,
    details: err.details,
    cause: error,
  };
}

/**
 * Sends the response for an error that escaped an operation, keeping the
 * existing development/production masking unless `formatError` overrides it.
 * @param {Object} params - `res`, `req`, `formatError`, `logger`, `operation`
 * @param {Error} error - The thrown error
 * @param {Object} [defaultBodyExtras] - Extra default-body fields (`operation`)
 * @param {Object} [defaults] - Production messages for 400 and 500
 * @returns {Promise<void>}
 */
function sendThrownError(params, error, defaultBodyExtras, defaults) {
  const described = describeThrownError(error, defaults);
  const body = Object.assign(
    { success: false, error: described.defaultMessage },
    defaultBodyExtras || {},
  );
  return sendErrorResponse(Object.assign({}, params, described, { body }));
}

/**
 * A rejected request. The operation handlers recognize the `ValidationError`
 * name (and the `statusCode`) and answer with a 400 instead of a 500.
 */
class ValidationError extends Error {
  /**
   * @param {String} message - The client-facing error message
   * @param {String} [reason] - The specific problem, given to `formatError`
   */
  constructor(message, reason) {
    super(message);
    this.name = 'ValidationError';
    this.statusCode = 400;
    this.apializeCode = ERROR_CODES.INVALID_QUERY;
    if (reason) {
      this.apializeReason = String(reason);
    }
  }
}

module.exports = {
  ValidationError,
  ERROR_CODES,
  tagError,
  sendErrorResponse,
  sendContextError,
  sendThrownError,
  describeThrownError,
  logError,
  wasHandedOff,
};
