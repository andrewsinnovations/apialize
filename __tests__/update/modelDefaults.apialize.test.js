const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { single, create, _list, update, _patch, _destroy, _search } = require('../../src');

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
            idMapping: 'external_id',
          },
          list: {
            default: {
              defaultPageSize: 50,
              defaultOrderBy: 'name',
            },
          },
          single: {
            default: {
              paramName: 'external_id',
            },
          },
          create: {
            default: {
              validate: true,
            },
          },
        },
      },
    );

    await sequelize.sync({ force: true });
  });

  beforeEach(async () => {
    await TestModel.destroy({ where: {} });
    app = express();
    app.use(bodyParser.json());
  });

  describe('default configuration (applied to all operations)', () => {
    test('should use idMapping from model default for update operation', async () => {
      app.use('/items', create(TestModel, { allowedClientKeys: ['external_id'] }));
      app.use('/items', single(TestModel));
      app.use('/items', update(TestModel));

      // Create a test record
      const createRes = await request(app)
        .post('/items')
        .send({ name: 'Original Name', external_id: 'ext-456' });

      expect(createRes.status).toBe(201);

      // Update using external_id (from model config)
      const updateRes = await request(app)
        .put('/items/ext-456')
        .send({ name: 'Updated Name', external_id: 'ext-456' });

      expect(updateRes.status).toBe(200);
      expect(updateRes.body).toMatchObject({
        success: true,
      });

      // Verify the update worked by fetching the record
      const getRes = await request(app).get('/items/ext-456');
      expect(getRes.status).toBe(200);
      expect(getRes.body.record.name).toBe('Updated Name');
    });
  });

  afterAll(async () => {
    await sequelize.close();
  });
});
