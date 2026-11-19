const express = require('express');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const { list } = require('../../src');

describe('list() with is_null / not_null / is_empty / not_empty filters', () => {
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
      { tableName: 'items', timestamps: false }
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
    app.use('/items', list(Item));
  });

  test('is_null filters string column to rows where value is null', async () => {
    const res = await request(app).get('/items?description:is_null');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].name).toBe('Gamma');
  });

  test('not_null filters string column to rows where value is not null', async () => {
    const res = await request(app).get('/items?description:not_null');
    expect(res.status).toBe(200);
    expect(res.body.data.map((r) => r.name).sort()).toEqual([
      'Alpha',
      'Beta',
      'Delta',
    ]);
  });

  test('is_null works on a numeric column', async () => {
    const res = await request(app).get('/items?quantity:is_null');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].name).toBe('Gamma');
  });

  test('is_empty matches both NULL and empty string', async () => {
    const res = await request(app).get('/items?description:is_empty');
    expect(res.status).toBe(200);
    expect(res.body.data.map((r) => r.name).sort()).toEqual(['Beta', 'Gamma']);
  });

  test('not_empty excludes both NULL and empty string', async () => {
    const res = await request(app).get('/items?description:not_empty');
    expect(res.status).toBe(200);
    expect(res.body.data.map((r) => r.name).sort()).toEqual(['Alpha', 'Delta']);
  });

  test('is_empty returns 400 on a non-string column', async () => {
    const res = await request(app).get('/items?quantity:is_empty');
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  test('not_empty returns 400 on a non-string column', async () => {
    const res = await request(app).get('/items?quantity:not_empty');
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  test('combines with another filter via AND', async () => {
    const res = await request(app).get(
      '/items?description:not_null&quantity:gte=10'
    );
    expect(res.status).toBe(200);
    expect(res.body.data.map((r) => r.name).sort()).toEqual(['Alpha', 'Beta']);
  });
});
