# Filtering

Apialize provides powerful filtering capabilities for both the `list` and `search` operations. This guide covers filter operators, syntax, and configuration options.

## Overview

| Operation           | Method | Filter Location | Syntax Style                                          |
| ------------------- | ------ | --------------- | ----------------------------------------------------- |
| [list](list.md)     | GET    | Query string    | `?field:operator=value`                               |
| [search](search.md) | POST   | Request body    | `{ "filtering": { "field": { "operator": value } } }` |

Both operations support the same filtering capabilities, just with different syntax.

## Filter Operators

### Equality & Comparison

| Operator                  | List Syntax        | Search Syntax                     | Description                    |
| ------------------------- | ------------------ | --------------------------------- | ------------------------------ |
| Equality                  | `?field=value`     | `{ "field": "value" }`            | Exact match (case-sensitive)   |
| Case-insensitive equality | `?field:ieq=value` | `{ "field": { "ieq": "value" } }` | Exact match (case-insensitive) |
| Not equal                 | `?field:neq=value` | `{ "field": { "neq": "value" } }` | Not equal to                   |
| Greater than              | `?field:gt=value`  | `{ "field": { "gt": value } }`    | Greater than                   |
| Greater or equal          | `?field:gte=value` | `{ "field": { "gte": value } }`   | Greater than or equal          |
| Less than                 | `?field:lt=value`  | `{ "field": { "lt": value } }`    | Less than                      |
| Less or equal             | `?field:lte=value` | `{ "field": { "lte": value } }`   | Less than or equal             |

### How Values Are Matched

- Every value is matched literally. `_` and `%` have no special meaning, in equality and in the text operators alike: `?sku=AB_1` matches `AB_1` only, and `?name:contains=50%` matches names containing `50%`.
- Equality, `contains`, `startsWith` and `endsWith` (and their `not` forms) are case-sensitive. `ieq`, `icontains` and `notIcontains` ignore case.
- An unknown operator, such as a misspelled `?price:greaterThan=10`, is a **400 Bad Request**. It is never ignored.

Case-sensitivity of equality follows the database's collation: MySQL's default collations, for example, compare text without regard to case, so there `?field=value` and `contains` ignore case too.

### String Matching

| Operator                        | List Syntax                  | Search Syntax                               | Description                           |
| ------------------------------- | ---------------------------- | ------------------------------------------- | ------------------------------------- |
| Contains                        | `?field:contains=value`      | `{ "field": { "contains": "value" } }`      | Contains substring (case-sensitive)   |
| Contains (case-insensitive)     | `?field:icontains=value`     | `{ "field": { "icontains": "value" } }`     | Contains substring (case-insensitive) |
| Not contains                    | `?field:notContains=value`   | `{ "field": { "notContains": "value" } }`   | Does not contain (case-sensitive)     |
| Not contains (case-insensitive) | `?field:notIcontains=value`  | `{ "field": { "notIcontains": "value" } }`  | Does not contain (case-insensitive)   |
| Starts with                     | `?field:startsWith=value`    | `{ "field": { "startsWith": "value" } }`    | Starts with string                    |
| Not starts with                 | `?field:notStartsWith=value` | `{ "field": { "notStartsWith": "value" } }` | Does not start with string            |
| Ends with                       | `?field:endsWith=value`      | `{ "field": { "endsWith": "value" } }`      | Ends with string                      |
| Not ends with                   | `?field:notEndsWith=value`   | `{ "field": { "notEndsWith": "value" } }`   | Does not end with string              |

### List & Boolean

| Operator    | List Syntax          | Search Syntax                               | Description            |
| ----------- | -------------------- | ------------------------------------------- | ---------------------- |
| In list     | `?field:in=a,b,c`    | `{ "field": { "in": ["a", "b", "c"] } }`    | Value is in list       |
| Not in list | `?field:notIn=a,b,c` | `{ "field": { "notIn": ["a", "b", "c"] } }` | Value is not in list   |
| Is true     | `?field:isTrue`      | `{ "field": { "isTrue": true } }`           | Boolean field is true  |
| Is false    | `?field:isFalse`     | `{ "field": { "isFalse": true } }`          | Boolean field is false |

### Null & Empty

| Operator  | List Syntax       | Search Syntax                       | Description                                          |
| --------- | ----------------- | ----------------------------------- | ---------------------------------------------------- |
| Is null   | `?field:isNull`   | `{ "field": { "isNull": true } }`   | Field is `NULL`                                      |
| Not null  | `?field:notNull`  | `{ "field": { "notNull": true } }`  | Field is not `NULL`                                  |
| Is empty  | `?field:isEmpty`  | `{ "field": { "isEmpty": true } }`  | Field is `NULL` or empty string (string fields only) |
| Not empty | `?field:notEmpty` | `{ "field": { "notEmpty": true } }` | Field is not `NULL` and not empty string             |

`isNull` and `notNull` accept any column type. `isEmpty` and `notEmpty` apply only to string columns and return **400 Bad Request** if used against a numeric, boolean, or date column.

