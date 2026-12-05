/**
 * Documentation Examples Test
 *
 * This test file validates that the code examples in documentation/patch.md
 * work as expected and produce the documented outputs.
 */

const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { buildProjectRelations } = require('../fixtures/projectRelations');
const { patch, create, single } = require('../../src');

// Helper to build app with given patch options and modelOptions
async function buildAppAndModel({
  patchOptions = {},
  modelOptions = {},
  createOptions = {},
  singleOptions = {},
  defineModel = null,
} = {}) {
  const sequelize = createTestDb();

  const Item =
    defineModel?.(sequelize, DataTypes) ||
    sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        external_id: {
          type: DataTypes.STRING(64),
          allowNull: true,
          unique: true,
        },
        name: { type: DataTypes.STRING(100), allowNull: false },
        category: { type: DataTypes.STRING(50), allowNull: true },
        description: { type: DataTypes.TEXT, allowNull: true },
        price: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
        cost: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
        internal_notes: { type: DataTypes.TEXT, allowNull: true },
        status: { type: DataTypes.STRING(20), allowNull: true },
        user_id: { type: DataTypes.INTEGER, allowNull: true },
        created_by: { type: DataTypes.INTEGER, allowNull: true },
        updated_by: { type: DataTypes.INTEGER, allowNull: true },
        created_at: {
          type: DataTypes.DATE,
          allowNull: true,
          defaultValue: DataTypes.NOW,
        },
        updated_at: {
          type: DataTypes.DATE,
          allowNull: true,
          defaultValue: DataTypes.NOW,
        },
      },
      { tableName: 'doc_patch_items', timestamps: false },
    );

  await sequelize.sync({ force: true });

  const app = express();
  app.use(bodyParser.json());
  app.use('/items', create(Item, createOptions));
  app.use(
    '/items',
    single(Item, {
      idMapping: patchOptions.idMapping || 'id',
      ...singleOptions,
    }),
  );
  app.use('/items', patch(Item, patchOptions, modelOptions));

  return { sequelize, Item, app };
}

async function seedItem(Item, data) {
  return await Item.create(data);
}

