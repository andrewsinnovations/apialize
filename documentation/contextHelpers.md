# Context Helpers

Context helpers are utility functions available in pre and post [hooks](hooks.md) that simplify common operations like filtering, scoping, and modifying request data. These helpers are attached directly to the context object passed to hook functions.

## Quick Reference

| Helper                                            | Description                                                |
| ------------------------------------------------- | ---------------------------------------------------------- |
| [`applyWhere`](#applyWhere)                       | Add WHERE conditions to the query (merges with existing)   |
| [`applyMultipleWhere`](#applyMultipleWhere)       | Apply multiple WHERE conditions from an array              |
| [`applyWhereIfNotExists`](#applyWhereIfNotExists) | Add WHERE conditions only if the key doesn't already exist |
| [`removeWhere`](#removeWhere)                     | Remove specific keys from the WHERE clause                 |
| [`replaceWhere`](#replaceWhere)                   | Completely replace the WHERE clause                        |
| [`applyInclude`](#applyInclude)                   | Append an include (or includes) to the query               |
| [`applyOptions`](#applyOptions)                   | Apply arbitrary Sequelize options to the query             |
| [`applyScope`](#applyScope)                       | Apply a single Sequelize scope to the query                |
| [`applyScopes`](#applyScopes)                     | Apply multiple Sequelize scopes at once                    |
| [`setValue`](#setValue)                           | Set a single value in the request body                     |
| [`setMultipleValues`](#setMultipleValues)         | Set multiple values in the request body                    |
| [`removeValue`](#removeValue)                     | Remove fields from the request body                        |
| [`replaceBody`](#replaceBody)                     | Completely replace the request body                        |
| [`cancelOperation`](#cancelOperation)             | Cancel the operation and return a custom response          |
| [`models`](#models)                               | Access all Sequelize models in the connection              |

## Overview

All helpers use camelCase naming and are available on the `context` object:

```javascript
app.use(
  '/items',
  list(Item, {
    pre: async context => {
      // Helpers available directly on context
      context.applyWhere({ tenant_id: 1 });
      context.applyScope('activeOnly');
    },
  }),
);
```

## Query Helpers

These helpers modify the Sequelize query options, affecting which records are retrieved or modified.

### applyWhere

Adds WHERE conditions to the query. Multiple calls merge conditions; duplicate keys are overwritten.

**Signature:** `context.applyWhere(whereConditions)`

**Parameters:**

- `whereConditions` (Object) - Sequelize WHERE clause conditions

**Returns:** The current WHERE clause object

**Example:**

```javascript
app.use(
  '/items',
  list(Item, {
    pre: async context => {
      // Simple equality
      context.applyWhere({ status: 'active' });

      // Multiple conditions
      context.applyWhere({ tenant_id: 1, category: 'electronics' });

      // Sequelize operators
      const { Op } = require('sequelize');
      context.applyWhere({ price: { [Op.gte]: 100 } });
    },
  }),
);
```

**Merging Behavior:**

```javascript
pre: async context => {
  context.applyWhere({ tenant_id: 1 });
  context.applyWhere({ status: 'active' });
  // Result: WHERE tenant_id = 1 AND status = 'active'

  context.applyWhere({ status: 'inactive' });
  // Result: WHERE tenant_id = 1 AND status = 'inactive' (status overwritten)
};
```

---

### applyMultipleWhere

Applies multiple WHERE conditions from an array in a single call.

**Signature:** `context.applyMultipleWhere(conditionsArray)`

**Parameters:**

- `conditionsArray` (Array) - Array of WHERE condition objects

**Returns:** The current WHERE clause object

**Example:**

```javascript
app.use(
  '/items',
  list(Item, {
    pre: async context => {
      const { Op } = require('sequelize');

      context.applyMultipleWhere([
        { tenant_id: 1 },
        { status: 'active' },
        { price: { [Op.gte]: 50 } },
      ]);
      // Result: WHERE tenant_id = 1 AND status = 'active' AND price >= 50
    },
  }),
);
```

---

### applyWhereIfNotExists

Adds WHERE conditions only if they don't already exist. Useful for setting default filters that can be overridden.

**Signature:** `context.applyWhereIfNotExists(whereConditions)`

**Parameters:**

- `whereConditions` (Object) - Sequelize WHERE clause conditions

**Returns:** The current WHERE clause object

**Example:**

```javascript
app.use(
  '/items',
  list(Item, {
    pre: async context => {
      // This will be applied
      context.applyWhere({ tenant_id: 1 });

      // This will NOT be applied (tenant_id already exists)
      context.applyWhereIfNotExists({ tenant_id: 2 });

      // This WILL be applied (status doesn't exist)
      context.applyWhereIfNotExists({ status: 'active' });

      // Result: WHERE tenant_id = 1 AND status = 'active'
    },
  }),
);
```

**Use Case - Default Filters:**

```javascript
// Middleware sets a default that hooks can override
const defaultStatusMiddleware = (req, res, next) => {
  req.apialize.applyWhereIfNotExists({ status: 'active' });
  next();
};

app.use(
  '/items',
  list(Item, {
    middleware: [defaultStatusMiddleware],
    pre: async context => {
      // Can override the default if needed
      context.applyWhere({ status: 'pending' });
    },
  }),
);
```

---

### removeWhere

Removes one or more conditions from the WHERE clause.

**Signature:** `context.removeWhere(keys)`

**Parameters:**

- `keys` (string | string[]) - Key(s) to remove from WHERE clause

**Returns:** The current WHERE clause object

**Example:**

```javascript
app.use(
  '/items',
  list(Item, {
    pre: async context => {
      context.applyWhere({
        tenant_id: 1,
        status: 'active',
        category: 'electronics',
      });

      // Remove single key
      context.removeWhere('category');
      // Result: WHERE tenant_id = 1 AND status = 'active'

      // Remove multiple keys
      context.removeWhere(['tenant_id', 'status']);
      // Result: WHERE (empty)
    },
  }),
);
```

---

### replaceWhere

Completely replaces the WHERE clause with new conditions.

**Signature:** `context.replaceWhere(newWhere)`

**Parameters:**

- `newWhere` (Object | null) - New WHERE clause (null or empty object clears all conditions)

**Returns:** The new WHERE clause object

**Example:**

```javascript
app.use(
  '/items',
  list(Item, {
    pre: async context => {
      context.applyWhere({ tenant_id: 1, status: 'active' });

      // Completely replace the WHERE clause
      context.replaceWhere({ category: 'books' });
      // Result: WHERE category = 'books' (previous conditions removed)

      // Clear all WHERE conditions
      context.replaceWhere({});
      // Result: no WHERE clause
    },
  }),
);
```

---

### applyInclude

Appends an include (or array of includes) to the query, merging with any includes already present instead of replacing them.

**Signature:** `context.applyInclude(include)`

**Parameters:**

- `include` (Object | Array) - A Sequelize include definition, or an array of them

**Returns:** The current include array

**Example:**

```javascript
app.use(
  '/songs',
  list(Song, {
    pre: async context => {
      // Append a single include
      context.applyInclude({ model: Artist, as: 'artist' });

      // Append more later — existing includes are preserved
      context.applyInclude({ model: Album, as: 'album' });

      // Or apply several at once
      context.applyInclude([
        { model: Artist, as: 'artist' },
        { model: Album, as: 'album' },
      ]);
    },
  }),
);
```

---

### applyOptions

Applies arbitrary Sequelize query options in a single call. `where` and `include` are **merged** with any existing values; every other key (`attributes`, etc.) **overwrites** the existing value. Use this to replace verbose `context.apialize.options.*` assignments.

**Signature:** `context.applyOptions(options)`

**Parameters:**

- `options` (Object) - Any Sequelize options to apply

**Returns:** The current options object

**Example:**

```javascript
app.use(
  '/items',
  list(Item, {
    pre: async context => {
      // Instead of:
      //   context.apialize.options.where.tenant_id = 1;
      //   context.apialize.options.include = [...];
      //   context.apialize.options.attributes = ['id', 'name'];
      context.applyOptions({
        where: { tenant_id: 1 }, // merged with existing where
        include: [{ model: Category, as: 'category' }], // merged with existing includes
        attributes: ['id', 'name', 'tenant_id'], // overwrites
      });
    },
  }),
);
```

> **Ordering and paging:** For `list` and `search`, the pre hook is the most
> specific layer in the precedence chain
> (`operation defaults → model config → endpoint config → user input → pre hook`).
> An `order`, `limit`, or `offset` set via `applyOptions` therefore **overrides**
> the user's `orderBy`/paging query params and the configured defaults. If the pre
> hook leaves them unset, the request's query params (then the configured defaults)
> apply as usual.

---

## Scope Helpers

These helpers apply Sequelize model scopes to the query.

### applyScope

Applies a single Sequelize scope to the query.

**Signature:** `context.applyScope(scopeName, ...args)`

**Parameters:**

- `scopeName` (string | function) - Name of the scope or scope function
- `...args` (any) - Arguments to pass to parameterized scopes

**Returns:** The scoped model

**Example:**

```javascript
// Define scopes on your model
Item.addScope('byTenant', tenantId => ({
  where: { tenant_id: tenantId },
}));

Item.addScope('activeOnly', {
  where: { status: 'active' },
});

Item.addScope('expensive', {
  where: { price: { [Op.gte]: 1000 } },
});

// Use scopes in hooks
app.use(
  '/items',
  list(Item, {
    pre: async context => {
      // Simple scope (no arguments)
      context.applyScope('activeOnly');

      // Parameterized scope
      context.applyScope('byTenant', context.req.user.tenantId);
    },
  }),
);
```

---

### applyScopes

Applies multiple scopes at once.

**Signature:** `context.applyScopes(scopes)`

**Parameters:**

- `scopes` (Array) - Array of scope configurations. Each can be:
  - A string (scope name)
  - A function (scope function)
  - An object with `name` and optional `args` array

**Returns:** void

**Example:**

```javascript
app.use(
  '/items',
  list(Item, {
    pre: async context => {
      context.applyScopes([
        // String scope
        'activeOnly',

        // Parameterized scope with object syntax
        { name: 'byTenant', args: [context.req.user.tenantId] },

        // Another string scope
        'expensive',
      ]);
    },
  }),
);
```

---

## Body Helpers

These helpers modify the request body for create, update, and patch operations.

### setValue

Sets a single value in the request body.

**Signature:** `context.setValue(key, value)`

**Parameters:**

- `key` (string) - The field name to set
- `value` (any) - The value to set

**Returns:** The current body values object

**Example:**

```javascript
app.use(
  '/items',
  create(Item, {
    pre: async context => {
      // Auto-populate fields
      context.setValue('created_by', context.req.user.id);
      context.setValue('status', 'pending');
      context.setValue('tenant_id', context.req.user.tenantId);
    },
  }),
);
```

**Overriding User Input:**

```javascript
app.use(
  '/items',
  create(Item, {
    pre: async context => {
      // Force specific values regardless of what user sent
      context.setValue('status', 'pending'); // Always starts as pending
      context.setValue('approved', false); // Cannot create as approved
    },
  }),
);
```

---

### setMultipleValues

Sets multiple values at once using either an object or array of key-value pairs.

**Signature:** `context.setMultipleValues(values)`

**Parameters:**

- `values` (Object | Array) - Either:
  - An object with key-value pairs: `{ key1: value1, key2: value2 }`
  - An array of `[key, value]` tuples: `[['key1', value1], ['key2', value2]]`

**Returns:** The current body values object

**Example with Object:**

```javascript
app.use(
  '/items',
  create(Item, {
    pre: async context => {
      context.setMultipleValues({
        tenant_id: context.req.user.tenantId,
        created_by: context.req.user.id,
        status: 'active',
        priority: 1,
      });
    },
  }),
);
```

**Example with Array:**

```javascript
app.use(
  '/items',
  create(Item, {
    pre: async context => {
      const defaults = [
        ['tenant_id', context.req.user.tenantId],
        ['created_by', context.req.user.id],
        ['status', 'active'],
      ];
      context.setMultipleValues(defaults);
    },
  }),
);
```

---

### removeValue

Removes one or more values from the request body.

**Signature:** `context.removeValue(keys)`

**Parameters:**

- `keys` (string | string[]) - Key(s) to remove from the body

**Returns:** The current body values object

**Example:**

```javascript
app.use(
  '/items',
  create(Item, {
    pre: async context => {
      // Remove sensitive fields that shouldn't be set by users
      context.removeValue('admin_only_field');

      // Remove multiple fields
      context.removeValue(['internal_id', 'system_status', 'created_at']);
    },
  }),
);
```

**Use Case - Sanitizing Input:**

```javascript
app.use(
  '/users',
  create(User, {
    pre: async context => {
      // Prevent users from setting privileged fields
      context.removeValue(['role', 'permissions', 'is_admin']);
    },
  }),
);
```

---

### replaceBody

Completely replaces the request body with new values.

**Signature:** `context.replaceBody(newBody)`

**Parameters:**

- `newBody` (Object | null) - The new body values (null or undefined creates empty object)

**Returns:** The new body values object

**Example:**

```javascript
app.use(
  '/items',
  create(Item, {
    pre: async context => {
      // Ignore user input entirely and construct body from scratch
      context.replaceBody({
        name: context.req.body.name, // Only keep name from user
        tenant_id: context.req.user.tenantId,
        created_by: context.req.user.id,
        status: 'pending',
      });
    },
  }),
);
```

**Use Case - Whitelist Approach:**

```javascript
app.use(
  '/items',
  create(Item, {
    pre: async context => {
      const userInput = context.req.body;

      // Only allow specific fields
      context.replaceBody({
        name: userInput.name,
        description: userInput.description,
        price: userInput.price,
      });

      // Then add system fields
      context.setValue('tenant_id', context.req.user.tenantId);
    },
  }),
);
```

---

## Operation Control

### cancelOperation

Cancels the current operation and returns a custom response. This stops all further processing and rolls back any active transaction.

**Signature:** `context.cancelOperation(statusCode, response)`

**Parameters:**

- `statusCode` (number) - HTTP status code (default: 400)
- `response` (Object) - Response body to send

**Returns:** The response object

**Example:**

```javascript
app.use(
  '/items',
  create(Item, {
    pre: async context => {
      // Validate input
      if (context.req.body.price < 0) {
        context.cancelOperation(400, {
          success: false,
          error: 'Price cannot be negative',
        });
        return;
      }

      // Check business rules
      const count = await Item.count({
        where: { category: context.req.body.category },
      });
      if (count >= 100) {
        context.cancelOperation(422, {
          success: false,
          error: 'Category limit reached',
        });
        return;
      }
    },
  }),
);
```

**Transaction Rollback:**

```javascript
app.use(
  '/orders',
  create(Order, {
    post: async context => {
      // Even in post hooks, cancelOperation rolls back the transaction
      try {
        await processPayment(context.created);
      } catch (error) {
        context.cancelOperation(402, {
          success: false,
          error: 'Payment failed',
          details: error.message,
        });
        return; // Order will be rolled back
      }
    },
  }),
);
```

---

## Additional Properties

### models

Provides access to all Sequelize models registered with the sequelize instance.

**Type:** Object (keyed by model name)

**Example:**

```javascript
app.use(
  '/users',
  create(User, {
    post: async context => {
      // Access other models via context.models
      await context.models.UserProfile.create(
        {
          user_id: context.created.id,
          theme: 'default',
        },
        { transaction: context.transaction },
      );

      await context.models.AuditLog.create(
        {
          action: 'user_created',
          record_id: context.created.id,
        },
        { transaction: context.transaction },
      );
    },
  }),
);
```

---

## Helper Availability by Operation

| Helper                  | create | update | patch | destroy | list | search | single |
| ----------------------- | ------ | ------ | ----- | ------- | ---- | ------ | ------ |
| `applyWhere`            | ✓      | ✓      | ✓     | ✓       | ✓    | ✓      | ✓      |
| `applyMultipleWhere`    | ✓      | ✓      | ✓     | ✓       | ✓    | ✓      | ✓      |
| `applyWhereIfNotExists` | ✓      | ✓      | ✓     | ✓       | ✓    | ✓      | ✓      |
| `removeWhere`           | ✓      | ✓      | ✓     | ✓       | ✓    | ✓      | ✓      |
| `replaceWhere`          | ✓      | ✓      | ✓     | ✓       | ✓    | ✓      | ✓      |
| `applyInclude`          | ✓      | ✓      | ✓     | ✓       | ✓    | ✓      | ✓      |
| `applyOptions`          | ✓      | ✓      | ✓     | ✓       | ✓    | ✓      | ✓      |
| `applyScope`            | ✓      | ✓      | ✓     | ✓       | ✓    | ✓      | ✓      |
| `applyScopes`           | ✓      | ✓      | ✓     | ✓       | ✓    | ✓      | ✓      |
| `setValue`              | ✓      | ✓      | ✓     | -       | -    | -      | -      |
| `setMultipleValues`     | ✓      | ✓      | ✓     | -       | -    | -      | -      |
| `removeValue`           | ✓      | ✓      | ✓     | -       | -    | -      | -      |
| `replaceBody`           | ✓      | ✓      | ✓     | -       | -    | -      | -      |
| `cancelOperation`       | ✓      | ✓      | ✓     | ✓       | ✓    | ✓      | ✓      |
| `models`                | ✓      | ✓      | ✓     | ✓       | ✓    | ✓      | ✓      |

---

## Common Patterns

### Multi-Tenant Filtering

```javascript
app.use(
  '/items',
  list(Item, {
    pre: async context => {
      // Enforce tenant isolation
      context.applyWhere({ tenant_id: context.req.user.tenantId });
    },
  }),
);
```

### Audit Trail

```javascript
app.use(
  '/items',
  create(Item, {
    pre: async context => {
      context.setMultipleValues({
        created_by: context.req.user.id,
        created_at: new Date(),
      });
    },
  }),
);

app.use(
  '/items',
  patch(Item, {
    pre: async context => {
      context.setMultipleValues({
        updated_by: context.req.user.id,
        updated_at: new Date(),
      });
    },
  }),
);
```

### Soft Delete Filtering

```javascript
app.use(
  '/items',
  list(Item, {
    pre: async context => {
      // Default to showing only non-deleted items
      context.applyWhereIfNotExists({ deleted_at: null });
    },
  }),
);
```

### Input Sanitization

```javascript
app.use(
  '/items',
  create(Item, {
    pre: async context => {
      // Remove fields users shouldn't set
      context.removeValue(['id', 'created_at', 'internal_status']);

      // Force certain values
      context.setValue('status', 'pending');
    },
  }),
);
```

### Conditional Logic Based on User Role

```javascript
app.use(
  '/items',
  list(Item, {
    pre: async context => {
      if (context.req.user.role === 'admin') {
        // Admins see everything
        return;
      }

      // Regular users only see their own items
      context.applyWhere({ owner_id: context.req.user.id });
    },
  }),
);
```

---

## See Also

- [Hooks](hooks.md) - Pre and post hook documentation
- [List Operation](list.md) - List operation options
- [Create Operation](create.md) - Create operation options