In list syntax these operators are value-less — `?field:isNull` (no `=...`) is the canonical form. Any value supplied is ignored.

#### Examples

**List:**

```http
GET /items?description:isNull
GET /items?description:notNull
GET /items?description:isEmpty
GET /items?description:notEmpty
```

**Search:**

```json
POST /items/search
{
  "filtering": {
    "description": { "isNull": true }
  }
}
```

Combine with other operators on the same field — `notNull` paired with `icontains` filters out NULLs and matches a substring:

```json
{
  "filtering": {
    "description": {
      "notNull": true,
      "icontains": "important"
    }
  }
}
```

## List Operation Filtering

The list operation uses query string parameters for filtering.

### Basic Equality

```http
GET /items?category=electronics
GET /items?status=active&type=product
```

### Using Operators

Append the operator to the field name with a colon:

```http
GET /items?name:icontains=phone
GET /items?price:gte=100
GET /items?price:lt=500
GET /items?category:in=electronics,books,toys
GET /items?status:neq=deleted
```

### Combining Filters

Multiple filters are combined with AND logic:

```http
GET /items?category=electronics&price:gte=100&price:lte=500
```

This returns items where category is "electronics" AND price is between 100 and 500.

### Filtering on Related Models

Use dot notation to filter on included/associated models:

```http
GET /items?Category.name=Electronics
GET /items?Owner.email:icontains=@company.com
```

## Search Operation Filtering

The search operation uses a JSON request body for filtering.

### Basic Equality

```json
POST /items/search
{
  "filtering": {
    "category": "electronics",
    "status": "active"
  }
}
```

### Using Operators

Use the operator name as the key within the field object:

```json
POST /items/search
{
  "filtering": {
    "name": { "icontains": "phone" },
    "price": { "gte": 100, "lte": 500 },
    "category": { "in": ["electronics", "books"] }
  }
}
```

### Multiple Conditions on Same Field

```json
{
  "filtering": {
    "price": {
      "gte": 100,
      "lte": 500
    },
    "created_at": {
      "gte": "2025-01-01",
      "lt": "2025-02-01"
    }
  }
}
```

## Configuration Options

Control filtering behavior through operation options:

### `allowFilteringOn`

Whitelist specific fields that can be filtered:

```javascript
app.use(
  '/items',
  list(Item, {
    allowFilteringOn: ['category', 'status', 'price'],
  }),
);

// Allowed: GET /items?category=electronics
// Blocked: GET /items?secret_field=value (returns 400)
```

### `blockFilteringOn`

