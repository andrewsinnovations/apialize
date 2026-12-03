const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { DataTypes, _Op } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { _single, create, list, _update, _patch, _destroy, _search } = require('../../src');

describe('Model-based apialize modelOptions in context', () => {
  let sequelize;
  let TestModel;
  let app;

  beforeAll(async () => {
    sequelize = createTestDb();

    // Test model with apialize configuration including modelOptions at the context level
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
        status: {
          type: DataTypes.STRING(50),
          defaultValue: 'active',
        },
        is_featured: {
          type: DataTypes.BOOLEAN,
          defaultValue: false,
        },
      },
      {
        tableName: 'test_models_model_options_context',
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
            activeOnly: {
              // Active context with modelOptions
              modelOptions: {
                scopes: ['activeOnly'],
              },
            },
          },
          single: {
            default: {
              paramName: 'external_id',
            },
            featured: {
              // Featured context with modelOptions
              modelOptions: {
                scopes: ['featured'],
              },
            },
          },
        },
      },
    );

    // Add scopes for testing
    TestModel.addScope('activeOnly', {
      where: { status: 'active' },
    });

    TestModel.addScope('featured', {
      where: { is_featured: true },
    });

    await sequelize.sync({ force: true });
  });

  beforeEach(async () => {
    await TestModel.destroy({ where: {} });
    app = express();
    app.use(bodyParser.json());
  });

  describe('modelOptions in list context', () => {
    test('should apply scopes from modelOptions in list activeOnly context', async () => {
      const testApp = express();
      testApp.use(bodyParser.json());
      testApp.use('/items', create(TestModel, { allowedClientKeys: ['external_id'] }));
      testApp.use('/items', list(TestModel));
      testApp.use('/items-active', list(TestModel, { apializeContext: 'activeOnly' }));

      // Create test records
      await request(testApp).post('/items').send({
        name: 'Active Item',
        external_id: 'active-1',
        status: 'active',
      });

      await request(testApp).post('/items').send({
        name: 'Inactive Item',
        external_id: 'inactive-1',
        status: 'inactive',
      });

      // List all items without context
      const allRes = await request(testApp).get('/items?api:pageSize=100');
      expect(allRes.status).toBe(200);
      expect(allRes.body.data).toHaveLength(2);

      // List with activeOnly context (should only show active items)
      const activeRes = await request(testApp).get('/items-active?api:pageSize=100');
      expect(activeRes.status).toBe(200);
      expect(activeRes.body.data).toHaveLength(1);
      expect(activeRes.body.data[0].name).toBe('Active Item');
    });
  });

  describe('modelOptions override with user-provided modelOptions', () => {
    test('should allow user-provided modelOptions to override context modelOptions', async () => {
      const testApp = express();
      testApp.use(bodyParser.json());
      testApp.use('/items', create(TestModel, { allowedClientKeys: ['external_id'] }));
      // List endpoint with user-provided modelOptions that overrides context
      testApp.use(
        '/items-override',
        list(TestModel, { apializeContext: 'activeOnly' }, { scopes: ['featured'] }),
      );

      // Create test records
      await request(testApp).post('/items').send({
        name: 'Active Featured Item',
        external_id: 'active-feat-1',
        status: 'active',
        is_featured: true,
      });

      await request(testApp).post('/items').send({
        name: 'Active Not Featured Item',
        external_id: 'active-not-feat-1',
        status: 'active',
        is_featured: false,
      });

      await request(testApp).post('/items').send({
        name: 'Inactive Featured Item',
        external_id: 'inactive-feat-1',
        status: 'inactive',
        is_featured: true,
      });

      // User-provided modelOptions should override context modelOptions
      // So it should apply 'featured' scope instead of 'activeOnly'
      const overrideRes = await request(testApp).get('/items-override?api:pageSize=100');
      expect(overrideRes.status).toBe(200);
      // Should only return featured items (2 items: both active and inactive featured)
      expect(overrideRes.body.data).toHaveLength(2);
      expect(overrideRes.body.data.every(r => r.is_featured)).toBe(true);
    });
  });

  describe('modelOptions merge with default context', () => {
    test('should merge modelOptions from global default and operation default', async () => {
      const MergedModel = sequelize.define(
        'MergedModel',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          external_id: {
            type: DataTypes.STRING(50),
            allowNull: false,
          },
          name: {
            type: DataTypes.STRING(100),
            allowNull: false,
          },
          status: {
            type: DataTypes.STRING(50),
            defaultValue: 'active',
          },
        },
        {
          tableName: 'merged_models',
          timestamps: false,
          apialize: {
            default: {
              idMapping: 'external_id',
              modelOptions: {
                scopes: ['activeOnly'],
              },
            },
            list: {
              default: {
                // Can add more modelOptions here
              },
            },
          },
        },
      );

      MergedModel.addScope('activeOnly', {
        where: { status: 'active' },
      });

      await MergedModel.sync({ force: true });

      const mergedApp = express();
      mergedApp.use(bodyParser.json());

      mergedApp.use('/items', create(MergedModel, { allowedClientKeys: ['external_id'] }));
      mergedApp.use('/items', list(MergedModel));

      // Create test records
      await request(mergedApp).post('/items').send({
        name: 'Active Item',
        external_id: 'merged-active-1',
        status: 'active',
      });

      await request(mergedApp).post('/items').send({
        name: 'Inactive Item',
        external_id: 'merged-inactive-1',
        status: 'inactive',
      });

      // Global default modelOptions should apply scope
      const listRes = await request(mergedApp).get('/items?api:pageSize=100');
      expect(listRes.status).toBe(200);
      // Should only show active items due to global default scope
      expect(listRes.body.data).toHaveLength(1);
      expect(listRes.body.data[0].status).toBe('active');

      await MergedModel.destroy({ where: {} });
    });
  });
});
