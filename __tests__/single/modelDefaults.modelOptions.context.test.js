const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes, Op } = require('sequelize');
const {
  single,
  create,
  list,
  update,
  patch,
  destroy,
  search,
} = require('../../src');

describe('Model-based apialize model_options in context', () => {
  let sequelize;
  let TestModel;
  let app;

  beforeAll(async () => {
    sequelize = new Sequelize('sqlite::memory:', { logging: false });

    // Test model with apialize configuration including model_options at the context level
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
            id_mapping: 'external_id',
          },
          list: {
            default: {
              default_page_size: 50,
              default_order_by: 'name',
            },
            activeOnly: {
              // Active context with model_options
              model_options: {
                scopes: ['activeOnly'],
              },
            },
          },
          single: {
            default: {
              param_name: 'external_id',
            },
            featured: {
              // Featured context with model_options
              model_options: {
                scopes: ['featured'],
              },
            },
          },
        },
      }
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

  describe('model_options in single context', () => {
    test('should apply scopes from model_options in single featured context', async () => {
      app.use('/items', create(TestModel));
      app.use('/items', single(TestModel));
      app.use(
        '/featured-items',
        single(TestModel, { apialize_context: 'featured' })
      );

      // Create test records
      const activeRes = await request(app)
        .post('/items')
        .send({
          name: 'Featured Item',
          external_id: 'feat-1',
          is_featured: true,
        });
      expect(activeRes.status).toBe(201);

      const inactiveRes = await request(app)
        .post('/items')
        .send({
          name: 'Not Featured Item',
          external_id: 'not-feat-1',
          is_featured: false,
        });
      expect(inactiveRes.status).toBe(201);

      // Fetch featured item with default context (should work)
      const defaultRes = await request(app).get('/items/feat-1');
      expect(defaultRes.status).toBe(200);
      expect(defaultRes.body.record.name).toBe('Featured Item');

      // Fetch non-featured item with default context (should work)
      const nonFeaturedRes = await request(app).get('/items/not-feat-1');
      expect(nonFeaturedRes.status).toBe(200);
      expect(nonFeaturedRes.body.record.name).toBe('Not Featured Item');

      // Fetch featured item with featured context (should work)
      const featuredRes = await request(app).get('/featured-items/feat-1');
      expect(featuredRes.status).toBe(200);
      expect(featuredRes.body.record.name).toBe('Featured Item');

      // Fetch non-featured item with featured context (should NOT find it due to scope)
      const notFoundRes = await request(app).get('/featured-items/not-feat-1');
      expect(notFoundRes.status).toBe(404);
    });
  });

  describe('combined model_options and other apialize options', () => {
    test('should work with model_options alongside id_mapping and other options', async () => {
      const CombinedModel = sequelize.define(
        'CombinedModel',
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
          tableName: 'combined_models',
          timestamps: false,
          apialize: {
            single: {
              default: {
                id_mapping: 'external_id',
                param_name: 'external_id',
              },
              filtered: {
                id_mapping: 'external_id',
                param_name: 'external_id',
                model_options: {
                  scopes: ['activeOnly'],
                },
              },
            },
          },
        }
      );

      CombinedModel.addScope('activeOnly', {
        where: { status: 'active' },
      });

      await CombinedModel.sync({ force: true });

      const combinedApp = express();
      combinedApp.use(bodyParser.json());

      combinedApp.use('/items', create(CombinedModel));
      combinedApp.use('/items', single(CombinedModel));
      combinedApp.use(
        '/items-filtered',
        single(CombinedModel, { apialize_context: 'filtered' })
      );

      // Create test records
      await request(combinedApp)
        .post('/items')
        .send({
          name: 'Active Item',
          external_id: 'comb-active-1',
          status: 'active',
        });

      await request(combinedApp)
        .post('/items')
        .send({
          name: 'Inactive Item',
          external_id: 'comb-inactive-1',
          status: 'inactive',
        });

      // Default context should find both
      const activeRes = await request(combinedApp).get('/items/comb-active-1');
      expect(activeRes.status).toBe(200);

      const inactiveRes = await request(combinedApp).get(
        '/items/comb-inactive-1'
      );
      expect(inactiveRes.status).toBe(200);

      // Filtered context should only find active
      const filteredActiveRes = await request(combinedApp).get(
        '/items-filtered/comb-active-1'
      );
      expect(filteredActiveRes.status).toBe(200);

      const filteredInactiveRes = await request(combinedApp).get(
        '/items-filtered/comb-inactive-1'
      );
      expect(filteredInactiveRes.status).toBe(404);

      await CombinedModel.destroy({ where: {} });
    });
  });
});
