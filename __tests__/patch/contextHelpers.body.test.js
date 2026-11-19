const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const { patch } = require('../../src');

describe('Context Helpers - Body Value Management', () => {
  let sequelize;
  let TestModel;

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
        name: {
          type: DataTypes.STRING,
          allowNull: false,
        },
        category: {
          type: DataTypes.STRING,
          allowNull: true,
        },
        status: {
          type: DataTypes.STRING,
          defaultValue: 'pending',
        },
        priority: {
          type: DataTypes.INTEGER,
          defaultValue: 1,
        },
      },
      {
        tableName: 'test_models',
        timestamps: false,
      }
    );

    await sequelize.sync({ force: true });
  });

  beforeEach(async () => {
    await TestModel.destroy({ where: {} });
  });

  afterAll(async () => {
    if (sequelize) {
      await sequelize.close();
    }
  });

  describe('replace_body helper', () => {
    test('should work in patch operations', async () => {
      const app = express();
      app.use(bodyParser.json());

      const item = await TestModel.create({
        name: 'Original',
        category: 'A',
        status: 'active',
        priority: 1,
      });

      app.use(
        '/items',
        patch(TestModel, {
          pre: async (ctx) => {
            // Replace entire patch body
            ctx.replace_body({
              status: 'archived',
            });
          },
        })
      );

      const res = await request(app)
        .patch(`/items/${item.id}`)
        .send({ name: 'Should be ignored', category: 'B' });

      expect(res.status).toBe(200);
      await item.reload();
      expect(item.name).toBe('Original'); // Unchanged
      expect(item.category).toBe('A'); // Unchanged
      expect(item.status).toBe('archived'); // Changed
    });
  });
});
