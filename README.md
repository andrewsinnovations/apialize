# Apialize

**Apialize** transforms Sequelize database models into production-ready REST APIs with minimal configuration. Build complete CRUD endpoints with filtering, pagination, relationships, and hooks in just a few lines of code.

## Installation

```bash
npm install apialize
```

## What Does Apialize Do?

Apialize creates production-ready REST API endpoints directly from your Sequelize models with minimal code. Simply pass your model to an operation function, and you get a fully functional endpoint with extensive configuration options:

- **Easy Setup**: Transform models into API endpoints in a single line of code
- **Flexible Configuration**: Customize behavior with dozens of options for filtering, pagination, field control, and more
- **Granular Control**: Choose exactly which operations to expose for each resource
- **Advanced Filtering**: Query by any field with support for operators and predicates
- **Relationship Handling**: Automatically include related models and manage foreign keys
- **Custom ID Fields**: Use UUIDs or any field as resource identifiers
- **Middleware and Hooks**: Run your own logic before an operation (`middleware`) and before or after its database call (`pre` / `post` hooks)
- **Field Mapping**: Alias external API field names to internal database columns
- **Nested Flattening**: Flatten relationships into parent responses for cleaner APIs
- **Complex Search**: Build sophisticated queries with multiple filters and conditions

## Quick Start

```javascript
const express = require('express');
const { Sequelize, DataTypes } = require('sequelize');
const { crud } = require('apialize');

const sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:' });
const User = sequelize.define('User', {
  name: { type: DataTypes.STRING, allowNull: false },
  email: DataTypes.STRING,
});

const app = express();
app.use(express.json());
app.use('/users', crud(User));
// GET    /users          List users: ?name=Ada filters, ?api:orderBy=-name orders, ?api:page=2 pages
// POST   /users/search   Search with a JSON filter: { "filtering": { "name": { "startsWith": "A" } } }
// GET    /users/:id      Get one user
// HEAD   /users/:id      Check that a user exists
// POST   /users          Create a user
// PUT    /users/:id      Replace a user
// PATCH  /users/:id      Change some of a user's fields
// DELETE /users/:id      Delete a user

sequelize.sync().then(() => app.listen(3000));
```

