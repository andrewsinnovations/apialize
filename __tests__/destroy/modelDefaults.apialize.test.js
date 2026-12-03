const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { single, create, _list, _update, _patch, destroy, _search } = require('../../src');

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
    test('should use idMapping from model default for destroy operation', async () => {
      app.use('/items', create(TestModel, { allowedClientKeys: ['external_id'] }));
      app.use('/items', single(TestModel));
      app.use('/items', destroy(TestModel));

      // Create a test record
      const createRes = await request(app)
        .post('/items')
        .send({ name: 'To Delete', external_id: 'ext-delete' });

      expect(createRes.status).toBe(201);

      // Delete using external_id (from model config)
      const deleteRes = await request(app).delete('/items/ext-delete');

      expect(deleteRes.status).toBe(200);
      expect(deleteRes.body).toMatchObject({
        success: true,
        id: 'ext-delete',
      });

      // Verify deletion
      const getRes = await request(app).get('/items/ext-delete');
      expect(getRes.status).toBe(404);
    });
  });

  afterAll(async () => {
    await sequelize.close();
  });
});
