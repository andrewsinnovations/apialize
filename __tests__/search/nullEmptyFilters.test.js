const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { search } = require('../../src');

describe('search() with isNull / notNull / isEmpty / notEmpty filters', () => {
  let sequelize;
  let Item;
  let app;

  beforeAll(async () => {
    sequelize = createTestDb();

    Item = sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING, allowNull: false },
        description: { type: DataTypes.STRING, allowNull: true },
        quantity: { type: DataTypes.INTEGER, allowNull: true },
      },
      { tableName: 'items', timestamps: false },
    );

    await sequelize.sync({ force: true });

    await Item.bulkCreate([
      { id: 1, name: 'Alpha', description: 'first', quantity: 10 },
      { id: 2, name: 'Beta', description: '', quantity: 20 },
      { id: 3, name: 'Gamma', description: null, quantity: null },
      { id: 4, name: 'Delta', description: 'fourth', quantity: 0 },
    ]);
  });

  afterAll(async () => {
    await sequelize.close();
  });

  beforeEach(() => {
    app = express();
    app.use(bodyParser.json());
    app.use('/items', search(Item));
  });

  function postSearch(filtering) {
    return request(app)
      .post('/items/search')
      .set('Content-Type', 'application/json')
      .send({ filtering });
  }

  test('isNull filters string column to rows where value is null', async () => {
    const res = await postSearch({ description: { isNull: true } });
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].name).toBe('Gamma');
  });

  test('notNull filters string column to rows where value is not null', async () => {
    const res = await postSearch({ description: { notNull: true } });
    expect(res.status).toBe(200);
    expect(res.body.data.map(r => r.name).sort()).toEqual(['Alpha', 'Beta', 'Delta']);
  });

  test('isNull works on a numeric column', async () => {
    const res = await postSearch({ quantity: { isNull: true } });
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].name).toBe('Gamma');
  });

  test('isEmpty matches both NULL and empty string', async () => {
    const res = await postSearch({ description: { isEmpty: true } });
    expect(res.status).toBe(200);
    expect(res.body.data.map(r => r.name).sort()).toEqual(['Beta', 'Gamma']);
  });

  test('notEmpty excludes both NULL and empty string', async () => {
    const res = await postSearch({ description: { notEmpty: true } });
    expect(res.status).toBe(200);
    expect(res.body.data.map(r => r.name).sort()).toEqual(['Alpha', 'Delta']);
  });

  test('isEmpty returns 400 on a non-string column', async () => {
    const res = await postSearch({ quantity: { isEmpty: true } });
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  test('notEmpty returns 400 on a non-string column', async () => {
    const res = await postSearch({ quantity: { notEmpty: true } });
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  test('combines with another operator on the same field', async () => {
    // notNull + icontains "rt" → 'first' has no 'rt', 'fourth' does.
    const res = await postSearch({
      description: { notNull: true, icontains: 'rt' },
    });
    expect(res.status).toBe(200);
    expect(res.body.data.map(r => r.name)).toEqual(['Delta']);
  });
});
