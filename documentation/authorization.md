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

> Unlike `error`, `authorize` has **no top-level shortcut** on `createApialize`.
> Set it inside a block — `createApialize({ default: { authorize } })` for every
> operation, or `createApialize({ list: { authorize } })` for one — not at the
> root (`createApialize({ authorize })` throws `unknown key 'authorize'`).

> `authorize` is a **call-level** gate — it decides whether the request is
> allowed, before any record is loaded. For row-level rules (e.g. "users only
> see their own rows"), scope the query with `model_options.where` or a `pre`
> hook instead.

## Basic usage

```javascript
const { list } = require('apialize');

app.use('/items', list(Item, { authorize: (req) => req.user != null }));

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
    authorize: (req) => req.headers['x-role'] === 'admin',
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
  create: { authorize: (req) => req.headers['x-role'] === 'admin' },
  destroy: { authorize: (req) => req.headers['x-role'] === 'admin' },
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
    authorize: async (req) => {
      const session = await loadSession(req);
      return session?.canListItems === true;
    },
  })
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
  })
);
```

This applies to `serialize`, `serialize_record`, and hooks too — all receive the
same `context` and may `await` database work.

## Inheritance by related endpoints and member routes

An `authorize` gate set on a `single()` is inherited by that resource's
[related endpoints](single_related_models.md) and
[member routes](single_member_routes.md), so one gate protects the whole
resource tree by default. It is the lowest-precedence default and is overridden
by:

- a related config's `options.authorize` (or `perOperation[op].authorize`) for
  related operations, and
- a per-route `authorize` on the member route object.

```javascript
app.use(
  '/users',
  single(User, {
    authorize: (req) => Boolean(req.user), //         gates GET /users/:id,
    related: [{ model: Post, operations: ['list'] }], //   GET /users/:id/posts,
    member_routes: [{ path: 'profile', handler }], //      GET /users/:id/profile
  })
);
```

For member routes the gate runs after the single-level middleware but **before
the record is loaded**, so `context.record` is not yet available inside the gate
(use route middleware or the handler for record-level checks). A falsy return
responds 403 before the handler runs. See
[Related Models](single_related_models.md) and
[Member Routes](single_member_routes.md) for the per-endpoint override details.

See [createApialize](create_apialize.md) for sharing a gate across an
application.
