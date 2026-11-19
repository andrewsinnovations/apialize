const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const { destroy } = require('../../src');

describe('Context snake_case aliases', () => {
  let sequelize;
  let Item;
  let app;

  beforeAll(async () => {
    sequelize = createTestDb();

    Item = sequelize.define(
      'Item',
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
        status: {
          type: DataTypes.STRING(50),
          allowNull: true,
        },
      },
      { tableName: 'items', timestamps: false }
    );

    await sequelize.sync({ force: true });
  });

  afterAll(async () => {
    if (sequelize) {
      await sequelize.close();
    }
  });

  beforeEach(async () => {
    await Item.destroy({ where: {} });
    app = express();
    app.use(bodyParser.json());
  });

  describe('id_mapping snake_case alias', () => {
    test('should be available in destroy pre and post hooks', async () => {
      const _created = await Item.create({
        external_id: 'ext-5',
        name: 'To Delete',
      });

      let preIdMapping;
      let postIdMapping;

      app.use(
        '/items',
        destroy(Item, {
          id_mapping: 'external_id',
          pre: async (context) => {
            preIdMapping = context.id_mapping;
            expect(context.id_mapping).toBe('external_id');
          },
          post: async (context) => {
            postIdMapping = context.id_mapping;
            expect(context.id_mapping).toBe('external_id');
          },
        })
      );

      const res = await request(app).delete('/items/ext-5');

      expect(res.status).toBe(200);
      expect(preIdMapping).toBe('external_id');
      expect(postIdMapping).toBe('external_id');
    });
  });
});
