const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const {
  single,
  create,
  _list,
  _update,
  patch,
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

  describe('default configuration (applied to all operations)', () => {
    test('should use id_mapping from model default for patch operation', async () => {
      app.use('/items', create(TestModel));
      app.use('/items', single(TestModel));
      app.use('/items', patch(TestModel));

      // Create a test record
      const createRes = await request(app)
        .post('/items')
        .send({ name: 'Original Name', external_id: 'ext-789', category: 'A' });

      expect(createRes.status).toBe(201);

      // Patch using external_id (from model config)
      const patchRes = await request(app)
        .patch('/items/ext-789')
        .send({ category: 'B' });

      expect(patchRes.status).toBe(200);
      expect(patchRes.body).toMatchObject({
        success: true,
      });

      // Verify the patch worked by fetching the record
      const getRes = await request(app).get('/items/ext-789');
      expect(getRes.status).toBe(200);
      expect(getRes.body.record.category).toBe('B');
    });
  });

  afterAll(async () => {
    await sequelize.close();
  });
});
