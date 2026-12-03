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
const { list, single, create, update, patch, destroy } = require('apialize');

const sequelize = new Sequelize('sqlite::memory:');
const User = sequelize.define('User', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  name: { type: DataTypes.STRING, allowNull: false },
  email: { type: DataTypes.STRING, allowNull: false },
});

await sequelize.sync();

const app = express();
app.use(express.json());

// Mount individual operations with full control
app.use('/users', list(User));
app.use('/users', single(User));
app.use('/users', create(User));
app.use('/users', patch(User));
app.use('/users', destroy(User));

app.listen(3000);
```

Each operation gives you precise control over your API endpoints!

## Available Operations & Endpoints

Apialize provides individual operation functions that give you precise control over which endpoints to expose.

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

### Using Individual Operations

```javascript
const { list, single, create, update, patch, destroy, search } = require('apialize');

// Mount only the operations you need
app.use('/users', list(User)); // GET /users
app.use('/users', single(User)); // GET /users/:id
app.use('/users', create(User)); // POST /users
app.use('/users', update(User)); // PUT /users/:id
app.use('/users', patch(User)); // PATCH /users/:id
app.use('/users', destroy(User)); // DELETE /users/:id
app.use('/users', search(User)); // POST /users/search
```

## Configuration Options

Apialize accepts two types of configuration: **Apialize Options** and **Model Options**.

### Apialize Options

Configure Apialize-specific behaviors:

| Option                | Type   | Description                                                                 | Default             | Applies To                        |
| --------------------- | ------ | --------------------------------------------------------------------------- | ------------------- | --------------------------------- |
| `idMapping`           | string | Use a different field as the resource identifier                            | `'id'`              | single, update, patch, destroy    |
| `middleware`          | array  | Express middleware run before this operation, with `req.apialize` available | `[]`                | All operations                    |
| `defaultPageSize`     | number | Default number of records per page                                          | `100`               | list, search                      |
| `maxFilterDepth`      | number | Maximum `and` / `or` nesting                                                | `10`                | search                            |
| `maxFilterConditions` | number | Maximum filter comparisons                                                  | `500`               | list, search, related bulk delete |
| `maxInListSize`       | number | Maximum values in one `in` list                                             | `1000`              | list, search, related bulk delete |
| `maxBulkCreate`       | number | Maximum records in one bulk create                                          | `1000`              | create                            |
| `allowedClientKeys`   | array  | Key fields clients may set                                                  | `[]` (none)         | create                            |
| `allowFilteringOn`    | array  | Fields that can be used in filters                                          | `null` (all fields) | list, search, single, destroy     |
| `blockFilteringOn`    | array  | Fields that cannot be used in filters                                       | `null` (none)       | list, search, single, destroy     |
| `allowOrderingOn`     | array  | Fields that can be used for sorting                                         | `null` (all fields) | list, search                      |
| `relationIdMapping`   | object | Map relationship IDs to custom fields                                       | `null`              | create, update, patch             |
| `aliases`             | object | Map external field names to database columns                                | `null`              | All operations                    |

### Model Options

Standard Sequelize query options:

| Option       | Type   | Description                       | Applies To            |
| ------------ | ------ | --------------------------------- | --------------------- |
| `attributes` | array  | Control which fields are returned | list, single, search  |
| `fields`     | array  | Control which fields can be set   | create, update, patch |
| `include`    | array  | Include related models            | list, single, search  |
| `where`      | object | Apply fixed filters               | All except create     |
| `scope`      | string | Use a Sequelize scope             | All operations        |

### Example: Combined Configuration

```javascript
app.use(
  '/items',
  list(
    Item,
    // Apialize options
    {
      middleware: [authMiddleware],
      defaultPageSize: 25,
      allowFilteringOn: ['category', 'status'],
      allowOrderingOn: ['created_at', 'name'],
    },
    // Model options
    {
      attributes: ['id', 'name', 'category', 'status'],
      include: [{ model: User, as: 'owner' }],
    },
  ),
);
```

## Common Use Cases

### Authentication & Scoping

Automatically scope queries to the current user:

```javascript
const scopeToUser = (req, res, next) => {
  req.apialize.applyWhere({ user_id: req.user.id });
  next();
};

app.use('/items', list(Item, { middleware: [scopeToUser] }));
```

### Custom ID Fields

Use UUIDs or external IDs instead of auto-increment IDs:

```javascript
app.use('/users', single(User, { idMapping: 'external_id' }));
// Access: GET /users/uuid-abc-123
```

### Field Aliases

Map external API field names to database columns:

```javascript
app.use(
  '/users',
  list(User, {
    aliases: {
      external_name: 'name',
      user_email: 'email',
    },
  }),
);
// Query: GET /users?external_name=John
```

### Including Relationships

Automatically include related models:

```javascript
app.use(
  '/posts',
  list(
    Post,
    {},
    {
      include: [
        { model: User, as: 'author' },
        { model: Comment, as: 'comments' },
      ],
    },
  ),
);
```

### Relationship ID Mapping

Allow setting relationships by custom ID fields:

```javascript
app.use(
  '/posts',
  create(Post, {
    relationIdMapping: {
      author: 'external_id',
    },
  }),
);
// POST /posts { "author_id": "uuid-123", ... }
```

## Advanced Features

For detailed information on advanced features, see the full documentation:

- **[Authorization](./documentation/authorization.md)**: Gate access to each call with an `authorize` function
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
