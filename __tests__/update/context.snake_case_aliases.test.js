const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const { update } = require('../../src');

describe('Context snake_case aliases', () => {
  let sequelize;
  let Item;
  let app;

  beforeAll(async () => {
    sequelize = createTestDb();

    Item = sequelize.define(
      'Item',
      {
        id: {
          type: DataTypes.INTEGER,
          primaryKey: true,
          autoIncrement: true,
        },
        external_id: {
          type: DataTypes.STRING(50),
          unique: true,
          allowNull: false,
        },
        name: {
          type: DataTypes.STRING(100),
          allowNull: false,
        },
        status: {
          type: DataTypes.STRING(50),
          allowNull: true,
        },
      },
      { tableName: 'items', timestamps: false }
    );

    await sequelize.sync({ force: true });
  });

  afterAll(async () => {
    if (sequelize) {
      await sequelize.close();
    }
  });

  beforeEach(async () => {
    await Item.destroy({ where: {} });
    app = express();
    app.use(bodyParser.json());
  });

  describe('id_mapping snake_case alias', () => {
    test('should be available in update pre hook', async () => {
      const _created = await Item.create({
        external_id: 'ext-3',
        name: 'Original',
      });

      let capturedIdMapping;

      app.use(
        '/items',
        update(Item, {
          id_mapping: 'external_id',
          pre: async (context) => {
            capturedIdMapping = context.id_mapping;
            expect(context.id_mapping).toBe('external_id');
            expect(context.idMapping).toBe('external_id');
          },
        })
      );

      const res = await request(app)
        .put('/items/ext-3')
        .send({ external_id: 'ext-3', name: 'Updated' });

      expect(res.status).toBe(200);
      expect(capturedIdMapping).toBe('external_id');
    });
  });

  describe('model_options snake_case alias', () => {
    test('should be available in update post hook', async () => {
      const created = await Item.create({
        external_id: 'ext-11',
        name: 'Original',
        status: 'active',
      });

      let capturedModelOptions;

      const testModelOptions = {
        attributes: ['id', 'name'],
      };

      app.use(
        '/items',
        update(
          Item,
          {
            post: async (context) => {
              capturedModelOptions = context.model_options;
              expect(context.model_options).toBeDefined();
              expect(context.modelOptions).toBeDefined();
              expect(context.model_options).toBe(context.modelOptions);
            },
          },
          testModelOptions
        )
      );

      const res = await request(app)
        .put(`/items/${created.id}`)
        .send({ external_id: 'ext-11', name: 'Updated' });

      expect(res.status).toBe(200);
      expect(capturedModelOptions).toBeDefined();
    });
  });
});
