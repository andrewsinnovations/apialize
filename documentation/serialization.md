# Custom Serialization of Results

Apialize returns each operation in a standard envelope. You can customize the
output at two levels:

- **`serialize_record`** — reshape each individual record, keeping the standard
  envelope. Applied per-row for `list`/`search` and once for `single`.
- **`serialize`** — replace the entire response envelope. Called once per
  request.

Both are plain functions, both run after `post` hooks, both support `async`,
and both follow the standard precedence (built-in default < `createApialize`
defaults < model `apialize` config < call-site options). They compose:
`serialize_record` runs first, then `serialize`.

## Default envelopes

Without any serializer, the endpoints return:

| Operation                  | Envelope                           |
| -------------------------- | ---------------------------------- |
| `list`/`search`            | `{ success, meta, data: [ ... ] }` |
| `single`                   | `{ success, record: { ... } }`     |
| `create`                   | `{ success, id }`                  |
| `update`/`patch`/`destroy` | `{ success, ... }`                 |

```javascript
const express = require('express');
const { list } = require('apialize');

const app = express();
app.use(express.json());
app.use('/products', list(Product));

// GET /products -> { success: true, meta: { ... }, data: [ { id, name, price }, ... ] }
```

## Per-record serialization (`serialize_record`)

Use `serialize_record: (record, context) => object` to shape each record. The
record passed in is the fully normalized object (after flattening, aliases, and
relation-id mapping), so you build the wire shape from the final record. The
envelope is left intact.

```javascript
const { createApialize } = require('apialize');

// One record-shaping function, reused across endpoints.
const serializeProduct = (product) => ({
  id: product.id,
  title: product.name,
});

const apialize = createApialize({
  default: { serialize_record: serializeProduct },
});

app.use('/products', apialize.crud(Product));

// GET /products      -> { success: true, meta: { ... }, data: [ { id, title }, ... ] }
// GET /products/:id  -> { success: true, record: { id, title } }
```

The second argument is the operation `context`, which exposes `operationType`
(`'list'`, `'single'`, …), the default envelope at `payload`, the request at
`req`, the current model at `model`, and every Sequelize model at `models`.
Because the serializers may be `async`, you can run a query inside one (e.g.
`await context.models.Account.findByPk(record.account_id)`) to enrich a record:

```javascript
app.use(
  '/products',
  list(Product, {
    serialize_record: (record, context) => ({
      id: record.id,
      via: context.operationType,
    }),
  })
);

// GET /products -> { success: true, meta: { ... }, data: [ { id, via: 'list' }, ... ] }
```

## Envelope serialization (`serialize`)

Use `serialize: (req, context) => object` to replace the whole response body.
`context.payload` holds the default envelope:

```javascript
app.use(
  '/products',
  list(Product, {
    serialize: (req, context) => ({
      ok: true,
      products: context.payload.data,
    }),
  })
);

// GET /products -> { ok: true, products: [ { id, name, price }, ... ] }
```

A `serialize` set on `crud` (or a `createApialize` `default` block) applies to
every operation. Branch on `context.operationType` to shape each one:

```javascript
const { crud } = require('apialize');

app.use(
  '/products',
  crud(Product, {
    serialize: (req, context) => ({
      operation: context.operationType,
      payload: context.payload,
    }),
  })
);

// GET  /products      -> { operation: 'list',   payload: { success, meta, data } }
// POST /products      -> { operation: 'create', payload: { success, id } }
```

## Composing both

`serialize_record` runs first and reshapes the records in place; `serialize`
then receives the envelope with the already-transformed records:

```javascript
app.use(
  '/products',
  list(Product, {
    serialize_record: (product) => ({ id: product.id, title: product.name }),
    serialize: (req, context) => ({
      items: context.payload.data,
      total: context.payload.data.length,
    }),
  })
);

// GET /products -> { items: [ { id, title }, ... ], total: 2 }
```

## Where to configure

Both options can be set in four places, from lowest to highest precedence:

1. A `createApialize` `default` block (applies to every operation).
2. A `createApialize` per-operation block, or `crud(Model, { ... })`.
3. Model-level `apialize` configuration.
4. The call site, e.g. `list(Model, { serialize_record })`.

> Unlike `error`, neither `serialize` nor `serialize_record` has a top-level
> `createApialize` shortcut. Set them inside a block (`default` or a specific
> operation), not at the root — `createApialize({ serialize })` throws
> `unknown key 'serialize'`.

```javascript
const apialize = createApialize({
  default: { serialize_record: (p) => ({ id: p.id, title: p.name }) },
});

// Uses the instance default.
app.use('/products', apialize.list(Product));

// Overrides it for this endpoint only.
app.use(
  '/catalog',
  apialize.list(Product, {
    serialize_record: (p) => ({ id: p.id, name: p.name, price: p.price }),
  })
);
```

## Async serializers

Both serializers may return a promise; apialize awaits them. For
`serialize_record` the rows are resolved together:

```javascript
app.use(
  '/products',
  list(Product, {
    serialize_record: async (product) => {
      const stock = await getStock(product.id);
      return { id: product.id, title: product.name, stock };
    },
  })
);
```

See [createApialize](create_apialize.md) for sharing these defaults across an
application, and the individual operation pages for the full option list.
