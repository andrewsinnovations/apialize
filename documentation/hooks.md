# Hooks

Hooks (also called lifecycle callbacks) allow you to execute custom logic at specific points during an operation's lifecycle. Apialize provides `pre` and `post` hooks that run before and after the main database operation.

## Table of Contents

- [Overview](#overview)
- [Hook Types](#hook-types)
- [Context Object](#context-object)
- [Context Helpers](#context-helpers)
- [Supported Operations](#supported-operations)
- [Basic Usage](#basic-usage)
- [Multiple Hooks](#multiple-hooks)
- [Common Use Cases](#common-use-cases)
- [Transaction Handling](#transaction-handling)
- [Accessing Related Models](#accessing-related-models)
- [Error Handling](#error-handling)
- [Best Practices](#best-practices)

## Overview

Hooks provide a way to:

- Execute custom logic before or after database operations
- Validate or transform data
- Perform side effects (logging, notifications, audit trails)
- Access and modify the response payload
- Work within database transactions (for write operations)
- Access related Sequelize models

## Hook Types

### Pre Hooks

Pre hooks run **before** the main database operation:

```javascript
app.use(
  '/items',
  create(Item, {
    pre: async context => {
      console.log('About to create record');
      // Return data to pass to post hooks
      return { startTime: Date.now() };
    },
  }),
);
```

### Post Hooks

Post hooks run **after** the main database operation:

```javascript
app.use(
  '/items',
  create(Item, {
    post: async context => {
      console.log('Record created:', context.created);
      // Access pre hook result
      const duration = Date.now() - context.lastPreResult.startTime;
      // Modify response payload
      context.payload.duration = duration;
    },
  }),
);
```

## Context Object

The context object provides access to the request, response, models, and operation-specific data. It also includes [context helpers](contextHelpers.md) for common operations.

### Common Properties (All Operations)

| Property                | Type       | Description                                     |
| ----------------------- | ---------- | ----------------------------------------------- |
| `context.model`         | `Model`    | The Sequelize model for the operation           |
| `context.models`        | `Object`   | All Sequelize models keyed by name              |
| `context.req`           | `Request`  | Express request object                          |
| `context.res`           | `Response` | Express response object                         |
| `context.lastPreResult` | `any`      | What the last pre hook returned (in post hooks) |
| `context.allPreResults` | `Array`    | Every pre hook's return value, in run order     |
| `context.payload`       | `Object`   | Response payload (modifiable in post hooks)     |
| `context.idMapping`     | `string`   | The ID mapping field name                       |
| `context.modelOptions`  | `Object`   | The modelOptions passed to the operation        |

### Operation-Specific Properties

#### Create Operation

| Property              | Type            | Description                               |
| --------------------- | --------------- | ----------------------------------------- |
| `context.req.body`    | `Object\|Array` | The request body                          |
| `context.transaction` | `Transaction`   | Sequelize transaction (in pre/post hooks) |
| `context.created`     | `Model\|Array`  | Created record(s) (in post hooks only)    |

#### Update/Patch Operations

| Property                | Type          | Description                |
| ----------------------- | ------------- | -------------------------- |
| `context.req.params.id` | `string`      | The record ID from the URL |
| `context.req.body`      | `Object`      | The request body           |
| `context.transaction`   | `Transaction` | Sequelize transaction      |

#### Destroy Operation

| Property              | Type          | Description                               |
| --------------------- | ------------- | ----------------------------------------- |
| `context.id`          | `string`      | The record ID from the URL                |
| `context.where`       | `Object`      | The WHERE clause for deletion (read-only) |
| `context.transaction` | `Transaction` | Sequelize transaction                     |

`context.where` is read-only all the way down, on every operation: assigning it, setting or deleting a key in it, or changing a nested object or array (such as `context.where[Op.and].push(...)`) throws. The query is built from `req.apialize.options.where`, so the change would otherwise be silently ignored. Reading, spreading or copying it, and passing it to your own Sequelize queries, work as normal. Only delete sets it; on other operations it is `undefined`. To add a tenant or ownership filter, use `context.applyWhere()`; by default its conditions are ANDed in, so nothing applied later can widen them (see [applyWhere](contextHelpers.md#applyWhere)):

```javascript
pre: async context => {
  context.applyWhere({ organization_id: { [Op.in]: context.req.user.orgIds } });
};
```

#### List/Search Operations

| Property               | Type     | Description                                             |
| ---------------------- | -------- | ------------------------------------------------------- |
| `context.payload.data` | `Array`  | Retrieved records (in post hooks only)                  |
| `context.payload.meta` | `Object` | Response metadata including paging info (in post hooks) |

#### Single Operation

| Property                | Type        | Description                             |
| ----------------------- | ----------- | --------------------------------------- |
| `context.req.params.id` | `string`    | The record ID from the URL              |
| `context.record`        | `Model`     | The fetched record (in post hooks only) |
| `context.transaction`   | `undefined` | Read-only operation, no transaction     |

## Context Helpers

The context object includes helper functions for common operations. See [Context Helpers](contextHelpers.md) for complete documentation.

### Query Helpers

| Helper                                | Description                                                                              |
| ------------------------------------- | ---------------------------------------------------------------------------------------- |
| `applyWhere(conditions, options?)`    | Add WHERE conditions, ANDed in by default; `{ mode: 'fallback' }` sets a default instead |
| `applyMultipleWhere(array, options?)` | Apply multiple WHERE conditions at once                                                  |
| `removeWhere(keys)`                   | Remove conditions from WHERE clause                                                      |
| `replaceWhere(newWhere)`              | Replace entire WHERE clause                                                              |
| `applyScope(name, ...args)`           | Apply a Sequelize scope                                                                  |
| `applyScopes(array)`                  | Apply multiple scopes at once                                                            |

### Body Helpers (create/update/patch only)

| Helper                      | Description                            |
| --------------------------- | -------------------------------------- |
| `setValue(key, value)`      | Set a single value in the request body |
| `setMultipleValues(values)` | Set multiple values at once            |
| `removeValue(keys)`         | Remove values from the request body    |
| `replaceBody(newBody)`      | Replace entire request body            |

### Operation Control

| Helper                              | Description                                 |
| ----------------------------------- | ------------------------------------------- |
| `cancelOperation(status, response)` | Cancel operation and return custom response |

**Example:**

```javascript
app.use(
  '/items',
  create(Item, {
    pre: async context => {
      // Apply tenant filter
      context.applyWhere({ tenant_id: context.req.user.tenantId });

      // Auto-populate fields
      context.setValue('created_by', context.req.user.id);

      // Validation
      if (context.req.body.price < 0) {
        context.cancelOperation(400, {
          success: false,
          error: 'Price cannot be negative',
        });
        return;
      }
    },
  }),
);
```

## Supported Operations

Hooks are available in all apialize operations:

| Operation             | Pre Hook | Post Hook | Has Transaction |
| --------------------- | -------- | --------- | --------------- |
| [create](create.md)   | ✓        | ✓         | ✓               |
| [update](update.md)   | ✓        | ✓         | ✓               |
| [patch](patch.md)     | ✓        | ✓         | ✓               |
| [destroy](destroy.md) | ✓        | ✓         | ✓               |
| [list](list.md)       | ✓        | ✓         | ✗               |
| [search](search.md)   | ✓        | ✓         | ✗               |
| [single](single.md)   | ✓        | ✓         | ✗               |

## Basic Usage

### Pre Hook

```javascript
app.use(
  '/items',
  create(Item, {
    pre: async context => {
      console.log('Creating item with body:', context.req.body);
      console.log('Request user:', context.req.user);

      // Return data to pass to post hooks
      return { startTime: Date.now() };
    },
  }),
);
```

### Post Hook

```javascript
app.use(
  '/items',
  create(Item, {
    post: async context => {
      // Access the created record
      console.log('Created:', context.created.id);

      // Access pre hook result
      console.log('Started at:', context.lastPreResult.startTime);

      // Modify the response payload
      context.payload.createdAt = new Date().toISOString();
    },
  }),
);
```

### Both Hooks Together

```javascript
app.use(
  '/items',
  create(Item, {
    pre: async context => {
      return { startTime: Date.now() };
    },
    post: async context => {
      const duration = Date.now() - context.lastPreResult.startTime;
      context.payload.duration = `${duration}ms`;
    },
  }),
);
```

## Multiple Hooks

Both `pre` and `post` accept arrays of functions that execute in order:

```javascript
app.use(
  '/items',
  create(Item, {
    pre: [
      async context => {
        console.log('Pre hook 1');
        return { step: 1 };
      },
      async context => {
        console.log('Pre hook 2');
        // This return value becomes context.lastPreResult
        return { step: 2, finalPre: true };
      },
    ],
    post: [
      async context => {
        console.log('Post hook 1');
        context.payload.hook1 = true;
      },
      async context => {
        console.log('Post hook 2');
        context.payload.hook2 = true;
      },
    ],
  }),
);
```

What the pre hooks return is available to the hooks after them:

- `context.lastPreResult` is what the last pre hook returned, or `undefined` if it returned nothing. Here it is `{ step: 2, finalPre: true }`.
- `context.allPreResults` is every pre hook's return value in the order the hooks ran, one entry per hook, with `undefined` for a hook that returned nothing. Here it is `[{ step: 1 }, { step: 2, finalPre: true }]`. It includes hooks from other configuration levels, so a hook's position can change when hooks are added elsewhere; to read one hook's value, search for it rather than counting positions, for example `context.allPreResults.find(r => r && r.startTime)`.

`context.preResult` is a deprecated name for `context.lastPreResult`; it still works and logs a deprecation warning the first time it is read.

Hooks set at other configuration levels run as well: `pre` and `post` hooks from [`createApialize`](createApialize.md) defaults and [model configuration](modelConfiguration.md) run before the ones passed to the operation. See [Middleware and Hooks Accumulate](#middleware-and-hooks-accumulate).

## Common Use Cases

### 1. Logging and Timing

```javascript
app.use(
  '/items',
  list(Item, {
    pre: async context => {
      return { startTime: Date.now() };
    },
    post: async context => {
      const duration = Date.now() - context.lastPreResult.startTime;
      console.log(`List operation took ${duration}ms`);
    },
  }),
);
```

### 2. Audit Trail

```javascript
app.use(
  '/items',
  create(Item, {
    post: async context => {
      await AuditLog.create(
        {
          action: 'CREATE',
          model: 'Item',
          recordId: context.created.id,
          userId: context.req.user?.id,
          timestamp: new Date(),
        },
        { transaction: context.transaction },
      );
    },
  }),
);
```

### 3. Automatic Field Population

```javascript
app.use(
  '/items',
  create(Item, {
    pre: async context => {
      // Add created_by from authenticated user using setValue helper
      context.setValue('created_by', context.req.user?.id);
    },
  }),
);
```

### 4. Side Effects (Notifications)

```javascript
app.use(
  '/orders',
  create(Order, {
    post: async context => {
      // Send notification after order is created
      await sendOrderConfirmation(context.created);
    },
  }),
);
```

### 5. Cascading Operations

```javascript
app.use(
  '/users',
  create(User, {
    post: async context => {
      // Create default profile for new user
      await context.models.UserProfile.create(
        {
          user_id: context.created.id,
          settings: { theme: 'default' },
        },
        { transaction: context.transaction },
      );
    },
  }),
);
```

### 6. Response Enrichment

```javascript
app.use(
  '/items',
  single(Item, {
    post: async context => {
      // Add computed fields to response
      context.payload.record.isExpensive = context.record.price > 1000;
      context.payload.meta = { fetchedAt: new Date() };
    },
  }),
);
```

### 7. Validation

```javascript
app.use(
  '/items',
  create(Item, {
    pre: async context => {
      if (context.req.body.price < 0) {
        // Use cancelOperation helper to stop execution and return error
        context.cancelOperation(400, {
          success: false,
          error: 'Price cannot be negative',
        });
        return;
      }
    },
  }),
);
```

### 8. Cleanup on Delete

```javascript
app.use(
  '/items',
  destroy(Item, {
    post: async context => {
      // Clean up related files
      await deleteItemFiles(context.id);
      // Log deletion
      console.log(`Deleted item ${context.id}`);
    },
  }),
);
```

## Transaction Handling

Write operations (create, update, patch, destroy) run within a database transaction. Hooks have access to this transaction via `context.transaction`.

### Using the Transaction

```javascript
app.use(
  '/items',
  create(Item, {
    post: async context => {
      // Create related record in same transaction
      await RelatedModel.create(
        {
          item_id: context.created.id,
          type: 'auto-created',
        },
        { transaction: context.transaction },
      );

      // If this fails, the main create also rolls back
    },
  }),
);
```

### Transaction Behavior

- Pre hooks run **after** transaction begins
- Post hooks run **before** transaction commits
- If any hook throws an error, the transaction rolls back
- Middleware runs before the transaction begins, so its work is not rolled back with the operation

## Accessing Related Models

Use `context.models` to access all Sequelize models in hooks:

```javascript
app.use(
  '/users',
  create(User, {
    post: async context => {
      const userId = context.created.id;

      // Access related models
      await context.models.Post.create(
        {
          title: 'Welcome Post',
          user_id: userId,
        },
        { transaction: context.transaction },
      );

      await context.models.UserSettings.create(
        {
          user_id: userId,
          notifications: true,
        },
        { transaction: context.transaction },
      );
    },
  }),
);
```

## Error Handling

### Throwing Errors

Throwing an error in a hook will abort the operation and roll back any transaction:

```javascript
app.use(
  '/items',
  create(Item, {
    pre: async context => {
      const count = await Item.count({
        where: { category: context.req.body.category },
      });
      if (count >= 100) {
        throw new Error('Category limit reached');
      }
    },
  }),
);
```

### Sending Custom Error Responses

Use `cancelOperation` helper to send a custom error response and stop execution:

```javascript
app.use(
  '/items',
  create(Item, {
    pre: async context => {
      if (!isValidCategory(context.req.body.category)) {
        context.cancelOperation(400, {
          success: false,
          error: 'Invalid category',
        });
        return;
      }
    },
  }),
);
```

### Graceful Error Handling

```javascript
app.use(
  '/items',
  create(Item, {
    post: async context => {
      try {
        await sendNotification(context.created);
      } catch (error) {
        // Log error but don't fail the request
        console.error('Notification failed:', error);
        // Optionally add warning to response
        context.payload.warning = 'Notification could not be sent';
      }
    },
  }),
);
```

## Best Practices

### 1. Keep Hooks Focused

Each hook should have a single responsibility:

```javascript
// Good: Separate concerns
app.use(
  '/items',
  create(Item, {
    post: [
      async context => logCreation(context),
      async context => sendNotification(context),
      async context => updateMetrics(context),
    ],
  }),
);

// Avoid: One hook doing too much
app.use(
  '/items',
  create(Item, {
    post: async context => {
      // Too many responsibilities in one hook
    },
  }),
);
```

### 2. Handle Errors Appropriately

Decide whether errors should abort the operation or just be logged:

```javascript
app.use(
  '/items',
  create(Item, {
    post: async context => {
      // Critical: Should abort if fails
      await createRequiredRelation(context);

      // Non-critical: Log and continue
      try {
        await sendOptionalNotification(context);
      } catch (e) {
        console.error('Non-critical error:', e);
      }
    },
  }),
);
```

### 3. Use Transactions for Related Operations

Always use the provided transaction for related database operations:

```javascript
// Good: Uses transaction
await RelatedModel.create(data, { transaction: context.transaction });

// Bad: Creates outside transaction
await RelatedModel.create(data); // Won't roll back if main op fails
```

### 4. Use cancelOperation for Validation Errors

Use the `cancelOperation` helper to send error responses and stop execution:

```javascript
app.use(
  '/items',
  create(Item, {
    pre: async context => {
      if (invalid) {
        context.cancelOperation(400, { error: 'Invalid' });
        return;
      }
      // Continue with operation...
    },
  }),
);
```

### 5. Use Pre Hooks for Validation, Post Hooks for Side Effects

```javascript
app.use(
  '/items',
  create(Item, {
    // Validation in pre hook
    pre: async context => {
      if (!isValid(context.req.body)) {
        context.cancelOperation(400, { error: 'Validation failed' });
        return;
      }
    },
    // Side effects in post hook
    post: async context => {
      await sendNotification(context.created);
      await updateCache(context.created);
    },
  }),
);
```

### 6. Document Your Hooks

Add comments explaining what each hook does:

```javascript
app.use(
  '/orders',
  create(Order, {
    pre: async context => {
      // Validate inventory availability before creating order
      await validateInventory(context.req.body.items);
    },
    post: async context => {
      // Reserve inventory items after order is created
      await reserveInventory(context.created.id, context.req.body.items);
      // Send confirmation email to customer
      await sendOrderConfirmation(context.created);
    },
  }),
);
```

## Hooks vs Middleware

Every operation takes a `middleware` option: an array of ordinary Express middleware `(req, res, next)`. A request runs through these steps in order:

1. apialize sets up `req.apialize` (query filters, body values and the [context helpers](contextHelpers.md))
2. `middleware`
3. `authorize`
4. the transaction begins (write operations)
5. `pre` hooks
6. the database call
7. `post` hooks
8. the transaction commits and the response is sent

| Feature                          | Hooks                          | Middleware                                    |
| -------------------------------- | ------------------------------ | --------------------------------------------- |
| Timing                           | Before/after the database call | Before `authorize`, the transaction and hooks |
| Transaction access               | Yes (write ops)                | No                                            |
| Access to created/updated record | Yes (post hooks)               | No                                            |
| Can modify response payload      | Yes                            | Indirectly                                    |
| Can short-circuit request        | Yes                            | Yes                                           |
| Best for                         | DB-related logic, side effects | Auth, request transformation                  |

### The `middleware` Option vs Mounting With Express

Middleware that only checks the request, such as authentication, works just as well mounted with Express: `app.use('/items', auth, crud(Item))`. Use the `middleware` option when you need any of these:

- **`req.apialize`.** The option runs after apialize sets up `req.apialize`, so it can call `req.apialize.applyWhere()` or change `req.apialize.values`. Middleware mounted with Express runs before `req.apialize` exists.
- **One operation only.** `app.use('/items', auth, ...)` runs for every request under `/items`. The option runs only when its operation's route matches, for example `GET /items` for `list`.
- **Shared configuration.** The option can be set in [model configuration](modelConfiguration.md), a named context or [`createApialize`](createApialize.md) defaults, so every route that uses them gets it.

### Middleware and Hooks Accumulate

Most options set at a more specific level replace the less specific value. `middleware`, `pre` and `post` instead accumulate: every level's middleware and hooks run, least specific first:

1. `createApialize` `default`
2. `createApialize` operation block (for example `list`)
3. Model `apialize.default`
4. Model operation default (`apialize.list.default`)
5. Model named context (`apialize.list.admin`), when `apializeContext` selects it
6. The call site (`list(Item, { middleware: [...] })`)

`crud`'s `middleware`, then its `routes` entry for the operation, run as the call site, and so do `crud`'s `pre` and `post`. On a `single`, member routes run the single's middleware and then their own. [Related routes](singleRelatedModels.md) run the `createApialize` and related model middleware and hooks, then the related entry's `options`, then its `perOperation` block; they do not run the parent single's middleware or hooks, since those scope the parent model's query.

```javascript
const apialize = createApialize({ default: { middleware: [authenticate] } });

const Order = sequelize.define(
  'Order',
  {/* ... */},
  {
    apialize: { default: { middleware: [scopeToTenant] } },
  },
);

// Runs authenticate, scopeToTenant, then logRequest
app.use('/orders', apialize.list(Order, { middleware: [logRequest] }));
```

Hooks accumulate the same way, and run in the same order:

```javascript
const apialize = createApialize({ default: { pre: [startTimer] } });

// Runs startTimer, then audit. audit ran last, so context.lastPreResult is what
// it returned; find startTimer's value in context.allPreResults
app.use(
  '/orders',
  apialize.create(Order, {
    pre: [audit],
    post: context => {
      const { startTime } = context.allPreResults.find(r => r && r.startTime);
      context.payload.duration = Date.now() - startTime;
    },
  }),
);
```

Because nothing is replaced, middleware or a hook set at a less specific level cannot be removed at a more specific one, and `pre: []` does not switch one off. Put middleware and hooks that only some routes need at the level that covers just those routes, or have the hook check the request and return early.

Use **middleware** for:

- Authentication/authorization
- Request validation
- Adding filters/scopes
- Setting default values via `req.apialize`

Use **hooks** for:

- Audit logging
- Related record creation
- Post-operation notifications
- Response enrichment
- Transaction-dependent operations
