const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { update } = require('../../src');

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

  test('update operation should support apialize_context', async () => {
    const _item = await TestModel.create({
      name: 'Original',
      external_id: 'EXT-001',
      alt_id: 'ALT-001',
    });

    const hooksCalled = { default: false, admin: false };

    // Default context
    app.use(
      '/items',
      update(TestModel, {
        post: () => {
          hooksCalled.default = true;
        },
      }),
    );

    // Admin context
    app.use(
      '/admin-items',
      update(TestModel, {
        apialize_context: 'admin',
        post: () => {
          hooksCalled.admin = true;
        },
      }),
    );

    // Update with default context
    const defaultRes = await request(app).put('/items/EXT-001').send({
      name: 'Updated Default',
      external_id: 'EXT-001',
      alt_id: 'ALT-001',
    });
    expect(defaultRes.status).toBe(200);
    expect(hooksCalled.default).toBe(true);

    // Update with admin context
    hooksCalled.default = false;
    const adminRes = await request(app).put('/admin-items/EXT-001').send({
      name: 'Updated Admin',
      external_id: 'EXT-001',
      alt_id: 'ALT-001',
    });
    expect(adminRes.status).toBe(200);
    expect(hooksCalled.admin).toBe(true);
  });
});
