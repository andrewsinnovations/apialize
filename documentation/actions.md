# Actions — first-class custom verbs

`action` gives an arbitrary domain verb (e.g. `POST /orders/:id/pay`,
`POST /orders/import`) the **same request lifecycle the CRUD operations get**:
the `authorize` gate, an optional scoped record load, a managed transaction,
`pre`/`post` hooks, the error funnel, response serialization, and an OpenAPI
descriptor.

Unlike `member_routes` (a bare Express handler with an unscoped `findOne`
bolted in front), an action runs through the apialize engine end to end.
`member_routes` is unchanged and still supported — actions are a purely
additive alternative.

There are two ways to use it:

1. **Standalone builder** — `action(model, options, modelOptions?)`, mirroring
   `list`/`single`/`create`. Used for collection verbs (no record id) and
   one-off resource verbs.
2. **`actions: [...]` array on `single`** — sugar that builds an `action` per
   entry and mounts it under the single's param path (`/:id/<path>`). Each entry
   **inherits the parent single's scoped load and `authorize` gate** unless it
   overrides them.

## Table of Contents

- [Quick start](#quick-start)
- [Options](#options)
- [Request lifecycle](#request-lifecycle)
- [Resource vs collection actions](#resource-vs-collection-actions)
- [The handler context](#the-handler-context)
- [Transition guards (`from` / `to`)](#transition-guards-from--to)
- [Scoped load](#scoped-load)
- [Authorization — fail closed](#authorization--fail-closed)
- [Transactions](#transactions)
- [Response shapes](#response-shapes)
- [`actions` on `single` — inheritance](#actions-on-single--inheritance)
- [Instance defaults](#instance-defaults)
- [OpenAPI](#openapi)
- [Construction-time validation](#construction-time-validation)

## Quick start

```javascript
const { single, action } = require('apialize');

// As an entry on a single (inherits the single's authorize + load):
app.use(
  '/orders',
  single(Order, {
    authorize: (req) => Boolean(req.user),
    load: { where: (ctx) => ({ tenant_id: ctx.req.user.tenantId }) },
    actions: [
      {
        path: 'pay', // → POST /orders/:id/pay
        method: 'post',
        from: ['pending'], // only a pending order may be paid
        to: 'paid', // status becomes 'paid' on success
        async handler(ctx) {
          await ctx.models.Payment.create(
            { order_id: ctx.record.id, amount: ctx.record.get('total') },
            { transaction: ctx.transaction }
          );
          return { success: true, paidOrder: ctx.record.id };
        },
        // a post hook on the same transaction
        post: async (ctx) => {
          await ctx.models.OrderEvent.create(
            { order_id: ctx.record.id, kind: 'paid' },
            { transaction: ctx.transaction }
          );
        },
      },
    ],
  })
);

// As a standalone collection verb (no record id):
app.use(
  '/orders',
  action(Order, {
    path: '/import', // → POST /orders/import
    method: 'post',
    authorize: (req) => req.user?.isAdmin === true,
    async handler(ctx) {
      // ctx.record is undefined; the whole batch is one transaction.
      const rows = ctx.req.body.rows || [];
      for (const row of rows) {
        await ctx.model.create(row, { transaction: ctx.transaction });
      }
      return { imported: rows.length };
    },
  })
);
```

## Options

All of `ApializeBaseOptions` (`middleware`, `error`, `serialize`,
`serialize_record`, `pre`, `post`, `field_aliases`) plus:

| Option         | Type                                              | Default                                     | Meaning                                                                                                                      |
| -------------- | ------------------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `method`       | `'get' \| 'post' \| 'put' \| 'patch' \| 'delete'` | `'post'`                                    | HTTP method (case-insensitive).                                                                                              |
| `path`         | `string`                                          | **required**                                | Sub-path mounted on the router, e.g. `'/import'` or `'/:external_id/pay'`.                                                   |
| `handler`      | `(ctx) => any \| Promise<any>`                    | **required**                                | The verb's work. Return value becomes the response body.                                                                     |
| `authorize`    | `(req, ctx) => boolean \| Promise`                | inherited / required                        | Call-level gate; runs before load, hooks, and transaction.                                                                   |
| `public`       | `boolean`                                         | `false`                                     | Explicit opt-out of the authorize requirement.                                                                               |
| `transaction`  | `boolean`                                         | `true` for write methods, `false` for `GET` | Wrap the handler in a managed transaction.                                                                                   |
| `id_mapping`   | `string`                                          | `'id'`                                      | Field used to resolve the target record.                                                                                     |
| `param_name`   | `string`                                          | the path's param, else `'id'`               | URL param holding the record id.                                                                                             |
| `load`         | `{ where?, include?, attributes?, lock? }`        | `{}`                                        | Row-level scoping for the record load. Each may be a value or a `(ctx) => value`. `lock: true` issues `SELECT … FOR UPDATE`. |
| `from`         | `string[]`                                        | —                                           | Transition guard: allowed values of `status_field`. Mismatch → **409**.                                                      |
| `to`           | `string`                                          | —                                           | Transition target written to `status_field` after the handler resolves.                                                      |
| `status_field` | `string`                                          | `'status'`                                  | Column inspected by `from` and written by `to`.                                                                              |

## Request lifecycle

Each request runs in this order — everything outside the brackets is provided
by the engine, exactly as for the CRUD operations:

```
middleware
 └─ authorize                         (403 if denied; before everything else)
     └─ open transaction              (if transactional)
         └─ pre hooks                 (may apply_where / apply_include to shape the load)
             └─ [resource load]       (scoped findOne; 404 if missing)
             └─ [from guard]          (409 if status not allowed)
             └─ handler(ctx)          (the verb's work)
             └─ [to write]            (set status_field, save on the transaction)
         └─ post hooks                (e.g. audit row on the same transaction)
     └─ commit                        (rollback on throw / cancel_operation)
 └─ serialize_record → serialize → JSON response
```

## Resource vs collection actions

The shape of `path` decides whether a record is loaded:

- **Resource action** — `path` contains a route param (e.g. `/:external_id/pay`).
  The engine resolves the record with a scoped `findOne` and exposes it as
  `ctx.record`. A missing record returns **404** before the handler runs.
- **Collection action** — `path` has no param (e.g. `/import`). No record is
  loaded; `ctx.record` is `undefined`.

## The handler context

The handler signature is **`(ctx)`** — a single context argument, consistent
with `pre`/`post` hooks. (This differs from `member_routes`, whose handler is
`(req, res, context)`.) The context is the same object hooks receive, plus:

- `ctx.record` — the loaded Sequelize instance (resource actions only).
- `ctx.transaction` — the managed transaction (or `undefined` when
  `transaction: false`).
- `ctx.req`, `ctx.res`, `ctx.models`, `ctx.model`, and all helpers
  (`apply_where`, `apply_include`, `apply_options`, `set_value`,
  `cancel_operation`, …).

## Transition guards (`from` / `to`)

`from`/`to` are a thin, single-field guard — **not** a general state machine.

- **`from`** — after the record loads, if `ctx.record[status_field]` is not in
  `from`, the engine responds **409** and the handler is never called. Because
  the check reads the (optionally locked) loaded row inside the transaction,
  concurrent double-transitions are prevented when `load.lock` is set.
- **`to`** — after the handler resolves, the engine sets
  `ctx.record[status_field] = to` and saves on the transaction. This single save
  also persists any other fields the handler set on `ctx.record`. The builder
  **owns `status_field`** — the handler should not write it.

`from`/`to` require a resource action (a path with a param). Setting them on a
collection action throws at construction. `to` without `from` is allowed.

## Scoped load

`load` controls the row-level scoping of the resource load. `where`, `include`,
and `attributes` may each be a value or a `(ctx) => value` function, so the scope
can depend on the authenticated principal:

```javascript
action(Order, {
  path: '/:id/pay',
  authorize: (req) => Boolean(req.user),
  load: {
    where: (ctx) => ({ tenant_id: ctx.req.user.tenantId }),
    lock: true, // SELECT … FOR UPDATE (transactional actions only)
  },
  async handler(ctx) {
    /* … */
  },
});
```

A record that exists but falls outside `load.where` (e.g. owned by another
tenant) returns **404**, not 403 — record existence is never leaked. A `pre`
hook may further shape the load via `apply_where` / `apply_include`; an
`apply_include` replaces the configured `load.include`.

## Authorization — fail closed

Actions never mount an ungated mutating verb silently:

- **Standalone `action`** — require either an `authorize` function or
  `public: true`. If neither is present, construction throws:
  `[action] requires an authorize gate or public: true`.
- **`actions` on `single`** — if an entry omits `authorize`, it inherits the
  single's. If after inheritance there is still no gate and no `public: true`,
  construction throws.

A denied call responds **403** `{ success: false, error: 'Forbidden' }` before
any load, hook, or transaction.

## Transactions

Defaults follow the method:

- `POST` / `PUT` / `PATCH` / `DELETE` → `transaction: true` (managed
  transaction; rolls back on a thrown error or `cancel_operation`).
- `GET` → `transaction: false` (no transaction; `ctx.transaction` is
  `undefined`).

Set `transaction` explicitly to override either default. `load.lock: true`
requires a transaction — combining it with `transaction: false` throws at
construction.

## Response shapes

- The handler **returns a value** → that value is the JSON body, status **200**.
- The handler **returns `undefined`** and `ctx.record` exists → body
  `{ success: true, record: <serialized record> }` (with `id_mapping`
  normalization, like `single`). Otherwise `{ success: true }`.
- `serialize_record` (record actions) and `serialize` apply exactly as for other
  operations.
- `ctx.cancel_operation(statusCode, payload)` → that status and payload (e.g.
  404 / 409 / 422). The transaction rolls back.
- A thrown error → rollback, routed through the `error` handler, then a standard
  **500** (`{ success: false, error, operation: 'action' }`; **400** for a
  `ValidationError` or `error.statusCode === 400`).

## `actions` on `single` — inheritance

Each entry is the same option object as the standalone builder **minus
`model`**, with these inheritance rules relative to the parent single:

- `authorize` — inherited when omitted.
- `load` — inherited when omitted. When provided, it **replaces** the parent's
  (it does not merge), matching how a `pre`-hook include replaces config
  includes.
- `id_mapping` / `param_name` — default to the parent single's.
- `error`, `serialize*`, and instance defaults — inherited via the same
  precedence chain as everything else.

The mount path is `<single base>/:<param_name>/<entry.path>`. For example, a
single with `param_name: 'external_id'` and an entry `{ path: 'pay' }` mounts
`POST /:external_id/pay`.

## Instance defaults

`create_apialize` supports an `action` block (and the global `default` block), so
an instance can carry shared action defaults:

```javascript
const apialize = create_apialize({
  default: { error: myErrorLogger },
  action: { status_field: 'state' },
});

app.use('/orders', apialize.action(Order, { path: '/:id/pay' /* … */ }));
```

## OpenAPI

Actions surface in the generated spec just like the CRUD operations.
`openapi.fromApp(app)` (or an explicit `routes` list) emits each action at the
right path and method, with path params, a request-body passthrough for write
methods, and the standard `ApializeError` responses (plus 403, and 409 when a
`from` guard is configured). Resource-action paths render `/{id}/pay` style.

```javascript
const spec = openapi.fromApp(app);
spec.paths['/orders/{id}/pay'].post; // the pay action
spec.paths['/orders/import'].post; // the import action
```

## Construction-time validation

Actions fail fast with clear, `[action]`-prefixed errors when:

- `path` is missing/empty or not a string.
- `handler` is missing or not a function.
- `method` is not one of the allowed verbs.
- neither `authorize` (after inheritance) nor `public: true` is present.
- `from`/`to` are set on a collection action (they require a resource action).
- `status_field` is not a string when `from`/`to` are used.
- `lock: true` is combined with `transaction: false`.
- `id_mapping` is not a real attribute on the model.