describe('Documentation Examples: patch.md', () => {
  let sequelize;

  afterEach(async () => {
    if (sequelize) {
      await sequelize.close();
      sequelize = null;
    }
  });

  describe('Basic Usage', () => {
    // Documentation: "This creates a PATCH /items/:id endpoint"
    test('patch(Item) creates a PATCH /items/:id endpoint', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      const item = await seedItem(Item, { name: 'Test Item', price: 100.0 });

      const res = await request(app).patch(`/items/${item.id}`).send({ price: 150.0 });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.id).toBe(String(item.id));
    });
  });

  describe('Default Usage (No Configuration)', () => {
    // Documentation: Default response structure
    test('returns success and id for updated record', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      const item = await seedItem(Item, { name: 'Laptop', price: 999.99 });

      const res = await request(app).patch(`/items/${item.id}`).send({ price: 149.99 });

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('success', true);
      expect(res.body).toHaveProperty('id', String(item.id));
    });

    // Documentation: Partial update - only changes provided fields
    test('only updates provided fields, other fields remain unchanged', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      const item = await seedItem(Item, {
        name: 'Original Name',
        category: 'electronics',
        price: 100.0,
        status: 'active',
      });

      const res = await request(app).patch(`/items/${item.id}`).send({ price: 79.99 });

      expect(res.status).toBe(200);

      // Verify only price changed
      const updated = await Item.findByPk(item.id);
      expect(updated.name).toBe('Original Name');
      expect(updated.category).toBe('electronics');
      expect(parseFloat(updated.price)).toBe(79.99);
      expect(updated.status).toBe('active');
    });

    // Documentation: All fields allowed by default
    test('all fields allowed by default', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      const item = await seedItem(Item, { name: 'Product', price: 50.0 });

      const res = await request(app).patch(`/items/${item.id}`).send({
        name: 'Updated Product',
        category: 'updated',
        description: 'New description',
        price: 99.99,
        cost: 40.0,
        internal_notes: 'Updated notes',
      });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    });
  });

  describe('Configuration Options: Field Control', () => {
    // Documentation: allowedFields whitelist
    test('allowedFields restricts fields that can be updated', async () => {
      const ctx = await buildAppAndModel({
        patchOptions: { allowedFields: ['name', 'description', 'price'] },
      });
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      const item = await seedItem(Item, { name: 'Product', price: 100.0 });

      // Allowed: fields in whitelist
      const allowed = await request(app).patch(`/items/${item.id}`).send({ name: 'New Name' });
      expect(allowed.status).toBe(200);
      expect(allowed.body.success).toBe(true);

      // Blocked: field not in whitelist
      const blocked = await request(app).patch(`/items/${item.id}`).send({ cost: 50.0 });
      expect(blocked.status).toBe(400);
      expect(blocked.body.success).toBe(false);
      expect(blocked.body.error).toContain('cost');
    });

    // Documentation: blockedFields blacklist
    test('blockedFields prevents specific fields from being updated', async () => {
      const ctx = await buildAppAndModel({
        patchOptions: {
          blockedFields: ['cost', 'internal_notes', 'created_by'],
        },
      });
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      const item = await seedItem(Item, { name: 'Product', price: 100.0 });

      // Blocked: fields in blacklist
      const blocked = await request(app).patch(`/items/${item.id}`).send({ cost: 50.0 });
      expect(blocked.status).toBe(400);
      expect(blocked.body.success).toBe(false);
      expect(blocked.body.error).toContain('cost');

      // Allowed: fields not in blacklist
      const allowed = await request(app).patch(`/items/${item.id}`).send({ name: 'New Name' });
      expect(allowed.status).toBe(200);
    });

    // Documentation: blockedFields takes precedence over allowedFields
    test('blockedFields takes precedence over allowedFields', async () => {
      const ctx = await buildAppAndModel({
        patchOptions: {
          allowedFields: ['name', 'description', 'price', 'cost'],
          blockedFields: ['cost'],
        },
      });
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      const item = await seedItem(Item, { name: 'Product', price: 100.0 });

      // cost is blocked even though it's in allowedFields
      const blocked = await request(app).patch(`/items/${item.id}`).send({ cost: 50.0 });
      expect(blocked.status).toBe(400);
      expect(blocked.body.success).toBe(false);

      // Other allowed fields still work
      const allowed = await request(app)
        .patch(`/items/${item.id}`)
        .send({ name: 'New Name', price: 75.0 });
      expect(allowed.status).toBe(200);
    });

    // Documentation: every name must be a field of the model
    test('a name that is not a field of the model throws at setup', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;

      expect(() => patch(ctx.Item, { blockedFields: ['pasword'] })).toThrow(
        "[patch] blockedFields names 'pasword', which is not a field of Item",
      );
      expect(() =>
        patch(ctx.Item, { aliases: { title: 'name' }, allowedFields: ['title', 'price'] }),
      ).not.toThrow();
    });
  });

  describe('Configuration Options: Validation', () => {
    // Documentation: validate: false skips apialize's pre-update validation
    // Note: Sequelize's model.update still validates by default, so to fully skip
    // validation you also need modelOptions: { validate: false }
    test('validate: false skips model validation', async () => {
      const sequelizeInstance = createTestDb();
      const ValidatedItem = sequelizeInstance.define(
        'ValidatedItem',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          name: {
            type: DataTypes.STRING(100),
            allowNull: false,
            validate: { len: [3, 100] }, // Minimum 3 characters
          },
          price: {
            type: DataTypes.DECIMAL(10, 2),
            validate: { min: 0 }, // Must be positive
          },
        },
        { tableName: 'doc_patch_validated', timestamps: false },
      );

      await sequelizeInstance.sync({ force: true });
      sequelize = sequelizeInstance;

      // Create initial item
      const item = await ValidatedItem.create({
        name: 'Valid Name',
        price: 100,
      });

      const app = express();
      app.use(bodyParser.json());
      app.use('/items', single(ValidatedItem));
      // Both options validate: false AND modelOptions validate: false needed
      // to fully skip validation at both apialize and Sequelize layers
      app.use('/items', patch(ValidatedItem, { validate: false }, { validate: false }));

      // With validation disabled at both layers, invalid values are accepted
      const res = await request(app).patch(`/items/${item.id}`).send({ name: 'AB' }); // Would fail validation (< 3 chars)

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    });
  });

  describe('Configuration Options: ID Mapping', () => {
    // Documentation: idMapping uses different field for lookup
    test('idMapping uses external_id for record lookup', async () => {
      const ctx = await buildAppAndModel({
        patchOptions: { idMapping: 'external_id' },
      });
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      const item = await seedItem(Item, {
        name: 'Product',
        external_id: 'uuid-123',
        price: 100.0,
      });

      // PATCH using external_id
      const res = await request(app).patch('/items/uuid-123').send({ name: 'Updated Name' });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.id).toBe('uuid-123');

      // Verify update happened
      const updated = await Item.findByPk(item.id);
      expect(updated.name).toBe('Updated Name');
    });

    // Documentation: 404 when record not found with custom idMapping
    test('returns 404 when record not found with custom idMapping', async () => {
      const ctx = await buildAppAndModel({
        patchOptions: { idMapping: 'external_id' },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const res = await request(app).patch('/items/non-existent-uuid').send({ name: 'New Name' });

      expect(res.status).toBe(404);
    });
  });

  describe('Configuration Options: Middleware', () => {
    // Documentation: middleware with applyWhere for ownership scoping
    test('middleware can enforce ownership via applyWhere', async () => {
      const enforceOwnership = (req, res, next) => {
        // Simulate scoping to user_id 1
        req.apialize.applyWhere({ user_id: 1 });
        next();
      };

      const ctx = await buildAppAndModel({
        patchOptions: { middleware: [enforceOwnership] },
      });
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      const user1Item = await seedItem(Item, {
        name: 'User 1 Item',
        user_id: 1,
      });
      const user2Item = await seedItem(Item, {
        name: 'User 2 Item',
        user_id: 2,
      });

      // User 1's item can be updated
      const allowed = await request(app).patch(`/items/${user1Item.id}`).send({ name: 'Updated' });
      expect(allowed.status).toBe(200);

      // User 2's item returns 404 (not visible to user 1)
      const blocked = await request(app).patch(`/items/${user2Item.id}`).send({ name: 'Hacked' });
      expect(blocked.status).toBe(404);

      // Verify user 2's item was not modified
      const unchanged = await Item.findByPk(user2Item.id);
      expect(unchanged.name).toBe('User 2 Item');
    });

    // Documentation: middleware can modify values
    test('middleware can override field values', async () => {
      const lockDescription = (req, res, next) => {
        req.apialize.values = {
          ...(req.apialize.values || {}),
          description: 'locked',
        };
        next();
      };

      const ctx = await buildAppAndModel({
        patchOptions: { middleware: [lockDescription] },
      });
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      const item = await seedItem(Item, {
        name: 'Product',
        description: 'original',
      });

      // Even though we send a different description, middleware overrides it
      const res = await request(app)
        .patch(`/items/${item.id}`)
        .send({ name: 'Updated', description: 'user value' });

      expect(res.status).toBe(200);

      const updated = await Item.findByPk(item.id);
      expect(updated.name).toBe('Updated');
      expect(updated.description).toBe('locked');
    });

    // Documentation: Multiple middleware functions
    test('multiple middleware functions execute in order', async () => {
      const scopeMiddleware = (req, res, next) => {
        req.apialize.applyWhere({ user_id: 1 });
        next();
      };

      const valueMiddleware = (req, res, next) => {
        req.apialize.values = {
          ...(req.apialize.values || {}),
          updated_by: 1,
        };
        next();
      };

      const ctx = await buildAppAndModel({
        patchOptions: { middleware: [scopeMiddleware, valueMiddleware] },
      });
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      const item = await seedItem(Item, { name: 'Product', user_id: 1 });

      const res = await request(app).patch(`/items/${item.id}`).send({ name: 'Updated' });

      expect(res.status).toBe(200);

      const updated = await Item.findByPk(item.id);
      expect(updated.name).toBe('Updated');
      expect(updated.updated_by).toBe(1);
    });
  });

  describe('Configuration Options: Hooks', () => {
    // Documentation: pre hook runs before update with transaction
    test('pre hook runs before update with access to transaction', async () => {
      let preHookCalled = false;
      let transactionExists = false;

      const ctx = await buildAppAndModel({
        patchOptions: {
          pre: async context => {
            preHookCalled = true;
            transactionExists = !!context.transaction;
            return { timestamp: 12345 };
          },
        },
      });
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      const item = await seedItem(Item, { name: 'Product', price: 100 });

      const res = await request(app).patch(`/items/${item.id}`).send({ price: 150 });

      expect(res.status).toBe(200);
      expect(preHookCalled).toBe(true);
      expect(transactionExists).toBe(true);
    });

    // Documentation: post hook can access lastPreResult and modify payload
    test('post hook can access lastPreResult and modify payload', async () => {
      const ctx = await buildAppAndModel({
        patchOptions: {
          pre: async _context => {
            return { startTime: 12345 };
          },
          post: async context => {
            expect(context.lastPreResult).toEqual({ startTime: 12345 });
            context.payload.updated = true;
            context.payload.timestamp = context.lastPreResult.startTime;
          },
        },
      });
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      const item = await seedItem(Item, { name: 'Product', price: 100 });

      const res = await request(app).patch(`/items/${item.id}`).send({ price: 150 });

      expect(res.status).toBe(200);
      expect(res.body.updated).toBe(true);
      expect(res.body.timestamp).toBe(12345);
    });

    // Documentation: Multiple hooks execute in order
    test('array of hooks execute in order', async () => {
      const executionOrder = [];

      const ctx = await buildAppAndModel({
        patchOptions: {
          pre: [
            async () => {
              executionOrder.push('pre1');
              return { step: 1 };
            },
            async () => {
              executionOrder.push('pre2');
              return { step: 2 };
            },
          ],
          post: [
            async ctx => {
              executionOrder.push('post1');
              ctx.payload.hook1 = true;
            },
            async ctx => {
              executionOrder.push('post2');
              ctx.payload.hook2 = true;
            },
          ],
        },
      });
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      const item = await seedItem(Item, { name: 'Product', price: 100 });

      const res = await request(app).patch(`/items/${item.id}`).send({ price: 150 });

      expect(res.status).toBe(200);
      expect(executionOrder).toEqual(['pre1', 'pre2', 'post1', 'post2']);
      expect(res.body.hook1).toBe(true);
      expect(res.body.hook2).toBe(true);
    });
  });

  describe('Configuration Options: Field Aliases', () => {
    // Documentation: aliases maps external names to internal names
    test('aliases maps external field names to internal columns', async () => {
      const ctx = await buildAppAndModel({
        patchOptions: {
          aliases: { title: 'name', type: 'category' },
        },
      });
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      const item = await seedItem(Item, {
        name: 'Original',
        category: 'electronics',
      });

      // Client uses alias names
      const res = await request(app)
        .patch(`/items/${item.id}`)
        .send({ title: 'New Title', type: 'gadgets' });

      expect(res.status).toBe(200);

      // Verify internal columns were updated
      const updated = await Item.findByPk(item.id);
      expect(updated.name).toBe('New Title');
      expect(updated.category).toBe('gadgets');
    });
  });

  describe('Request Format', () => {
    // Documentation: Partial updates - only provided fields updated
    test('multiple fields can be updated at once', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      const item = await seedItem(Item, {
        name: 'Original',
        category: 'A',
        status: 'active',
        price: 100,
      });

      const res = await request(app)
        .patch(`/items/${item.id}`)
        .send({ name: 'New Name', status: 'inactive' });

      expect(res.status).toBe(200);

      const updated = await Item.findByPk(item.id);
      expect(updated.name).toBe('New Name');
      expect(updated.status).toBe('inactive');
      expect(updated.category).toBe('A'); // Unchanged
      expect(parseFloat(updated.price)).toBe(100); // Unchanged
    });

    // Documentation: Empty body verifies record exists
    test('empty body succeeds if record exists', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      const item = await seedItem(Item, { name: 'Product', price: 100 });

      const res = await request(app).patch(`/items/${item.id}`).send({});

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.id).toBe(String(item.id));
    });

    // Documentation: Empty body returns 404 if record doesn't exist
    test('empty body returns 404 if record does not exist', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const res = await request(app).patch('/items/9999').send({});

      expect(res.status).toBe(404);
    });
  });

  describe('Response Format', () => {
    // Documentation: Success response structure
    test('success response includes success and id', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      const item = await seedItem(Item, { name: 'Product', price: 100 });

      const res = await request(app).patch(`/items/${item.id}`).send({ price: 150 });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        id: String(item.id),
      });
    });

    // Documentation: Custom ID mapping in response
    test('custom idMapping shows external ID in response', async () => {
      const ctx = await buildAppAndModel({
        patchOptions: { idMapping: 'external_id' },
      });
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seedItem(Item, {
        name: 'Product',
        external_id: 'uuid-abc-123',
        price: 100,
      });

      const res = await request(app).patch('/items/uuid-abc-123').send({ price: 150 });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        id: 'uuid-abc-123',
      });
    });
  });

  describe('Error Handling', () => {
    // Documentation: 404 Not Found when record doesn't exist
    test('returns 404 when record not found', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const res = await request(app).patch('/items/9999').send({ name: 'New Name' });

      expect(res.status).toBe(404);
    });

    // Documentation: 400 Bad Request for blocked fields
    test('returns 400 when trying to update blocked field', async () => {
      const ctx = await buildAppAndModel({
        patchOptions: { blockedFields: ['cost'] },
      });
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      const item = await seedItem(Item, { name: 'Product', price: 100 });

      const res = await request(app).patch(`/items/${item.id}`).send({ cost: 50 });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error).toContain('cost');
    });

    // Documentation: Validation errors
    test('returns 400 for validation errors when validation enabled', async () => {
      const sequelizeInstance = createTestDb();
      const ValidatedItem = sequelizeInstance.define(
        'ValidatedItem',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          name: {
            type: DataTypes.STRING(100),
            allowNull: false,
            validate: { len: [3, 100] },
          },
          price: {
            type: DataTypes.DECIMAL(10, 2),
            validate: { min: 0 },
          },
        },
        { tableName: 'doc_patch_validation', timestamps: false },
      );

      await sequelizeInstance.sync({ force: true });
      sequelize = sequelizeInstance;

      const item = await ValidatedItem.create({
        name: 'Valid Name',
        price: 100,
      });

      const app = express();
      app.use(bodyParser.json());
      app.use('/items', single(ValidatedItem));
      app.use('/items', patch(ValidatedItem, { validate: true }));

      const res = await request(app).patch(`/items/${item.id}`).send({ name: 'AB' }); // Too short

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });
  });

  describe('ID Mapping Field Protection', () => {
    // Documentation: idMapping field is ignored in request body
    test('idMapping field in body is ignored', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      const item = await seedItem(Item, { name: 'Product', price: 100 });

      const res = await request(app).patch(`/items/${item.id}`).send({ id: 999, name: 'Updated' });

      expect(res.status).toBe(200);

      // ID should not have changed
      const updated = await Item.findByPk(item.id);
      expect(updated.id).toBe(item.id);
      expect(updated.name).toBe('Updated');
    });

    // Documentation: external_id is ignored when it's the idMapping
    test('external_id in body is ignored when used as idMapping', async () => {
      const ctx = await buildAppAndModel({
        patchOptions: { idMapping: 'external_id' },
      });
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seedItem(Item, {
        name: 'Product',
        external_id: 'uuid-123',
        price: 100,
      });

      const res = await request(app)
        .patch('/items/uuid-123')
        .send({ external_id: 'uuid-456', name: 'Updated' });

      expect(res.status).toBe(200);

      // external_id should not have changed
      const updated = await Item.findOne({
        where: { external_id: 'uuid-123' },
      });
      expect(updated).not.toBeNull();
      expect(updated.name).toBe('Updated');
    });
  });

  describe('Transaction Support', () => {
    // Documentation: All patch operations run within a transaction
    // If validation or hooks fail, the transaction is rolled back automatically
    test('pre hook error causes transaction rollback', async () => {
      const ctx = await buildAppAndModel({
        patchOptions: {
          pre: async context => {
            // If this throws, the transaction is rolled back
            if (context.values.price < 0) {
              throw new Error('Price cannot be negative');
            }
          },
        },
      });
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      const item = await seedItem(Item, { name: 'Product', price: 100 });

      // Attempting to set negative price should fail
      const res = await request(app).patch(`/items/${item.id}`).send({ price: -50 });

      expect(res.status).toBe(500);

      // Verify original price was not changed (rollback worked)
      const unchanged = await Item.findByPk(item.id);
      expect(parseFloat(unchanged.price)).toBe(100);
    });
  });

  describe('Relation ID Mapping', () => {
    // Documentation: relationIdMapping for foreign key mapping
    test('relationIdMapping maps external IDs to internal foreign keys', async () => {
      const sequelizeInstance = createTestDb();

      const Category = sequelizeInstance.define(
        'Category',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          name: { type: DataTypes.STRING },
          external_id: { type: DataTypes.STRING, unique: true },
        },
        { tableName: 'doc_patch_categories', timestamps: false },
      );

      const Product = sequelizeInstance.define(
        'Product',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          name: { type: DataTypes.STRING },
          price: { type: DataTypes.DECIMAL(10, 2) },
          category_id: { type: DataTypes.INTEGER },
        },
        { tableName: 'doc_patch_products', timestamps: false },
      );

      Product.belongsTo(Category, { foreignKey: 'category_id' });
      Category.hasMany(Product, { foreignKey: 'category_id' });

      await sequelizeInstance.sync({ force: true });
      sequelize = sequelizeInstance;

      const category1 = await Category.create({
        name: 'Electronics',
        external_id: 'cat-001',
      });
      const category2 = await Category.create({
        name: 'Books',
        external_id: 'cat-002',
      });
      const product = await Product.create({
        name: 'Laptop',
        price: 999,
        category_id: category1.id,
      });

      const app = express();
      app.use(express.json());
      app.use('/products', single(Product));
      app.use(
        '/products',
        patch(Product, {
          relationIdMapping: [{ model: Category, idField: 'external_id' }],
        }),
      );

      // Update category using external ID
      const res = await request(app)
        .patch(`/products/${product.id}`)
        .send({ category_id: 'cat-002' });

      expect(res.status).toBe(200);

      // Verify internal foreign key was updated
      const updated = await Product.findByPk(product.id);
      expect(updated.category_id).toBe(category2.id);
    });
  });
});

