# Multi-Tenancy

How to keep each tenant (an organization, account or user) to its own records,
so that no request, filter or configuration elsewhere can show or change
another tenant's data.

## Table of Contents

- [Recommended Setup](#recommended-setup)
- [What It Covers](#what-it-covers)
- [Keeping Clients Out of the Tenant Field](#keeping-clients-out-of-the-tenant-field)
- [How Conditions and Options Combine](#how-conditions-and-options-combine)
- [What Not to Use for Tenancy](#what-not-to-use-for-tenancy)
- [Sequelize Scopes](#sequelize-scopes)

## Recommended Setup

Add the tenant condition in [`middleware`](hooks.md#hooks-vs-middleware) with
`req.apialize.applyWhere()`, and set the tenant on written records with
`req.apialize.setValue()`. Register it once, in [`createApialize`](createApialize.md)
defaults or a model's [`apialize.default`](modelConfiguration.md), so every
route gets it:

```javascript
const { createApialize } = require('apialize');

// Runs after your authentication middleware has set req.user
function scopeToTenant(req, res, next) {
  const tenantId = req.user.tenantId;
  // Reads, updates and deletes only see this tenant's records
  req.apialize.applyWhere({ tenant_id: tenantId });
  // Creates, updates and patches write this tenant, whatever the body says
  req.apialize.setValue('tenant_id', tenantId);
  next();
}

const apialize = createApialize({
  default: { middleware: [authenticate, scopeToTenant] },
});

app.use('/orders', apialize.crud(Order));
```

## What It Covers

- **Every operation.** `list`, `search`, `single`, `update`, `patch` and
  `destroy` only see records where `tenant_id` matches. A record of another
  tenant is a 404.
- **Writes.** `create`, `update` and `patch` store the request's tenant. A
  `tenant_id` in the body is replaced, so a client can neither create a record
  for another tenant nor move one to another tenant.
- **Every configuration level.** Middleware
  [accumulates](hooks.md#middleware-and-hooks-accumulate): middleware, hooks or
  options a model or route adds run after `scopeToTenant` and cannot remove it.
  [Related routes](singleRelatedModels.md) and [actions](actions.md) run
  `createApialize` middleware too.
- **Client filters.** `applyWhere`'s default mode ANDs the condition into the
  query, so a query parameter or search filter on `tenant_id` (such as
  `?tenant_id=2`) can only narrow the result, never widen it.

## Keeping Clients Out of the Tenant Field

`setValue` already overrides the body. To reject a request that sends
`tenant_id` instead of ignoring it, leave the field out of
[`allowedFields`](create.md#field-control-options) or name it in
`blockedFields`: the request is a 400. Values set by middleware or hooks are
not checked against these lists, so `scopeToTenant` can still set it.

```javascript
app.use('/orders', apialize.create(Order, { allowedFields: ['number', 'total'] }));
```

## How Conditions and Options Combine

A request's query is built from these layers, least specific first:

1. `createApialize` options
2. The model's `apialize` configuration (`default`, then the operation's
   `default`, then the named context)
3. The model's scopes: its `defaultScope`, then any `modelOptions.scopes`
4. The endpoint's options and `modelOptions`
5. `middleware`, in order
6. `pre` hooks, in order
7. The client's filters, ordering and paging, limited by `allowFilteringOn`,
   `allowOrderingOn` and their block lists

Three rules decide the result:

- **Where conditions from every layer are ANDed.** A condition can only narrow
  the result. No later layer, including the client, replaces or widens one set
  earlier, even on the same field.
- **Other options replace by specificity.** For options such as
  `defaultPageSize` or `attributes`, the more specific layer wins.
- **`middleware`, `pre` and `post` accumulate.** Every layer's middleware and
  hooks run, in the order above.

Two helpers are deliberate exceptions, for code that means to change a
condition: [`applyWhere`](contextHelpers.md#applyWhere) with
`{ mode: 'fallback' }` sets a condition only if nothing set that field yet,
and [`replaceWhere`](contextHelpers.md#replaceWhere) /
[`removeWhere`](contextHelpers.md#removeWhere) change the conditions set so
far. Never use them for the tenant condition.

## What Not to Use for Tenancy

- **`applyWhere(..., { mode: 'fallback' })`.** A fallback condition is a
  default: a query parameter or earlier condition on the same field replaces
  it.
- **`modelOptions.where` or `modelOptions.scopes`.** They are fixed when the
  route is set up, so they cannot depend on the request's user. They are also
  ordinary options: a `modelOptions` set at a more specific level, such as a
  named context, replaces them rather than adding to them.
- **A model's `defaultScope` alone.** Apialize keeps a scope's conditions on
  its own queries (see below), but the scope cannot depend on the request
  either, and your own Sequelize queries merge it differently.
- **The `authorize` gate.** [`authorize`](authorization.md) decides whether a
  request may run at all, before any record is loaded. It does not filter
  records.

## Sequelize Scopes

By default, Sequelize 6 merges a scope's `where` into a query's `where` field
by field, and the query's condition wins. With
`defaultScope: { where: { tenant_id: 1 } }`, a plain Sequelize query such as
`Order.findAll({ where: { tenant_id: 2 } })` returns tenant 2's records: the
query's `tenant_id` replaces the scope's.

Apialize does not rely on that merge. On every query it runs, a model's scope
conditions (its `defaultScope` or `modelOptions.scopes`) are ANDed with the
query's, so a client filter or an `applyWhere` fallback on the same field
narrows the result instead of replacing the scope.

Your own queries, in hooks, actions or the rest of your application, still use
Sequelize's merge. To make Sequelize AND scope conditions everywhere, set its
`whereMergeStrategy` option to `'and'`, for one model or for every model:

```javascript
// One model
const Order = sequelize.define('Order', attributes, {
  defaultScope: { where: { tenant_id: 1 } },
  whereMergeStrategy: 'and',
});

// Every model
const sequelize = new Sequelize({
  dialect: 'postgres',
  define: { whereMergeStrategy: 'and' },
});
```
