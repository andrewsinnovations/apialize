const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const {
  _single,
  create,
  list,
  _update,
  _patch,
  _destroy,
  _search,
} = require('../../src');

describe('Model-based apialize configuration', () => {
  let sequelize;
  let TestModel;
  let app;

  beforeAll(async () => {
    sequelize = createTestDb();

    // Test model with apialize configuration at the model level
    TestModel = sequelize.define(
      'TestModel',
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
        category: {
          type: DataTypes.STRING(50),
          allowNull: true,
        },
      },
      {
        tableName: 'test_models',
        timestamps: false,
        apialize: {
          default: {
            id_mapping: 'external_id',
          },
          list: {
            default: {
              default_page_size: 50,
              default_order_by: 'name',
            },
          },
          single: {
            default: {
              param_name: 'external_id',
            },
          },
          create: {
            default: {
              validate: true,
            },
          },
        },
      }
    );

    await sequelize.sync({ force: true });
  });

  beforeEach(async () => {
    await TestModel.destroy({ where: {} });
    app = express();
    app.use(bodyParser.json());
  });

  describe('operation-specific configuration', () => {
    test('should use default_page_size from model config for list operation', async () => {
      app.use('/items', create(TestModel));
      app.use('/items', list(TestModel));

      // Create multiple test records
      for (let i = 1; i <= 60; i++) {
        await request(app)
          .post('/items')
          .send({ name: `Item ${i}`, external_id: `ext-${i}` });
      }

      // List should use default_page_size: 50 from model config
      const listRes = await request(app).get('/items');
      expect(listRes.status).toBe(200);
      expect(listRes.body.success).toBe(true);
      expect(listRes.body.data.length).toBe(50);
      expect(listRes.body.meta.paging.count).toBe(60);
    });

    test('should use default_order_by from model config for list operation', async () => {
      app.use('/items', create(TestModel));
      app.use('/items', list(TestModel));

      // Create test records in random order
      await request(app)
        .post('/items')
        .send({ name: 'Zebra', external_id: 'ext-1' });
      await request(app)
        .post('/items')
        .send({ name: 'Apple', external_id: 'ext-2' });
      await request(app)
        .post('/items')
        .send({ name: 'Mango', external_id: 'ext-3' });

      // List should be ordered by name (from model config)
      const listRes = await request(app).get('/items');
      expect(listRes.status).toBe(200);
      expect(listRes.body.success).toBe(true);
      expect(listRes.body.data[0].name).toBe('Apple');
      expect(listRes.body.data[1].name).toBe('Mango');
      expect(listRes.body.data[2].name).toBe('Zebra');
    });
  });

  describe('user options override model configuration', () => {
    test('should allow user to override default_page_size from model config', async () => {
      app.use('/items', create(TestModel));
      // Override model config with explicit default_page_size: 10
      app.use('/items', list(TestModel, { default_page_size: 10 }));

      // Create 20 test records
      for (let i = 1; i <= 20; i++) {
        await request(app)
          .post('/items')
          .send({ name: `Item ${i}`, external_id: `ext-${i}` });
      }

      // List should use user-provided default_page_size: 10
      const listRes = await request(app).get('/items');
      expect(listRes.status).toBe(200);
      expect(listRes.body.success).toBe(true);
      expect(listRes.body.data.length).toBe(10);
      expect(listRes.body.meta.paging.count).toBe(20);
    });
  });

  describe('custom apialize context', () => {
    test('should use non-default context for list operation', async () => {
      const ListContextModel = sequelize.define(
        'ListContextModel',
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
        },
        {
          tableName: 'list_context_model',
          timestamps: false,
          apialize: {
            list: {
              default: {
                default_page_size: 10,
              },
              large: {
                default_page_size: 100,
              },
            },
          },
        }
      );

      await ListContextModel.sync({ force: true });

      // Create 50 test records
      for (let i = 1; i <= 50; i++) {
        await ListContextModel.create({ name: `Item ${i}` });
      }

      const testApp = express();
      testApp.use(bodyParser.json());

      // List endpoint using default context
      testApp.use('/items', list(ListContextModel));

      // List endpoint using large context
      testApp.use(
        '/large-items',
        list(ListContextModel, { apialize_context: 'large' })
      );

      // Fetch using default context (should get 10 items)
      const defaultRes = await request(testApp).get('/items');
      expect(defaultRes.status).toBe(200);
      expect(defaultRes.body.data.length).toBe(10);

      // Fetch using large context (should get 50 items)
      const largeRes = await request(testApp).get('/large-items');
      expect(largeRes.status).toBe(200);
      expect(largeRes.body.data.length).toBe(50);
    });
  });

  afterAll(async () => {
    await sequelize.close();
  });
});
