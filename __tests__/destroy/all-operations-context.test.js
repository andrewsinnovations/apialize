const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { destroy } = require('../../src');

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
                (ctx) => {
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
      }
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

  test('destroy operation should support apialize_context', async () => {
    await TestModel.create({
      name: 'To Delete 1',
      external_id: 'EXT-001',
      alt_id: 'ALT-001',
    });
    await TestModel.create({
      name: 'To Delete 2',
      external_id: 'EXT-002',
      alt_id: 'ALT-002',
    });

    const hooksCalled = { default: false, admin: false };

    // Default context
    app.use(
      '/items',
      destroy(TestModel, {
        post: (ctx) => {
          hooksCalled.default = true;
          hooksCalled.defaultAdminFlag = ctx._adminDestroy;
        },
      })
    );

    // Admin context
    app.use(
      '/admin-items',
      destroy(TestModel, {
        apialize_context: 'admin',
        post: (ctx) => {
          hooksCalled.admin = true;
          hooksCalled.adminAdminFlag = ctx._adminDestroy;
        },
      })
    );

    // Destroy with default context
    const defaultRes = await request(app).delete('/items/EXT-001');
    expect(defaultRes.status).toBe(200);
    expect(hooksCalled.default).toBe(true);
    expect(hooksCalled.defaultAdminFlag).toBeUndefined();

    // Destroy with admin context
    const adminRes = await request(app).delete('/admin-items/EXT-002');
    expect(adminRes.status).toBe(200);
    expect(hooksCalled.admin).toBe(true);
    expect(hooksCalled.adminAdminFlag).toBe(true);
  });
});
