const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { search } = require('../../src');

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

  test('search operation should support apialize_context', async () => {
    // Create 50 test records
    for (let i = 1; i <= 50; i++) {
      await TestModel.create({
        name: `Item ${i}`,
        external_id: `EXT-${String(i).padStart(3, '0')}`,
        alt_id: `ALT-${String(i).padStart(3, '0')}`,
      });
    }

    // Default context (page size 10)
    app.use('/items', search(TestModel));

    // Large context (page size 100)
    app.use('/large-items', search(TestModel, { apialize_context: 'large' }));

    // Search with default context
    const defaultRes = await request(app)
      .post('/items/search')
      .send({ filtering: {} });
    expect(defaultRes.status).toBe(200);
    expect(defaultRes.body.data.length).toBe(10);

    // Search with large context
    const largeRes = await request(app)
      .post('/large-items/search')
      .send({ filtering: {} });
    expect(largeRes.status).toBe(200);
    expect(largeRes.body.data.length).toBe(50);
  });
});
