# create_apialize — Application-Wide Defaults

`create_apialize(config)` builds an apialize "instance" that is pre-bound to a
set of default options. The returned object mirrors the top-level apialize
module (`crud`, `list`, `single`, `create`, `update`, `patch`, `destroy`,
`search`, `mount`, `apializeContext`), but every builder applies your defaults
automatically. This lets you configure your API once and share a single
apialize object across your whole application.

```javascript
// apialize.js
const { create_apialize } = require('apialize');

module.exports = create_apialize({
  default: {
    id_mapping: 'uuid',
  },
  search: {
    defaultPageSize: 25,
    maxPageSize: 200,
  },
  list: {
    defaultPageSize: 25,
  },
  // ...each operation can be configured separately
});
```

```javascript
// routes.js
const apialize = require('./apialize');
const { User, Order } = require('./models');

app.use('/users', apialize.crud(User));
app.use('/orders', apialize.crud(Order));
```

## Configuration shape

The config object accepts a `default` block plus an optional block per
operation. The `default` block applies to **every** operation; each
per-operation block applies to that operation only and overrides `default`.

| Key       | Applies to     |
| --------- | -------------- |
| `default` | All operations |
| `list`    | `list`         |
| `search`  | `search`       |
| `single`  | `single`       |
| `create`  | `create`       |
| `update`  | `update`       |
| `patch`   | `patch`        |
| `destroy` | `destroy`      |

Inside each block you can use any option that the corresponding operation
accepts. Both the documented snake_case names (e.g. `default_page_size`) and
the internal camelCase names (e.g. `defaultPageSize`) are accepted. An optional
`model_options` key inside a block supplies model options (scopes, schema) for
that operation.

```javascript
const apialize = create_apialize({
  default: {
    id_mapping: 'uuid',
    model_options: { scopes: ['active'] },
  },
  list: {
    default_page_size: 25,
    allow_filtering_on: ['status', 'created_at'],
  },
});
```

Unknown top-level keys and non-object blocks throw immediately, so typos like
`serach` are caught at startup.

## Precedence

Options are resolved from lowest to highest precedence:

```
built-in defaults  <  instance defaults  <  model apialize config  <  call-site options
```

In other words, the defaults you pass to `create_apialize` are overridden by any
configuration set directly on a model (`Model.options.apialize`) and by options
passed at the call site:

```javascript
const apialize = create_apialize({ list: { default_page_size: 25 } });

// Uses the instance default of 25
app.use('/users', apialize.list(User));

// Overrides the instance default for this endpoint only
app.use('/users', apialize.list(User, { default_page_size: 100 }));
```

### Setting the model context

`apialize_context` — which selects the per-context block of a model's
[apialize configuration](model_configuration.md) — follows the same rule. Set it
once on the instance and every builder resolves the model's blocks under that
context; a call site naming its own context wins for that endpoint:

```javascript
const admin = create_apialize({ default: { apialize_context: 'admin' } });

// Resolves Model.options.apialize.<operation>.admin
app.use('/admin/products', admin.list(Product));

// This endpoint resolves the 'public' block instead
app.use('/products', admin.list(Product, { apialize_context: 'public' }));
```

## Error logging

Every operation accepts an `error` function that is called whenever the
operation throws. By default apialize logs the error with
[pino](https://github.com/pinojs/pino) to stderr; supply your own function to
plug in any logging or alerting you like:

```javascript
const apialize = create_apialize({
  // Top-level shortcut: applies to every operation.
  error: (err, info) => {
    myLogger.error({ err, operation: info.operation }, err.message);
  },
});
```

The handler receives `(error, info)`, where `info` includes `operation` (the
operation that threw), an optional `source` (e.g. `'HEAD'`), and the `req` /
`res` for the failing request.

You can also set `error` inside a `default` block, inside a specific operation
block, or at the call site — it follows the same precedence as every other
option:

```javascript
const apialize = create_apialize({
  default: { error: defaultLogger },
  // `create` failures go somewhere more visible.
  create: { error: alertOnCreateFailure },
});

// This endpoint overrides the instance logger entirely.
app.use('/users', apialize.list(User, { error: listLogger }));
```

Because the handler is resolved from configuration, **different apialize
instances (or individual endpoints) use independent logging setups** — give
each `create_apialize` call its own `error` function and they will not interfere
with one another. The only shared global is the built-in pino fallback, which
is used solely when no `error` function is configured.

## Custom response serializer

Every operation accepts a `serialize` function that replaces the response
envelope. It receives `(req, context)` — where `context.payload` holds the
default envelope the endpoint would have returned — and whatever object it
returns becomes the response body. When omitted, the endpoint returns its
default envelope unchanged.

```javascript
const apialize = create_apialize({
  // Wrap every response in a common envelope.
  default: {
    serialize: (req, context) => ({
      status: 'ok',
      operation: context.operationType,
      result: context.payload,
    }),
  },
});
```

`serialize` runs after `post` hooks, so it sees any mutations they made. The
`context` carries `operationType` (`'list'`, `'single'`, `'create'`, …), which
is handy when one serializer covers several operations. Like every other
option, `serialize` can be set in the `default` block, a specific operation
block, or at the call site, and follows the same precedence:

```javascript
const apialize = create_apialize({
  default: { serialize: wrapEnvelope },
  // `single` returns the bare record instead.
  single: { serialize: (req, context) => context.payload.record },
});

// This endpoint overrides the instance serializer.
app.use('/users', apialize.list(User, { serialize: customListEnvelope }));
```

A `serialize` passed to `crud(Model, { serialize })` applies to all mounted
operations; branch on `context.operationType` to shape each one.

### Per-record serializer

When you only need to reshape each record — not the envelope — use
`serialize_record: (record, context) => object`. It is applied **per-row** to
each item of `data` for list/search and **once** to the `record` for single,
leaving the standard envelope (`{ success, data, meta }` / `{ success, record }`)
intact. This lets a single record-shaping function be shared across endpoints:

```javascript
// One function, reused everywhere.
const serializeCycle = (cycle) => ({
  id: cycle.id,
  name: cycle.name,
  owner: cycle.owner && { id: cycle.owner.id, name: cycle.owner.name },
});

const apialize = create_apialize({
  default: { serialize_record: serializeCycle },
});

app.use('/cycles', apialize.crud(Cycle));
// GET /cycles      -> { success, meta, data: [serializeCycle(row), ...] }
// GET /cycles/:id  -> { success, record: serializeCycle(row) }
```

The record passed in is the fully normalized object (after flattening, aliases,
and relation-id mapping), so you shape the wire format from the final record.
`serialize_record` runs before `serialize`, so you can combine them: reshape
each record, then reshape the envelope. Both can be set in the `default` block,
a specific operation block, the `crud` options, or at the call site, following
the standard precedence.

## OpenAPI

The instance exposes the same `openapi` and `mount` helpers as the top-level
module:

```javascript
const apialize = create_apialize({ default: { id_mapping: 'uuid' } });

apialize.mount(app, '/users', apialize.crud(User));

const spec = apialize.openapi.fromApp(app, {
  info: { title: 'My API', version: '1.0.0' },
});
```

See [Model Configuration](model_configuration.md) for the per-model
alternative, and the individual operation pages for the full list of options
each block accepts.
