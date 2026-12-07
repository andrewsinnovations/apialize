# Apialize Documentation

Apialize is a library for quickly creating RESTful API endpoints with Sequelize models.

## Operations

Apialize provides the following operations for building your API:

| Operation             | HTTP Method | Description                                                              |
| --------------------- | ----------- | ------------------------------------------------------------------------ |
| [list](list.md)       | GET         | Retrieve a collection of records with filtering, sorting, and pagination |
| [search](search.md)   | POST        | Search for records using a request body with advanced filtering options  |
| [single](single.md)   | GET         | Retrieve a single record by ID                                           |
| [create](create.md)   | POST        | Create a new record                                                      |
| [update](update.md)   | PUT         | Fully replace an existing record                                         |
| [patch](patch.md)     | PATCH       | Partially update an existing record                                      |
| [destroy](destroy.md) | DELETE      | Delete a record                                                          |
| [action](actions.md)  | Any         | Custom domain verb sharing the full CRUD request lifecycle               |
| [crud](crud.md)       | Multiple    | Mount all CRUD operations at once                                        |

## Guides

| Guide                                               | Description                                                                                     |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| [createApialize](createApialize.md)                 | Share application-wide default options across a single apialize object                          |
| [Model Configuration](modelConfiguration.md)        | Configure apialize defaults and contexts directly in your models                                |
| [Records Function](recordsFunction.md)              | Back `list`/`search` with a function instead of a model                                         |
| [Field Aliasing](aliasing.md)                       | Map external API field names to internal database column names                                  |
| [Context Helpers](contextHelpers.md)                | Helper functions for filtering, scoping, and modifying data in hooks                            |
| [Filtering](filtering.md)                           | Filter operators and syntax for list and search operations                                      |
| [Flattening](flattening.md)                         | Flatten nested relationships into parent records                                                |
| [Custom Serialization of Results](serialization.md) | Reshape each record or replace the whole response envelope                                      |
| [Authorization](authorization.md)                   | Gate access to each call with an `authorize` function                                           |
| [Multi-Tenancy](multiTenancy.md)                    | Keep each tenant to its own records                                                             |
| [Data Type Validation](dataTypeValidation.md)       | How written values are checked against column types, and which forms are converted              |
| [Error Handling](errorResponses.md)                 | Log errors, customize error responses, or hand errors to your Express application               |
| [Hooks](hooks.md)                                   | Pre and post hooks for custom logic during operations                                           |
| [Relation ID Mapping](relationIdMapping.md)         | Map external IDs for related models in filters and responses                                    |
| [Actions](actions.md)                               | First-class custom verbs with authorize, scoped load, transaction, hooks, and transition guards |
| [Single - Member Routes](singleMemberRoutes.md)     | Custom action routes on single resources                                                        |
| [Single - Related Models](singleRelatedModels.md)   | Nested CRUD endpoints for related models                                                        |
| [OpenAPI Generation](openapi.md)                    | Auto-generate an OpenAPI 3.1 spec for Swagger UI, codegen, GPT GPTs                             |

## Quick Start

Start by creating a shared apialize instance with `createApialize`. This is
where you set your application-wide defaults once. Export it from a single
module and reuse it across your whole app:

```javascript
// apialize.js
const { createApialize } = require('apialize');

module.exports = createApialize({
  default: {
    idMapping: 'id',
  },
  search: {
    defaultPageSize: 25,
    maxPageSize: 200,
  },
  // ...each operation can be configured separately
});
```

Then use that instance to mount routes for your models:

```javascript
const express = require('express');
const apialize = require('./apialize');
const { Item } = require('./models');

const app = express();
app.use(express.json());

// Mount all CRUD routes for the Item model
app.use('/items', apialize.crud(Item));

app.listen(3000);
```

Every builder on the instance (`crud`, `list`, `single`, `create`, `update`,
`patch`, `destroy`, `search`) applies the defaults you configured. Options set
on a model or passed at the call site still take precedence. See
[createApialize](createApialize.md) for the full configuration reference.

This creates the following endpoints:

- `GET /items` - List all items
- `POST /items/search` - Search items
- `GET /items/:id` - Get a single item
- `POST /items` - Create a new item
- `PUT /items/:id` - Update an item (full replacement)
- `PATCH /items/:id` - Patch an item (partial update)
- `DELETE /items/:id` - Delete an item

## Individual Operations

You can also mount operations individually. Each operation is available on your
shared instance:

```javascript
const apialize = require('./apialize');

// Only mount specific operations
app.use('/items', apialize.list(Item));
app.use('/items', apialize.single(Item));
app.use('/items', apialize.create(Item));
app.use('/items', apialize.patch(Item));
app.use('/items', apialize.destroy(Item));
app.use('/items', apialize.search(Item));
```

If you don't need shared defaults, import the operations directly from the
package instead:

```javascript
const { list, single, create, patch, destroy, search } = require('apialize');

app.use('/items', list(Item));
app.use('/items', single(Item));
app.use('/items', create(Item));
app.use('/items', patch(Item));
app.use('/items', destroy(Item));
app.use('/items', search(Item));
```

## Configuration

Each operation accepts configuration options:

```javascript
app.use(
  '/items',
  list(
    Item,
    {
      // Operation-specific options
      allowFilteringOn: ['category', 'status'],
      allowOrderingOn: ['name', 'created_at'],
    },
    {
      // Model options (shared configuration)
      include: [{ model: Category }],
    },
  ),
);
```

See individual operation documentation for available options.

## Model-Level Configuration

Instead of setting configuration options on each endpoint, you can define defaults directly on your Sequelize models. This allows you to centralize your API configuration and avoid repeating the same options across multiple endpoints.

