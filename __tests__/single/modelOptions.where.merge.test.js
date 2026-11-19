const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const { _list, single, create } = require('../../src');

describe('Model Options Where Clause Merging', () => {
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
          allowNull: false,
        },
        status: {
          type: DataTypes.STRING,
          defaultValue: 'active',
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

  describe('Bug: where clause from model_options should not be overwritten', () => {
    test('single endpoint should preserve model_options where clause', async () => {
      const app = express();
      app.use(bodyParser.json());

      app.use('/items', create(TestModel));

      // Single endpoint with where clause in modelOptions
      app.use(
        '/active-items',
        single(
          TestModel,
          {},
          {
            where: { status: 'active' },
          }
        )
      );

      // Seed test data directly
      const activeItem = await TestModel.create({
        name: 'Active Item',
        category: 'A',
        status: 'active',
      });

      const inactiveItem = await TestModel.create({
        name: 'Inactive Item',
        category: 'B',
        status: 'inactive',
      });

      const activeId = activeItem.id;
      const inactiveId = inactiveItem.id;

      // Should find active item
      const foundActive = await request(app).get(`/active-items/${activeId}`);
      expect(foundActive.status).toBe(200);
      expect(foundActive.body.record.name).toBe('Active Item');

      // Should NOT find inactive item due to where clause
      const foundInactive = await request(app).get(
        `/active-items/${inactiveId}`
      );
      expect(foundInactive.status).toBe(404);
    });
  });
});
