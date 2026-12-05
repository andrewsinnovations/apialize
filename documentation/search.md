# Search Operation

The `search` operation provides a POST endpoint for searching records with advanced [filtering](filtering.md) capabilities using a request body. Unlike the `list` operation which uses query parameters, `search` accepts a JSON body allowing for complex nested filters with AND/OR logic.

## Table of Contents

- [Basic Usage](#basic-usage)
- [Default Usage (No Configuration)](#default-usage-no-configuration)
- [Searching Without a Model](#searching-without-a-model)
- [Configuration Options](#configuration-options)
- [Request Body Format](#request-body-format)
- [Response Format](#response-format)
- [Filter Operators](#filter-operators)
- [Examples](#examples)
- [Search vs List](#search-vs-list)

## Basic Usage

```javascript
const { search } = require('apialize');

// Item is a sequelize model
app.use('/items', search(Item));
```

This creates a `POST /items/search` endpoint.

## Default Usage (No Configuration)

With no configuration, the search operation provides full functionality out of the box:

### Example Request

```http
POST /items/search
Content-Type: application/json

{}
```

### Example Response

```json
{
  "success": true,
  "data": [
    {
      "id": 1,
      "name": "Laptop",
      "category": "electronics",
      "price": 999.99,
      "created_at": "2025-01-15T10:30:00.000Z",
      "updated_at": "2025-01-15T10:30:00.000Z"
    },
    {
      "id": 2,
      "name": "Headphones",
      "category": "electronics",
      "price": 149.99,
      "created_at": "2025-01-16T14:20:00.000Z",
      "updated_at": "2025-01-16T14:20:00.000Z"
    },
    {
      "id": 3,
      "name": "Coffee Maker",
      "category": "home",
      "price": 79.99,
      "created_at": "2025-01-17T09:15:00.000Z",
      "updated_at": "2025-01-17T09:15:00.000Z"
    }
  ],
  "meta": {
    "paging": {
      "count": 3,
      "page": 1,
      "size": 100,
      "totalPages": 1
    }
  }
}
```

### Default Behavior

| Feature                   | Default Value      |
| ------------------------- | ------------------ |
| Page size                 | 100 records        |
| Order by                  | `id` (ascending)   |
| [Filtering](filtering.md) | All fields allowed |
| Ordering                  | All fields allowed |

### Example with Filters and Ordering

```http
POST /items/search
Content-Type: application/json

{
  "filtering": {
    "category": "electronics"
  },
  "ordering": {
    "orderBy": "price",
    "direction": "desc"
  },
  "paging": {
    "size": 10
  }
}
```

```json
{
  "success": true,
  "data": [
    {
      "id": 1,
      "name": "Laptop",
      "category": "electronics",
      "price": 999.99,
      "created_at": "2025-01-15T10:30:00.000Z",
      "updated_at": "2025-01-15T10:30:00.000Z"
    },
    {
      "id": 2,
      "name": "Headphones",
      "category": "electronics",
      "price": 149.99,
      "created_at": "2025-01-16T14:20:00.000Z",
      "updated_at": "2025-01-16T14:20:00.000Z"
    }
  ],
  "meta": {
    "paging": {
      "count": 2,
      "page": 1,
      "size": 10,
      "totalPages": 1
    }
  }
}
```

## Searching Without a Model

`search` also accepts a function in place of the model. It receives the
operation context — like an [action](actions.md) handler — and returns the
records, which then flow through the rest of the pipeline as though Sequelize
had queried them:

```javascript
app.use(
  '/items',
  search(async context => {
    return await someUpstreamApi.query({
      filters: context.filtering,
      ordering: context.ordering,
      limit: context.paging.limit,
      offset: context.paging.offset,
    });
  }, searchOptions),
);
```

The request body's `filtering` (including nested `and` / `or` branches),
`ordering`, and `paging` arrive on the context already resolved. All the options
below are supplied the same way. See the
[Records Function](recordsFunction.md) guide for full details.

## Configuration Options

The `search` function accepts three parameters:

```javascript
search(model, options, modelOptions);
```

### Options Parameter

| Option                  | Type                            | Default     | Description                                                                                 |
| ----------------------- | ------------------------------- | ----------- | ------------------------------------------------------------------------------------------- |
| `allowFilteringOn`      | `Array<string>` \| `null`       | `null`      | Whitelist of fields that can be filtered. See [Filtering](filtering.md)                     |
| `blockFilteringOn`      | `Array<string>` \| `null`       | `null`      | Blacklist of fields that cannot be filtered. See [Filtering](filtering.md)                  |
| `allowOrderingOn`       | `Array<string>` \| `null`       | `null`      | Whitelist of fields that can be used for ordering                                           |
| `blockOrderingOn`       | `Array<string>` \| `null`       | `null`      | Blacklist of fields that cannot be used for ordering                                        |
| `defaultOrderBy`        | `string`                        | `'id'`      | Default field to order by                                                                   |
| `defaultOrderDir`       | `'ASC'` \| `'DESC'`             | `'ASC'`     | Default sort direction                                                                      |
| `defaultPageSize`       | `number`                        | `100`       | Default number of records per page                                                          |
| `maxPageSize`           | `number`                        | `1000`      | Maximum allowed page size                                                                   |
| `maxFilterDepth`        | `number`                        | `10`        | Maximum nesting of `and` / `or` groups. See [Size Limits](filtering.md#size-limits)         |
| `maxFilterConditions`   | `number`                        | `500`       | Maximum field comparisons in one filter. See [Size Limits](filtering.md#size-limits)        |
| `maxInListSize`         | `number`                        | `1000`      | Maximum values in one `in` / `notIn` list. See [Size Limits](filtering.md#size-limits)      |
| `idMapping`             | `string`                        | `'id'`      | Field to use as the resource identifier                                                     |
| `metaShowOrdering`      | `boolean`                       | `false`     | Include ordering info in response metadata                                                  |
| `middleware`            | `Array<Function>`               | `[]`        | Express middleware functions to run before the operation                                    |
| `pre`                   | `Function` \| `Array<Function>` | `null`      | Hook(s) called before query execution. See [Hooks](hooks.md)                                |
| `post`                  | `Function` \| `Array<Function>` | `null`      | Hook(s) called after query execution                                                        |
| `aliases`               | `Object`                        | `null`      | Map external field names to internal column names. See [Field Aliasing](aliasing.md)        |
| `relationIdMapping`     | `Array`                         | `null`      | Configure ID mapping for related models. See [Relation ID Mapping](relationIdMapping.md)    |
| `autoRelationIdMapping` | `boolean`                       | `true`      | Auto-detect ID mappings for related models. See [Relation ID Mapping](relationIdMapping.md) |
| `flattening`            | `Object`                        | `null`      | Configuration for flattening nested relationships. See [Response Flattening](flattening.md) |
| `path`                  | `string`                        | `'/search'` | Custom mount path for the search endpoint                                                   |

#### Filtering Options

See [Filtering](filtering.md) for detailed information on filter operators and syntax. Every name in the filtering and ordering lists must be a field of the model, or setup throws; see [Names Must Be Fields of the Model](filtering.md#names-must-be-fields-of-the-model).

##### `allowFilteringOn`

- **Type:** `Array<string>` or `null`
- **Default:** `null` (all fields allowed)
- **Description:** Whitelist of fields that can be filtered. When set, only these fields can be used in filters. See [Filtering](filtering.md) for available operators.

```javascript
app.use(
  '/items',
  search(Item, {
    allowFilteringOn: ['category', 'status'],
  }),
);

// Allowed filter: { "filtering": { "category": "electronics" } }
// Blocked filter: { "filtering": { "name": "Product" } } returns 400
```

##### `blockFilteringOn`

- **Type:** `Array<string>` or `null`
- **Default:** `null`
- **Description:** Blacklist of fields that cannot be filtered. Takes precedence over `allowFilteringOn`. See [Filtering](filtering.md).

```javascript
app.use(
  '/items',
  search(Item, {
    blockFilteringOn: ['password', 'secret_key'],
  }),
);
```

#### Ordering Options

##### `allowOrderingOn`

- **Type:** `Array<string>` or `null`
- **Default:** `null` (all fields allowed)
- **Description:** Whitelist of fields that can be used for ordering.

```javascript
app.use(
  '/items',
  search(Item, {
    allowOrderingOn: ['name', 'created_at', 'price'],
  }),
);

// Allowed: { "ordering": { "orderBy": "name" } }
// Blocked: { "ordering": { "orderBy": "score" } } returns 400
```

##### `blockOrderingOn`

- **Type:** `Array<string>` or `null`
- **Default:** `null`
- **Description:** Blacklist of fields that cannot be used for ordering.

```javascript
app.use(
  '/items',
  search(Item, {
    blockOrderingOn: ['password_hash', 'internal_score'],
  }),
);
```

##### `defaultOrderBy`

- **Type:** `string`
- **Default:** `'id'` (or the `idMapping` field)
- **Description:** Default field to order by when no ordering is specified in the request.

```javascript
app.use(
  '/items',
  search(Item, {
    defaultOrderBy: 'created_at',
  }),
);
```

##### `defaultOrderDir`

- **Type:** `'ASC'` or `'DESC'`
- **Default:** `'ASC'`
- **Description:** Default sort direction.

```javascript
app.use(
  '/items',
  search(Item, {
    defaultOrderBy: 'created_at',
    defaultOrderDir: 'DESC',
  }),
);
```

#### Pagination Options

##### `defaultPageSize`

- **Type:** `number`
- **Default:** `100`
- **Description:** Default number of records per page when `paging.size` is not specified.

```javascript
app.use(
  '/items',
  search(Item, {
    defaultPageSize: 25,
  }),
);
```

##### `maxPageSize`

- **Type:** `number`
- **Default:** `1000`
- **Description:** Maximum allowed page size. Client-requested `paging.size` values are capped to this limit.

```javascript
app.use(
  '/items',
  search(Item, {
    maxPageSize: 200,
  }),
);
```

#### Filter Size Limits

##### `maxFilterDepth`

- **Type:** `number`
- **Default:** `10`
- **Description:** Maximum nesting of `and` / `or` groups in `filtering`. `{ "and": [{ "or": [...] }] }` is two levels. Deeper is a `400` (`INVALID_QUERY`). Objects nested inside a condition's value count too. `0` turns the limit off, but leave it on: the filter is read recursively, so a deep enough one would otherwise fail with a 500.

##### `maxFilterConditions`

- **Type:** `number`
- **Default:** `500`
- **Description:** Maximum number of field comparisons in `filtering`, across all groups. `{ "price": { "gte": 10, "lte": 50 } }` is two. More is a `400` (`INVALID_QUERY`). `0` turns the limit off.

##### `maxInListSize`

- **Type:** `number`
- **Default:** `1000`
- **Description:** Maximum number of values in one `in` or `notIn` list (or any other array in a filter). More is a `400` (`INVALID_QUERY`). `0` turns the limit off.

```javascript
app.use(
  '/items',
  search(Item, {
    maxFilterDepth: 3,
    maxInListSize: 100,
  }),
);

// { "filtering": { "and": [{ "or": [{ "and": [{ "id": 1 }] }] }] } }          → 200 (3 levels)
// { "filtering": { "and": [{ "or": [{ "and": [{ "or": [{ "id": 1 }] }] }] }] } } → 400 (4 levels)
// { "filtering": { "id": { "in": [/* 101 ids */] } } }                        → 400
```

See [Size Limits](filtering.md#size-limits).

#### Metadata Options

##### `metaShowOrdering`

- **Type:** `boolean`
- **Default:** `false`
- **Description:** Include ordering information in response metadata.

```javascript
app.use(
  '/items',
  search(Item, {
    metaShowOrdering: true,
  }),
);

// Response includes:
// {
//   data: [...],
//   meta: {
//     ordering: [
//       { orderBy: "name", direction: "ASC" }
//     ]
//   }
// }
```

#### Middleware

##### `middleware`

- **Type:** `Array<Function>`
- **Default:** `[]`
- **Description:** Express middleware run only for this search route, after `req.apialize` is set up and before `authorize` and the `pre` hooks. Middleware can scope results with `req.apialize.applyWhere()`. See [Hooks vs Middleware](hooks.md#hooks-vs-middleware) for when it runs.

```javascript
const authMiddleware = (req, res, next) => {
  req.apialize.applyWhere({ user_id: req.user.id });
  next();
};

app.use(
  '/items',
  search(Item, {
    middleware: [authMiddleware],
  }),
);
```

#### Hooks

##### `pre`

- **Type:** `Function` or `Array<Function>`
- **Default:** `null`
- **Description:** Hook(s) called before query execution. Can return data to pass to post hooks. See [Hooks](hooks.md) for comprehensive documentation.

```javascript
app.use(
  '/items',
  search(Item, {
    pre: async context => {
      console.log('Pre-search hook');
      return { timestamp: Date.now() };
    },
  }),
);
```

##### `post`

- **Type:** `Function` or `Array<Function>`
- **Default:** `null`
- **Description:** Hook(s) called after query execution. Can modify the response payload.

```javascript
app.use(
  '/items',
  search(Item, {
    post: async context => {
      // Access pre hook result
      console.log('Pre result:', context.lastPreResult);
      // Modify payload
      context.payload.meta.custom = 'value';
    },
  }),
);
```

#### Custom Path

##### `path`

- **Type:** `string`
- **Default:** `'/search'`
- **Description:** Custom mount path for the search endpoint.

```javascript
app.use(
  '/items',
  search(Item, {
    path: '/find',
  }),
);

// Creates POST /items/find instead of POST /items/search
```

#### Field Aliases

##### `aliases`

- **Type:** `Object`
- **Default:** `null`
- **Description:** Map external field names to internal database column names. See [Field Aliasing](aliasing.md) for comprehensive documentation.

```javascript
app.use(
  '/items',
  search(Item, {
    aliases: {
      name: 'item_name',
      category: 'item_category',
    },
    path: '/',
  }),
);

// Client sends: { "filtering": { "name": "Product" } }
// Translates to: WHERE item_name = 'Product'
// Response uses: { "data": [{ "name": "...", "category": "..." }] }
```

### Model Options Parameter

Standard Sequelize query options that are merged into the search query:

```javascript
app.use(
  '/items',
  search(
    Item,
    {},
    {
      attributes: ['id', 'name', 'category'], // Only return these fields
      include: [
        {
          model: User,
          as: 'owner',
          attributes: ['id', 'name'],
        },
      ],
      where: {
        archived: false, // Additional filter applied to all queries
      },
    },
  ),
);
```

## Request Body Format

The search request body supports three main sections:

```json
{
  "filtering": {},
  "ordering": {},
  "paging": {}
}
```

### Filtering

See [Filtering](filtering.md) for comprehensive documentation on all available filter operators.

#### Simple Equality

```json
{
  "filtering": {
    "category": "electronics",
    "status": "active"
  }
}
```

Multiple fields at the same level are implicitly combined with AND logic.

#### Operator Syntax

Use object syntax to apply operators:

```json
{
  "filtering": {
    "price": { "gte": 100 },
    "name": { "icontains": "phone" }
  }
}
```

#### AND/OR Logic

Use `and` and `or` arrays for complex boolean logic:

```json
{
  "filtering": {
    "and": [
      { "category": "electronics" },
      {
        "or": [{ "price": { "lt": 100 } }, { "score": { "gte": 9 } }]
      }
    ]
  }
}
```

### Ordering

#### Single Field

```json
{
  "ordering": {
    "orderBy": "name",
    "direction": "asc"
  }
}
```

#### Multiple Fields (Array)

```json
{
  "ordering": [
    { "orderBy": "category", "direction": "asc" },
    { "orderBy": "price", "direction": "desc" }
  ]
}
```

### Paging

```json
{
  "paging": {
    "page": 1,
    "size": 25
  }
}
```

### Count Only

Return only the total count of matching records without fetching any data. Set `countOnly: true` at the top level of the request body:

```json
{
  "countOnly": true,
  "filtering": {
    "category": "electronics"
  }
}
```

The response contains only the count in the `meta.paging` block, with no `data` array:

```json
{
  "success": true,
  "meta": {
    "paging": {
      "count": 42
    }
  }
}
```

All filters are respected. Ordering and paging parameters are ignored since they don't affect the count. This is useful for displaying counts in UI elements without the overhead of loading full records.

## Response Format

```json
{
  "success": true,
  "data": [
    {
      "id": 1,
      "name": "Item 1",
      "category": "electronics"
    }
  ],
  "meta": {
    "paging": {
      "count": 100,
      "page": 1,
      "size": 25,
      "totalPages": 4
    }
  }
}
```

With `metaShowOrdering` enabled:

```json
{
  "success": true,
  "data": [...],
  "meta": {
    "paging": { ... },
    "ordering": [
      { "orderBy": "name", "direction": "ASC" }
    ]
  }
}
```

## Filter Operators

See [Filtering](filtering.md) for comprehensive documentation on all filter operators and their usage.

### Comparison Operators

| Operator        | Description           | Example                              |
| --------------- | --------------------- | ------------------------------------ |
| (none/equality) | Exact match           | `{ "category": "electronics" }`      |
| `ieq`           | Equal, ignoring case  | `{ "category": { "ieq": "Books" } }` |
| `neq`           | Not equal             | `{ "status": { "neq": "deleted" } }` |
| `gt`            | Greater than          | `{ "price": { "gt": 100 } }`         |
| `gte`           | Greater than or equal | `{ "price": { "gte": 100 } }`        |
| `lt`            | Less than             | `{ "price": { "lt": 500 } }`         |
| `lte`           | Less than or equal    | `{ "price": { "lte": 500 } }`        |

Values are matched exactly: equality is case-sensitive, `_` and `%` are literal, and an unknown operator is a `400`. See [How Values Are Matched](filtering.md#how-values-are-matched).

### List Operators

| Operator | Description | Example                                              |
| -------- | ----------- | ---------------------------------------------------- |
| `in`     | In list     | `{ "category": { "in": ["electronics", "books"] } }` |
| `notIn`  | Not in list | `{ "status": { "notIn": ["deleted", "archived"] } }` |

### String Operators

| Operator        | Description                           | Example                                   |
| --------------- | ------------------------------------- | ----------------------------------------- |
| `contains`      | Contains substring (case-sensitive)   | `{ "name": { "contains": "Phone" } }`     |
| `icontains`     | Contains substring (case-insensitive) | `{ "name": { "icontains": "phone" } }`    |
| `notContains`   | Does not contain (case-sensitive)     | `{ "name": { "notContains": "Test" } }`   |
| `notIcontains`  | Does not contain (case-insensitive)   | `{ "name": { "notIcontains": "test" } }`  |
| `startsWith`    | Starts with (case-sensitive)          | `{ "name": { "startsWith": "Pro" } }`     |
| `endsWith`      | Ends with (case-sensitive)            | `{ "name": { "endsWith": "Phone" } }`     |
| `notStartsWith` | Does not start with (case-sensitive)  | `{ "name": { "notStartsWith": "Test" } }` |
| `notEndsWith`   | Does not end with (case-sensitive)    | `{ "name": { "notEndsWith": "Draft" } }`  |

### Boolean Operators

| Operator      | Description          | Example                             |
| ------------- | -------------------- | ----------------------------------- |
| `isTrue`      | Boolean true         | `{ "active": { "isTrue": true } }`  |
| `isFalse`     | Boolean false        | `{ "active": { "isFalse": true } }` |
| (raw boolean) | Direct boolean value | `{ "active": true }`                |

## Examples

### Basic Search with Filters

See [Filtering](filtering.md) for all available filter operators.

```javascript
const { search } = require('apialize');

app.use('/items', search(Item));

// POST /items/search
// { "filtering": { "category": "electronics", "price": { "gte": 100 } } }
```

### Restricted Fields

```javascript
app.use(
  '/items',
  search(Item, {
    allowFilteringOn: ['category', 'status', 'price'],
    allowOrderingOn: ['name', 'created_at', 'price'],
    defaultPageSize: 20,
  }),
);
```

### With Authentication Scoping

```javascript
const scopeToUser = (req, res, next) => {
  req.apialize.applyWhere({ user_id: req.user.id });
  next();
};

app.use(
  '/items',
  search(Item, {
    middleware: [scopeToUser],
    defaultOrderBy: 'created_at',
    defaultOrderDir: 'DESC',
  }),
);
```

### Complex AND/OR Filtering

See [Filtering](filtering.md) for detailed documentation on AND/OR logic.

```javascript
// POST /items/search
{
  "filtering": {
    "and": [
      { "category": "electronics" },
      {
        "or": [
          { "price": { "lt": 100 } },
          { "name": { "icontains": "premium" } }
        ]
      }
    ]
  }
}
```

### Multi-field Ordering with Pagination

```javascript
// POST /items/search
{
  "ordering": [
    { "orderBy": "category", "direction": "asc" },
    { "orderBy": "price", "direction": "desc" }
  ],
  "paging": {
    "page": 2,
    "size": 25
  }
}
```

### Filtering on Included Models

When models are included via `modelOptions`, you can filter on their fields using dot notation. See [Filtering](filtering.md) for more details on filtering included models.

```javascript
app.use('/albums', search(Album, {}, {
  include: [{
    model: Artist,
    as: 'artist',
    include: [{ model: Label, as: 'label' }]
  }]
}));

// POST /albums/search
{
  "filtering": {
    "artist.label.name": "Sony"
  }
}
```

### With Hooks

```javascript
app.use(
  '/items',
  search(Item, {
    pre: async context => {
      console.log('Query starting');
      return { startTime: Date.now() };
    },
    post: async context => {
      const duration = Date.now() - context.lastPreResult.startTime;
      context.payload.meta.queryTime = duration;
    },
  }),
);
```

## Search vs List

| Feature         | Search (POST)   | List (GET)      |
| --------------- | --------------- | --------------- |
| HTTP Method     | POST            | GET             |
| Filters         | JSON body       | Query string    |
| AND/OR logic    | Full support    | Limited         |
| Bookmarkable    | No              | Yes             |
| Cacheable       | No (by default) | Yes             |
| Complex queries | Better suited   | Simpler queries |

Use `search` when you need:

- Complex boolean logic (AND/OR combinations)
- Many filter conditions
- Privacy (filters not visible in URL/logs)

Use `list` when you need:

- Simple filtering
- Bookmarkable/shareable URLs
- HTTP caching

## See Also

- [list](list.md) - GET-based collection retrieval
- [single](single.md) - Retrieve individual records
- [filtering](filtering.md) - Detailed filter operator documentation
