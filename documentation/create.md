# Create Operation

The `create` operation provides a POST endpoint for creating new records with validation, field controls, and bulk insert support.

## Table of Contents

- [Basic Usage](#basic-usage)
- [Default Usage (No Configuration)](#default-usage-no-configuration)
- [Configuration Options](#configuration-options)
- [Request Format](#request-format)
- [Response Format](#response-format)
- [Bulk Create](#bulk-create)
- [Examples](#examples)
- [Error Handling](#error-handling)

## Basic Usage

```javascript
const { create } = require('apialize');

// Item is a sequelize model
app.use('/items', create(Item));
```

This creates a `POST /items` endpoint.

## Default Usage (No Configuration)

With no configuration, the create operation provides full functionality out of the box:

### Example Request

```http
POST /items
Content-Type: application/json

{
  "name": "Laptop",
  "category": "electronics",
  "price": 999.99
}
```

### Example Response

```json
{
  "success": true,
  "id": 1
}
```

### Default Behavior

| Feature        | Default Value      |
| -------------- | ------------------ |
| Validation     | Enabled            |
| Bulk create    | Disabled           |
| ID mapping     | `id`               |
| Allowed fields | All fields allowed |
| Blocked fields | None               |

## Configuration Options

The `create` function accepts three parameters:

```javascript
create(model, options, modelOptions);
```

### Options Parameter

| Option                  | Type                            | Default | Description                                                                          |
| ----------------------- | ------------------------------- | ------- | ------------------------------------------------------------------------------------ |
| `allowedFields`         | `Array<string>` \| `null`       | `null`  | Whitelist of fields that can be set during create                                    |
| `blockedFields`         | `Array<string>` \| `null`       | `null`  | Blacklist of fields that cannot be set during create                                 |
| `allowedClientKeys`     | `Array<string>`                 | `[]`    | Key fields (primary key, `idMapping` field) clients may set. Others are refused      |
| `validate`              | `boolean`                       | `true`  | Enable/disable Sequelize model validation                                            |
| `allowBulkCreate`       | `boolean`                       | `false` | Enable/disable bulk insert with array body                                           |
| `maxBulkCreate`         | `number`                        | `1000`  | Maximum records in one bulk create. `0` means no limit                               |
| `idMapping`             | `string`                        | `'id'`  | Field to use as the resource identifier in response                                  |
| `relationIdMapping`     | `Array`                         | `null`  | Configure ID mapping for related models                                              |
| `autoRelationIdMapping` | `boolean`                       | `true`  | Automatically map foreign key IDs based on related model idMapping                   |
| `relationNotFound`      | `Object`                        | `null`  | Custom error message per foreign key field when the related record is not found      |
| `middleware`            | `Array<Function>`               | `[]`    | Express middleware functions to run before the operation                             |
| `pre`                   | `Function` \| `Array<Function>` | `null`  | Hook(s) called before record creation. See [Hooks](hooks.md)                         |
| `post`                  | `Function` \| `Array<Function>` | `null`  | Hook(s) called after record creation                                                 |
| `aliases`               | `Object`                        | `null`  | Map external field names to internal column names. See [Field Aliasing](aliasing.md) |

#### Field Control Options

##### `allowedFields`

- **Type:** `Array<string>` or `null`
- **Default:** `null` (all fields allowed)
- **Description:** Whitelist of fields that can be set during create. When set, only these fields are accepted in the request body.

```javascript
app.use(
  '/items',
  create(Item, {
    allowedFields: ['name', 'description', 'price'],
  }),
);

// Allowed: POST /items with { "name": "Product", "price": 99.99 }
// Blocked: POST /items with { "name": "Product", "cost": 50 } (returns 400)
```

##### `blockedFields`

- **Type:** `Array<string>` or `null`
- **Default:** `null`
- **Description:** Blacklist of fields that cannot be set during create. Takes precedence over `allowedFields`.

```javascript
app.use(
  '/items',
  create(Item, {
    blockedFields: ['cost', 'internal_notes', 'created_by'],
  }),
);

// Blocked: POST /items with { "name": "Product", "cost": 50 }
// Allowed: POST /items with { "name": "Product", "price": 99.99 }
```

##### Using Both `allowedFields` and `blockedFields`

When both are specified, `blockedFields` takes precedence:

```javascript
app.use(
  '/items',
  create(Item, {
    allowedFields: ['name', 'description', 'price', 'cost'],
    blockedFields: ['cost'], // cost is blocked even though it's in allowedFields
  }),
);
```

Every name in `allowedFields` and `blockedFields` must be a field of the model: an attribute, its database column or an [alias](aliasing.md). Anything else throws when the route is set up, so a misspelled entry cannot silently block nothing:

```javascript
create(Item, { blockedFields: ['pasword'] });
// throws: [create] blockedFields names 'pasword', which is not a field of Item
```

Lists set as [`createApialize`](createApialize.md) defaults are not checked; see [Names Must Be Fields of the Model](filtering.md#names-must-be-fields-of-the-model).

##### `allowedClientKeys`

- **Type:** `Array<string>`
- **Default:** `[]` (clients cannot set key fields)
- **Description:** Key fields clients may set when creating a record. The key fields are the primary key and the `idMapping` field. A request that sets any other key field is a `400` with the code `FIELD_NOT_ALLOWED`, and nothing is created. This applies even when `allowedFields` is not set, so a client cannot choose a record's id or take over an existing record's external id.

```javascript
app.use(
  '/items',
  create(Item, {
    idMapping: 'external_id',
    allowedClientKeys: ['external_id'],
  }),
);

// Allowed: POST /items with { "external_id": "item-1", "name": "Product" }
// Blocked: POST /items with { "id": 999, "name": "Product" } (returns 400)
```

A key field can be named by its attribute, its database column or an alias. Each name must be a key field of the model; anything else throws when the route is set up. Naming a key field in `allowedFields` is not enough on its own, so that throws too unless `allowedClientKeys` also names it:

```javascript
create(Item, { idMapping: 'external_id', allowedFields: ['external_id', 'name'] });
// throws: [create] allowedFields names the key field 'external_id', which clients
//         cannot set on create unless allowedClientKeys names it
```

Hooks can still set key fields, for example with `context.setValue('external_id', uuid())`.

#### Validation Options

##### `validate`

- **Type:** `boolean`
- **Default:** `true`
- **Description:** Enable or disable Sequelize model validation before creating the record, including the [data type checks](dataTypeValidation.md).

```javascript
app.use(
  '/items',
  create(Item, {
    validate: false, // Skip model validation
  }),
);
```

#### Bulk Create Options

##### `allowBulkCreate`

- **Type:** `boolean`
- **Default:** `false`
- **Description:** When `true`, allows creating multiple records by sending an array in the request body. The operation is atomic - if any record fails, all records are rolled back.

```javascript
app.use(
  '/items',
  create(Item, {
    allowBulkCreate: true,
  }),
);

// POST /items with array body:
// [{ "name": "Item 1" }, { "name": "Item 2" }]
```

##### `maxBulkCreate`

- **Type:** `number`
- **Default:** `1000`
- **Description:** Maximum number of records in one bulk create. A longer array is a `400` with the code `BULK_TOO_LARGE`, and nothing is created. `0` turns the limit off.

```javascript
app.use(
  '/items',
  create(Item, {
    allowBulkCreate: true,
    maxBulkCreate: 100,
  }),
);

// POST /items with 100 records → 201
// POST /items with 101 records → 400 BULK_TOO_LARGE
```

The request's size in bytes is limited by Express's JSON body parser (`express.json()` accepts 100 KB by default), not by apialize. Raise its `limit` if your bulk creates are larger.

#### ID Mapping

##### `idMapping`

- **Type:** `string`
- **Default:** `'id'`
- **Description:** Field to use as the resource identifier in the response. Useful when using UUIDs or external IDs.

```javascript
app.use(
  '/items',
  create(Item, {
    idMapping: 'external_id',
    allowedClientKeys: ['external_id'], // clients supply the external id
  }),
);

// Response: { "success": true, "id": "uuid-123" }
```

#### Relation ID Mapping

##### `relationIdMapping`

- **Type:** `Array` of `{ model, idField }`
- **Default:** `null`
- **Description:** Configure ID mapping for related models when setting foreign keys. Each entry names a related model and the field clients use as its id. See [Relation ID Mapping](relationIdMapping.md).

```javascript
app.use(
  '/items',
  create(Item, {
    relationIdMapping: [{ model: Category, idField: 'external_id' }],
  }),
);

// Request body can use the category's external_id:
// { "name": "Product", "category_id": "cat-uuid-123" }
```

Setting `relationIdMapping` turns off [`autoRelationIdMapping`](#autorelationidmapping). A value that is not an array throws when the route is set up.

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
  create(Project, {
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
- **Description:** Express middleware run only for this create route, after `req.apialize` is set up and before `authorize` and the `pre` hooks. Middleware can modify `req.apialize.values` to override field values. See [Hooks vs Middleware](hooks.md#hooks-vs-middleware) for when it runs.

```javascript
const setCreatedBy = (req, res, next) => {
  req.apialize.values = {
    ...(req.apialize.values || {}),
    created_by: req.user.id,
  };
  next();
};

app.use(
  '/items',
  create(Item, {
    middleware: [setCreatedBy],
  }),
);
```

#### Hooks

##### `pre`

- **Type:** `Function` or `Array<Function>`
- **Default:** `null`
- **Description:** Hook(s) called before record creation. Runs within the database transaction. Can return data to pass to post hooks. See [Hooks](hooks.md) for comprehensive documentation.

```javascript
app.use(
  '/items',
  create(Item, {
    pre: async context => {
      console.log('About to create record');
      console.log('Transaction:', context.transaction);
      return { startTime: Date.now() };
    },
  }),
);
```

##### `post`

- **Type:** `Function` or `Array<Function>`
- **Default:** `null`
- **Description:** Hook(s) called after record creation. Can access the created record and modify the response payload.

```javascript
app.use(
  '/items',
  create(Item, {
    post: async context => {
      console.log('Created record:', context.created);
      console.log('Pre hook result:', context.lastPreResult);
      // Modify the response payload
      context.payload.extra = 'custom data';
    },
  }),
);
```

##### Multiple Hooks

Both `pre` and `post` can accept arrays of functions that execute in order:

```javascript
app.use(
  '/items',
  create(Item, {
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
  create(Item, {
    aliases: {
      name: 'item_name',
      category: 'item_category',
    },
  }),
);

// Client sends: { "name": "Product" }
// Internally mapped to: { "item_name": "Product" }
```

### Model Options Parameter

Standard Sequelize options that are merged into the create query:

```javascript
app.use(
  '/items',
  create(
    Item,
    {},
    {
      fields: ['name', 'description', 'price'], // Only allow these fields to be set
      returning: true, // Return created attributes
      transaction: externalTransaction, // Use external transaction
    },
  ),
);
```

## Request Format

### Single Record

```http
POST /items
Content-Type: application/json

{
  "name": "New Item",
  "category": "electronics",
  "price": 99.99
}
```

### Bulk Create (requires `allowBulkCreate: true`)

```http
POST /items
Content-Type: application/json

[
  { "name": "Item 1", "price": 29.99 },
  { "name": "Item 2", "price": 49.99 },
  { "name": "Item 3", "price": 19.99 }
]
```

## Response Format

### Single Record Response

```json
{
  "success": true,
  "id": 1
}
```

### Bulk Create Response

```json
{
  "success": true,
  "ids": [1, 2, 3]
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
  "id": 1,
  "extra": "custom data"
}
```

## Bulk Create

Bulk create allows inserting multiple records in a single request. The operation is atomic - if any record fails validation or violates constraints, the entire batch is rolled back.

### Enabling Bulk Create

```javascript
app.use(
  '/items',
  create(Item, {
    allowBulkCreate: true,
  }),
);
```

### Bulk Request Example

```http
POST /items
Content-Type: application/json

[
  { "external_id": "item-1", "name": "Product A", "price": 29.99 },
  { "external_id": "item-2", "name": "Product B", "price": 49.99 }
]
```

### Bulk Response

```json
{
  "success": true,
  "ids": [1, 2]
}
```

### Atomic Rollback

If any record in the batch fails, no records are created:

```http
POST /items
Content-Type: application/json

[
  { "external_id": "dup-1", "name": "Product A" },
  { "external_id": "dup-1", "name": "Duplicate" }  // Unique constraint violation
]
```

Response (400 or 500 depending on error handler):

```json
{
  "success": false,
  "error": "Validation error: external_id must be unique"
}
```

## Examples

### Basic Create

```javascript
const { create } = require('apialize');

app.use('/items', create(Item));

// POST /items
// Body: { "name": "New Product", "price": 29.99 }
// Response: { "success": true, "id": 1 }
```

### Restricted Fields

```javascript
app.use(
  '/items',
  create(Item, {
    allowedFields: ['name', 'description', 'price'],
    blockedFields: ['cost', 'internal_notes'],
  }),
);
```

### With Authentication Scoping

```javascript
const setOwner = (req, res, next) => {
  req.apialize.values = {
    ...(req.apialize.values || {}),
    user_id: req.user.id,
    created_at: new Date(),
  };
  next();
};

app.use(
  '/items',
  create(Item, {
    middleware: [setOwner],
    blockedFields: ['user_id', 'created_at'], // Prevent client from setting these
  }),
);
```

### Custom ID Mapping with UUID

```javascript
app.use(
  '/items',
  create(Item, {
    idMapping: 'external_id',
    allowedClientKeys: ['external_id'],
  }),
);

// POST /items
// Body: { "external_id": "uuid-abc-123", "name": "Product" }
// Response: { "success": true, "id": "uuid-abc-123" }
```

### With Pre/Post Hooks

```javascript
app.use(
  '/items',
  create(Item, {
    pre: async context => {
      console.log('Creating record...');
      return { startTime: Date.now() };
    },
    post: async context => {
      const duration = Date.now() - context.lastPreResult.startTime;
      console.log(`Record created in ${duration}ms`);
      context.payload.creationTime = duration;
    },
  }),
);
```

### Bulk Create with Field Controls

```javascript
app.use(
  '/items',
  create(Item, {
    allowBulkCreate: true,
    allowedFields: ['name', 'description', 'price'],
    validate: true,
  }),
);

// POST /items
// Body: [{ "name": "A", "price": 10 }, { "name": "B", "price": 20 }]
// Response: { "success": true, "ids": [1, 2] }
```

### With Field Aliases

```javascript
app.use(
  '/items',
  create(Item, {
    aliases: {
      productName: 'name',
      productPrice: 'price',
    },
  }),
);

// POST /items
// Body: { "productName": "Widget", "productPrice": 29.99 }
// Internally creates: { "name": "Widget", "price": 29.99 }
```

## Error Handling

### Field Not Allowed (400)

When a field is not in `allowedFields` or is in `blockedFields`:

```json
{
  "success": false,
  "error": "Field 'cost' is not allowed"
}
```

### Validation Error (400)

When Sequelize validation fails:

```json
{
  "success": false,
  "error": "Validation error: name cannot be null"
}
```

### Bulk Create Not Allowed (400)

When sending an array without `allowBulkCreate: true`:

```json
{
  "success": false,
  "error": "Cannot insert multiple records."
}
```

### Constraint Violation (400/500)

When a database constraint is violated:

```json
{
  "success": false,
  "error": "Validation error: external_id must be unique"
}
```

## See Also

- [update](update.md) - Full record replacement
- [patch](patch.md) - Partial record updates
- [list](list.md) - Retrieving collections of records
- [single](single.md) - Retrieving individual records
