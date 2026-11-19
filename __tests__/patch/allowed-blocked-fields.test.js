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

  describe('PATCH operation with allowed_fields', () => {
    test('allows patching with fields in allowed_fields list', async () => {
      const { Item, app } = await buildAppAndModel(
        {},
        {},
        { allowed_fields: ['description', 'status'] }
      );

      const item = await Item.create({
        name: 'Original',
        description: 'Old',
        status: 'draft',
      });

      const res = await request(app).patch(`/items/${item.id}`).send({
        status: 'published',
      });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const updated = await Item.findByPk(item.id);
      expect(updated.status).toBe('published');
      expect(updated.name).toBe('Original'); // Unchanged
    });

    test('returns 400 when patching with field not in allowed_fields list', async () => {
      const { Item, app } = await buildAppAndModel(
        {},
        {},
        { allowed_fields: ['description'] }
      );

      const item = await Item.create({
        name: 'Original',
        status: 'draft',
      });

      const res = await request(app).patch(`/items/${item.id}`).send({
        status: 'published', // Not allowed
      });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error).toContain('status');
    });
  });

  describe('PATCH operation with blocked_fields', () => {
    test('blocks patching with fields in blocked_fields list', async () => {
      const { Item, app } = await buildAppAndModel(
        {},
        {},
        { blocked_fields: ['internal_notes', 'cost'] }
      );

      const item = await Item.create({
        name: 'Original',
        internal_notes: 'Secret',
      });

      const res = await request(app).patch(`/items/${item.id}`).send({
        internal_notes: 'New secret', // Blocked
      });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error).toContain('internal_notes');
    });

    test('allows patching fields not in blocked_fields list', async () => {
      const { Item, app } = await buildAppAndModel(
        {},
        {},
        { blocked_fields: ['cost'] }
      );

      const item = await Item.create({
        name: 'Original',
        description: 'Old',
      });

      const res = await request(app).patch(`/items/${item.id}`).send({
        description: 'New',
      });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const updated = await Item.findByPk(item.id);
      expect(updated.description).toBe('New');
    });
  });

  describe('Different configurations per operation', () => {
    test('can have different field controls for create, update, and patch', async () => {
      const { _Item, app } = await buildAppAndModel(
        { allowed_fields: ['name', 'description', 'price'] }, // CREATE
        { allowed_fields: ['description', 'price'] }, // UPDATE
        { allowed_fields: ['status'] } // PATCH
      );

      // CREATE allows name, description, price
      const createRes = await request(app).post('/items').send({
        name: 'Product A',
        description: 'Great product',
        price: 99.99,
      });
      expect(createRes.status).toBe(201);
      const itemId = createRes.body.id;

      // UPDATE does not allow name (only description, price)
      const updateRes = await request(app).put(`/items/${itemId}`).send({
        name: 'Updated Name',
        description: 'Updated description',
        price: 89.99,
      });
      expect(updateRes.status).toBe(400);
      expect(updateRes.body.error).toContain('name');

      // PATCH only allows status
      const patchRes = await request(app).patch(`/items/${itemId}`).send({
        status: 'active',
      });
      expect(patchRes.status).toBe(200);

      const patchRes2 = await request(app).patch(`/items/${itemId}`).send({
        price: 79.99, // Not allowed in PATCH
      });
      expect(patchRes2.status).toBe(400);
      expect(patchRes2.body.error).toContain('price');
    });
  });

  describe('Programmatic field setting should bypass restrictions', () => {
    test('pre-hook can set blocked fields on PATCH', async () => {
      const { Item, app } = await buildAppAndModel(
        {},
        {},
        {
          blocked_fields: ['cost'],
          pre: async (req, _context) => {
            // Pre-hook can set blocked fields
            req.apialize.set_value('cost', 35.0);
          },
        }
      );

      const item = await Item.create({
        name: 'Original',
        cost: 20.0,
      });

      const res = await request(app).patch(`/items/${item.id}`).send({
        description: 'Updated description',
      });

      expect(res.status).toBe(200);
      const updated = await Item.findByPk(item.id);
      expect(parseFloat(updated.cost)).toBe(35.0);
      expect(updated.description).toBe('Updated description');
    });
  });
});
