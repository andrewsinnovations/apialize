const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { create } = require('../../src');

describe('All operations with apialize_context', () => {
  let sequelize;
  let TestModel;
  let app;

  beforeAll(async () => {
    sequelize = createTestDb();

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
          allowNull: false,
        },
        alt_id: {
          type: DataTypes.STRING(50),
          allowNull: false,
        },
        name: {
          type: DataTypes.STRING(100),
          allowNull: false,
        },
      },
      {
        tableName: 'test_models',
        timestamps: false,
        apialize: {
          default: {
            id_mapping: 'external_id',
          },
          create: {
            default: {
              validate: true,
            },
            admin: {
              validate: false,
            },
          },
          single: {
            default: {
              param_name: 'external_id',
            },
            alternate: {
              id_mapping: 'alt_id',
              param_name: 'alt_id',
            },
          },
          update: {
            default: {
              validate: true,
            },
            admin: {
              validate: false,
            },
          },
          patch: {
            default: {
              validate: true,
            },
            admin: {
              validate: false,
            },
          },
          destroy: {
            default: {
              pre: [],
            },
            admin: {
              pre: [
                ctx => {
                  ctx._adminDestroy = true;
                },
              ],
            },
          },
          list: {
            default: {
              default_page_size: 10,
            },
            large: {
              default_page_size: 100,
            },
          },
          search: {
            default: {
              default_page_size: 10,
            },
            large: {
              default_page_size: 100,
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

  afterAll(async () => {
    await sequelize.close();
  });

  test('create operation should support apialize_context', async () => {
    const hooksCalled = { default: false, admin: false };

    // Default context
    app.use(
      '/items',
      create(TestModel, {
        post: () => {
          hooksCalled.default = true;
        },
      }),
    );

    // Admin context
    app.use(
      '/admin-items',
      create(TestModel, {
        apialize_context: 'admin',
        post: () => {
          hooksCalled.admin = true;
        },
      }),
    );

    // Create with default context
    const defaultRes = await request(app)
      .post('/items')
      .send({ name: 'Item 1', external_id: 'EXT-001', alt_id: 'ALT-001' });
    expect(defaultRes.status).toBe(201);
    expect(hooksCalled.default).toBe(true);

    // Create with admin context
    const adminRes = await request(app)
      .post('/admin-items')
      .send({ name: 'Item 2', external_id: 'EXT-002', alt_id: 'ALT-002' });
    expect(adminRes.status).toBe(201);
    expect(hooksCalled.admin).toBe(true);
  });
});
