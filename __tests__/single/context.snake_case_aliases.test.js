const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const { single } = require('../../src');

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
    test('should be available in single pre and post hooks', async () => {
      const _created = await Item.create({
        external_id: 'ext-8',
        name: 'Single Item',
      });

      let preIdMapping;
      let postIdMapping;

      app.use(
        '/items',
        single(Item, {
          id_mapping: 'external_id',
          param_name: 'id',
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

      const res = await request(app).get('/items/ext-8');

      expect(res.status).toBe(200);
      expect(preIdMapping).toBe('external_id');
      expect(postIdMapping).toBe('external_id');
    });
  });

  describe('model_options snake_case alias', () => {
    test('should be available in single hooks', async () => {
      const created = await Item.create({
        external_id: 'ext-14',
        name: 'Single Test',
        status: 'active',
      });

      let preModelOptions;
      let postModelOptions;

      const testModelOptions = {
        attributes: ['id', 'external_id', 'name'],
      };

      app.use(
        '/items',
        single(
          Item,
          {
            pre: async (context) => {
              preModelOptions = context.model_options;
              expect(context.model_options).toBeDefined();
              expect(context.model_options).toBe(context.modelOptions);
            },
            post: async (context) => {
              postModelOptions = context.model_options;
              expect(context.model_options).toBeDefined();
            },
          },
          testModelOptions
        )
      );

      const res = await request(app).get(`/items/${created.id}`);

      expect(res.status).toBe(200);
      expect(preModelOptions).toBeDefined();
      expect(postModelOptions).toBeDefined();
    });
  });
});
