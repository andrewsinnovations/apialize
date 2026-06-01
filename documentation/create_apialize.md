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
const apialize = createApialize({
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

In other words, the defaults you pass to `createApialize` are overridden by any
configuration set directly on a model (`Model.options.apialize`) and by options
passed at the call site:

```javascript
const apialize = createApialize({ list: { default_page_size: 25 } });

// Uses the instance default of 25
app.use('/users', apialize.list(User));

// Overrides the instance default for this endpoint only
app.use('/users', apialize.list(User, { default_page_size: 100 }));
```

## OpenAPI

The instance exposes the same `openapi` and `mount` helpers as the top-level
module:

```javascript
const apialize = createApialize({ default: { id_mapping: 'uuid' } });

apialize.mount(app, '/users', apialize.crud(User));

const spec = apialize.openapi.fromApp(app, {
  info: { title: 'My API', version: '1.0.0' },
});
```

See [Model Configuration](model_configuration.md) for the per-model
alternative, and the individual operation pages for the full list of options
each block accepts.