Model-level configuration is set using the `apialize` option in your model definition:

```javascript
const Item = sequelize.define(
  'Item',
  {
    // ... model attributes
  },
  {
    apialize: {
      default: {
        allowFilteringOn: ['category', 'status'],
        allowOrderingOn: ['name', 'created_at'],
        aliases: { externalName: 'internalColumn' },
      },
    },
  },
);
```

Options set at the endpoint level will override model-level defaults. For more details and examples, see the [Model Configuration](modelConfiguration.md) guide.

## Default Configuration

The following are the default configuration values that apialize uses for each operation. Any options you pass will override these defaults.

| Option                            | list    | search      | single  | create  | update | patch  | destroy |
| --------------------------------- | ------- | ----------- | ------- | ------- | ------ | ------ | ------- |
| `aliases`                         | `null`  | `null`      | `null`  | `null`  | `null` | `null` | -       |
| `allowBulkCreate`                 | -       | -           | -       | `false` | -      | -      | -       |
| `allowForceDestroy`               | -       | -           | -       | -       | -      | -      | `false` |
| `allowFiltering`                  | `true`  | -           | -       | -       | -      | -      | -       |
| `allowFilteringOn`                | `null`  | `null`      | -       | -       | -      | -      | -       |
| `allowIncludeDeleted`             | `false` | `false`     | `false` | -       | -      | -      | -       |
| `allowOrdering`                   | `true`  | -           | -       | -       | -      | -      | -       |
| `allowOrderingOn`                 | `null`  | `null`      | -       | -       | -      | -      | -       |
| `allowedFields`                   | -       | -           | -       | `null`  | `null` | `null` | -       |
| `authorize`                       | `null`  | `null`      | `null`  | `null`  | `null` | `null` | `null`  |
| `autoRelationIdMapping`           | `true`  | `true`      | `true`  | `true`  | `true` | `true` | -       |
| `blockFilteringOn`                | `null`  | `null`      | -       | -       | -      | -      | -       |
| `blockOrderingOn`                 | `null`  | `null`      | -       | -       | -      | -      | -       |
| `blockedFields`                   | -       | -           | -       | `null`  | `null` | `null` | -       |
| `defaultOrderBy`                  | `'id'`  | `'id'`      | -       | -       | -      | -      | -       |
| `defaultOrderDir`                 | `'ASC'` | `'ASC'`     | -       | -       | -      | -      | -       |
| `defaultPageSize`                 | `100`   | `100`       | -       | -       | -      | -      | -       |
| `disableSubqueryOnIncludeRequest` | `true`  | `true`      | -       | -       | -      | -      | -       |
| `error`                           | `pino`  | `pino`      | `pino`  | `pino`  | `pino` | `pino` | `pino`  |
| `flattening`                      | `null`  | `null`      | `null`  | -       | -      | -      | -       |
| `formatError`                     | `null`  | `null`      | `null`  | `null`  | `null` | `null` | `null`  |
| `idMapping`                       | `'id'`  | `'id'`      | `'id'`  | `'id'`  | `'id'` | `'id'` | `'id'`  |
| `memberRoutes`                    | -       | -           | `[]`    | -       | -      | -      | -       |
| `metaShowFilters`                 | `false` | `false`     | -       | -       | -      | -      | -       |
| `metaShowOrdering`                | `false` | `false`     | -       | -       | -      | -      | -       |
| `maxPageSize`                     | `1000`  | `1000`      | -       | -       | -      | -      | -       |
| `middleware`                      | `[]`    | `[]`        | `[]`    | `[]`    | `[]`   | `[]`   | `[]`    |
| `paramName`                       | -       | -           | `'id'`  | -       | -      | -      | -       |
| `path`                            | -       | `'/search'` | -       | -       | -      | -      | -       |
| `post`                            | `null`  | `null`      | `null`  | `null`  | `null` | `null` | `null`  |
| `pre`                             | `null`  | `null`      | `null`  | `null`  | `null` | `null` | `null`  |
| `related`                         | -       | -           | `[]`    | -       | -      | -      | -       |
| `relationIdMapping`               | `null`  | `null`      | `null`  | `null`  | `null` | `null` | -       |
| `relationNotFound`                | -       | -           | -       | `null`  | `null` | `null` | -       |
| `serialize`                       | `null`  | `null`      | `null`  | `null`  | `null` | `null` | `null`  |
| `serializeRecord`                 | `null`  | `null`      | `null`  | -       | -      | -      | -       |
| `validate`                        | -       | -           | -       | `true`  | `true` | `true` | -       |

## Option Naming

Apialize is camelCase throughout. Every option, context helper and context property, the
`createApialize` factory, and every name on the HTTP surface — `api:*` query parameters, search body
keys, `ordering` items, filter operators and response keys — has a single canonical camelCase name,
and that is the only spelling used in these pages.

The legacy snake_case spellings of options, helpers, context properties and request names are still
accepted: they are normalized to the canonical name before anything reads them, and the first time one is used apialize writes a deprecation warning to
stderr (once per name, silenced by setting `APIALIZE_LOG_LEVEL` above `warn`). If an object
supplies both spellings the camelCase value wins. The deprecated names will stop being read in a
future major release; [CHANGELOG.md](../CHANGELOG.md) lists every old name and its replacement.

Response keys have no snake_case fallback: responses are always camelCase (`meta.paging.totalPages`,
`meta.ordering[].orderBy`, `confirmRequired`).

Database column names are not apialize names and are unchanged, including those produced by
Sequelize `underscored: true`.
