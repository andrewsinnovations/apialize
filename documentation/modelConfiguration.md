# Model Configuration

Apialize allows you to configure default behavior directly in your Sequelize model definitions. This approach centralizes configuration and reduces repetitive code across your endpoints. You can set global defaults, operation-specific defaults, and even create multiple named contexts for different use cases.

## Table of Contents

- [Basic Structure](#basic-structure)
- [Configuration Hierarchy](#configuration-hierarchy)
- [Global Default Configuration](#global-default-configuration)
- [Operation-Specific Configuration](#operation-specific-configuration)
- [Named Contexts](#named-contexts)
- [Model Options](#model-options)
- [Configuration Options by Operation](#configuration-options-by-operation)
- [Complete Examples](#complete-examples)

## Basic Structure

Add an `apialize` property to your Sequelize model's options:

```javascript
const Product = sequelize.define(
  'Product',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    sku: { type: DataTypes.STRING(50), unique: true },
    name: { type: DataTypes.STRING(100) },
    status: { type: DataTypes.STRING(20) },
  },
  {
    tableName: 'products',
    timestamps: false,
    apialize: {
      // Configuration goes here
    },
  },
);
```

## Configuration Hierarchy

Apialize merges configurations in the following order (later values override earlier ones):

1. **Global default** (`apialize.default`)
2. **Operation-specific default** (`apialize.{operation}.default`)
3. **Named context** (`apialize.{operation}.{context_name}`)
4. **User-provided options** (passed to the operation function)

`middleware`, `pre` and `post` are the exception: they accumulate in this order instead of being overridden, so middleware or a hook set in `apialize.default` still runs when an operation, context or call site adds its own. See [Middleware and Hooks Accumulate](hooks.md#middleware-and-hooks-accumulate).

```javascript
apialize: {
  default: {
    // Applied to ALL operations
    idMapping: 'sku'
  },
  list: {
    default: {
      // Applied to ALL list operations
      defaultPageSize: 50
    },
    admin: {
      // Applied only when apializeContext: 'admin' is specified
      defaultPageSize: 200
    }
  }
}
```

## Global Default Configuration

Settings in `apialize.default` apply to all operations unless overridden:

```javascript
const Product = sequelize.define(
  'Product',
  {/* ... */},
  {
    apialize: {
      default: {
        idMapping: 'sku', // Use 'sku' instead of 'id' for all operations
        middleware: [authMiddleware], // Apply to all operations
        pre: async context => {
          // Pre-hook for all operations
          console.log('Operation starting');
        },
        post: async context => {
          // Post-hook for all operations
          console.log('Operation complete');
        },
      },
      create: {
        default: {
          // Clients supply the sku when creating a product
          allowedClientKeys: ['sku'],
        },
      },
    },
  },
);

// All operations inherit the global defaults
app.use('/products', crud(Product));
```

## Operation-Specific Configuration

Each operation type (`create`, `update`, `patch`, `destroy`, `list`, `search`, `single`) can have its own defaults:

```javascript
const Product = sequelize.define(
  'Product',
  {/* ... */},
  {
    apialize: {
      default: {
        idMapping: 'sku',
      },
      list: {
        default: {
          defaultPageSize: 50,
          defaultOrderBy: 'name',
          defaultOrderDir: 'ASC',
          allowOrderingOn: ['name', 'created_at'],
          allowFilteringOn: ['status', 'category'],
        },
      },
      single: {
        default: {
          paramName: 'sku', // Use :sku in URL params
        },
      },
      create: {
        default: {
          validate: true,
          allowedFields: ['name', 'sku', 'status'],
          allowedClientKeys: ['sku'],
        },
      },
      update: {
        default: {
          validate: true,
          allowedFields: ['name', 'status'],
        },
      },
    },
  },
);

app.use('/products', crud(Product));
```

## Named Contexts

Named contexts let you define multiple configurations for the same operation type. This is useful for different user roles, API versions, or specialized endpoints:

```javascript
const Product = sequelize.define(
  'Product',
  {/* ... */},
  {
    apialize: {
      default: {
        idMapping: 'sku',
      },
      list: {
        default: {
          // Standard list endpoint
          defaultPageSize: 20,
          allowFilteringOn: ['status'],
        },
        admin: {
          // Admin list endpoint with more options
          defaultPageSize: 100,
          allowFilteringOn: ['status', 'category', 'supplier_id'],
          modelOptions: {
            scopes: ['withDeleted'], // Include soft-deleted records
          },
        },
        public: {
          // Public API with restrictions
          defaultPageSize: 10,
          allowFilteringOn: ['status'],
          modelOptions: {
            scopes: ['published'], // Only published products
          },
        },
      },
      single: {
        default: {
          paramName: 'sku',
        },
        internal: {
          // Internal API uses database ID
          paramName: 'id',
          idMapping: 'id',
        },
      },
    },
  },
);

// Mount different contexts on different routes
app.use('/api/products', list(Product)); // Uses 'default'
app.use('/api/admin/products', list(Product, { apializeContext: 'admin' }));
app.use('/api/public/products', list(Product, { apializeContext: 'public' }));

app.use('/api/products', single(Product)); // Uses 'default'
app.use('/internal/products', single(Product, { apializeContext: 'internal' }));
```

## Model Options

The `modelOptions` property allows you to configure Sequelize-specific options like scopes and schemas. These are applied before the operation executes:

```javascript
// Define scopes on your model
Product.addScope('active', {
  where: { status: 'active' },
});

Product.addScope('featured', {
  where: { is_featured: true },
});

const Product = sequelize.define(
  'Product',
  {/* ... */},
  {
    apialize: {
      list: {
        default: {
          defaultPageSize: 50,
        },
        active: {
          modelOptions: {
            scopes: ['active'], // Apply the 'active' scope
          },
        },
        featured: {
          modelOptions: {
            scopes: ['featured', 'active'], // Apply multiple scopes
          },
        },
      },
      single: {
        default: {
          paramName: 'sku',
        },
        activeOnly: {
          paramName: 'sku',
          modelOptions: {
            scopes: ['active'],
          },
        },
      },
    },
  },
);

// Different endpoints with different scopes
app.use('/products', list(Product)); // All products
app.use('/products/active', list(Product, { apializeContext: 'active' }));
app.use('/products/featured', list(Product, { apializeContext: 'featured' }));

app.use('/products', single(Product)); // Any product
app.use('/products/active', single(Product, { apializeContext: 'activeOnly' }));
```

A scope's conditions are ANDed with everything else on the query, including
client filters on the same field. By default Sequelize itself lets a query's
condition replace a scope's condition on the same field; apialize does not rely
on that merge for its own queries. See [Sequelize Scopes](multiTenancy.md#sequelize-scopes).

`modelOptions` are ordinary options: a `modelOptions` set at a more specific
level replaces the less specific one rather than adding to it, as the admin
context below shows. Don't use them for access control such as tenant
isolation; see [Multi-Tenancy](multiTenancy.md).

### Global Model Options

You can also set model options at the global level to apply to all operations:

```javascript
const Product = sequelize.define(
  'Product',
  {/* ... */},
  {
    apialize: {
      default: {
        idMapping: 'sku',
        modelOptions: {
          scopes: ['defaultScope'], // Applied to all operations
        },
      },
      list: {
        admin: {
          modelOptions: {
            scopes: ['withDeleted'], // Overrides global for admin context
          },
        },
      },
    },
  },
);
```

## Configuration Options by Operation

### All Operations

These options can be set in `default` or any operation:

- `idMapping` - Field to use instead of `id` (e.g., `'sku'`, `'uuid'`)
- `middleware` - Array of Express middleware functions
- `pre` - Pre-hook function or array of functions
- `post` - Post-hook function or array of functions
- `modelOptions` - Object with `scopes` and/or `schema`
- `relationIdMapping` - Map external IDs for related models

### List and Search Operations

- `defaultPageSize` - Default number of records per page
- `defaultOrderBy` - Default field to order by
- `defaultOrderDir` - Default order direction (`'ASC'` or `'DESC'`)
- `allowOrderingOn` - Array of fields that can be used for sorting
- `allowFilteringOn` - Array of fields that can be filtered
- `metaShowOrdering` - Include ordering info in response metadata
- `metaShowFilters` - Include filtering info in response metadata

### Single Operation

- `paramName` - URL parameter name (e.g., `'sku'` for `/:sku`)

### Create, Update, Patch Operations

- `validate` - Enable/disable validation
- `allowedFields` - Array of fields that can be set
- `allowedClientKeys` - Key fields (the primary key or `idMapping` field) clients may set on create
- `blockedFields` - Array of fields that cannot be set

## Complete Examples

### Multi-Tenant Application

```javascript
const Order = sequelize.define(
  'Order',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    order_number: { type: DataTypes.STRING(50), unique: true },
    tenant_id: { type: DataTypes.INTEGER },
    status: { type: DataTypes.STRING(20) },
    total: { type: DataTypes.DECIMAL(10, 2) },
    created_at: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
  },
  {
    apialize: {
      default: {
        idMapping: 'order_number',
        // See Multi-Tenancy (multiTenancy.md) for the recommended middleware setup
        pre: async context => {
          // Add tenant filtering to all operations, except for platform admins.
          // Hooks accumulate, so every operation and context below runs this.
          if (!context.req.user.isPlatformAdmin) {
            context.applyWhere({ tenant_id: context.req.user.tenant_id });
          }
        },
      },
      list: {
        default: {
          defaultPageSize: 25,
          defaultOrderBy: 'created_at',
          defaultOrderDir: 'DESC',
          allowFilteringOn: ['status'],
        },
        admin: {
          defaultPageSize: 100,
          allowFilteringOn: ['status', 'tenant_id'], // Admins can filter by tenant
        },
      },
      create: {
        default: {
          allowedFields: ['order_number', 'total'],
          allowedClientKeys: ['order_number'],
          // Runs after the default block's tenant hook
          pre: async context => {
            context.setMultipleValues({
              tenant_id: context.req.user.tenant_id,
              status: 'pending',
            });
          },
        },
      },
    },
  },
);
```

### Public and Admin APIs

```javascript
const Article = sequelize.define(
  'Article',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    slug: { type: DataTypes.STRING(100), unique: true },
    title: { type: DataTypes.STRING(200) },
    status: { type: DataTypes.STRING(20) },
    published_at: { type: DataTypes.DATE },
  },
  {
    apialize: {
      default: {
        idMapping: 'slug',
      },
      list: {
        public: {
          defaultPageSize: 10,
          allowFilteringOn: ['category'],
          modelOptions: {
            scopes: ['published'], // Only show published articles
          },
        },
        admin: {
          defaultPageSize: 50,
          allowFilteringOn: ['status', 'category', 'author_id'],
          modelOptions: {
            scopes: [], // Show all articles
          },
        },
      },
      single: {
        public: {
          paramName: 'slug',
          modelOptions: {
            scopes: ['published'],
          },
        },
        admin: {
          paramName: 'slug',
        },
      },
      create: {
        admin: {
          allowedFields: ['title', 'slug', 'content', 'status'],
          allowedClientKeys: ['slug'],
          post: async context => {
            // Auto-publish if status is 'published'
            if (context.payload.status === 'published') {
              await context.model.update(
                { published_at: new Date() },
                { where: { id: context.payload.id } },
              );
            }
          },
        },
      },
    },
  },
);

// Public API
app.use('/api/articles', list(Article, { apializeContext: 'public' }));
app.use('/api/articles', single(Article, { apializeContext: 'public' }));

// Admin API
app.use('/admin/articles', list(Article, { apializeContext: 'admin' }));
app.use('/admin/articles', single(Article, { apializeContext: 'admin' }));
app.use('/admin/articles', create(Article, { apializeContext: 'admin' }));
```

### Different API Versions

```javascript
const User = sequelize.define(
  'User',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    uuid: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4 },
    username: { type: DataTypes.STRING(50) },
    email: { type: DataTypes.STRING(100) },
  },
  {
    apialize: {
      single: {
        v1: {
          // v1 API uses username
          idMapping: 'username',
          paramName: 'username',
        },
        v2: {
          // v2 API uses UUID
          idMapping: 'uuid',
          paramName: 'uuid',
        },
      },
      list: {
        v1: {
          defaultPageSize: 20,
        },
        v2: {
          defaultPageSize: 50,
          metaShowOrdering: true,
        },
      },
    },
  },
);

// API v1
app.use('/v1/users', list(User, { apializeContext: 'v1' }));
app.use('/v1/users', single(User, { apializeContext: 'v1' }));

// API v2
app.use('/v2/users', list(User, { apializeContext: 'v2' }));
app.use('/v2/users', single(User, { apializeContext: 'v2' }));
```

## Overriding Model Configuration

User-provided options always override model configuration (except `middleware`, `pre` and `post`, which are added to it):

```javascript
const Product = sequelize.define(
  'Product',
  {/* ... */},
  {
    apialize: {
      list: {
        default: {
          defaultPageSize: 50,
          allowFilteringOn: ['status'],
        },
      },
    },
  },
);

// Override the default page size for this specific endpoint
app.use(
  '/products/large',
  list(Product, {
    defaultPageSize: 200, // Overrides model config
  }),
);

// Use model defaults
app.use('/products', list(Product)); // Uses pageSize: 50
```

## Best Practices

1. **Use global defaults for common settings**: Place `idMapping`, common middleware, and shared hooks in `apialize.default`

2. **Create named contexts for different use cases**: Use contexts like `admin`, `public`, `internal` rather than duplicating configuration

3. **Keep operation-specific settings in operation blocks**: Don't put `defaultPageSize` in global defaults—it only applies to list/search

4. **Leverage modelOptions for data scoping**: Use Sequelize scopes to filter data rather than custom where clauses

5. **Document your contexts**: Add comments explaining when each context should be used

6. **Combine with relationIdMapping**: Use model configuration with relation ID mapping for cleaner external APIs

## See Also

- [Hooks](hooks.md) - Detailed information about pre and post hooks
- [Filtering](filtering.md) - How to configure filtering
- [Relation ID Mapping](relationIdMapping.md) - Mapping external IDs for relationships
- [Context Helpers](contextHelpers.md) - Helper functions available in hooks
