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

  describe('middleware from model config', () => {
    test('should apply middleware from model default config', async () => {
      const middlewareRan = [];

      const ModelWithMiddleware = sequelize.define(
        'ModelWithMiddleware',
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
          tableName: 'test_middleware',
          timestamps: false,
          apialize: {
            default: {
              middleware: [
                (req, res, next) => {
                  middlewareRan.push('model-default');
                  next();
                },
              ],
            },
          },
        }
      );

      await ModelWithMiddleware.sync({ force: true });

      const testApp = express();
      testApp.use(bodyParser.json());
      testApp.use('/items', create(ModelWithMiddleware));

      const createRes = await request(testApp)
        .post('/items')
        .send({ name: 'Test' });

      expect(createRes.status).toBe(201);
      expect(middlewareRan).toContain('model-default');
    });

    test('should merge middleware from model config with user middleware', async () => {
      const middlewareRan = [];

      const ModelWithMiddleware = sequelize.define(
        'ModelWithMiddleware2',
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
          tableName: 'test_middleware2',
          timestamps: false,
          apialize: {
            default: {
              middleware: [
                (req, res, next) => {
                  middlewareRan.push('model-middleware');
                  next();
                },
              ],
            },
          },
        }
      );

      await ModelWithMiddleware.sync({ force: true });

      const testApp = express();
      testApp.use(bodyParser.json());
      testApp.use(
        '/items',
        create(ModelWithMiddleware, {
          middleware: [
            (req, res, next) => {
              middlewareRan.push('user-middleware');
              next();
            },
          ],
        })
      );

      const createRes = await request(testApp)
        .post('/items')
        .send({ name: 'Test' });

      expect(createRes.status).toBe(201);
      // User middleware should override model middleware (last one wins)
      expect(middlewareRan).toContain('user-middleware');
    });
  });

  describe('hooks from model config', () => {
    test('should apply pre/post hooks from model default config', async () => {
      const hooksRan = [];

      const ModelWithHooks = sequelize.define(
        'ModelWithHooks',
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
          tableName: 'test_hooks',
          timestamps: false,
          apialize: {
            default: {
              pre: (_context) => {
                hooksRan.push('model-pre');
              },
              post: (_context) => {
                hooksRan.push('model-post');
              },
            },
          },
        }
      );

      await ModelWithHooks.sync({ force: true });

      const testApp = express();
      testApp.use(bodyParser.json());
      testApp.use('/items', create(ModelWithHooks));

      const createRes = await request(testApp)
        .post('/items')
        .send({ name: 'Test' });

      expect(createRes.status).toBe(201);
      expect(hooksRan).toEqual(['model-pre', 'model-post']);
    });
  });

  describe('custom apialize context', () => {
    test('should use non-default context for create operation hooks', async () => {
      const hooksRan = [];

      const CreateContextModel = sequelize.define(
        'CreateContextModel',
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
          tableName: 'create_context_model',
          timestamps: false,
          apialize: {
            create: {
              default: {
                pre: () => {
                  hooksRan.push('default-pre');
                },
                post: () => {
                  hooksRan.push('default-post');
                },
              },
              admin: {
                pre: () => {
                  hooksRan.push('admin-pre');
                },
                post: () => {
                  hooksRan.push('admin-post');
                },
              },
            },
          },
        }
      );

      await CreateContextModel.sync({ force: true });

      const testApp = express();
      testApp.use(bodyParser.json());

      // Create endpoint using default context
      testApp.use('/items', create(CreateContextModel));

      // Create endpoint using admin context
      testApp.use(
        '/admin-items',
        create(CreateContextModel, { apialize_context: 'admin' })
      );

      // Create using default context
      hooksRan.length = 0;
      const defaultRes = await request(testApp)
        .post('/items')
        .send({ name: 'Default Item' });
      expect(defaultRes.status).toBe(201);
      expect(hooksRan).toEqual(['default-pre', 'default-post']);

      // Create using admin context
      hooksRan.length = 0;
      const adminRes = await request(testApp)
        .post('/admin-items')
        .send({ name: 'Admin Item' });
      expect(adminRes.status).toBe(201);
      expect(hooksRan).toEqual(['admin-pre', 'admin-post']);
    });
  });

  afterAll(async () => {
    await sequelize.close();
  });
});
