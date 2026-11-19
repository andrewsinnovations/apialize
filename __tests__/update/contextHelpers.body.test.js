const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const { update } = require('../../src');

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

  describe('remove_value helper', () => {
    test('should work in update operations', async () => {
      const app = express();
      app.use(bodyParser.json());

      const item = await TestModel.create({
        name: 'Original',
        category: 'A',
        status: 'active',
      });

      app.use(
        '/items',
        update(TestModel, {
          pre: async (ctx) => {
            // Remove category from update
            ctx.remove_value('category');
          },
        })
      );

      const res = await request(app)
        .put(`/items/${item.id}`)
        .send({ name: 'Updated', category: 'B', status: 'inactive' });

      expect(res.status).toBe(200);
      await item.reload();
      expect(item.name).toBe('Updated');
      expect(item.category).toBeNull(); // Update replaces all fields
      expect(item.status).toBe('inactive');
    });
  });
});
