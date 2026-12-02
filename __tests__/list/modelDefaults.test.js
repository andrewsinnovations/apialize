const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { list } = require('../../src');

/**
 * Tests for model.apialize defaults: pageSize, orderBy, orderDir
 */

describe('model.apialize default pageSize + ordering', () => {
  let sequelize;
  let Item;
  let app;

  beforeAll(async () => {
    sequelize = createTestDb();
    Item = sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING },
        score: { type: DataTypes.INTEGER },
      },
      { tableName: 'items', timestamps: false },
    );
    await sequelize.sync({ force: true });
  });

  afterAll(async () => {
    await sequelize.close();
  });

  beforeEach(async () => {
    await Item.destroy({ where: {}, truncate: true, restartIdentity: true });
    const bulk = [];
    for (let i = 1; i <= 30; i++) {
      bulk.push({ name: `n${String(i).padStart(2, '0')}`, score: i % 5 });
    }
    await Item.bulkCreate(bulk);
    Item.apialize = { pageSize: 7, orderBy: 'name', orderDir: 'DESC' };
    app = express();
    app.use(bodyParser.json());
    app.use('/items', list(Item)); // unchanged semantics with new signature default
  });

  test('uses model default pageSize when query missing', async () => {
    const res = await request(app).get('/items');
    expect(res.status).toBe(200);
    expect(res.body.meta.paging.size).toBe(7);
    expect(res.body.data.length).toBe(7);
    // Ordered by name DESC (n30..n24)
    const names = res.body.data.map(r => r.name);
    expect(names[0]).toBe('n30');
    expect(names[names.length - 1]).toBe('n24');
  });

  test('query api:pageSize overrides model default', async () => {
    const res = await request(app).get('/items?api:pageSize=3');
    expect(res.body.meta.paging.size).toBe(3);
    expect(res.body.data.length).toBe(3);
  });

  test('model default order overwritten by query orderBy + orderDir', async () => {
    const res = await request(app).get('/items?api:orderBy=+score,-name&api:orderDir=ASC');
    // Expect score ASC then name DESC (because -name) among ties
    const combos = res.body.data.map(r => `${r.score}:${r.name}`);
    // Since pageSize=7 still applies, we only inspect first 7 combos.
    // Ensure first items are score 0 ascending groups
    expect(combos[0].startsWith('0:')).toBe(true);
    // At least one later item should have higher score
    expect(combos.some(c => c.startsWith('1:'))).toBe(true);
  });
});
