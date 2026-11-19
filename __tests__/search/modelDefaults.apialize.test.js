const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const {
  _single,
  create,
  _list,
  _update,
  _patch,
  _destroy,
  search,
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

  describe('search operation with model config', () => {
    test('should use id_mapping from model config for search operation', async () => {
      app.use('/items', create(TestModel));
      app.use('/', search(TestModel, { path: '/search' }));

      // Create test records
      await request(app).post('/items').send({
        name: 'Apple',
        external_id: 'ext-search-1',
        category: 'Fruit',
      });
      await request(app).post('/items').send({
        name: 'Banana',
        external_id: 'ext-search-2',
        category: 'Fruit',
      });
      await request(app).post('/items').send({
        name: 'Carrot',
        external_id: 'ext-search-3',
        category: 'Vegetable',
      });

      // Search should normalize ids using external_id
      const searchRes = await request(app)
        .post('/search')
        .send({ filtering: { category: 'Fruit' } });

      expect(searchRes.status).toBe(200);
      expect(searchRes.body.success).toBe(true);
      expect(searchRes.body.data.length).toBe(2);
      expect(searchRes.body.data[0]).toHaveProperty('id');
      expect(searchRes.body.data[0]).not.toHaveProperty('external_id');
      expect(['ext-search-1', 'ext-search-2']).toContain(
        searchRes.body.data[0].id
      );
    });
  });

  afterAll(async () => {
    await sequelize.close();
  });
});
