# createApialize — Application-Wide Defaults

`createApialize(config)` builds an apialize "instance" that is pre-bound to a
set of default options. The returned object mirrors the top-level apialize
module (`crud`, `list`, `single`, `create`, `update`, `patch`, `destroy`,
`search`, `mount`, `apializeContext`), but every builder applies your defaults
automatically. This lets you configure your API once and share a single
apialize object across your whole application.

```javascript
// apialize.js
const { createApialize } = require('apialize');

module.exports = createApialize({
  default: {
    idMapping: 'uuid',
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
accepts, under its camelCase name (e.g. `defaultPageSize`). An optional
`modelOptions` key inside a block supplies model options (scopes, schema) for
that operation.

```javascript
const apialize = createApialize({
  default: {
    idMapping: 'uuid',
    modelOptions: { scopes: ['active'] },
  },
  list: {
    defaultPageSize: 25,
    allowFilteringOn: ['status', 'created_at'],
  },
});
```

Unknown top-level keys and non-object blocks throw immediately, so typos like
`serach` are caught at startup.

Field lists set here (`allowedFields`, `blockedFields`, `allowFilteringOn`,
`blockFilteringOn`, `allowOrderingOn`, `blockOrderingOn`), `aliases` and
`flattening` are not checked against each model, since they are shared by every
model: `default: { blockFilteringOn: ['organization_id'] }` is fine on a model
without that column. The same options set on a model or at the call site must
name fields of that model, or setup throws (see
[Names Must Be Fields of the Model](filtering.md#names-must-be-fields-of-the-model)).

## Precedence

Options are resolved from lowest to highest precedence:

```
built-in defaults  <  instance defaults  <  model apialize config  <  call-site options
```

In other words, the defaults you pass to `createApialize` are overridden by any
configuration set directly on a model (`Model.options.apialize`) and by options
passed at the call site:

```javascript
const apialize = createApialize({ list: { defaultPageSize: 25 } });

// Uses the instance default of 25
app.use('/users', apialize.list(User));

// Overrides the instance default for this endpoint only
app.use('/users', apialize.list(User, { defaultPageSize: 100 }));
```

`middleware`, `pre` and `post` are the exception: they accumulate instead of
being overridden. Each level's middleware and hooks run after the less specific
levels', so middleware or a hook set here, such as authentication, still runs
when a model or route adds its own:

```javascript
const apialize = createApialize({ default: { middleware: [authenticate] } });

// Runs authenticate, then scopeToUser
app.use('/orders', apialize.list(Order, { middleware: [scopeToUser] }));
```

See [Middleware and Hooks Accumulate](hooks.md#middleware-and-hooks-accumulate) for the full order.

### Setting the model context

`apializeContext` — which selects the per-context block of a model's
[apialize configuration](modelConfiguration.md) — follows the same rule. Set it
once on the instance and every builder resolves the model's blocks under that
context; a call site naming its own context wins for that endpoint:

```javascript
const admin = createApialize({ default: { apializeContext: 'admin' } });

// Resolves Model.options.apialize.<operation>.admin
app.use('/admin/products', admin.list(Product));

// This endpoint resolves the 'public' block instead
app.use('/products', admin.list(Product, { apializeContext: 'public' }));
```

## Error handling

`error` and `formatError` can be set once at the top level of the
`createApialize` config to apply to every operation. See
[Error Handling](errorResponses.md).

## Custom response serializer

Every operation accepts a `serialize` function that replaces the response
envelope. It receives `(req, context)` — where `context.payload` holds the
default envelope the endpoint would have returned — and whatever object it
returns becomes the response body. When omitted, the endpoint returns its
default envelope unchanged.

```javascript
const apialize = createApialize({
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
const apialize = createApialize({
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
`serializeRecord: (record, context) => object`. It is applied **per-row** to
each item of `data` for list/search and **once** to the `record` for single,
leaving the standard envelope (`{ success, data, meta }` / `{ success, record }`)
intact. This lets a single record-shaping function be shared across endpoints:

```javascript
// One function, reused everywhere.
const serializeCycle = cycle => ({
  id: cycle.id,
  name: cycle.name,
  owner: cycle.owner && { id: cycle.owner.id, name: cycle.owner.name },
});

const apialize = createApialize({
  default: { serializeRecord: serializeCycle },
});

app.use('/cycles', apialize.crud(Cycle));
// GET /cycles      -> { success, meta, data: [serializeCycle(row), ...] }
// GET /cycles/:id  -> { success, record: serializeCycle(row) }
```

The record passed in is the fully normalized object (after flattening, aliases,
and relation-id mapping), so you shape the wire format from the final record.
`serializeRecord` runs before `serialize`, so you can combine them: reshape
each record, then reshape the envelope. Both can be set in the `default` block,
a specific operation block, the `crud` options, or at the call site, following
the standard precedence.

## OpenAPI

The instance exposes the same `openapi` and `mount` helpers as the top-level
module:

```javascript
const apialize = createApialize({ default: { idMapping: 'uuid' } });

apialize.mount(app, '/users', apialize.crud(User));

const spec = apialize.openapi.fromApp(app, {
  info: { title: 'My API', version: '1.0.0' },
});
```

See [Model Configuration](modelConfiguration.md) for the per-model
alternative, and the individual operation pages for the full list of options
each block accepts.
