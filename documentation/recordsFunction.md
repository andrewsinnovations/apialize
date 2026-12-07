# Records Function

`list` and `search` normally take a Sequelize model and run the query for you.
They also accept a **records function** in its place: a `(context) => records`
callback — the same shape an [action](actions.md) handler has — that returns the
records itself. Whatever it returns flows through the rest of the pipeline
exactly as if Sequelize had queried the rows and returned them.

That makes it a way to expose a collection that isn't a table: an upstream HTTP
API, a cache, a raw SQL query, an in-memory or computed set, or several models
stitched together.

## Table of Contents

- [Basic Usage](#basic-usage)
- [What the Function Receives](#what-the-function-receives)
- [What the Function Returns](#what-the-function-returns)
- [Which Options Still Apply](#which-options-still-apply)
- [Examples](#examples)
- [Notes and Limitations](#notes-and-limitations)

## Basic Usage

```javascript
const { list, search } = require('apialize');

app.use(
  '/items',
  list(async context => {
    const rows = await someUpstreamApi.fetchItems();
    return rows;
  }),
);
```

`GET /items` now responds with the standard envelope:

```json
{
  "success": true,
  "data": [{ "id": 1, "name": "Alpha" }],
  "meta": { "paging": { "count": 1, "page": 1, "size": 100, "totalPages": 1 } }
}
```

Every option `list` and `search` already accept is passed the same way:

```javascript
app.use(
  '/items',
  list(fetchItems, {
    defaultPageSize: 25,
    blockFilteringOn: ['internal_notes'],
    authorize: req => Boolean(req.user),
    post: context => {
      context.payload.meta.source = 'upstream';
    },
  }),
);
```

`search` works identically and keeps its `POST /search` mount:

```javascript
app.use('/items', search(fetchItems, { path: '/query' }));
```

A records function is only accepted by `list` and `search`. Passing one to
`single`, `create`, `update`, `patch`, `destroy`, or `crud` throws at startup.

## What the Function Receives

The function is called with the operation context — the same object hooks and
action handlers receive (`req`, `res`, `options`, `applyWhere`,
`cancelOperation`, …) — extended with the resolved request intent, so it never
has to re-parse the query string or the search body:

| Property                | Description                                                                            |
| ----------------------- | -------------------------------------------------------------------------------------- |
| `context.filtering`     | The requested filters, alias-resolved and validated against the allow/block lists      |
| `context.ordering`      | `[{ orderBy, direction }]`, defaults applied                                           |
| `context.paging`        | `{ page, size, limit, offset }` — the window the caller asked for                      |
| `context.countOnly`     | `true` when only a count was requested (`?api:countOnly=1` or `{ "countOnly": true }`) |
| `context.lastPreResult` | What the last `pre` hook returned                                                      |
| `context.allPreResults` | Every `pre` hook's return value, in run order                                          |
| `context.req`           | The Express request (`req.query`, `req.params`, `req.user`, …)                         |
| `context.model`         | `null` — there is no model behind this endpoint                                        |

The filter shape matches what the query path would have built. For `list`,
`?name:contains=al&category=A` arrives as:

```javascript
{ name: { contains: 'al' }, category: 'A' }
```

For `search`, the request body's `filtering` is passed through as-is, including
nested `and` / `or` branches. Field names are the _internal_ names: any
[field aliases](aliasing.md) are resolved before the function sees them, and the
records it returns are mapped back to external names on the way out.

## What the Function Returns

| Return value      | Result                                                                   |
| ----------------- | ------------------------------------------------------------------------ |
| An array          | The records. `meta.paging.count` is the array's length                   |
| `{ rows, count }` | The records plus an unpaged total, for a function that pages server-side |
| Nothing           | An empty result set                                                      |
| Anything else     | An error — the request fails with a 500 through the normal error funnel  |

Records may be plain objects or Sequelize instances; instances are converted
with `.get({ plain: true })` just like queried rows.

The function may also take over the response entirely, the same way an action
handler can — by calling `context.cancelOperation(status, body)` or by writing
to `context.res` directly. Post hooks and serializers are skipped in that case.

## Which Options Still Apply

Everything that shapes the _request_ or the _response_ still works; only the
options that describe how to query a database drop out.

**Still applied**

| Option                                            | Effect                                                                |
| ------------------------------------------------- | --------------------------------------------------------------------- |
| `authorize`, `middleware`, `pre`, `post`, `error` | The full request lifecycle runs around the function                   |
| `serialize`, `serializeRecord`                    | Applied to the envelope / each returned record                        |
| `idMapping`                                       | The named field on each record is emitted as `id`                     |
| `aliases` / `aliases`                             | External names in, internal names to the function, external names out |
| `defaultPageSize`, `maxPageSize`                  | Resolve `context.paging` (`maxPageSize` still caps the caller)        |
| `defaultOrderBy`, `defaultOrderDir`               | Resolve `context.ordering` when the caller asks for none              |
| `allowFiltering`, `allowOrdering` (list)          | Drop caller-supplied filters/ordering before the function sees them   |
| `allowFilteringOn`, `blockFilteringOn`            | Reject the request with a 400 before the function runs                |
| `allowOrderingOn`, `blockOrderingOn`              | Reject the request with a 400 before the function runs                |
| `metaShowFilters`, `metaShowOrdering`             | Report the request intent in `meta`                                   |
| `flattening`                                      | Applied to the returned records                                       |
| `relationIdMapping`                               | Applied to the returned records when configured explicitly            |
| `path` (search)                                   | The mount path                                                        |

**Not applied** — these describe a database query there is no longer any of:

- `modelOptions` scopes and schema
- `disableSubqueryOnIncludeRequest`
- `allowIncludeDeleted` / paranoid handling
- `autoRelationIdMapping` (there are no associations to read)

Sorting, filtering, and pagination are _reported_, not performed: the function
decides what to do with `context.filtering`, `context.ordering`, and
`context.paging`. Apialize does not re-sort or re-slice what it returns.

## Examples

### Proxying an upstream API

```javascript
app.use(
  '/partners',
  list(
    async context => {
      const response = await fetch(
        `https://partners.example.com/v1/accounts?` +
          new URLSearchParams({
            offset: context.paging.offset,
            limit: context.paging.limit,
            status: context.filtering.status ?? '',
          }),
      );
      const body = await response.json();
      return { rows: body.accounts, count: body.total };
    },
    {
      defaultPageSize: 50,
      allowFilteringOn: ['status'],
      authorize: req => Boolean(req.user),
    },
  ),
);
```

Returning `{ rows, count }` lets `meta.paging.totalPages` reflect the upstream
total rather than the size of the current page.

### A raw SQL query

```javascript
app.use(
  '/reports/revenue-by-month',
  list(async context => {
    const [rows] = await sequelize.query(
      `SELECT month, SUM(total) AS revenue
         FROM orders
        WHERE tenant_id = :tenant
        GROUP BY month
        ORDER BY month DESC
        LIMIT :limit OFFSET :offset`,
      {
        replacements: {
          tenant: context.req.user.tenant_id,
          limit: context.paging.limit,
          offset: context.paging.offset,
        },
      },
    );
    return rows;
  }),
);
```

### Honoring the requested ordering

```javascript
const fetchItems = async context => {
  const rows = await cache.all();
  const [{ orderBy, direction }] = context.ordering;

  return rows.sort((a, b) => {
    const result = String(a[orderBy]).localeCompare(String(b[orderBy]));
    return direction === 'DESC' ? -result : result;
  });
};
```

### Answering a count-only request cheaply

```javascript
const fetchItems = async context => {
  if (context.countOnly) {
    return { rows: [], count: await store.count(context.filtering) };
  }
  return store.query(context.filtering, context.paging);
};
```

### Refusing a request from inside the function

```javascript
const fetchItems = async context => {
  if (!context.filtering.tenant_id) {
    return context.cancelOperation(400, {
      success: false,
      error: 'tenant_id is required',
    });
  }
  return store.query(context.filtering);
};
```

## Notes and Limitations

- **The `pre` hook runs before the request intent is resolved**, so
  `context.filtering` / `context.ordering` / `context.paging` are not yet set
  inside `pre` — they are populated for the function itself. A `pre` hook can
  still shape the window: `context.applyOptions({ limit, offset })` or
  `context.applyOptions({ order })` wins over the caller's paging and ordering,
  exactly as on a model-backed endpoint, and is what the function then sees in
  `context.paging`. Anything else a `pre` hook stashes on
  `req.apialize.options` (a `where` from `applyWhere`, for instance) is
  readable by the function as `context.req.apialize.options`.
- **Trust boundary.** `context.filtering` reflects what the caller asked for. It
  is validated against `allowFilteringOn` / `blockFilteringOn`, but the
  values are still user input: treat them as parameters, never as string
  fragments spliced into a query.
- **OpenAPI generation** has no model to introspect, so a records-function
  endpoint is emitted with a generic `Resource` schema. Use
  [`serialize`](serialization.md) or hand-written spec overrides if you need an
  accurate response schema.

## See Also

- [List Operation](list.md)
- [Search Operation](search.md)
- [Actions](actions.md) — the same context shape, for custom verbs
- [Hooks](hooks.md)
- [Filtering](filtering.md)
