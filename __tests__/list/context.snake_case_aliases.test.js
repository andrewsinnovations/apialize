const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const { list } = require('../../src');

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
    test('should be available in list pre and post hooks', async () => {
      await Item.bulkCreate([
        { external_id: 'ext-6', name: 'Item 1' },
        { external_id: 'ext-7', name: 'Item 2' },
      ]);

      let preIdMapping;
      let postIdMapping;

      app.use(
        '/items',
        list(Item, {
          id_mapping: 'external_id',
          pre: async (context) => {
            preIdMapping = context.id_mapping;
            expect(context.id_mapping).toBe('external_id');
          },
          post: async (context) => {
            postIdMapping = context.id_mapping;
            expect(context.id_mapping).toBe('external_id');
          },
        })
      );

      const res = await request(app).get('/items');

      expect(res.status).toBe(200);
      expect(preIdMapping).toBe('external_id');
      expect(postIdMapping).toBe('external_id');
    });
  });

  describe('model_options snake_case alias', () => {
    test('should be available in list pre and post hooks with scopes', async () => {
      await Item.bulkCreate([
        { external_id: 'ext-12', name: 'Item 1', status: 'active' },
        { external_id: 'ext-13', name: 'Item 2', status: 'inactive' },
      ]);

      let preModelOptions;
      let postModelOptions;

      const testModelOptions = {
        attributes: ['id', 'name', 'status'],
        where: { status: 'active' },
      };

      app.use(
        '/items',
        list(
          Item,
          {
            pre: async (context) => {
              preModelOptions = context.model_options;
              expect(context.model_options).toBeDefined();
              expect(context.model_options.attributes).toEqual([
                'id',
                'name',
                'status',
              ]);
            },
            post: async (context) => {
              postModelOptions = context.model_options;
              expect(context.model_options).toBeDefined();
            },
          },
          testModelOptions
        )
      );

      const res = await request(app).get('/items');

      expect(res.status).toBe(200);
      expect(preModelOptions).toBeDefined();
      expect(postModelOptions).toBeDefined();
    });
  });
});
