# Patch Operation

The `patch` operation provides a PATCH endpoint for partially updating an existing record with validation, field controls, and transaction support.

## Table of Contents

- [Basic Usage](#basic-usage)
- [Default Usage (No Configuration)](#default-usage-no-configuration)
- [Configuration Options](#configuration-options)
- [Request Format](#request-format)
- [Response Format](#response-format)
- [Examples](#examples)
- [Patch vs Update](#patch-vs-update)
- [Error Handling](#error-handling)

## Basic Usage

```javascript
const { patch } = require('apialize');

// Item is a sequelize model
app.use('/items', patch(Item));
```

This creates a `PATCH /items/:id` endpoint.

## Default Usage (No Configuration)

With no configuration, the patch operation provides full functionality out of the box:

### Example Request

```http
PATCH /items/1
Content-Type: application/json

{
  "price": 149.99
}
```

### Example Response

```json
{
  "success": true,
  "id": "1"
}
```

### Default Behavior

| Feature                  | Default Value      |
| ------------------------ | ------------------ |
| Validation               | Enabled            |
| ID mapping               | `id`               |
| Allowed fields           | All fields allowed |
| Blocked fields           | None               |
| Auto relation ID mapping | Enabled            |

## Configuration Options

The `patch` function accepts three parameters:

```javascript
patch(model, options, modelOptions);
```

### Options Parameter

| Option                  | Type                            | Default | Description                                                                          |
| ----------------------- | ------------------------------- | ------- | ------------------------------------------------------------------------------------ |
| `allowedFields`         | `Array<string>` \| `null`       | `null`  | Whitelist of fields that can be updated                                              |
| `blockedFields`         | `Array<string>` \| `null`       | `null`  | Blacklist of fields that cannot be updated                                           |
| `validate`              | `boolean`                       | `true`  | Enable/disable Sequelize model validation                                            |
| `idMapping`             | `string`                        | `'id'`  | Field to use as the resource identifier                                              |
| `relationIdMapping`     | `Array`                         | `null`  | Configure ID mapping for related models                                              |
| `autoRelationIdMapping` | `boolean`                       | `true`  | Automatically map foreign key IDs based on related model idMapping                   |
| `relationNotFound`      | `Object`                        | `null`  | Custom error message per foreign key field when the related record is not found      |
| `middleware`            | `Array<Function>`               | `[]`    | Express middleware functions to run before the operation                             |
| `pre`                   | `Function` \| `Array<Function>` | `null`  | Hook(s) called before record update. See [Hooks](hooks.md)                           |
| `post`                  | `Function` \| `Array<Function>` | `null`  | Hook(s) called after record update                                                   |
| `aliases`               | `Object`                        | `null`  | Map external field names to internal column names. See [Field Aliasing](aliasing.md) |

#### Field Control Options

##### `allowedFields`

- **Type:** `Array<string>` or `null`
- **Default:** `null` (all fields allowed)
- **Description:** Whitelist of fields that can be updated. When set, only these fields are accepted in the request body.

```javascript
app.use(
  '/items',
  patch(Item, {
    allowedFields: ['name', 'description', 'price'],
  }),
);

// Allowed: PATCH /items/1 with { "name": "New Name" }
// Blocked: PATCH /items/1 with { "cost": 50 } (returns 400)
```

##### `blockedFields`

- **Type:** `Array<string>` or `null`
- **Default:** `null`
- **Description:** Blacklist of fields that cannot be updated. Takes precedence over `allowedFields`.

```javascript
app.use(
  '/items',
  patch(Item, {
    blockedFields: ['cost', 'internal_notes', 'created_by'],
  }),
);

// Blocked: PATCH /items/1 with { "cost": 50 }
// Allowed: PATCH /items/1 with { "name": "New Name" }
```

##### Using Both `allowedFields` and `blockedFields`

When both are specified, `blockedFields` takes precedence:

```javascript
app.use(
  '/items',
  patch(Item, {
    allowedFields: ['name', 'description', 'price', 'cost'],
    blockedFields: ['cost'], // cost is blocked even though it's in allowedFields
  }),
);
```

Every name in `allowedFields` and `blockedFields` must be a field of the model: an attribute, its database column or an [alias](aliasing.md). Anything else throws when the route is set up, so a misspelled entry cannot silently block nothing:

```javascript
patch(Item, { blockedFields: ['pasword'] });
// throws: [patch] blockedFields names 'pasword', which is not a field of Item
```

Lists set as [`createApialize`](createApialize.md) defaults are not checked; see [Names Must Be Fields of the Model](filtering.md#names-must-be-fields-of-the-model).

#### Validation Options

##### `validate`

- **Type:** `boolean`
- **Default:** `true`
- **Description:** Enable or disable Sequelize model validation before updating the record, including the [data type checks](dataTypeValidation.md). When patching, only the provided fields are validated. Note: To fully skip validation, you may also need to pass `{ validate: false }` in modelOptions.

```javascript
app.use(
  '/items',
  patch(
    Item,
    {
      validate: false, // Skip apialize validation
    },
    {
      validate: false, // Skip Sequelize validation
    },
  ),
);
```

#### ID Mapping

##### `idMapping`

- **Type:** `string`
- **Default:** `'id'`
- **Description:** Field to use as the resource identifier. Records are looked up by this field from the URL parameter.

```javascript
app.use(
  '/items',
  patch(Item, {
    idMapping: 'external_id',
  }),
);

// PATCH /items/uuid-123 looks up record where external_id = 'uuid-123'
// Response: { "success": true, "id": "uuid-123" }
```

#### Relation ID Mapping

##### `relationIdMapping`

- **Type:** `Object`
- **Default:** `null`
- **Description:** Configure ID mapping for related models when updating foreign keys.

```javascript
app.use(
  '/items',
  patch(Item, {
    relationIdMapping: [{ model: Category, idField: 'external_id' }],
  }),
);

// Request body can use external_id for category:
// { "category_id": "cat-uuid-123" }
// Internally maps to the Category's internal id
```

##### `autoRelationIdMapping`

- **Type:** `boolean`
- **Default:** `true`
- **Description:** Automatically map foreign key IDs based on related model's `idMapping` configuration.

##### `relationNotFound`

- **Type:** `Object`
- **Default:** `null`
- **Description:** Error message returned (400) when a foreign key value does not resolve to a related record, keyed by field name (database column or external alias). Each entry is a string or a function `(value, field, req, context) => string` (may be async). Fields without an entry, or a function that returns no string, keep the default `Related record not found for ...` message.

```javascript
app.use(
  '/projects',
  patch(Project, {
    relationNotFound: {
      project_type_id: 'Invalid project type supplied.',
      owner_id: value => `No user found with id '${value}'.`,
    },
  }),
);
```

#### Middleware

##### `middleware`

- **Type:** `Array<Function>`
- **Default:** `[]`
- **Description:** Express middleware run only for this patch route, after `req.apialize` is set up and before `authorize` and the `pre` hooks. Middleware can modify `req.apialize.values` to override field values or apply additional filters. See [Hooks vs Middleware](hooks.md#hooks-vs-middleware) for when it runs.

```javascript
const enforceOwnership = (req, res, next) => {
  // Only allow users to update their own records
  req.apialize.applyWhere({ user_id: req.user.id });
  next();
};

app.use(
  '/items',
  patch(Item, {
    middleware: [enforceOwnership],
  }),
);
```

##### Modifying Values in Middleware

```javascript
const setUpdatedBy = (req, res, next) => {
  req.apialize.values = {
    ...(req.apialize.values || {}),
    updated_by: req.user.id,
  };
  next();
};

app.use(
  '/items',
  patch(Item, {
    middleware: [setUpdatedBy],
  }),
);
```

#### Hooks

##### `pre`

- **Type:** `Function` or `Array<Function>`
- **Default:** `null`
- **Description:** Hook(s) called before record update. Runs within the database transaction. Can return data to pass to post hooks. See [Hooks](hooks.md) for comprehensive documentation.

```javascript
app.use(
  '/items',
  patch(Item, {
    pre: async context => {
      console.log('About to update record');
      console.log('Transaction:', context.transaction);
      return { startTime: Date.now() };
    },
  }),
);
```

##### `post`

- **Type:** `Function` or `Array<Function>`
- **Default:** `null`
- **Description:** Hook(s) called after record update. Can access the pre hook result and modify the response payload.

```javascript
app.use(
  '/items',
  patch(Item, {
    post: async context => {
      console.log('Pre hook result:', context.lastPreResult);
      // Modify the response payload
      context.payload.updated = true;
    },
  }),
);
```

##### Multiple Hooks

Both `pre` and `post` can accept arrays of functions that execute in order:

```javascript
app.use(
  '/items',
  patch(Item, {
    pre: [
      async ctx => {
        console.log('pre 1');
        return { step: 1 };
      },
      async ctx => {
        console.log('pre 2');
        return { step: 2 };
      },
    ],
    post: [
      async ctx => {
        ctx.payload.hook1 = true;
      },
      async ctx => {
        ctx.payload.hook2 = true;
      },
    ],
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
  patch(Item, {
    aliases: {
      title: 'name',
      type: 'category',
    },
  }),
);

// Client sends: { "title": "New Title" }
// Internally mapped to: { "name": "New Title" }
```

### Model Options Parameter

Standard Sequelize options that are merged into the update query:

```javascript
app.use(
  '/items',
  patch(
    Item,
    {},
    {
      returning: true, // Return updated attributes
      transaction: externalTransaction, // Use external transaction
    },
  ),
);
```

## Request Format

The request body should contain only the fields to update:

```http
PATCH /items/1
Content-Type: application/json

{
  "price": 149.99
}
```

### Partial Updates

Only the fields provided in the request body are updated. Other fields remain unchanged:

```http
PATCH /items/1
Content-Type: application/json

{
  "name": "New Name",
  "status": "inactive"
}
```

### Empty Body

An empty body is allowed and simply verifies the record exists:

```http
PATCH /items/1
Content-Type: application/json

{}
```

Response: `{ "success": true, "id": "1" }` if record exists, or `404 Not Found` otherwise.

### Query Parameters Are Ignored

PATCH takes its input from the body only. Query parameters are never read as conditions: `PATCH /items/1?status=draft` updates item 1 whatever its status, and an unknown or misspelled parameter is not an error. To restrict which records can be changed, use [`applyWhere`](contextHelpers.md#applyWhere) or `modelOptions.where`.

### Updates Stay in Scope

The record must match the request's WHERE clause, built from `applyWhere` and `modelOptions.where`, after the write as well as before: it is checked again once the record is saved. If the new values would move the record out of it, for example a body setting `organization_id` to another tenant, the response is `404` and the change is rolled back.

## Response Format

### Successful Update

```json
{
  "success": true,
  "id": "1"
}
```

### With Custom ID Mapping

When using `idMapping: 'external_id'`:

```json
{
  "success": true,
  "id": "uuid-abc-123"
}
```

### With Post Hook Modifications

```json
{
  "success": true,
  "id": "1",
  "updated": true
}
```

## Examples

### Basic Patch

```javascript
const { patch } = require('apialize');

app.use('/items', patch(Item));

// PATCH /items/1
// Body: { "price": 79.99 }
// Response: { "success": true, "id": "1" }
```

### Restricted Fields

```javascript
app.use(
  '/items',
  patch(Item, {
    allowedFields: ['name', 'description', 'price'],
    blockedFields: ['cost', 'internal_notes'],
  }),
);
```

### With Ownership Scoping

```javascript
const enforceOwnership = (req, res, next) => {
  req.apialize.applyWhere({ user_id: req.user.id });
  next();
};

app.use(
  '/items',
  patch(Item, {
    middleware: [enforceOwnership],
  }),
);

// If user 1 tries to patch item belonging to user 2: 404 Not Found
```

### Custom ID Mapping

```javascript
app.use(
  '/items',
  patch(Item, {
    idMapping: 'external_id',
  }),
);

// PATCH /items/uuid-123
// Body: { "name": "Updated Name" }
// Response: { "success": true, "id": "uuid-123" }
```

### With Hooks

```javascript
app.use(
  '/items',
  patch(Item, {
    pre: async context => {
      console.log('Starting patch');
      return { startTime: Date.now() };
    },
    post: async context => {
      const duration = Date.now() - context.lastPreResult.startTime;
      context.payload.duration = duration;
    },
  }),
);
```

### Middleware Value Override

```javascript
const lockDescription = (req, res, next) => {
  req.apialize.values = {
    ...(req.apialize.values || {}),
    description: 'locked', // Always set description to 'locked'
  };
  next();
};

app.use(
  '/items',
  patch(Item, {
    middleware: [lockDescription],
  }),
);
```

### With Field Aliases

```javascript
app.use(
  '/items',
  patch(Item, {
    aliases: {
      title: 'name',
      type: 'category',
    },
  }),
);

// PATCH /items/1
// Body: { "title": "New Title", "type": "electronics" }
// Updates name and category fields in the database
```

## Patch vs Update

| Feature               | Patch (PATCH)                  | Update (PUT)                  |
| --------------------- | ------------------------------ | ----------------------------- |
| **HTTP Method**       | PATCH                          | PUT                           |
| **Update Style**      | Partial - only provided fields | Full - replaces entire record |
| **Unprovided Fields** | Remain unchanged               | May be set to null/default    |
| **Validation**        | Only validates provided fields | Validates all required fields |
| **Use Case**          | Updating specific fields       | Replacing complete record     |

### Example Comparison

Given an existing record:

```json
{ "id": 1, "name": "Widget", "price": 100, "status": "active" }
```

**PATCH /items/1** with `{ "price": 150 }`:

```json
{ "id": 1, "name": "Widget", "price": 150, "status": "active" }
```

Only `price` changes.

**PUT /items/1** with `{ "price": 150 }`:

```json
{ "id": 1, "name": null, "price": 150, "status": null }
```

Fields not provided may be nullified.

## Error Handling

### 404 Not Found

Returned when the record doesn't exist:

```json
{
  "success": false,
  "error": "Record not found"
}
```

### 400 Bad Request

Returned for validation errors or blocked fields:

```json
{
  "success": false,
  "error": "Field 'cost' is not allowed"
}
```

### Validation Errors

```json
{
  "success": false,
  "error": "Validation error: price must be a positive number"
}
```

### Transaction Support

All patch operations run within a transaction. If validation or hooks fail, the transaction is rolled back automatically:

```javascript
app.use(
  '/items',
  patch(Item, {
    pre: async context => {
      // If this throws, the transaction is rolled back
      if (context.values.price < 0) {
        throw new Error('Price cannot be negative');
      }
    },
  }),
);
```

## See Also

- [update](update.md) - Full record replacement
- [create](create.md) - Create new records
