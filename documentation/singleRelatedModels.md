# Single Operation - Related Models

The `related` option allows you to create nested CRUD endpoints for associated models under a single resource. This is useful for parent-child relationships where you want to access child records in the context of their parent.

## Table of Contents

- [Basic Usage](#basic-usage)
- [Configuration](#configuration)
- [Operations](#operations-array)
- [Path Generation](#path-generation)
- [Foreign Key Configuration](#foreign-key-configuration)
- [Per-Operation Configuration](#per-operation-configuration)
- [Nested Related Models](#nested-related-models)
- [Examples](#examples)

## Basic Usage

```javascript
const { single, create } = require('apialize');

// Define associations in your models
User.hasMany(Post, { foreignKey: 'user_id' });
Post.belongsTo(User, { foreignKey: 'user_id' });

// Setup endpoints
app.use('/users', create(User));
app.use(
  '/users',
  single(User, {
    related: [{ model: Post, operations: ['list', 'get'] }],
  }),
);
```

This creates the following endpoints:

| Method | Path                       | Description                       |
| ------ | -------------------------- | --------------------------------- |
| `GET`  | `/users/:id`               | Get single user                   |
| `GET`  | `/users/:id/posts`         | List user's posts                 |
| `GET`  | `/users/:id/posts/:postId` | Get single post belonging to user |

## Configuration

### Related Model Object

Each related model is configured as an object with the following properties:

| Property       | Type            | Required | Default           | Description                                                |
| -------------- | --------------- | -------- | ----------------- | ---------------------------------------------------------- |
| `model`        | `Model`         | Yes      | -                 | The Sequelize model for the related resource               |
| `operations`   | `Array<string>` | No       | `['list', 'get']` | Which CRUD operations to enable                            |
| `path`         | `string`        | No       | Auto-generated    | Custom URL path for the related endpoint                   |
| `foreignKey`   | `string`        | No       | Auto-detected     | Foreign key column name                                    |
| `options`      | `Object`        | No       | `{}`              | Options passed to each operation (like list, search, etc.) |
| `perOperation` | `Object`        | No       | `{}`              | Per-operation configuration overrides                      |
| `paramName`    | `string`        | No       | Auto-generated    | URL parameter name for related resource ID                 |
| `idMapping`    | `string`        | No       | `'id'`            | ID field mapping for the related model                     |
| `through`      | `Model`         | No       | -                 | Through model for many-to-many relationships               |
| `as`           | `string`        | No       | -                 | Association alias for many-to-many through table           |
| `related`      | `Array`         | No       | `[]`              | Nested related models (recursive)                          |

### Operations Array

The `operations` array accepts the following values:

| Operation                | HTTP Method | Path                         | Description                   |
| ------------------------ | ----------- | ---------------------------- | ----------------------------- |
| `'list'`                 | GET         | `/:parentId/{path}`          | List all related records      |
| `'search'`               | POST        | `/:parentId/{path}/search`   | Search related records        |
| `'get'`                  | GET         | `/:parentId/{path}/:childId` | Get single related record     |
| `'post'` / `'create'`    | POST        | `/:parentId/{path}`          | Create related record         |
| `'put'` / `'update'`     | PUT         | `/:parentId/{path}/:childId` | Full update related record    |
| `'patch'`                | PATCH       | `/:parentId/{path}/:childId` | Partial update related record |
| `'delete'` / `'destroy'` | DELETE      | `/:parentId/{path}/:childId` | Delete related record         |

```javascript
app.use(
  '/users',
  single(User, {
    related: [
      {
        model: Post,
        operations: ['list', 'search', 'get', 'post', 'put', 'patch', 'delete'],
      },
    ],
  }),
);
```

## Path Generation

### Automatic Path Generation

By default, paths are automatically generated from the model name:

1. Convert PascalCase to snake_case
2. Pluralize the result

| Model Name     | Generated Path    |
| -------------- | ----------------- |
| `Post`         | `/posts`          |
| `Comment`      | `/comments`       |
| `UserProfile`  | `/user_profiles`  |
| `RelatedThing` | `/related_things` |
| `Category`     | `/categories`     |
| `Company`      | `/companies`      |

### Custom Path

Override the automatic path with the `path` property:

```javascript
app.use(
  '/users',
  single(User, {
    related: [
      {
        model: Post,
        path: 'articles', // Use /articles instead of /posts
        operations: ['list', 'get'],
      },
    ],
  }),
);

// Creates: GET /users/:id/articles
```

## Foreign Key Configuration

### Automatic Detection

By default, the foreign key is derived from the parent model name:

```javascript
// Parent model: User
// Default foreign key: user_id

app.use(
  '/users',
  single(User, {
    related: [{ model: Post }],
  }),
);
// Posts will be filtered by: WHERE user_id = :parentId
```

### Custom Foreign Key

Specify a custom foreign key:

```javascript
app.use(
  '/users',
  single(User, {
    related: [
      {
        model: Post,
        foreignKey: 'author_id', // Use author_id instead of user_id
        operations: ['list', 'get'],
      },
    ],
  }),
);
```

### Many-to-Many Relationships

For many-to-many relationships with a through (junction) table:

```javascript
// Models
User.belongsToMany(Tag, { through: UserTag, foreignKey: 'user_id' });
Tag.belongsToMany(User, { through: UserTag, foreignKey: 'tag_id' });

app.use(
  '/users',
  single(User, {
    related: [
      {
        model: Tag,
        through: UserTag, // The junction table model
        foreignKey: 'user_id', // FK in junction table pointing to parent
        as: 'Tags', // Association alias (optional)
        operations: ['list', 'get'],
      },
    ],
  }),
);
```

## Per-Operation Configuration

### Global Related Options

Options passed to `options` apply to all operations:

```javascript
app.use(
  '/users',
  single(User, {
    related: [
      {
        model: Post,
        options: {
          defaultPageSize: 10,
          defaultOrderBy: 'created_at',
          defaultOrderDir: 'DESC',
          middleware: [authMiddleware],
        },
        operations: ['list', 'get', 'post'],
      },
    ],
  }),
);
```

### Per-Operation Overrides

Use `perOperation` to configure specific operations differently:

```javascript
app.use(
  '/users',
  single(User, {
    related: [
      {
        model: Post,
        options: {
          defaultPageSize: 10, // Applies to list and search
        },
        perOperation: {
          list: {
            allowFilteringOn: ['status', 'category'],
          },
          get: {
            modelOptions: {
              include: [{ model: Comment, as: 'comments' }],
            },
          },
          post: {
            allowedFields: ['title', 'content'],
            blockedFields: ['user_id'], // Set automatically
          },
          patch: {
            allowedFields: ['title', 'content', 'status'],
          },
          delete: {
            middleware: [adminOnlyMiddleware],
          },
        },
        operations: ['list', 'get', 'post', 'patch', 'delete'],
      },
    ],
  }),
);
```

### Operation-Specific Model Options

```javascript
perOperation: {
  list: {
    modelOptions: {
      attributes: ['id', 'title', 'status', 'created_at']
    }
  },
  get: {
    modelOptions: {
      attributes: ['id', 'title', 'content', 'status', 'created_at'],
      include: [{ model: Tag, as: 'tags' }]
    }
  }
}
```

## Bulk Delete

Enable bulk delete on related endpoints:

```javascript
app.use(
  '/users',
  single(User, {
    related: [
      {
        model: Post,
        perOperation: {
          delete: {
            allowBulkDelete: true,
          },
        },
        operations: ['list', 'delete'],
      },
    ],
  }),
);

// DELETE /users/1/posts
// Without ?confirm=true: Returns { success: true, confirmRequired: true, ids: [1, 2, 3] }
// With ?confirm=true: Deletes all posts and returns { success: true, deleted: 3, ids: [1, 2, 3] }
```

### Choosing What to Delete

Bulk delete reads its query string as [list](list.md) does, with the [filter operators](filtering.md#filter-operators): `?field=value` and `?field:operator=value`. Only matching records of the parent are deleted. Run the request without `confirm` first to see which ids match.

```http
DELETE /users/1/posts?status=draft                          -> drafts only
DELETE /users/1/posts?id:in=4,7,9                           -> these three posts
DELETE /users/1/posts?created_at:lt=2025-01-01&views:lt=10  -> old posts with few views
DELETE /users/1/posts?title:icontains=test                  -> titles containing "test", any case
DELETE /users/1/posts?status=draft&status=archived          -> a repeated field means "in"
DELETE /users/1/posts?confirm=true&status=draft             -> deletes the drafts
```

Filters are matched as described in [How Values Are Matched](filtering.md#how-values-are-matched): `?field=value` is an exact, case-sensitive match, `_` and `%` are literal, `:ieq` ignores case, and an unknown operator is a `400`. Bulk delete adds a few rules of its own, because a filter that matched more than intended would delete records:

- A value of the wrong type for an equality or comparison (`views:gt=abc`) is a `400`. (List compares it as given.)
- An unknown column is a `400`.
- Only the related model's own columns can be filtered on. A related-model path such as `?Author.name=` is a `400`.
- `allowFilteringOn` / `blockFilteringOn` and `aliases` apply as they do for list. A refused field is a `400`, on the dry run as well as the confirmed delete.
- The records deleted are exactly the ids the request matched, which the response lists.
- The filters are size-limited: at most `maxFilterConditions` comparisons (default `500`) and `maxInListSize` values in one list (default `1000`). More is a `400`. See [Size Limits](filtering.md#size-limits).

```javascript
app.use(
  '/users',
  single(User, {
    related: [
      {
        model: Post,
        operations: ['list', 'delete'],
        perOperation: {
          delete: { allowBulkDelete: true, allowFilteringOn: ['status', 'created_at'] },
        },
      },
    ],
  }),
);

// DELETE /users/1/posts?confirm=true&created_at:lt=2025-01-01 -> deletes user 1's posts from before 2025
// DELETE /users/1/posts?views:lt=10                           -> 400 (views is not in allowFilteringOn)
```

### Scope and Lifecycle

The filters can only narrow what is deleted. They are combined using AND with the parent filter (`user_id = 1` above), `modelOptions.where` and any [`applyWhere`](contextHelpers.md#applyWhere) condition, so `?user_id:in=1,2` still deletes only user 1's posts.

Bulk delete runs through the same lifecycle as a single delete: `authorize`, model `scopes`, `modelOptions.where`, `pre`/`post` hooks, the transaction and `formatError` all apply, to the dry run as well as the confirmed delete. A bad filter is reported after `authorize` and the `pre` hooks. `context.where` in a hook includes the client's filters. Hooks can tell the two requests apart with `context.bulk` (always `true` here), `context.dryRun` (`true` without confirmation), and, in `post` hooks, `context.ids` (the matching ids).

## Nested Related Models

Related models can have their own related models, creating deeply nested endpoints:

```javascript
app.use(
  '/users',
  single(User, {
    related: [
      {
        model: Post,
        operations: ['list', 'get'],
        related: [
          {
            // Nested under posts
            model: Comment,
            operations: ['list', 'get', 'post'],
          },
        ],
      },
    ],
  }),
);

// Creates:
// GET  /users/:userId/posts
// GET  /users/:userId/posts/:postId
// GET  /users/:userId/posts/:postId/comments
// GET  /users/:userId/posts/:postId/comments/:commentId
// POST /users/:userId/posts/:postId/comments
```

### Three-Level Nesting Example

```javascript
app.use(
  '/organizations',
  single(Organization, {
    related: [
      {
        model: Team,
        operations: ['list', 'get'],
        related: [
          {
            model: User,
            operations: ['list', 'get'],
            related: [
              {
                model: Task,
                operations: ['list', 'get', 'post'],
              },
            ],
          },
        ],
      },
    ],
  }),
);

// GET /organizations/:orgId/teams/:teamId/users/:userId/tasks
```

## Parent ID Mapping

When the parent model uses a custom `idMapping`, related endpoints automatically resolve the internal ID:

```javascript
app.use(
  '/users',
  single(User, {
    idMapping: 'external_id', // User uses UUID
    related: [
      {
        model: Post,
        operations: ['list', 'get', 'post'],
      },
    ],
  }),
);

// GET /users/uuid-abc-123/posts
// Internally: Find user where external_id = 'uuid-abc-123', then filter posts by user.id
```

## Automatic Foreign Key Setting

For create/update operations, the foreign key is automatically set to the parent's ID:

```javascript
app.use(
  '/users',
  single(User, {
    related: [
      {
        model: Post,
        operations: ['post'], // Create posts under user
      },
    ],
  }),
);

// POST /users/5/posts
// Body: { "title": "My Post", "content": "..." }
// Result: Creates post with user_id = 5 automatically
```

You don't need to (and shouldn't) include the foreign key in the request body.

## Related Model ID Mapping

Configure custom ID mapping for the related model:

```javascript
app.use(
  '/users',
  single(User, {
    related: [
      {
        model: Post,
        idMapping: 'external_id', // Posts use external_id
        operations: ['list', 'get'],
      },
    ],
  }),
);

// GET /users/1/posts/post-uuid-123
// Looks up post by external_id instead of id
```

### Custom Parameter Name

```javascript
app.use(
  '/users',
  single(User, {
    related: [
      {
        model: Post,
        paramName: 'article_id', // Custom param name in URL
        operations: ['get'],
      },
    ],
  }),
);

// Route becomes: GET /users/:id/posts/:article_id
```

## Examples

### Complete Blog API

```javascript
// Models
User.hasMany(Post, { foreignKey: 'author_id' });
Post.belongsTo(User, { foreignKey: 'author_id' });
Post.hasMany(Comment, { foreignKey: 'post_id' });
Comment.belongsTo(Post, { foreignKey: 'post_id' });

// Endpoints
app.use('/users', create(User));
app.use(
  '/users',
  single(User, {
    related: [
      {
        model: Post,
        foreignKey: 'author_id',
        options: {
          defaultOrderBy: 'created_at',
          defaultOrderDir: 'DESC',
        },
        operations: ['list', 'search', 'get', 'post', 'patch', 'delete'],
        related: [
          {
            model: Comment,
            options: {
              defaultPageSize: 20,
            },
            operations: ['list', 'get', 'post', 'delete'],
          },
        ],
      },
    ],
  }),
);

// Available endpoints:
// GET    /users/:id
// GET    /users/:id/posts
// POST   /users/:id/posts/search
// GET    /users/:id/posts/:postId
// POST   /users/:id/posts
// PATCH  /users/:id/posts/:postId
// DELETE /users/:id/posts/:postId
// GET    /users/:id/posts/:postId/comments
// GET    /users/:id/posts/:postId/comments/:commentId
// POST   /users/:id/posts/:postId/comments
// DELETE /users/:id/posts/:postId/comments/:commentId
```

### E-Commerce Orders

```javascript
app.use(
  '/customers',
  single(Customer, {
    related: [
      {
        model: Order,
        options: {
          defaultOrderBy: 'created_at',
          defaultOrderDir: 'DESC',
        },
        perOperation: {
          list: {
            allowFilteringOn: ['status', 'created_at'],
          },
          post: {
            blockedFields: ['customer_id', 'total', 'status'],
          },
        },
        operations: ['list', 'search', 'get', 'post'],
        related: [
          {
            model: OrderItem,
            operations: ['list', 'get'],
          },
        ],
      },
    ],
  }),
);
```

### Multi-Tenant Application

```javascript
const tenantMiddleware = (req, res, next) => {
  req.apialize.applyWhere({ tenant_id: req.tenant.id });
  next();
};

app.use(
  '/projects',
  single(Project, {
    middleware: [tenantMiddleware],
    related: [
      {
        model: Task,
        options: {
          middleware: [tenantMiddleware], // Also scope tasks to tenant
        },
        perOperation: {
          post: {
            pre: async context => {
              // Auto-set tenant_id on create
              context.req.apialize.values.tenant_id = context.req.tenant.id;
            },
          },
        },
        operations: ['list', 'get', 'post', 'patch', 'delete'],
      },
    ],
  }),
);
```

### Read-Only Related Endpoint

```javascript
app.use(
  '/users',
  single(User, {
    related: [
      {
        model: AuditLog,
        path: 'activity',
        options: {
          defaultPageSize: 50,
          defaultOrderBy: 'created_at',
          defaultOrderDir: 'DESC',
          allowFilteringOn: ['action_type', 'created_at'],
        },
        operations: ['list'], // Read-only, no modifications allowed
      },
    ],
  }),
);
```

### Multiple Related Models

```javascript
app.use(
  '/users',
  single(User, {
    related: [
      {
        model: Post,
        operations: ['list', 'get', 'post'],
      },
      {
        model: Comment,
        operations: ['list', 'get'],
      },
      {
        model: Notification,
        path: 'notifications',
        operations: ['list'],
        options: {
          defaultPageSize: 20,
        },
      },
      {
        model: Setting,
        path: 'settings',
        operations: ['get', 'patch'], // Single settings object
      },
    ],
  }),
);

// GET /users/:id/posts
// GET /users/:id/comments
// GET /users/:id/notifications
// GET /users/:id/settings/:settingId
// PATCH /users/:id/settings/:settingId
```

## Ownership Validation

Related endpoints automatically validate that child records belong to the parent:

```javascript
// GET /users/1/posts/5
// - First verifies user 1 exists
// - Then verifies post 5 has user_id = 1
// - Returns 404 if either check fails
```

This prevents accessing records that don't belong to the specified parent:

```javascript
// User 1 has posts [1, 2, 3]
// User 2 has posts [4, 5, 6]

// GET /users/1/posts/4 → 404 (post 4 belongs to user 2)
// GET /users/1/posts/1 → 200 (correct ownership)
```

## Error Handling

| Status Code                 | Condition                          |
| --------------------------- | ---------------------------------- |
| `200 OK`                    | Successful operation               |
| `201 Created`               | Successful creation                |
| `404 Not Found`             | Parent or child record not found   |
| `400 Bad Request`           | Invalid request body or parameters |
| `500 Internal Server Error` | Database or server error           |

## See Also

- [Single Operation](single.md) - Main single operation documentation
- [Member Routes](singleMemberRoutes.md) - Custom action endpoints
- [List Operation](list.md) - List operation options
- [Search Operation](search.md) - Search operation options
- [Create Operation](create.md) - Create operation options
