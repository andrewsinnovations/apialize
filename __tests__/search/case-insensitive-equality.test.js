const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const { list, search } = require('../../src');

async function buildAppAndModel() {
  const sequelize = createTestDb();
  const Item = sequelize.define(
    'Item',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      name: { type: DataTypes.STRING(100), allowNull: false },
      score: { type: DataTypes.INTEGER, allowNull: false },
    },
    { tableName: 'items_ieq', timestamps: false }
  );

  await sequelize.sync({ force: true });

  const app = express();
  app.use(bodyParser.json());
  app.use('/items', list(Item)); // GET /items
  app.use('/items', search(Item)); // POST /items/search

  return { sequelize, Item, app };
}

async function seed(Item) {
  await Item.bulkCreate([
    { name: 'Alpha', score: 1 },
    { name: 'alpha', score: 2 },
    { name: 'Bravo', score: 3 },
  ]);
}

function names(res) {
  return res.body.data.map((r) => r.name);
}

describe('case-insensitive equality for list and search operations', () => {
  let sequelize;

  afterEach(async () => {
    if (sequelize) {
      await sequelize.close();
      sequelize = null;
    }
  });

  describe('search operation', () => {
    test('default equality on string is case-insensitive', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;
      await seed(Item);

      const res = await request(app)
        .post('/items/search')
        .send({ filtering: { name: 'alpha' }, ordering: { order_by: 'id' } });
      expect(res.status).toBe(200);
      expect(names(res)).toEqual(['Alpha', 'alpha']);
    });

    test('ieq operator performs case-insensitive equality', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;
      await seed(Item);

      const res = await request(app)
        .post('/items/search')
        .send({
          filtering: { name: { ieq: 'ALPHA' } },
          ordering: { order_by: 'id' },
        });
      expect(res.status).toBe(200);
      expect(names(res)).toEqual(['Alpha', 'alpha']);
    });

    test('numeric equality remains exact', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;
      await seed(Item);

      const res = await request(app)
        .post('/items/search')
        .send({ filtering: { score: 2 } });
      expect(res.status).toBe(200);
      expect(names(res)).toEqual(['alpha']);
    });
  });
});
