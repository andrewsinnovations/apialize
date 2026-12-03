const { DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { create } = require('../../src');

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

  test('create operation should support apializeContext', async () => {
    const hooksCalled = { default: false, admin: false };

    // Default context
    app.use(
      '/items',
      create(TestModel, {
        allowedClientKeys: ['external_id'],
        post: () => {
          hooksCalled.default = true;
        },
      }),
    );

    // Admin context
    app.use(
      '/admin-items',
      create(TestModel, {
        apializeContext: 'admin',
        allowedClientKeys: ['external_id'],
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
