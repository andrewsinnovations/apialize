# List Operation

The `list` operation provides a GET endpoint for retrieving collections of records with filtering, sorting, and pagination support.

## Table of Contents

- [Basic Usage](#basic-usage)
- [Default Usage (No Configuration)](#default-usage-no-configuration)
- [Listing Without a Model](#listing-without-a-model)
- [Configuration Options](#configuration-options)
- [Query String Parameters](#query-string-parameters)
- [Response Format](#response-format)
- [Examples](#examples)
- [Model Configuration](#model-configuration)

## Basic Usage

```javascript
const { list } = require('apialize');

// Item is a sequelize model
app.use('/items', list(Item));
```

This creates a `GET /items` endpoint.

## Default Usage (No Configuration)

With no configuration, the list operation provides full functionality out of the box:

### Example Request

```http
GET /items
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

| Feature   | Default Value      |
| --------- | ------------------ |
| Page size | 100 records        |
| Order by  | `id` (ascending)   |
| Filtering | All fields allowed |
| Ordering  | All fields allowed |

### Example with Query Parameters

Lets order by price descending, with a page size of 10.

```http
GET /items?category=electronics&api:orderBy=-price&api:pageSize=10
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

## Listing Without a Model

`list` also accepts a function in place of the model. It receives the operation
context — like an [action](actions.md) handler — and returns the records, which
then flow through the rest of the pipeline as though Sequelize had queried them:

```javascript
app.use(
  '/items',
  list(async context => {
    return await someUpstreamApi.fetchItems({
      limit: context.paging.limit,
      offset: context.paging.offset,
      filters: context.filtering,
    });
  }, listOptions),
);
```

All the options below are supplied the same way. See the
[Records Function](recordsFunction.md) guide for what the function receives,
what it may return, and which options still apply.

## Configuration Options

The `list` function accepts three parameters:

```javascript
list(model, options, modelOptions);
```

### Options Parameter

| Option                            | Type                            | Default | Description                                                                                     |
| --------------------------------- | ------------------------------- | ------- | ----------------------------------------------------------------------------------------------- |
| `allowFilteringOn`                | `Array<string>` \| `null`       | `null`  | Whitelist of fields that can be filtered                                                        |
| `blockFilteringOn`                | `Array<string>` \| `null`       | `null`  | Blacklist of fields that cannot be filtered                                                     |
| `allowFiltering`                  | `boolean`                       | `true`  | Enable/disable all query string filtering                                                       |
| `allowOrderingOn`                 | `Array<string>` \| `null`       | `null`  | Whitelist of fields that can be used for ordering                                               |
| `blockOrderingOn`                 | `Array<string>` \| `null`       | `null`  | Blacklist of fields that cannot be used for ordering                                            |
| `allowOrdering`                   | `boolean`                       | `true`  | Enable/disable query string ordering                                                            |
| `defaultOrderBy`                  | `string`                        | `'id'`  | Default field to order by                                                                       |
| `defaultOrderDir`                 | `'ASC'` \| `'DESC'`             | `'ASC'` | Default sort direction                                                                          |
| `defaultPageSize`                 | `number`                        | `100`   | Default number of records per page                                                              |
| `maxPageSize`                     | `number`                        | `1000`  | Maximum allowed page size                                                                       |
| `maxFilterConditions`             | `number`                        | `500`   | Maximum field comparisons in one request's filters. See [Size Limits](filtering.md#size-limits) |
| `maxInListSize`                   | `number`                        | `1000`  | Maximum values in one `:in` / `:notIn` list. See [Size Limits](filtering.md#size-limits)        |
| `idMapping`                       | `string`                        | `'id'`  | Field to use as the resource identifier                                                         |
| `metaShowFilters`                 | `boolean`                       | `false` | Include applied filters in response metadata                                                    |
| `metaShowOrdering`                | `boolean`                       | `false` | Include ordering info in response metadata                                                      |
| `middleware`                      | `Array<Function>`               | `[]`    | Express middleware functions to run before the operation                                        |
| `pre`                             | `Function` \| `Array<Function>` | `null`  | Hook(s) called before query execution. See [Hooks](hooks.md)                                    |
| `post`                            | `Function` \| `Array<Function>` | `null`  | Hook(s) called after query execution                                                            |
| `aliases`                         | `Object`                        | `null`  | Map external field names to internal column names. See [Field Aliasing](aliasing.md)            |
| `relationIdMapping`               | `Array`                         | `null`  | Configure ID mapping for related models. See [Relation ID Mapping](relationIdMapping.md)        |
| `autoRelationIdMapping`           | `boolean`                       | `true`  | Auto-detect ID mappings for related models. See [Relation ID Mapping](relationIdMapping.md)     |
| `flattening`                      | `Object`                        | `null`  | Configuration for flattening nested relationships. See [Flattening](flattening.md)              |
| `disableSubqueryOnIncludeRequest` | `boolean`                       | `true`  | Disable subQuery for Sequelize include operations                                               |

#### Filtering Options

See [Filtering](filtering.md) for detailed information on filter operators and syntax. Every name in the filtering and ordering lists must be a field of the model, or setup throws; see [Names Must Be Fields of the Model](filtering.md#names-must-be-fields-of-the-model).

##### `allowFilteringOn`

- **Type:** `Array<string>` or `null`
- **Default:** `null` (all fields allowed)
- **Description:** Whitelist of fields that can be filtered. When set, only these fields can be used in query string filters. See [Filtering](filtering.md) for available operators.

```javascript
app.use(
  '/items',
  list(Item, {
    allowFilteringOn: ['category', 'status'],
  }),
);

// Allowed: GET /items?category=electronics
// Blocked: GET /items?name=Product (returns 400)
```

##### `blockFilteringOn`

- **Type:** `Array<string>` or `null`
- **Default:** `null`
- **Description:** Blacklist of fields that cannot be filtered. Takes precedence over `allowFilteringOn`. See [Filtering](filtering.md).

```javascript
app.use(
  '/items',
  list(Item, {
    blockFilteringOn: ['password', 'secret_key'],
  }),
);
```

##### `allowFiltering`

- **Type:** `boolean`
- **Default:** `true`
- **Description:** When `false`, disables all query string filtering. Users can still fetch all records but cannot filter them. See [Filtering](filtering.md).

```javascript
app.use(
  '/items',
  list(Item, {
    allowFiltering: false,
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
  list(Item, {
    allowOrderingOn: ['name', 'created_at', 'score'],
  }),
);

// Allowed: GET /items?api:orderBy=name
// Blocked: GET /items?api:orderBy=price (returns 400)
```

##### `blockOrderingOn`

- **Type:** `Array<string>` or `null`
- **Default:** `null`
- **Description:** Blacklist of fields that cannot be used for ordering.

```javascript
app.use(
  '/items',
  list(Item, {
    blockOrderingOn: ['password_hash', 'internal_score'],
  }),
);
```

##### `allowOrdering`

- **Type:** `boolean`
- **Default:** `true`
- **Description:** When `false`, disables query string ordering. Results use the default order only.

```javascript
app.use(
  '/items',
  list(Item, {
    allowOrdering: false,
  }),
);
```

##### `defaultOrderBy`

- **Type:** `string`
- **Default:** `'id'` (or the `idMapping` field)
- **Description:** Default field to order by when no `api:orderBy` is specified.

```javascript
app.use(
  '/items',
  list(Item, {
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
  list(Item, {
    defaultOrderBy: 'created_at',
    defaultOrderDir: 'DESC',
  }),
);
```

#### Pagination Options

##### `defaultPageSize`

- **Type:** `number`
- **Default:** `100`
- **Description:** Default number of records per page when `api:pageSize` is not specified.

```javascript
app.use(
  '/items',
  list(Item, {
    defaultPageSize: 25,
  }),
);
```

##### `maxPageSize`

- **Type:** `number`
- **Default:** `1000`
- **Description:** Maximum allowed page size. Client-requested `api:pageSize` values are capped to this limit.

```javascript
app.use(
  '/items',
  list(Item, {
    maxPageSize: 200,
  }),
);

// GET /items?api:pageSize=500 → page size capped to 200
```

#### Filter Size Limits

##### `maxFilterConditions`

- **Type:** `number`
- **Default:** `500`
- **Description:** Maximum number of field comparisons in one request. `?price:gte=10&price:lte=50` is two. More is a `400` (`INVALID_QUERY`). `0` turns the limit off.

##### `maxInListSize`

- **Type:** `number`
- **Default:** `1000`
- **Description:** Maximum number of values in one `:in` or `:notIn` list. More is a `400` (`INVALID_QUERY`). `0` turns the limit off.

```javascript
app.use(
  '/items',
  list(Item, {
    maxInListSize: 100,
  }),
);

// GET /items?id:in=1,2,3      → 200
// GET /items?id:in=1,2,...,101 → 400
```

See [Size Limits](filtering.md#size-limits).

#### ID Mapping

##### `idMapping`

- **Type:** `string`
- **Default:** `'id'`
- **Description:** Field to use as the resource identifier. When set, records are ordered by this field by default, and the field is aliased as `id` in responses.

```javascript
app.use(
  '/items',
  list(Item, {
    idMapping: 'external_id',
  }),
);

// Records ordered by external_id by default
// Response: { id: "uuid-123", name: "Item" } (no external_id field)
```

#### Metadata Options

##### `metaShowFilters`

- **Type:** `boolean`
- **Default:** `false`
- **Description:** Include applied filters in response metadata. See [Filtering](filtering.md) for details on filter syntax.

```javascript
app.use(
  '/items',
  list(Item, {
    metaShowFilters: true,
  }),
);

// Response includes:
// {
//   data: [...],
//   meta: {
//     filtering: { category: "electronics" }
//   }
// }
```

##### `metaShowOrdering`

- **Type:** `boolean`
- **Default:** `false`
- **Description:** Include ordering information in response metadata.

```javascript
app.use(
  '/items',
  list(Item, {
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
- **Description:** Express middleware run only for this list route, after `req.apialize` is set up and before `authorize` and the `pre` hooks. Middleware can scope results with `req.apialize.applyWhere()`. See [Hooks vs Middleware](hooks.md#hooks-vs-middleware) for when it runs.

```javascript
const authMiddleware = (req, res, next) => {
  req.apialize.applyWhere({ user_id: req.user.id });
  next();
};

app.use(
  '/items',
  list(Item, {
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
  list(Item, {
    pre: async context => {
      console.log('Pre-list hook');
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
  list(Item, {
    post: async context => {
      // Access pre hook result
      console.log('Pre result:', context.lastPreResult);
      // Modify payload
      context.payload.meta.custom = 'value';
    },
  }),
);
```

#### Field Aliases

##### `aliases`

- **Type:** `Object`
- **Default:** `null`
- **Description:** Map external field names to internal database column names. See [Field Aliasing](aliasing.md) for comprehensive documentation.

```javascript
app.use(
  '/items',
  list(Item, {
    aliases: {
      name: 'item_name',
      category: 'item_category',
    },
  }),
);

// Client uses: GET /items?name=Product
// Translates to: WHERE item_name = 'Product'
```

#### Relation ID Mapping

##### `relationIdMapping`

- **Type:** `Array` of `{ model, idField }`
- **Default:** `null`
- **Description:** Configure ID mapping for related models when filtering, ordering, or in responses. Each entry names a related model and its id field. See [Relation ID Mapping](relationIdMapping.md) for comprehensive documentation.

```javascript
app.use(
  '/items',
  list(Item, {
    relationIdMapping: [{ model: Category, idField: 'external_id' }],
  }),
);
```

##### `autoRelationIdMapping`

- **Type:** `boolean`
- **Default:** `true`
- **Description:** Automatically detect and apply ID mappings for related models that have `apializeId` configured. See [Relation ID Mapping](relationIdMapping.md).

#### Advanced Options

##### `flattening`

- **Type:** `Object` or `null`
- **Default:** `null`
- **Description:** Configuration for flattening nested relationships into the main response. See [Response Flattening](flattening.md) for comprehensive documentation.

##### `disableSubqueryOnIncludeRequest`

- **Type:** `boolean`
- **Default:** `true`
- **Description:** When true, disables subQuery for Sequelize include operations to improve performance. Also accepts the longer form `disable_subquery_on_include_request`.

### Model Options Parameter

Standard Sequelize query options that are merged into the list query:

```javascript
app.use(
  '/items',
  list(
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

## Query String Parameters

### Filtering

See [Filtering](filtering.md) for comprehensive documentation on filter operators and syntax.

Basic equality filter:

```
GET /items?category=electronics
```

Values are matched exactly: equality is case-sensitive, `_` and `%` are literal, and an unknown operator is a `400`. See [How Values Are Matched](filtering.md#how-values-are-matched).

Filter operators:

- `:ieq` - Equal, ignoring case
- `:contains` - Contains (case-sensitive)
- `:notContains` - Does not contain (case-sensitive)
- `:icontains` - Case-insensitive contains
- `:notIcontains` - Case-insensitive does not contain
- `:startsWith` - Starts with (case-sensitive)
- `:notStartsWith` - Does not start with (case-sensitive)
- `:endsWith` - Ends with (case-sensitive)
- `:notEndsWith` - Does not end with (case-sensitive)
- `:gte` - Greater than or equal
- `:gt` - Greater than
- `:lte` - Less than or equal
- `:lt` - Less than
- `:in` - In list (comma-separated)
- `:notIn` - Not in list
- `:neq` - Not equal

```
GET /items?name:icontains=phone
GET /items?price:gte=100
GET /items?category:in=electronics,books
```

Filtering on included models (use dot notation):

```
GET /items?Parent.parent_name=Acme
```

### Ordering

Single field:

```
GET /items?api:orderBy=name
GET /items?api:orderBy=-name  (DESC with minus prefix)
```

Multiple fields with global direction:

```
GET /items?api:orderBy=category,name&api:orderDir=ASC
```

### Pagination

```
GET /items?api:page=1&api:pageSize=25
```

### Count Only

Return only the total count of matching records without fetching any data. This is useful for displaying counts in UI elements (badges, tabs) without the overhead of loading and serializing full records.

```
GET /items?api:countOnly=true
GET /items?category=electronics&api:countOnly=true
```

Accepts `true` or `1`. The response contains only the count in the `meta.paging` block, with no `data` array:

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

All filters (query string filters, `modelOptions.where`, middleware-applied conditions) are respected. Ordering and pagination parameters are ignored since they don't affect the count.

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
      "count": 100, // Total number of records
      "page": 1, // Current page
      "size": 25, // Page size
      "totalPages": 4 // Total pages
    }
  }
}
```

With `metaShowFilters` and `metaShowOrdering` enabled:

```json
{
  "success": true,
  "data": [...],
  "meta": {
    "paging": { ... },
    "filtering": {
      "category": "electronics"
    },
    "ordering": [
      { "orderBy": "name", "direction": "ASC" }
    ]
  }
}
```

## Examples

### Basic List with Filters

```javascript
const { list } = require('apialize');

app.use('/items', list(Item));

// GET /items?category=electronics&price:gte=100
```

### Restricted Fields

```javascript
app.use(
  '/items',
  list(Item, {
    allowFilteringOn: ['category', 'status'],
    allowOrderingOn: ['name', 'created_at'],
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
  list(Item, {
    middleware: [scopeToUser],
    defaultOrderBy: 'created_at',
    defaultOrderDir: 'DESC',
  }),
);
```

### Custom ID Mapping

```javascript
app.use(
  '/items',
  list(
    Item,
    {
      idMapping: 'external_id',
      metaShowOrdering: true,
    },
    {
      attributes: [['external_id', 'id'], 'name', 'category'],
    },
  ),
);

// Response uses external_id as id:
// { "id": "uuid-123", "name": "Item" }
```

### With Hooks

```javascript
app.use(
  '/items',
  list(Item, {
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

## Model Configuration

You can also set defaults in the model's `apialize` property:

```javascript
Item.apialize = {
  pageSize: 50,
  orderBy: 'created_at',
  orderDir: 'DESC',
};

app.use('/items', list(Item));
```

These are used as defaults when options are not specified in the `list()` call.