Blacklist specific fields from filtering. Takes precedence over `allowFilteringOn`. Both lists also apply to query parameters on single and delete (see [below](#query-parameter-filters-on-single-and-delete)):

```javascript
app.use(
  '/items',
  list(Item, {
    blockFilteringOn: ['password', 'secret_key', 'internal_id'],
  }),
);
```

### Names Must Be Fields of the Model

Every name in `allowFilteringOn`, `blockFilteringOn`, `allowOrderingOn` and `blockOrderingOn` must be a field of the model: an attribute, its database column, an [alias](aliasing.md), a [flattened](flattening.md) field or a related model path (`Author.name`). Anything else throws when the route is set up, so a misspelled entry cannot silently block nothing:

```javascript
list(Item, { blockFilteringOn: ['pasword'] });
// throws: [list] blockFilteringOn names 'pasword', which is not a field of Item
```

A flattened field counts under the name clients see. With `attributes: [['last_name', 'surname']]`, clients filter by `surname`, so the lists must name `surname`; `last_name` throws, because blocking it would block nothing.

Related model paths are accepted without being checked: associations are often defined after the routes are set up.

The same check applies to:

- [`allowedFields` / `blockedFields`](create.md#field-control-options) on create, update and patch, which accept attributes, columns and aliases;
- [`aliases`](aliasing.md#aliases): each alias must map to an attribute, a database column, a flattened field or a related model path;
- [`flattening`](flattening.md#attributes): each attribute must be a field of the flattened model.

```javascript
list(Item, { aliases: { title: 'nmae' } });
// throws: [list] aliases maps 'title' to 'nmae', which is not a field of Item
```

Lists, aliases and flattening set as [`createApialize`](createApialize.md) defaults are not checked, since they are shared by every model and may name a column only some models have.

### `allowFiltering`

Disable all filtering entirely:

```javascript
app.use(
  '/items',
  list(Item, {
    allowFiltering: false,
  }),
);

// All filter parameters are ignored
// Users can only fetch unfiltered results
```

### `metaShowFilters`

Include applied filters in the response metadata:

```javascript
app.use(
  '/items',
  list(Item, {
    metaShowFilters: true,
  }),
);
```

Response:

```json
{
  "success": true,
  "data": [...],
  "meta": {
    "paging": { ... },
    "filtering": {
      "category": "electronics",
      "price": { "gte": 100 }
    }
  }
}
```

## Query Parameter Filters on Single and Delete

On `single` and `destroy`, including `GET` / `DELETE` member routes, each query parameter (other than reserved `api:*` ones) adds an equality condition to the record lookup. (Related bulk delete reads the full list syntax instead; see [Bulk Delete](singleRelatedModels.md#choosing-what-to-delete).)

```http
GET /items/1?status=draft       -> WHERE id = 1 AND status = 'draft' (404 if not a draft)
DELETE /items/1?status=draft    -> deletes record 1 only if it is still a draft
```

**These are conditions the client chooses.** Use them for preconditions, never for access control: a client can send any value. Add ownership and tenant filters on the server with [`applyWhere`](contextHelpers.md#applyWhere), which a query parameter can only narrow.

They are checked like list and search filters:

- A column that does not exist is a `400`.
- `allowFilteringOn` and `blockFilteringOn` decide which columns a client may use; any other is a `400` (`INVALID_QUERY`).
- A column is matched by any of its names: attribute name, database column (`field`) or [alias](aliasing.md). Blocking `organizationId` also blocks `?organization_id=` and `?org=`.
- They narrow `modelOptions.where`; they never replace it.

```javascript
app.use('/items', single(Item, { blockFilteringOn: ['secret_key'] }));
app.use('/items', destroy(Item, { allowFilteringOn: ['status'] }));

// GET /items/1?secret_key=abc   -> 400
// DELETE /items/1?status=draft  -> deletes item 1 only if it is a draft
// DELETE /items/1?owner_id=5    -> 400 (owner_id is not in allowFilteringOn)
```

To apply a list to every operation, set it as a default through [`createApialize`](createApialize.md):

```javascript
const apialize = createApialize({ default: { blockFilteringOn: ['organization_id'] } });
app.use('/items', apialize.crud(Item));
// GET /items?organization_id=5, GET /items/1?organization_id=5 and DELETE /items/1?organization_id=5 -> 400
```

`POST`, `PUT` and `PATCH` never read query parameters as conditions; they are ignored, and the lists do not apply. See [update](update.md#query-parameters-are-ignored) and [patch](patch.md#query-parameters-are-ignored).

## Size Limits

Filters are size-limited, so a client cannot crash a request with a deeply nested filter or build a huge query with a wide one. A filter over a limit is a **400 Bad Request** with the code `INVALID_QUERY`, and the query does not run.

| Option                | Default | Applies to                        | Limits                                                                                |
| --------------------- | ------- | --------------------------------- | ------------------------------------------------------------------------------------- |
| `maxFilterDepth`      | `10`    | search                            | How deeply `and` / `or` groups nest                                                   |
| `maxFilterConditions` | `500`   | list, search, related bulk delete | Field comparisons in one filter: `name: 'x'` is one, `price: { gt: 1, lt: 5 }` is two |
| `maxInListSize`       | `1000`  | list, search, related bulk delete | Values in one list: an `in` / `notIn` list, or a repeated query parameter             |

Set a limit per operation, or for every operation through [`createApialize`](createApialize.md). `0` turns a limit off. Leave `maxFilterDepth` on: the filter is read recursively, so without it a deep enough filter fails with a 500.

```javascript
app.use('/items', search(Item, { maxFilterDepth: 4, maxInListSize: 200 }));

// POST /items/search { "filtering": { "id": { "in": [/* 201 ids */] } } }  -> 400
// POST /items/search { "filtering": { "and": [{ "and": [{ "and": [{ "and": [{ "and": [{ "id": 1 }] }] }] }] }] } } -> 400 (5 levels)

const apialize = createApialize({ default: { maxInListSize: 200 } });
```

`maxFilterDepth` also counts any object nested inside a condition's value, such as `{ "name": { "contains": { "a": { ... } } } }`.

These limits do not cap the size of the request itself. Express's JSON body parser does that (`express.json()` accepts 100 KB by default); set its `limit` to suit your API. Bulk create has its own limit, [`maxBulkCreate`](create.md#maxbulkcreate).

## Examples

### Price Range Filter

**List:**

```http
GET /items?price:gte=50&price:lte=200
```

**Search:**

```json
{
  "filtering": {
    "price": { "gte": 50, "lte": 200 }
  }
}
```

### Text Search

**List:**

```http
GET /items?name:icontains=laptop&description:icontains=gaming
```

**Search:**

```json
{
  "filtering": {
    "name": { "icontains": "laptop" },
    "description": { "icontains": "gaming" }
  }
}
```

### Category Selection

**List:**

```http
GET /items?category:in=electronics,computers,accessories
```

**Search:**

```json
{
  "filtering": {
    "category": { "in": ["electronics", "computers", "accessories"] }
  }
}
```

### Date Range

**List:**

```http
GET /items?created_at:gte=2025-01-01&created_at:lt=2025-02-01
```

**Search:**

```json
{
  "filtering": {
    "created_at": {
      "gte": "2025-01-01",
      "lt": "2025-02-01"
    }
  }
}
```

### Exclude Deleted Items

**List:**

```http
GET /items?status:neq=deleted
```

**Search:**

```json
{
  "filtering": {
    "status": { "neq": "deleted" }
  }
}
```

## See Also

- [list](list.md) - GET-based collection retrieval
- [search](search.md) - POST-based search with request body