describe('Documentation Examples: patch.md - relationNotFound', () => {
  let ctx;

  afterEach(async () => {
    if (ctx) {
      await ctx.sequelize.close();
      ctx = null;
    }
  });

  // app.use(
  //   '/projects',
  //   patch(Project, {
  //     relationNotFound: {
  //       project_type_id: 'Invalid project type supplied.',
  //       owner_id: value => `No user found with id '${value}'.`,
  //     },
  //   }),
  // );
  async function mountDocumentedExample() {
    ctx = await buildProjectRelations();
    ctx.app.use(
      '/projects',
      patch(ctx.Project, {
        relationNotFound: {
          project_type_id: 'Invalid project type supplied.',
          owner_id: value => `No user found with id '${value}'.`,
        },
      }),
    );
    return ctx;
  }

  test('a string entry is returned as the 400 message', async () => {
    const { app } = await mountDocumentedExample();

    const res = await request(app)
      .patch(`/projects/${ctx.project.id}`)
      .send({ name: 'Docs', project_type_id: 'type-missing', owner_id: 'user-ada' })
      .expect(400);

    expect(res.body).toEqual({ success: false, error: 'Invalid project type supplied.' });
  });

  test('a function entry builds the message from the value', async () => {
    const { app } = await mountDocumentedExample();

    const res = await request(app)
      .patch(`/projects/${ctx.project.id}`)
      .send({ name: 'Docs', project_type_id: 'type-web', owner_id: 'user-nobody' })
      .expect(400);

    expect(res.body).toEqual({ success: false, error: "No user found with id 'user-nobody'." });
  });

  test('valid external ids are resolved and saved', async () => {
    const { app, Project, ProjectType, User } = await mountDocumentedExample();

    await request(app)
      .patch(`/projects/${ctx.project.id}`)
      .send({ name: 'Docs', project_type_id: 'type-web', owner_id: 'user-ada' })
      .expect(200);

    const type = await ProjectType.findOne({ where: { external_id: 'type-web' } });
    const owner = await User.findOne({ where: { external_id: 'user-ada' } });
    const saved = await Project.findOne({ where: { name: 'Docs' } });
    expect(saved.project_type_id).toBe(type.id);
    expect(saved.owner_id).toBe(owner.id);
  });

  describe('Request Format: query parameters and scope', () => {
    let sequelize;

    afterEach(async () => {
      if (sequelize) {
        await sequelize.close();
        sequelize = null;
      }
    });

    test('documented: query parameters are ignored, whatever their value', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { app, Item } = ctx;
      await seedItem(Item, { id: 1, name: 'Published', status: 'published' });

      // PATCH /items/1?status=draft updates item 1 whatever its status
      const res = await request(app).patch('/items/1?status=draft').send({ name: 'Final' });
      expect(res.status).toBe(200);
      expect((await Item.findByPk(1)).name).toBe('Final');

      // an unknown or misspelled parameter is not an error
      const typo = await request(app).patch('/items/1?stauts=draft').send({ name: 'Final' });
      expect(typo.status).toBe(200);
    });

    test('documented: a body cannot move the record out of the WHERE clause (another tenant)', async () => {
      const tenantScope = (req, res, next) => {
        req.apialize.applyWhere({ user_id: 5 });
        next();
      };
      const ctx = await buildAppAndModel({ patchOptions: { middleware: [tenantScope] } });
      sequelize = ctx.sequelize;
      const { app, Item } = ctx;
      await seedItem(Item, { id: 1, name: 'Mine', status: 'draft', user_id: 5 });

      const moved = await request(app).patch('/items/1').send({ name: 'Moved', user_id: 6 });
      expect(moved.status).toBe(404);
      const item = await Item.findByPk(1);
      expect([item.name, item.user_id]).toEqual(['Mine', 5]);

      const kept = await request(app).patch('/items/1').send({ name: 'Renamed', user_id: 5 });
      expect(kept.status).toBe(200);
      expect((await Item.findByPk(1)).name).toBe('Renamed');
    });

    test('documented: modelOptions.where is checked after the write too', async () => {
      const ctx = await buildAppAndModel({ modelOptions: { where: { status: 'draft' } } });
      sequelize = ctx.sequelize;
      const { app, Item } = ctx;
      await seedItem(Item, { id: 1, name: 'Draft', status: 'draft' });

      const res = await request(app).patch('/items/1').send({ name: 'Draft', status: 'published' });

      expect(res.status).toBe(404);
      expect((await Item.findByPk(1)).status).toBe('draft');
    });
  });
});
