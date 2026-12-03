const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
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
    { tableName: 'items_ieq', timestamps: false },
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
  return res.body.data.map(r => r.name);
}

describe('equality for list and search operations: exact by default, ieq for case-insensitive', () => {
  let sequelize;

  afterEach(async () => {
    if (sequelize) {
      await sequelize.close();
      sequelize = null;
    }
  });

  describe('list operation', () => {
    test('default equality on string is exact and case-sensitive', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;
      await seed(Item);

      // name=alpha matches 'alpha' only
      const res = await request(app).get('/items?name=alpha&api:orderBy=id');
      expect(res.status).toBe(200);
      expect(names(res)).toEqual(['alpha']);
    });

    test('_ and % in the value are not wildcards', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;
      await Item.bulkCreate([
        { name: 'AB_1', score: 1 },
        { name: 'ABX1', score: 2 },
        { name: '100%', score: 3 },
      ]);

      expect(names(await request(app).get('/items?name=AB_1'))).toEqual(['AB_1']);
      expect(names(await request(app).get('/items?name=%25'))).toEqual([]);
      expect(names(await request(app).get('/items?name:ieq=ab_1'))).toEqual(['AB_1']);
    });

    test('ieq operator forces case-insensitive equality', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;
      await seed(Item);

      const res = await request(app).get('/items?name:ieq=ALPHA&api:orderBy=id');
      expect(res.status).toBe(200);
      expect(names(res)).toEqual(['Alpha', 'alpha']);
    });

    test('numeric equality remains exact', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;
      await seed(Item);

      const res = await request(app).get('/items?score=2');
      expect(res.status).toBe(200);
      expect(names(res)).toEqual(['alpha']);
    });
  });

  describe('consistency between list and search operations', () => {
    test('both operations return the same results for exact equality', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;
      await seed(Item);

      // Test with list operation
      const listRes = await request(app).get('/items?name=ALPHA&api:orderBy=id');
      expect(listRes.status).toBe(200);
      const listNames = names(listRes);

      // Test with search operation
      const searchRes = await request(app)
        .post('/items/search')
        .send({ filtering: { name: 'ALPHA' }, ordering: { orderBy: 'id' } });
      expect(searchRes.status).toBe(200);
      const searchNames = names(searchRes);

      // Both should return the same results: no name is exactly 'ALPHA'
      expect(listNames).toEqual(searchNames);
      expect(listNames).toEqual([]);
    });

    test('both operations handle ieq operator consistently', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;
      await seed(Item);

      // Test with list operation using ieq
      const listRes = await request(app).get('/items?name:ieq=alpha&api:orderBy=id');
      expect(listRes.status).toBe(200);
      const listNames = names(listRes);

      // Test with search operation using ieq
      const searchRes = await request(app)
        .post('/items/search')
        .send({
          filtering: { name: { ieq: 'alpha' } },
          ordering: { orderBy: 'id' },
        });
      expect(searchRes.status).toBe(200);
      const searchNames = names(searchRes);

      // Both should return the same results
      expect(listNames).toEqual(searchNames);
      expect(listNames).toEqual(['Alpha', 'alpha']);
    });
  });
});
