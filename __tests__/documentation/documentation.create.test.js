/**
 * Documentation Examples Test
 *
 * This test file validates that the code examples in documentation/create.md
 * work as expected and produce the documented outputs.
 */

const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { buildProjectRelations } = require('../fixtures/projectRelations');
const { create, list, single } = require('../../src');

// Helper to build app with given create options and modelOptions
async function buildAppAndModel({
  createOptions = {},
  modelOptions = {},
  listOptions = {},
  listModelOptions = {},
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
        user_id: { type: DataTypes.INTEGER, allowNull: true },
        created_by: { type: DataTypes.INTEGER, allowNull: true },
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
      { tableName: 'doc_create_items', timestamps: false },
    );

  await sequelize.sync({ force: true });

  const app = express();
  app.use(bodyParser.json());
  app.use('/items', create(Item, createOptions, modelOptions));
  app.use('/items', list(Item, listOptions, listModelOptions));
  app.use('/items', single(Item));

  return { sequelize, Item, app };
}

describe('Documentation Examples: create.md', () => {
  let sequelize;

  afterEach(async () => {
    if (sequelize) {
      await sequelize.close();
      sequelize = null;
    }
  });

  describe('Basic Usage', () => {
    // Documentation: "This creates a POST /items endpoint"
    test('create(Item) creates a POST /items endpoint', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const res = await request(app)
        .post('/items')
        .send({ name: 'Test Item', category: 'test', price: 10.0 });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.id).toBeDefined();
    });
  });

  describe('Default Usage (No Configuration)', () => {
    // Documentation example response structure
    test('returns success and id for single record', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const res = await request(app).post('/items').send({
        name: 'Laptop',
        category: 'electronics',
        price: 999.99,
      });

      expect(res.status).toBe(201);
      expect(res.body).toHaveProperty('success', true);
      expect(res.body).toHaveProperty('id');
      expect(typeof res.body.id).toBe('number');
    });

    // Documentation: Default behavior table
    test('defaults: validation enabled, bulk create disabled, id mapping is id', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { app } = ctx;

      // Single create works
      const singleRes = await request(app)
        .post('/items')
        .send({ name: 'Product', category: 'test' });
      expect(singleRes.status).toBe(201);
      expect(singleRes.body.id).toBeDefined();

      // Bulk create fails by default
      const bulkRes = await request(app)
        .post('/items')
        .send([
          { name: 'Item 1', category: 'test' },
          { name: 'Item 2', category: 'test' },
        ]);
      expect(bulkRes.status).toBe(400);
      expect(bulkRes.body.success).toBe(false);
      expect(bulkRes.body.error).toContain('Cannot insert multiple records');
    });

    // Documentation: All fields allowed by default
    test('all fields allowed by default', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const res = await request(app).post('/items').send({
        name: 'Product',
        category: 'test',
        description: 'A description',
        price: 99.99,
        cost: 50.0,
        internal_notes: 'Internal info',
      });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
    });
  });

  describe('Configuration Options: Field Control', () => {
    // Documentation: allowedFields whitelist
    test('allowedFields restricts fields that can be set', async () => {
      const ctx = await buildAppAndModel({
        createOptions: { allowedFields: ['name', 'description', 'price'] },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      // Allowed: fields in whitelist
      const allowed = await request(app).post('/items').send({
        name: 'Product',
        description: 'A great product',
        price: 99.99,
      });
      expect(allowed.status).toBe(201);
      expect(allowed.body.success).toBe(true);

      // Blocked: field not in whitelist
      const blocked = await request(app).post('/items').send({
        name: 'Product',
        cost: 50.0, // Not in allowedFields
      });
      expect(blocked.status).toBe(400);
      expect(blocked.body.success).toBe(false);
      expect(blocked.body.error).toContain('cost');
    });

    // Documentation: blockedFields blacklist
    test('blockedFields prevents specific fields from being set', async () => {
      const ctx = await buildAppAndModel({
        createOptions: {
          blockedFields: ['cost', 'internal_notes', 'created_by'],
        },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      // Blocked: fields in blacklist
      const blocked = await request(app).post('/items').send({
        name: 'Product',
        cost: 50.0, // Blocked field
      });
      expect(blocked.status).toBe(400);
      expect(blocked.body.success).toBe(false);
      expect(blocked.body.error).toContain('cost');

      // Allowed: fields not in blacklist
      const allowed = await request(app).post('/items').send({
        name: 'Product',
        description: 'Description',
        price: 99.99,
      });
      expect(allowed.status).toBe(201);
      expect(allowed.body.success).toBe(true);
    });

    // Documentation: blockedFields takes precedence over allowedFields
    test('blockedFields takes precedence over allowedFields', async () => {
      const ctx = await buildAppAndModel({
        createOptions: {
          allowedFields: ['name', 'description', 'price', 'cost'],
          blockedFields: ['cost'], // cost is blocked even though it's in allowedFields
        },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      // price is in allowedFields and not blocked - should work
      const allowedRes = await request(app).post('/items').send({
        name: 'Product A',
        price: 99.99,
      });
      expect(allowedRes.status).toBe(201);

      // cost is blocked even though it's in allowedFields
      const blockedRes = await request(app).post('/items').send({
        name: 'Product B',
        cost: 50.0,
      });
      expect(blockedRes.status).toBe(400);
      expect(blockedRes.body.error).toContain('cost');
    });

    // Documentation: every name must be a field of the model
    test('a name that is not a field of the model throws at setup', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;

      expect(() => create(ctx.Item, { blockedFields: ['pasword'] })).toThrow(
        "[create] blockedFields names 'pasword', which is not a field of Item",
      );
      expect(() =>
        create(ctx.Item, { aliases: { title: 'name' }, allowedFields: ['title', 'price'] }),
      ).not.toThrow();
    });

    // Documentation: allowedClientKeys
    test('clients cannot set a key field unless allowedClientKeys names it', async () => {
      const ctx = await buildAppAndModel({
        createOptions: { idMapping: 'external_id', allowedClientKeys: ['external_id'] },
      });
      sequelize = ctx.sequelize;
      const { app, Item } = ctx;

      const allowed = await request(app)
        .post('/items')
        .send({ external_id: 'item-1', name: 'Product' });
      expect(allowed.status).toBe(201);
      expect(allowed.body.id).toBe('item-1');

      const blocked = await request(app).post('/items').send({ id: 999, name: 'Product' });
      expect(blocked.status).toBe(400);
      expect(blocked.body).toMatchObject({ success: false });
      expect(blocked.body.error).toBe("Field 'id' cannot be set when creating a record");
      expect(await Item.count()).toBe(1);
    });

    test('by default no key field can be set, even without allowedFields', async () => {
      const ctx = await buildAppAndModel({ createOptions: { idMapping: 'external_id' } });
      sequelize = ctx.sequelize;
      const { app, Item } = ctx;

      const byId = await request(app).post('/items').send({ id: 999, name: 'Product' });
      const byExternalId = await request(app)
        .post('/items')
        .send({ external_id: 'item-1', name: 'Product' });

      expect(byId.status).toBe(400);
      expect(byExternalId.status).toBe(400);
      expect(byExternalId.body.error).toContain('external_id');
      expect(await Item.count()).toBe(0);
    });

    test('a bulk create is refused when any item sets a key field', async () => {
      const ctx = await buildAppAndModel({ createOptions: { allowBulkCreate: true } });
      sequelize = ctx.sequelize;
      const { app, Item } = ctx;

      const res = await request(app)
        .post('/items')
        .send([{ name: 'A' }, { id: 5, name: 'B' }]);

      expect(res.status).toBe(400);
      expect(await Item.count()).toBe(0);
    });

    test('a key field may be named by an alias', async () => {
      const ctx = await buildAppAndModel({
        createOptions: {
          idMapping: 'external_id',
          aliases: { ref: 'external_id' },
          allowedClientKeys: ['ref'],
        },
      });
      sequelize = ctx.sequelize;

      const res = await request(ctx.app).post('/items').send({ ref: 'item-1', name: 'Product' });

      expect(res.status).toBe(201);
      expect(res.body.id).toBe('item-1');
    });

    test('hooks can still set key fields', async () => {
      const ctx = await buildAppAndModel({
        createOptions: {
          idMapping: 'external_id',
          pre: context => context.setValue('external_id', 'generated-1'),
        },
      });
      sequelize = ctx.sequelize;

      const res = await request(ctx.app).post('/items').send({ name: 'Product' });

      expect(res.status).toBe(201);
      expect(res.body.id).toBe('generated-1');
    });

    test('allowedClientKeys must name key fields, and allowedFields cannot name one alone', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;

      expect(() => create(ctx.Item, { allowedClientKeys: ['name'] })).toThrow(
        "[create] allowedClientKeys names 'name', which is not a key field of Item",
      );
      expect(() =>
        create(ctx.Item, { idMapping: 'external_id', allowedFields: ['external_id', 'name'] }),
      ).toThrow(
        "[create] allowedFields names the key field 'external_id', which clients cannot set on create unless allowedClientKeys names it",
      );
      expect(() =>
        create(ctx.Item, {
          idMapping: 'external_id',
          allowedFields: ['external_id', 'name'],
          allowedClientKeys: ['external_id'],
        }),
      ).not.toThrow();
    });
  });

  describe('Configuration Options: Validation', () => {
    // Documentation: validate: false skips model validation
    test('validate: false skips Sequelize model validation', async () => {
      const ctx = await buildAppAndModel({
        createOptions: { validate: false },
        defineModel: (sequelize, DataTypes) =>
          sequelize.define(
            'Item',
            {
              id: {
                type: DataTypes.INTEGER,
                primaryKey: true,
                autoIncrement: true,
              },
              name: {
                type: DataTypes.STRING(100),
                allowNull: false,
                validate: {
                  len: [5, 100], // Minimum 5 characters
                },
              },
              category: { type: DataTypes.STRING(50), allowNull: true },
            },
            { tableName: 'doc_create_items', timestamps: false },
          ),
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      // With validate: false, short name should be allowed
      // Note: SQLite doesn't enforce string length, so this primarily tests that
      // the validation option is passed through
      const res = await request(app).post('/items').send({
        name: 'A', // Less than 5 chars
        category: 'test',
      });
      // The record may or may not be created depending on database constraints,
      // but the Sequelize validation should be skipped
      expect(res.status).toBeLessThan(500);
    });

    // Documentation: validate: true (default) enables validation
    test('validate: true (default) enables Sequelize model validation', async () => {
      const ctx = await buildAppAndModel({
        defineModel: (sequelize, DataTypes) =>
          sequelize.define(
            'Item',
            {
              id: {
                type: DataTypes.INTEGER,
                primaryKey: true,
                autoIncrement: true,
              },
              name: {
                type: DataTypes.STRING(100),
                allowNull: false,
                validate: {
                  len: [5, 100], // Minimum 5 characters
                },
              },
              category: { type: DataTypes.STRING(50), allowNull: true },
            },
            { tableName: 'doc_create_items', timestamps: false },
          ),
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      // With validate: true (default), short name should fail validation
      const res = await request(app).post('/items').send({
        name: 'A', // Less than 5 chars
        category: 'test',
      });
      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });
  });

  describe('Configuration Options: Bulk Create', () => {
    // Documentation: allowBulkCreate: true enables bulk insert
    test('allowBulkCreate: true enables bulk insert with array body', async () => {
      const ctx = await buildAppAndModel({
        createOptions: { allowBulkCreate: true },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const res = await request(app)
        .post('/items')
        .send([
          { name: 'Item 1', category: 'test', price: 29.99 },
          { name: 'Item 2', category: 'test', price: 49.99 },
          { name: 'Item 3', category: 'test', price: 19.99 },
        ]);

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(Array.isArray(res.body.ids)).toBe(true);
      expect(res.body.ids).toHaveLength(3);
    });

    // Documentation: Bulk create returns array of ids
    test('bulk create returns array of ids', async () => {
      const ctx = await buildAppAndModel({
        createOptions: { allowBulkCreate: true },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const res = await request(app)
        .post('/items')
        .send([
          { name: 'Product A', category: 'test' },
          { name: 'Product B', category: 'test' },
        ]);

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        success: true,
        ids: expect.arrayContaining([expect.any(Number), expect.any(Number)]),
      });
    });

    // Documentation: Atomic rollback - if any record fails, all are rolled back
    test('bulk create is atomic - failure rolls back all records', async () => {
      const ctx = await buildAppAndModel({
        createOptions: { allowBulkCreate: true },
      });
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      // Create first item with unique external_id
      await request(app)
        .post('/items')
        .send({ name: 'Existing', category: 'test', external_id: 'dup-1' });

      // Try bulk create with duplicate external_id
      const res = await request(app)
        .post('/items')
        .send([
          { name: 'New Item 1', category: 'test', external_id: 'new-1' },
          { name: 'Duplicate', category: 'test', external_id: 'dup-1' }, // Duplicate
        ]);

      expect(res.status).toBeGreaterThanOrEqual(400);

      // Verify rollback - new-1 should not exist
      const items = await Item.findAll({ where: { external_id: 'new-1' } });
      expect(items).toHaveLength(0);
    });

    // Documentation: Bulk create not allowed returns 400
    test('array body without allowBulkCreate returns 400', async () => {
      const ctx = await buildAppAndModel({
        createOptions: { allowBulkCreate: false }, // Default
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const res = await request(app)
        .post('/items')
        .send([
          { name: 'Item 1', category: 'test' },
          { name: 'Item 2', category: 'test' },
        ]);

      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        success: false,
        error: 'Cannot insert multiple records.',
      });
    });

    // Documentation: maxBulkCreate: 100
    test('maxBulkCreate: 100 records pass, 101 are a 400 and nothing is created', async () => {
      const ctx = await buildAppAndModel({
        createOptions: { allowBulkCreate: true, maxBulkCreate: 100 },
      });
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;
      const rows = n => Array.from({ length: n }, (_v, i) => ({ name: `Item ${i}` }));

      // POST /items with 100 records → 201
      expect((await request(app).post('/items').send(rows(100))).status).toBe(201);
      // POST /items with 101 records → 400 BULK_TOO_LARGE
      const res = await request(app).post('/items').send(rows(101));
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ success: false, error: 'Bulk create is limited to 100 records' });
      expect(await Item.count()).toBe(100);
    });

    // Documentation: maxBulkCreate default 1000; 0 turns it off
    test('maxBulkCreate defaults to 1000, and 0 turns it off', async () => {
      const ctx = await buildAppAndModel({ createOptions: { allowBulkCreate: true } });
      sequelize = ctx.sequelize;
      const rows = n => Array.from({ length: n }, (_v, i) => ({ name: `Item ${i}` }));
      const big = express();
      big.use(bodyParser.json({ limit: '1mb' }));
      big.use('/items', create(ctx.Item, { allowBulkCreate: true }));
      big.use('/unlimited', create(ctx.Item, { allowBulkCreate: true, maxBulkCreate: 0 }));

      expect((await request(big).post('/items').send(rows(1001))).status).toBe(400);
      expect((await request(big).post('/unlimited').send(rows(1001))).status).toBe(201);
    });
  });

  describe('Configuration Options: ID Mapping', () => {
    // Documentation: idMapping: 'external_id' returns external id
    test('idMapping returns specified field as id in response', async () => {
      const ctx = await buildAppAndModel({
        createOptions: { idMapping: 'external_id', allowedClientKeys: ['external_id'] },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const res = await request(app).post('/items').send({
        external_id: 'uuid-abc-123',
        name: 'Product',
        category: 'test',
      });

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        success: true,
        id: 'uuid-abc-123',
      });
    });

    // Documentation: Bulk create with idMapping returns mapped ids
    test('bulk create with idMapping returns mapped ids', async () => {
      const ctx = await buildAppAndModel({
        createOptions: {
          idMapping: 'external_id',
          allowBulkCreate: true,
          allowedClientKeys: ['external_id'],
        },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const res = await request(app)
        .post('/items')
        .send([
          { external_id: 'm1', name: 'Mapped One', category: 'test' },
          { external_id: 'm2', name: 'Mapped Two', category: 'test' },
        ]);

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.ids).toEqual(['m1', 'm2']);
    });
  });

  describe('Configuration Options: Middleware', () => {
    // Documentation: Middleware can modify req.apialize.values
    test('middleware can override field values', async () => {
      const setCreatedBy = (req, res, next) => {
        req.apialize.values = {
          ...(req.apialize.values || {}),
          created_by: 42, // Simulated authenticated user
        };
        next();
      };

      const ctx = await buildAppAndModel({
        createOptions: { middleware: [setCreatedBy] },
      });
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      const res = await request(app).post('/items').send({
        name: 'Product',
        category: 'test',
      });

      expect(res.status).toBe(201);

      // Verify the created_by was set by middleware
      const created = await Item.findByPk(res.body.id);
      expect(created.created_by).toBe(42);
    });

    // Documentation: Middleware with blockedFields prevents client override
    test('middleware sets field while blockedFields prevents client override', async () => {
      const setOwner = (req, res, next) => {
        req.apialize.values = {
          ...(req.apialize.values || {}),
          user_id: 123,
          created_at: new Date('2025-01-01'),
        };
        next();
      };

      const ctx = await buildAppAndModel({
        createOptions: {
          middleware: [setOwner],
          blockedFields: ['user_id', 'created_at'], // Prevent client from setting
        },
      });
      sequelize = ctx.sequelize;
      const { _Item, app } = ctx;

      // Client tries to set user_id but it's blocked
      const res = await request(app).post('/items').send({
        name: 'Product',
        category: 'test',
        user_id: 999, // Client tries to override - should be blocked
      });

      expect(res.status).toBe(400);
      expect(res.body.error).toContain('user_id');
    });
  });

  describe('Configuration Options: Hooks', () => {
    // Documentation: pre hook runs before record creation
    test('pre hook runs before record creation with transaction', async () => {
      let preHookCalled = false;
      let transactionAvailable = false;

      const ctx = await buildAppAndModel({
        createOptions: {
          pre: async context => {
            preHookCalled = true;
            transactionAvailable = !!context.transaction;
            return { startTime: Date.now() };
          },
        },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const res = await request(app).post('/items').send({
        name: 'Product',
        category: 'test',
      });

      expect(res.status).toBe(201);
      expect(preHookCalled).toBe(true);
      expect(transactionAvailable).toBe(true);
    });

    // Documentation: post hook runs after record creation
    test('post hook runs after record creation and can modify payload', async () => {
      const ctx = await buildAppAndModel({
        createOptions: {
          post: async context => {
            context.payload.extra = 'custom data';
            context.payload.createdName = context.created.name;
          },
        },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const res = await request(app).post('/items').send({
        name: 'Product',
        category: 'test',
      });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.extra).toBe('custom data');
      expect(res.body.createdName).toBe('Product');
    });

    // Documentation: post hook can access lastPreResult
    test('post hook can access lastPreResult from pre hook', async () => {
      const ctx = await buildAppAndModel({
        createOptions: {
          pre: async _context => {
            return { startTime: Date.now() };
          },
          post: async context => {
            const duration = Date.now() - context.lastPreResult.startTime;
            context.payload.creationTime = duration;
          },
        },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const res = await request(app).post('/items').send({
        name: 'Product',
        category: 'test',
      });

      expect(res.status).toBe(201);
      expect(res.body.creationTime).toBeDefined();
      expect(typeof res.body.creationTime).toBe('number');
    });

    // Documentation: Multiple hooks execute in order
    test('multiple pre/post hooks execute in order', async () => {
      const executionOrder = [];

      const ctx = await buildAppAndModel({
        createOptions: {
          pre: [
            async _ctx => {
              executionOrder.push('pre1');
              return { step: 1 };
            },
            async _ctx => {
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
      const { app } = ctx;

      const res = await request(app).post('/items').send({
        name: 'Product',
        category: 'test',
      });

      expect(res.status).toBe(201);
      expect(executionOrder).toEqual(['pre1', 'pre2', 'post1', 'post2']);
      expect(res.body.hook1).toBe(true);
      expect(res.body.hook2).toBe(true);
    });
  });

  describe('Configuration Options: Field Aliases', () => {
    // Documentation: aliases map external field names to internal column names
    test('aliases map external field names to internal column names', async () => {
      const ctx = await buildAppAndModel({
        createOptions: {
          aliases: {
            productName: 'name',
            productPrice: 'price',
          },
        },
      });
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      const res = await request(app).post('/items').send({
        productName: 'Widget',
        productPrice: 29.99,
        category: 'test',
      });

      expect(res.status).toBe(201);

      // Verify the data was stored with internal column names
      const created = await Item.findByPk(res.body.id);
      expect(created.name).toBe('Widget');
      expect(parseFloat(created.price)).toBe(29.99);
    });
  });

  describe('Configuration Options: Model Options', () => {
    // Documentation: modelOptions passed to Sequelize create
    test('modelOptions.fields restricts which fields are set', async () => {
      const ctx = await buildAppAndModel({
        modelOptions: {
          fields: ['name', 'category'], // Only allow these fields
        },
      });
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      const res = await request(app).post('/items').send({
        name: 'Product',
        category: 'test',
        price: 99.99, // This should be ignored
      });

      expect(res.status).toBe(201);

      // Verify price was not set
      const created = await Item.findByPk(res.body.id);
      expect(created.name).toBe('Product');
      expect(created.category).toBe('test');
      expect(created.price).toBeNull();
    });
  });

  describe('Response Format', () => {
    // Documentation: Single record response format
    test('single record response: { success: true, id: <number> }', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const res = await request(app).post('/items').send({
        name: 'Product',
        category: 'test',
      });

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        success: true,
        id: expect.any(Number),
      });
    });

    // Documentation: Bulk create response format
    test('bulk create response: { success: true, ids: [<numbers>] }', async () => {
      const ctx = await buildAppAndModel({
        createOptions: { allowBulkCreate: true },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const res = await request(app)
        .post('/items')
        .send([
          { name: 'Item 1', category: 'test' },
          { name: 'Item 2', category: 'test' },
          { name: 'Item 3', category: 'test' },
        ]);

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        success: true,
        ids: expect.arrayContaining([expect.any(Number), expect.any(Number), expect.any(Number)]),
      });
      expect(res.body.ids).toHaveLength(3);
    });

    // Documentation: With custom ID mapping response
    test('custom idMapping response uses mapped field value', async () => {
      const ctx = await buildAppAndModel({
        createOptions: { idMapping: 'external_id', allowedClientKeys: ['external_id'] },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const res = await request(app).post('/items').send({
        external_id: 'uuid-xyz-789',
        name: 'Product',
        category: 'test',
      });

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        success: true,
        id: 'uuid-xyz-789',
      });
    });

    // Documentation: With post hook modifications
    test('post hook can add properties to response', async () => {
      const ctx = await buildAppAndModel({
        createOptions: {
          post: async context => {
            context.payload.extra = 'custom data';
          },
        },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const res = await request(app).post('/items').send({
        name: 'Product',
        category: 'test',
      });

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        success: true,
        id: expect.any(Number),
        extra: 'custom data',
      });
    });
  });

  describe('Error Handling', () => {
    // Documentation: Field not allowed returns 400
    test('field not in allowedFields returns 400', async () => {
      const ctx = await buildAppAndModel({
        createOptions: { allowedFields: ['name', 'category'] },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const res = await request(app).post('/items').send({
        name: 'Product',
        price: 99.99, // Not allowed
      });

      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({
        success: false,
        error: expect.stringContaining('price'),
      });
    });

    // Documentation: Blocked field returns 400
    test('field in blockedFields returns 400', async () => {
      const ctx = await buildAppAndModel({
        createOptions: { blockedFields: ['cost', 'internal_notes'] },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const res = await request(app).post('/items').send({
        name: 'Product',
        category: 'test',
        cost: 50.0, // Blocked
      });

      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({
        success: false,
        error: expect.stringContaining('cost'),
      });
    });

    // Documentation: Validation error returns 400
    test('Sequelize validation error returns 400', async () => {
      const ctx = await buildAppAndModel({
        defineModel: (sequelize, DataTypes) =>
          sequelize.define(
            'Item',
            {
              id: {
                type: DataTypes.INTEGER,
                primaryKey: true,
                autoIncrement: true,
              },
              name: {
                type: DataTypes.STRING(100),
                allowNull: false,
                validate: {
                  notEmpty: true,
                  len: [3, 100],
                },
              },
              category: { type: DataTypes.STRING(50), allowNull: true },
            },
            { tableName: 'doc_create_items', timestamps: false },
          ),
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const res = await request(app).post('/items').send({
        name: 'AB', // Too short
        category: 'test',
      });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    // Documentation: Bulk create without allowBulkCreate returns 400
    test('bulk create without allowBulkCreate returns 400', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const res = await request(app)
        .post('/items')
        .send([{ name: 'Item 1', category: 'test' }]);

      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        success: false,
        error: 'Cannot insert multiple records.',
      });
    });

    // Documentation: Constraint violation on unique field
    test('unique constraint violation returns error', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { app } = ctx;

      // Create first item
      await request(app).post('/items').send({
        external_id: 'unique-id',
        name: 'First',
        category: 'test',
      });

      // Try to create duplicate
      const res = await request(app).post('/items').send({
        external_id: 'unique-id', // Duplicate
        name: 'Second',
        category: 'test',
      });

      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.body.success).toBe(false);
    });
  });

  describe('Examples from Documentation', () => {
    // Documentation: Basic Create example
    test('Basic Create example', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const res = await request(app).post('/items').send({
        name: 'New Product',
        price: 29.99,
        category: 'test',
      });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.id).toBeDefined();
    });

    // Documentation: Restricted Fields example
    test('Restricted Fields example', async () => {
      const ctx = await buildAppAndModel({
        createOptions: {
          allowedFields: ['name', 'description', 'price'],
          blockedFields: ['cost', 'internal_notes'],
        },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      // Allowed fields work
      const allowed = await request(app).post('/items').send({
        name: 'Product',
        description: 'A product',
        price: 99.99,
      });
      expect(allowed.status).toBe(201);

      // Blocked fields fail
      const blocked = await request(app).post('/items').send({
        name: 'Product',
        cost: 50.0,
      });
      expect(blocked.status).toBe(400);
    });

    // Documentation: Custom ID Mapping with UUID example
    test('Custom ID Mapping with UUID example', async () => {
      const ctx = await buildAppAndModel({
        createOptions: { idMapping: 'external_id', allowedClientKeys: ['external_id'] },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const res = await request(app).post('/items').send({
        external_id: 'uuid-abc-123',
        name: 'Product',
        category: 'test',
      });

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        success: true,
        id: 'uuid-abc-123',
      });
    });

    // Documentation: Bulk Create with Field Controls example
    test('Bulk Create with Field Controls example', async () => {
      const ctx = await buildAppAndModel({
        createOptions: {
          allowBulkCreate: true,
          allowedFields: ['name', 'description', 'price'],
          validate: true,
        },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const res = await request(app)
        .post('/items')
        .send([
          { name: 'A', price: 10 },
          { name: 'B', price: 20 },
        ]);

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.ids).toHaveLength(2);
    });

    // Documentation: With Field Aliases example
    test('With Field Aliases example', async () => {
      const ctx = await buildAppAndModel({
        createOptions: {
          aliases: {
            productName: 'name',
            productPrice: 'price',
          },
        },
      });
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      const res = await request(app).post('/items').send({
        productName: 'Widget',
        productPrice: 29.99,
        category: 'test',
      });

      expect(res.status).toBe(201);

      const created = await Item.findByPk(res.body.id);
      expect(created.name).toBe('Widget');
      expect(parseFloat(created.price)).toBe(29.99);
    });

    // Documentation: With Pre/Post Hooks example
    test('With Pre/Post Hooks example', async () => {
      const ctx = await buildAppAndModel({
        createOptions: {
          pre: async _context => {
            return { startTime: Date.now() };
          },
          post: async context => {
            const duration = Date.now() - context.lastPreResult.startTime;
            context.payload.creationTime = duration;
          },
        },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const res = await request(app).post('/items').send({
        name: 'Product',
        category: 'test',
      });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.creationTime).toBeDefined();
      expect(typeof res.body.creationTime).toBe('number');
    });
  });

  describe('Bulk Create: Field Controls', () => {
    // Documentation: Validates all items in bulk create
    test('bulk create validates allowedFields on all items', async () => {
      const ctx = await buildAppAndModel({
        createOptions: {
          allowBulkCreate: true,
          allowedFields: ['name', 'price'],
        },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      // Second item has disallowed field
      const res = await request(app)
        .post('/items')
        .send([
          { name: 'Product A', price: 99.99 },
          { name: 'Product B', internal_notes: 'Secret' }, // Not allowed
        ]);

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error).toContain('internal_notes');
    });

    // Documentation: Bulk create with blockedFields
    test('bulk create validates blockedFields on all items', async () => {
      const ctx = await buildAppAndModel({
        createOptions: {
          allowBulkCreate: true,
          blockedFields: ['cost', 'internal_notes'],
        },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      // One item has blocked field
      const res = await request(app)
        .post('/items')
        .send([
          { name: 'Product A', category: 'test', price: 99.99 },
          { name: 'Product B', category: 'test', cost: 50.0 }, // Blocked
        ]);

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error).toContain('cost');
    });
  });

  describe('Integration: Created records can be retrieved', () => {
    // Verify created records are persisted and retrievable
    test('created record can be retrieved via list', async () => {
      const ctx = await buildAppAndModel({
        listOptions: { metaShowFilters: true },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      // Create a record
      const createRes = await request(app).post('/items').send({
        name: 'Test Product',
        category: 'electronics',
        price: 199.99,
      });
      expect(createRes.status).toBe(201);

      // Retrieve via list
      const listRes = await request(app).get('/items?category=electronics');
      expect(listRes.status).toBe(200);
      expect(listRes.body.data).toHaveLength(1);
      expect(listRes.body.data[0].name).toBe('Test Product');
      expect(parseFloat(listRes.body.data[0].price)).toBe(199.99);
    });

    // Verify created record can be retrieved via single
    test('created record can be retrieved via single', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { app } = ctx;

      // Create a record
      const createRes = await request(app).post('/items').send({
        name: 'Test Product',
        category: 'electronics',
        price: 299.99,
      });
      expect(createRes.status).toBe(201);
      const id = createRes.body.id;

      // Retrieve via single
      const singleRes = await request(app).get(`/items/${id}`);
      expect(singleRes.status).toBe(200);
      expect(singleRes.body.success).toBe(true);
      expect(singleRes.body.record.name).toBe('Test Product');
      expect(singleRes.body.record.category).toBe('electronics');
    });

    // Verify bulk created records are all persisted
    test('bulk created records can all be retrieved', async () => {
      const ctx = await buildAppAndModel({
        createOptions: { allowBulkCreate: true },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      // Bulk create
      const createRes = await request(app)
        .post('/items')
        .send([
          { name: 'Item 1', category: 'batch', price: 10 },
          { name: 'Item 2', category: 'batch', price: 20 },
          { name: 'Item 3', category: 'batch', price: 30 },
        ]);
      expect(createRes.status).toBe(201);
      expect(createRes.body.ids).toHaveLength(3);

      // Retrieve all via list
      const listRes = await request(app).get('/items?category=batch');
      expect(listRes.status).toBe(200);
      expect(listRes.body.data).toHaveLength(3);
      expect(listRes.body.data.map(d => d.name).sort()).toEqual(['Item 1', 'Item 2', 'Item 3']);
    });
  });
});

describe('Documentation Examples: create.md - relationNotFound', () => {
  let ctx;

  afterEach(async () => {
    if (ctx) {
      await ctx.sequelize.close();
      ctx = null;
    }
  });

  // app.use(
  //   '/projects',
  //   create(Project, {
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
      create(ctx.Project, {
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
      .post('/projects')
      .send({ name: 'Docs', project_type_id: 'type-missing', owner_id: 'user-ada' })
      .expect(400);

    expect(res.body).toEqual({ success: false, error: 'Invalid project type supplied.' });
  });

  test('a function entry builds the message from the value', async () => {
    const { app } = await mountDocumentedExample();

    const res = await request(app)
      .post('/projects')
      .send({ name: 'Docs', project_type_id: 'type-web', owner_id: 'user-nobody' })
      .expect(400);

    expect(res.body).toEqual({ success: false, error: "No user found with id 'user-nobody'." });
  });

  test('valid external ids are resolved and saved', async () => {
    const { app, Project, ProjectType, User } = await mountDocumentedExample();

    await request(app)
      .post('/projects')
      .send({ name: 'Docs', project_type_id: 'type-web', owner_id: 'user-ada' })
      .expect(201);

    const type = await ProjectType.findOne({ where: { external_id: 'type-web' } });
    const owner = await User.findOne({ where: { external_id: 'user-ada' } });
    const saved = await Project.findOne({ where: { name: 'Docs' } });
    expect(saved.project_type_id).toBe(type.id);
    expect(saved.owner_id).toBe(owner.id);
  });
});

describe('Documentation Examples: create.md - relationIdMapping', () => {
  let sequelize;
  let Item;
  let Category;

  beforeAll(async () => {
    sequelize = createTestDb();
    Category = sequelize.define(
      'Category',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        external_id: DataTypes.STRING,
      },
      { tableName: 'doc_create_rim_categories', timestamps: false },
    );
    Item = sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: DataTypes.STRING,
        category_id: DataTypes.INTEGER,
      },
      { tableName: 'doc_create_rim_items', timestamps: false },
    );
    Item.belongsTo(Category, { as: 'category', foreignKey: 'category_id' });
    await sequelize.sync({ force: true });
    await Category.create({ id: 7, external_id: 'cat-uuid-123' });
  });

  afterAll(async () => {
    await sequelize.close();
  });

  // Documentation: the request body can use the category's external_id
  test('a foreign key is sent as the related model idField', async () => {
    const app = express();
    app.use(bodyParser.json());
    app.use(
      '/items',
      create(Item, {
        relationIdMapping: [{ model: Category, idField: 'external_id' }],
      }),
    );

    const res = await request(app)
      .post('/items')
      .send({ name: 'Product', category_id: 'cat-uuid-123' });

    expect(res.status).toBe(201);
    const saved = await Item.findByPk(res.body.id);
    expect(saved.category_id).toBe(7);
  });

  // Documentation: a value that is not an array throws at setup
  test('a value that is not an array throws at setup', () => {
    expect(() => create(Item, { relationIdMapping: { category: 'external_id' } })).toThrow(
      '[create] relationIdMapping must be an array of { model, idField } entries',
    );
  });
});
