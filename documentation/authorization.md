# Authorization

Every operation accepts an `authorize` function that gates access to the call:

```
authorize: (req, context) => boolean | Promise<boolean>
```

It runs **before** pre hooks and before any database query. When it returns a
falsy value the request is rejected with **403 Forbidden** and the operation
never executes (no transaction is opened, no records are read or written). A
truthy return lets the call proceed.

`authorize` is configurable on an operation, on `crud`, and on the
`createApialize` config (a `default` block applies to every operation), and it
follows the standard precedence: built-in (none) < `createApialize` defaults <
model `apialize` config < call-site options.

> `authorize` is a **call-level** gate — it decides whether the request is
> allowed, before any record is loaded. For row-level rules (e.g. "users only
> see their own rows"), scope the query with `req.apialize.applyWhere()` in
> middleware instead. See [Multi-Tenancy](multiTenancy.md).

## Basic usage

```javascript
const { list } = require('apialize');

app.use('/items', list(Item, { authorize: req => req.user != null }));

// Unauthorized request -> 403 { success: false, error: 'Forbidden' }
// Authorized request   -> 200 with the normal list envelope
```

## Checking a role or header

`authorize` receives the request, so it can inspect headers, a session, or an
authenticated user attached by upstream middleware:

```javascript
const { createApialize } = require('apialize');

const apialize = createApialize({
  default: {
    authorize: req => req.headers['x-role'] === 'admin',
  },
});

app.use('/items', apialize.crud(Item));

// Without the header -> every operation responds 403
// With x-role: admin -> requests proceed normally
```

## Per-operation gates

A `default` gate can be overridden per operation or at the call site — for
example, allow reads for everyone but restrict writes:

```javascript
const apialize = createApialize({
  default: { authorize: () => true },
  create: { authorize: req => req.headers['x-role'] === 'admin' },
  destroy: { authorize: req => req.headers['x-role'] === 'admin' },
});

app.use('/items', apialize.crud(Item));

// GET    /items       -> allowed for everyone
// POST   /items       -> 403 unless x-role: admin
// DELETE /items/:id   -> 403 unless x-role: admin
```

## Async authorization

`authorize` may return a promise; apialize awaits it:

```javascript
app.use(
  '/items',
  list(Item, {
    authorize: async req => {
      const session = await loadSession(req);
      return session?.canListItems === true;
    },
  }),
);
```

The context (second argument) carries `operationType` (`'list'`, `'create'`, …)
and the model, so a single gate can branch by operation when mounted via
`crud` or a `createApialize` `default` block.

## Querying inside `authorize`

The context exposes every Sequelize model at `context.models` (and the current
model at `context.model`), so an async gate can run a query to decide access:

```javascript
app.use(
  '/items',
  list(Item, {
    authorize: async (req, context) => {
      const accountId = Number(req.headers['x-account']);
      if (!accountId) return false;
      const account = await context.models.Account.findByPk(accountId);
      return account != null && account.role === 'admin';
    },
  }),
);
```

This applies to `serialize`, `serializeRecord`, and hooks too — all receive the
same `context` and may `await` database work.

See [createApialize](createApialize.md) for sharing a gate across an
application.
