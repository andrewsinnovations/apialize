# Error Handling

Apialize gives you two options for errors, both available on every operation:

| Option                                              | Purpose                                                                                |
| --------------------------------------------------- | -------------------------------------------------------------------------------------- |
| [`error`](#logging-errors-error)                    | Log (or alert on) errors. Defaults to [pino](https://github.com/pinojs/pino) on stderr |
| [`formatError`](#customizing-responses-formaterror) | Rewrite the error response, or hand the error to your Express application              |

Without either option, thrown errors are logged with pino and every error is
answered with apialize's [default response](#default-responses).

## Quick Reference

```javascript
const apialize = createApialize({
  // Both apply to every operation; any operation can set its own.
  error: (err, info) => myLogger.error({ err, operation: info.operation }, err.message),
  formatError: (error, req, context) => {
    if (error.code === 'NOT_FOUND') return 'That record does not exist.';
    if (error.code === 'INTERNAL') return 'Something went wrong. Please try again.';
    return undefined; // keep apialize's default for everything else
  },
});
```

## The Error Process

Errors reach apialize in one of two ways, and each follows a fixed sequence.

### Errors apialize detects

These are the errors apialize finds itself while handling the request: a
missing record, a request `authorize` denies, a field that is not allowed, a
failed validation, an unknown related id, a malformed body, or an action whose
record is in the wrong state.

1. **Classified.** The error gets a [code](#error-codes), a status and a message.
2. **`formatError` runs**, if configured. The operation's transaction is still
   open, so it can query the database through `context.transaction`.
3. **The operation ends.** The transaction is rolled back, including anything
   `pre` hooks wrote, and no `post` hook, commit or serializer runs. This is the
   same way an operation ends when its record is missing.
4. **The response is decided** by what `formatError` returned (see
   [Customizing Responses](#customizing-responses-formaterror)):
   - a string, an object, or nothing: apialize sends the response;
   - an `Error`: it is passed to the [`error`](#logging-errors-error) logger,
     then handed to Express with `next(error)`.

These errors are not passed to the `error` logger unless `formatError` returns
an `Error`: they are normal outcomes of a request, not failures.

### Errors that are thrown

These are failures apialize did not anticipate: a database error, an exception
in a hook, handler or `serialize` function, or a query apialize cannot apply.

1. **The operation ends.** An error before the commit (in a `pre` or `post`
   hook, an action handler, or a database call) rolls the transaction back as
   it leaves the operation, so nothing is committed. `serialize` and
   `serializeRecord` run after the commit: an error there is still reported,
   but the write stands.
2. **The error is logged.** The thrown error is passed to the `error` logger.
3. **Classified.** A `ValidationError` (or an error with `statusCode: 400`)
   becomes a 400, anything else a 500.
4. **`formatError` runs**, if configured, with the thrown error as
   `error.cause`. `context` is `undefined`, because the operation has ended.
5. **The response is decided** as above. A returned `Error` is logged as well,
   then handed to Express.

## Logging Errors (`error`)

`error` is called with `(error, info)` whenever an operation throws, and with
any `Error` that `formatError` hands to Express. `info` includes `operation`
(the operation, e.g. `'create'`), an optional `source` (e.g. `'HEAD'`, or
`'formatError'` for errors from `formatError`), and the `req` / `res` for the
failing request.

By default apialize logs with [pino](https://github.com/pinojs/pino) to stderr.
Supply your own function for any logging or alerting you like:

```javascript
const apialize = createApialize({
  default: { error: defaultLogger },
  // `create` failures go somewhere more visible.
  create: { error: alertOnCreateFailure },
});

// This endpoint overrides the instance logger entirely.
app.use('/users', apialize.list(User, { error: listLogger }));
```

Because the logger is resolved from configuration, **different apialize
instances (or individual endpoints) use independent logging setups**: give each
`createApialize` call its own `error` function and they will not interfere with
one another. The only shared global is the built-in pino fallback, used solely
when no `error` function is configured.

## Default Responses

Without `formatError`, every error response has the shape
`{ "success": false, "error": "<message>" }`, plus `details` for validation
failures and `operation` for thrown errors:

- Errors apialize detects are sent with their message in every environment.
- Thrown errors are masked: the response says `Internal Server Error` (500) or
  `Bad request` (400). The real message is sent only when
  `NODE_ENV=development`.

## Customizing Responses (`formatError`)

`formatError(error, req, context)` is called for every error response the
operation sends. What it returns decides what happens:

| Return value          | Result                                                                            |
| --------------------- | --------------------------------------------------------------------------------- |
| a string              | The default body with `error` replaced by the string                              |
| an `Error`            | Logged, then handed to Express with `next(error)`; your error middleware responds |
| any other object      | Sent as the body, as-is                                                           |
| `undefined` or `null` | The [default response](#default-responses), exactly as without `formatError`      |

**What `formatError` returns is used regardless of `NODE_ENV`.** The `message`
it receives is always the real one, so returning `error.message` for an
`INTERNAL` error sends the real message in production too. Decide deliberately
what reaches clients.

A string or object is sent with the original status code. The function may be
`async`. If it throws, the default response is sent and the thrown error is
passed to the `error` logger with `source: 'formatError'`.

### Returning an `Error`

Return an `Error` to let your Express application handle the failure the way it
handles every other error:

```javascript
createApialize({
  formatError: error => {
    if (error.code === 'NOT_FOUND') {
      return Object.assign(new Error('Project not found'), { status: 404 });
    }
    return undefined;
  },
});

// Your application's own error middleware, mounted after the apialize routes
app.use((err, req, res, next) => {
  res.status(err.status || 500).json({ message: err.message });
});
```

Apialize passes the exact object you return to `next()`, unchanged. Your error
middleware then decides the status, headers and body. With no error middleware
of your own, Express's default handler responds: it uses `err.status` or
`err.statusCode` for the status and sends an HTML page with the stack trace, or
only the status text when `NODE_ENV=production`.

A handed-off error passes straight through apialize's own error handling on
related routes and member routes, so it is logged and formatted only once.

### Arguments

**`error`** describes the failure:

| Property    | Description                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------------ |
| `status`    | HTTP status of the response                                                                      |
| `code`      | One of the [error codes](#error-codes)                                                           |
| `message`   | The real message, never masked                                                                   |
| `field`     | The field concerned (`FIELD_NOT_ALLOWED`, `RELATION_NOT_FOUND`, a data type `VALIDATION_FAILED`) |
| `value`     | The rejected value (`RELATION_NOT_FOUND`, `INVALID_STATE`, a data type `VALIDATION_FAILED`)      |
| `reason`    | The specific problem behind an `INVALID_QUERY`, e.g. `Field 'qty' is not allowed`                |
| `details`   | Per-field Sequelize validation failures (`VALIDATION_FAILED`)                                    |
| `operation` | The operation, e.g. `'create'` or `'list'`                                                       |
| `cause`     | The original thrown error (thrown errors only)                                                   |

**`req`** is the Express request.

**`context`** is the operation context, the same object hooks receive, for
errors apialize detects. On member routes it is `req.apialize`. It is
`undefined` for thrown errors.

### Error Codes

| Code                 | Status | When                                                                                                                                 |
| -------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `NOT_FOUND`          | 404    | The record, an action's record, or a related route's parent looked up through the single's `idMapping` is missing                    |
| `FORBIDDEN`          | 403    | `authorize` returned a falsy value                                                                                                   |
| `FIELD_NOT_ALLOWED`  | 400    | A body field is excluded by `allowedFields` / `blockedFields`, or a create sets a key field `allowedClientKeys` does not name        |
| `RELATION_NOT_FOUND` | 400    | A foreign key value matches no related record (see `relationNotFound`)                                                               |
| `VALIDATION_FAILED`  | 400    | [Data type checks](dataTypeValidation.md) or Sequelize model validation failed                                                       |
| `EMPTY_BODY`         | 400    | The request body is missing or empty                                                                                                 |
| `INVALID_BODY`       | 400    | The body, or an item of a bulk create, is not an object                                                                              |
| `BULK_NOT_ALLOWED`   | 400    | An array was sent to a create without `allowBulkCreate`                                                                              |
| `BULK_TOO_LARGE`     | 400    | A bulk create has more records than `maxBulkCreate`                                                                                  |
| `INVALID_STATE`      | 409    | An action's record is not in one of its `from` states                                                                                |
| `INVALID_QUERY`      | 400    | A filter, ordering or flattening request could not be applied, or a filter is over a [size limit](filtering.md#size-limits) (thrown) |
| `BAD_REQUEST`        | 400    | Any other thrown `ValidationError` (or error with `statusCode: 400`)                                                                 |
| `INTERNAL`           | 500    | Any other thrown error                                                                                                               |

## Examples

### Translate messages

```javascript
const messages = {
  en: { NOT_FOUND: 'Not found.', FORBIDDEN: 'Access denied.' },
  fr: { NOT_FOUND: 'Introuvable.', FORBIDDEN: 'Accès refusé.' },
};

createApialize({
  formatError: (error, req) => {
    const lang = req.acceptsLanguages('en', 'fr') || 'en';
    return messages[lang][error.code];
  },
});
```

Codes without an entry return `undefined` and keep the default message.

### Use your own error format

```javascript
createApialize({
  formatError: error => ({
    error: {
      code: error.code,
      message: error.code === 'INTERNAL' ? 'Unexpected error' : error.message,
      field: error.field,
    },
  }),
});
```

### Show internal messages to staff only

```javascript
formatError: (error, req) => {
  if (error.code === 'INTERNAL' && req.user && req.user.isStaff) {
    return error.message;
  }
  return undefined;
};
```

## Where to Set It

`error` and `formatError` are ordinary options, so they follow the usual
[precedence](createApialize.md#precedence):

- on a single operation: `list(Item, { error, formatError })`
- in a `createApialize` block, or as the top-level shortcuts
  `createApialize({ error, formatError })`, which apply to every operation
- in [`Model.options.apialize`](modelConfiguration.md)

Related routes, member routes and actions declared on a `single` inherit both
unless they set their own.

## Relation to Other Options

- [`relationNotFound`](relationIdMapping.md#custom-not-found-messages) runs
  first. `formatError` receives its message as `error.message` and can still
  override it.
- [`context.cancelOperation()`](contextHelpers.md#cancelOperation) responses are
  written by you and do not pass through `formatError`.
- `serialize` and `serializeRecord` shape successful responses only.
- `HEAD` requests send no body, so `formatError` is not called for them.
