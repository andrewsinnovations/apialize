const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { update } = require('../../src');

describe('All operations with apializeContext', () => {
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
            idMapping: 'external_id',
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
              paramName: 'external_id',
            },
            alternate: {
              idMapping: 'alt_id',
              paramName: 'alt_id',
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
              defaultPageSize: 10,
            },
            large: {
              defaultPageSize: 100,
            },
          },
          search: {
            default: {
              defaultPageSize: 10,
            },
            large: {
              defaultPageSize: 100,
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

  test('update operation should support apializeContext', async () => {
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
        apializeContext: 'admin',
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