> **This is a minimal example, not a production setup.** It has no authentication or authorization and no data security: anyone who can reach the server can read, change and delete every user. Before exposing an API, add authentication, gate each call with [`authorize`](./documentation/authorization.md), scope queries to what the caller may see (see [Multi-Tenancy](./documentation/multiTenancy.md)), and limit writable fields with `allowedFields` / `blockedFields` (see [create](./documentation/create.md#field-control-options)).

To mount only some endpoints, use the individual operations (`list`, `single`, `create`, ...) instead of `crud`. For application-wide defaults, start from the [Quick Start guide](./documentation/index.md#quick-start), which uses [`createApialize`](./documentation/createApialize.md).

## Available Operations & Endpoints

Each operation is a function that takes a model and returns an Express router, so you mount only the endpoints you need. [`crud`](./documentation/crud.md) mounts all of them at once.

| Operation   | HTTP Method & Endpoint    | Description                                              | Documentation                                       |
| ----------- | ------------------------- | -------------------------------------------------------- | --------------------------------------------------- |
| **list**    | `GET /resource`           | List all records with filtering, sorting, and pagination | [List Documentation](./documentation/list.md)       |
| **single**  | `GET /resource/:id`       | Get a single record by ID                                | [Single Documentation](./documentation/single.md)   |
| **create**  | `POST /resource`          | Create a new record                                      | [Create Documentation](./documentation/create.md)   |
| **update**  | `PUT /resource/:id`       | Replace a record (full update)                           | [Update Documentation](./documentation/update.md)   |
| **patch**   | `PATCH /resource/:id`     | Partially update a record                                | [Patch Documentation](./documentation/patch.md)     |
| **destroy** | `DELETE /resource/:id`    | Delete a record                                          | [Destroy Documentation](./documentation/destroy.md) |
| **search**  | `POST /resource/search`   | Advanced search with complex filters                     | [Search Documentation](./documentation/search.md)   |
| **action**  | `POST /resource/:id/verb` | Custom domain verb sharing the full CRUD lifecycle       | [Actions Documentation](./documentation/actions.md) |

## Configuration Options

Every operation takes three arguments: the model, **apialize options** and **model options**. Options can also be set once for the whole application with [`createApialize`](./documentation/createApialize.md) or per model with [model configuration](./documentation/modelConfiguration.md). Each operation's documentation lists all of its options.

### Apialize Options

Commonly used options:

| Option                | Type   | Description                                                                 | Default             | Applies To                                  |
| --------------------- | ------ | --------------------------------------------------------------------------- | ------------------- | ------------------------------------------- |
| `idMapping`           | string | Use a different field as the resource identifier                            | `'id'`              | All operations                              |
| `middleware`          | array  | Express middleware run before this operation, with `req.apialize` available | `[]`                | All operations                              |
| `defaultPageSize`     | number | Default number of records per page                                          | `100`               | list, search                                |
| `maxFilterDepth`      | number | Maximum `and` / `or` nesting                                                | `10`                | search                                      |
| `maxFilterConditions` | number | Maximum filter comparisons                                                  | `500`               | list, search, related bulk delete           |
| `maxInListSize`       | number | Maximum values in one `in` list                                             | `1000`              | list, search, related bulk delete           |
| `maxBulkCreate`       | number | Maximum records in one bulk create                                          | `1000`              | create                                      |
| `allowedClientKeys`   | array  | Key fields clients may set                                                  | `[]` (none)         | create                                      |
| `allowFilteringOn`    | array  | Fields that can be used in filters                                          | `null` (all fields) | list, search, single, destroy               |
| `blockFilteringOn`    | array  | Fields that cannot be used in filters                                       | `null` (none)       | list, search, single, destroy               |
| `allowOrderingOn`     | array  | Fields that can be used for sorting                                         | `null` (all fields) | list, search                                |
| `relationIdMapping`   | array  | Use a related model's own id field for its foreign keys                     | `null`              | list, search, single, create, update, patch |
| `aliases`             | object | Map external field names to database columns                                | `null`              | All operations                              |

### Model Options

Sequelize query options applied to the operation's query:

| Option       | Type   | Description                         | Applies To            |
| ------------ | ------ | ----------------------------------- | --------------------- |
| `attributes` | array  | Control which fields are returned   | list, single, search  |
| `fields`     | array  | Control which fields can be set     | create, update, patch |
| `include`    | array  | Include related models              | list, single, search  |
| `where`      | object | Apply fixed filters                 | All except create     |
| `scopes`     | array  | Apply Sequelize scopes to the model | All operations        |

## Common Use Cases

- **Scoping to a tenant or the current user:** add the condition in [`middleware`](./documentation/hooks.md#hooks-vs-middleware) with [`applyWhere`](./documentation/contextHelpers.md#applywhere), so every query only sees that tenant's records and nothing else can widen it. See [Multi-Tenancy](./documentation/multiTenancy.md).
- **Custom ID fields:** identify records by a UUID or external id instead of the primary key with [`idMapping`](./documentation/single.md).
- **Field aliases:** expose different field names than your database columns, in requests, responses and filters, with [`aliases`](./documentation/aliasing.md).
- **Including relationships:** return related records with the `include` [model option](./documentation/list.md#model-options-parameter), or expose them as routes with [related models](./documentation/singleRelatedModels.md).
- **Relationship ID mapping:** let clients send and receive a related record's external id in its foreign key with [`relationIdMapping`](./documentation/relationIdMapping.md).

## Advanced Features

For detailed information on advanced features, see the full documentation:

- **[Authorization](./documentation/authorization.md)**: Gate access to each call with an `authorize` function
- **[Multi-Tenancy](./documentation/multiTenancy.md)**: Keep each tenant to its own records
- **[Hooks & Middleware](./documentation/hooks.md)**: Add custom logic before and after operations
- **[Filtering](./documentation/filtering.md)**: Complex query filters and operators
- **[Flattening](./documentation/flattening.md)**: Flatten nested relationships into parent responses
- **[Custom Serialization of Results](./documentation/serialization.md)**: Reshape each record or replace the whole response envelope
- **[Field Aliases](./documentation/aliasing.md)**: Map external to internal field names
- **[Relation ID Mapping](./documentation/relationIdMapping.md)**: Use custom fields for relationships
- **[createApialize](./documentation/createApialize.md)**: Share application-wide default options across a single apialize object
- **[Model Configuration](./documentation/modelConfiguration.md)**: Configure default behaviors per model
- **[Context Helpers](./documentation/contextHelpers.md)**: Utilities for middleware and hooks
- **[Actions](./documentation/actions.md)**: First-class custom verbs (e.g. `POST /orders/:id/pay`) with authorize, scoped load, transaction, hooks, transition guards, and serialization
- **[Single Member Routes](./documentation/singleMemberRoutes.md)**: Custom routes for single resources
- **[Single Related Models](./documentation/singleRelatedModels.md)**: Access related resources directly
- **[OpenAPI Generation](./documentation/openapi.md)**: Auto-generate an OpenAPI 3.1 spec for Swagger UI, codegen pipelines, and OpenAI Custom GPTs

## License

MIT

## Repository

https://github.com/andrewsinnovations/apialize

---

## Complete Documentation Reference

### Core Operations

- [index.md](./documentation/index.md) - Overview and introduction
- [crud.md](./documentation/crud.md) - Complete CRUD operations (all endpoints at once)
- [list.md](./documentation/list.md) - List operation (GET collection)
- [single.md](./documentation/single.md) - Single record retrieval (GET by ID)
- [create.md](./documentation/create.md) - Create operation (POST)
- [update.md](./documentation/update.md) - Update operation (PUT - full replace)
- [patch.md](./documentation/patch.md) - Patch operation (PATCH - partial update)
- [destroy.md](./documentation/destroy.md) - Delete operation (DELETE)
- [search.md](./documentation/search.md) - Advanced search (POST with filters)
- [actions.md](./documentation/actions.md) - Custom verbs sharing the CRUD lifecycle

### Advanced Features

- [filtering.md](./documentation/filtering.md) - Query filtering and operators
- [authorization.md](./documentation/authorization.md) - Gate access to each call
- [multiTenancy.md](./documentation/multiTenancy.md) - Keep each tenant to its own records
- [hooks.md](./documentation/hooks.md) - Middleware and lifecycle hooks
- [aliasing.md](./documentation/aliasing.md) - Field name aliasing
- [flattening.md](./documentation/flattening.md) - Flatten nested relationships
- [serialization.md](./documentation/serialization.md) - Custom serialization of results
- [relationIdMapping.md](./documentation/relationIdMapping.md) - Custom relationship identifiers
- [createApialize.md](./documentation/createApialize.md) - Application-wide default options via createApialize
- [modelConfiguration.md](./documentation/modelConfiguration.md) - Per-model default configuration
- [contextHelpers.md](./documentation/contextHelpers.md) - Request context utilities
- [singleMemberRoutes.md](./documentation/singleMemberRoutes.md) - Custom single resource routes
- [singleRelatedModels.md](./documentation/singleRelatedModels.md) - Direct access to related resources
- [openapi.md](./documentation/openapi.md) - OpenAPI 3.1 spec generation, Swagger UI, Custom GPTs
