const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const { create, update, patch, single } = require('../../src');

describe('Allowed and Blocked Fields Configuration', () => {
  let sequelize;

  afterEach(async () => {
    if (sequelize) {
      await sequelize.close();
      sequelize = null;
    }
  });

  async function buildAppAndModel(
    createOptions = {},
    updateOptions = {},
    patchOptions = {}
  ) {
    sequelize = createTestDb();

    const Item = sequelize.define(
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
        },
        description: {
          type: DataTypes.TEXT,
          allowNull: true,
        },
        price: {
          type: DataTypes.DECIMAL(10, 2),
          allowNull: true,
        },
        cost: {
          type: DataTypes.DECIMAL(10, 2),
          allowNull: true,
        },
        internal_notes: {
          type: DataTypes.TEXT,
          allowNull: true,
        },
        status: {
          type: DataTypes.STRING(20),
          allowNull: true,
        },
      },
      {
        tableName: 'items',
        timestamps: false,
      }
    );

    await sequelize.sync({ force: true });

    const app = express();
    app.use(bodyParser.json());

    app.use('/items', create(Item, createOptions));
    app.use('/items', update(Item, updateOptions));
    app.use('/items', patch(Item, patchOptions));
    app.use('/items', single(Item)); // For GET operations

    return { Item, app };
  }

  describe('CREATE operation with allowed_fields', () => {
    test('allows creating with fields in allowed_fields list', async () => {
      const { Item, app } = await buildAppAndModel({
        allowed_fields: ['name', 'description', 'price'],
      });

      const res = await request(app).post('/items').send({
        name: 'Product A',
        description: 'A great product',
        price: 99.99,
      });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.id).toBeDefined();

      const item = await Item.findByPk(res.body.id);
      expect(item.name).toBe('Product A');
      expect(item.description).toBe('A great product');
      expect(parseFloat(item.price)).toBe(99.99);
    });

    test('returns 400 when creating with field not in allowed_fields list', async () => {
      const { app } = await buildAppAndModel({
        allowed_fields: ['name', 'description'],
      });

      const res = await request(app).post('/items').send({
        name: 'Product A',
        price: 99.99, // Not in allowed list
      });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error).toContain('price');
    });

    test('allows all fields when allowed_fields is null', async () => {
      const { _Item, app } = await buildAppAndModel({
        allowed_fields: null,
      });

      const res = await request(app).post('/items').send({
        name: 'Product A',
        description: 'Description',
        price: 99.99,
        cost: 50.0,
        internal_notes: 'Internal info',
      });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
    });
  });

  describe('CREATE operation with blocked_fields', () => {
    test('blocks creating with fields in blocked_fields list', async () => {
      const { app } = await buildAppAndModel({
        blocked_fields: ['cost', 'internal_notes'],
      });

      const res = await request(app).post('/items').send({
        name: 'Product A',
        cost: 50.0, // Blocked field
      });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error).toContain('cost');
    });

    test('allows creating with fields not in blocked_fields list', async () => {
      const { _Item, app } = await buildAppAndModel({
        blocked_fields: ['cost', 'internal_notes'],
      });

      const res = await request(app).post('/items').send({
        name: 'Product A',
        description: 'Description',
        price: 99.99,
      });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
    });
  });

  describe('CREATE operation with both allowed and blocked fields', () => {
    test('blocked_fields takes precedence over allowed_fields', async () => {
      const { app } = await buildAppAndModel({
        allowed_fields: ['name', 'description', 'price', 'cost'],
        blocked_fields: ['cost'], // cost is in both - should be blocked
      });

      // Should allow price
      const res1 = await request(app).post('/items').send({
        name: 'Product A',
        price: 99.99,
      });
      expect(res1.status).toBe(201);

      // Should block cost
      const res2 = await request(app).post('/items').send({
        name: 'Product B',
        cost: 50.0,
      });
      expect(res2.status).toBe(400);
      expect(res2.body.error).toContain('cost');
    });
  });

  describe('CREATE operation bulk insert with field controls', () => {
    test('validates all items in bulk create', async () => {
      const { app } = await buildAppAndModel({
        allow_bulk_create: true,
        allowed_fields: ['name', 'price'],
      });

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
  });

  describe('Programmatic field setting should bypass restrictions', () => {
    test('middleware can set blocked fields on CREATE', async () => {
      const { Item, app } = await buildAppAndModel(
        {
          blocked_fields: ['cost', 'internal_notes'],
          middleware: [
            (req, res, next) => {
              // Middleware can set blocked fields programmatically using set_multiple_values
              req.apialize.set_multiple_values({
                cost: 25.0,
                internal_notes: 'Set by middleware',
              });
              next();
            },
          ],
        },
        {},
        {}
      );

      const res = await request(app).post('/items').send({
        name: 'Product A',
        price: 99.99,
      });

      expect(res.status).toBe(201);
      const item = await Item.findByPk(res.body.id);
      expect(parseFloat(item.cost)).toBe(25.0);
      expect(item.internal_notes).toBe('Set by middleware');
    });

    test('pre-hook can set blocked fields on CREATE', async () => {
      const { Item, app } = await buildAppAndModel(
        {
          blocked_fields: ['internal_notes'],
          pre: async (req, _context) => {
            // Pre-hook can set blocked fields
            req.apialize.set_value('internal_notes', 'Set in pre-hook');
          },
        },
        {},
        {}
      );

      const res = await request(app).post('/items').send({
        name: 'Product B',
        price: 49.99,
      });

      expect(res.status).toBe(201);
      const item = await Item.findByPk(res.body.id);
      expect(item.internal_notes).toBe('Set in pre-hook');
    });

    test('user cannot set blocked field even if middleware sets allowed field', async () => {
      const { _Item, app } = await buildAppAndModel(
        {
          blocked_fields: ['cost'],
          middleware: [
            (req, res, next) => {
              // Middleware sets an allowed field
              req.apialize.set_value('description', 'Set by middleware');
              next();
            },
          ],
        },
        {},
        {}
      );

      // User tries to set blocked field - should still fail
      const res = await request(app).post('/items').send({
        name: 'Product C',
        cost: 50.0, // Blocked
      });

      expect(res.status).toBe(400);
      expect(res.body.error).toContain('cost');
    });
  });
});
