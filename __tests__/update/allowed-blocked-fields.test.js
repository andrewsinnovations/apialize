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

  describe('UPDATE operation with allowed_fields', () => {
    test('allows updating with fields in allowed_fields list', async () => {
      const { Item, app } = await buildAppAndModel(
        {},
        { allowed_fields: ['name', 'description', 'price'] },
        {}
      );

      // Create an item first
      const item = await Item.create({
        name: 'Original',
        description: 'Old description',
        price: 50.0,
        cost: 25.0,
      });

      const res = await request(app).put(`/items/${item.id}`).send({
        name: 'Updated',
        description: 'New description',
        price: 75.0,
        // cost and internal_notes will get defaults/null
        // status will get defaults/null
      });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const updated = await Item.findByPk(item.id);
      expect(updated.name).toBe('Updated');
      expect(updated.description).toBe('New description');
      expect(parseFloat(updated.price)).toBe(75.0);
    });

    test('returns 400 when updating with field not in allowed_fields list', async () => {
      const { Item, app } = await buildAppAndModel(
        {},
        { allowed_fields: ['name', 'description'] },
        {}
      );

      const item = await Item.create({
        name: 'Original',
        price: 50.0,
      });

      const res = await request(app).put(`/items/${item.id}`).send({
        name: 'Updated',
        description: 'New description',
        price: 75.0, // Not allowed
      });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error).toContain('price');
    });
  });

  describe('UPDATE operation with blocked_fields', () => {
    test('blocks updating with fields in blocked_fields list', async () => {
      const { Item, app } = await buildAppAndModel(
        {},
        { blocked_fields: ['cost', 'internal_notes'] },
        {}
      );

      const item = await Item.create({
        name: 'Original',
        cost: 25.0,
      });

      const res = await request(app).put(`/items/${item.id}`).send({
        name: 'Updated',
        cost: 30.0, // Blocked
      });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error).toContain('cost');
    });
  });

  describe('Programmatic field setting should bypass restrictions', () => {
    test('middleware can set non-allowed fields on UPDATE', async () => {
      const { Item, app } = await buildAppAndModel(
        {},
        {
          allowed_fields: ['name', 'description'],
          middleware: [
            (req, res, next) => {
              // Middleware can set fields not in allowed list
              req.apialize.set_value('cost', 30.0);
              next();
            },
          ],
        },
        {}
      );

      const item = await Item.create({
        name: 'Original',
        cost: 20.0,
      });

      const res = await request(app).put(`/items/${item.id}`).send({
        name: 'Updated',
        description: 'New description',
      });

      expect(res.status).toBe(200);
      const updated = await Item.findByPk(item.id);
      expect(parseFloat(updated.cost)).toBe(30.0);
    });
  });
});
