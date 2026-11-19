const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const { patch } = require('../../src');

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
    test('should be available in patch pre and post hooks', async () => {
      const _created = await Item.create({
        external_id: 'ext-4',
        name: 'Original',
      });

      let preIdMapping;
      let postIdMapping;

      app.use(
        '/items',
        patch(Item, {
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

      const res = await request(app)
        .patch('/items/ext-4')
        .send({ name: 'Patched' });

      expect(res.status).toBe(200);
      expect(preIdMapping).toBe('external_id');
      expect(postIdMapping).toBe('external_id');
    });
  });
});
