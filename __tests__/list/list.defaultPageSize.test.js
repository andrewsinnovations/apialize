const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { list } = require('../../src');

describe('list operation: paging, ordering and meta options', () => {
  let sequelize;

  afterEach(async () => {
    if (sequelize) {
      await sequelize.close();
      sequelize = null;
    }
  });

  async function setupTestApp(config, names) {
    sequelize = createTestDb();
    const Item = sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING(100), allowNull: false },
        score: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      },
      { tableName: 'items', timestamps: false },
    );

    await sequelize.sync({ force: true });

    const seed = names || Array.from({ length: 25 }, (_, i) => ({ name: `Item ${i + 1}` }));
    await Item.bulkCreate(seed);

    const app = express();
    app.use(bodyParser.json());
    app.use('/items', list(Item, config));

    return { Item, app };
  }

  test('defaultPageSize sets the page size', async () => {
    const { app } = await setupTestApp({ defaultPageSize: 5 });

    const res = await request(app).get('/items');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(5);
    expect(res.body.meta.paging.size).toBe(5);
    expect(res.body.meta.paging.totalPages).toBe(5);
    expect(res.body.meta.paging.count).toBe(25);
  });

  test('pages 100 records when no defaultPageSize is configured', async () => {
    const { app } = await setupTestApp({});

    const res = await request(app).get('/items');

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(25);
    expect(res.body.meta.paging.size).toBe(100);
    expect(res.body.meta.paging.totalPages).toBe(1);
  });

  test('defaultPageSize must be a positive number', async () => {
    sequelize = createTestDb();
    const Item = sequelize.define(
      'Item',
      { id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true } },
      { tableName: 'items', timestamps: false },
    );

    expect(() => list(Item, { defaultPageSize: -5 })).toThrow(
      'defaultPageSize must be a positive number',
    );
    expect(() => list(Item, { defaultPageSize: 'invalid' })).toThrow(
      'defaultPageSize must be a positive number',
    );
  });

  test('defaultOrderBy picks the field records are sorted by', async () => {
    const { app } = await setupTestApp({ defaultOrderBy: 'name' }, [
      { name: 'Zebra' },
      { name: 'Apple' },
      { name: 'Mango' },
    ]);

    const res = await request(app).get('/items');

    expect(res.status).toBe(200);
    expect(res.body.data.map(item => item.name)).toEqual(['Apple', 'Mango', 'Zebra']);
  });

  test('defaultOrderDir reverses the default sort', async () => {
    const { app } = await setupTestApp({ defaultOrderBy: 'name', defaultOrderDir: 'DESC' }, [
      { name: 'Apple' },
      { name: 'Mango' },
      { name: 'Zebra' },
    ]);

    const res = await request(app).get('/items');

    expect(res.status).toBe(200);
    expect(res.body.data.map(item => item.name)).toEqual(['Zebra', 'Mango', 'Apple']);
  });

  test('defaultOrderBy and defaultOrderDir apply to a caller-supplied field only when allowed', async () => {
    const { app } = await setupTestApp(
      { defaultOrderBy: 'score', defaultOrderDir: 'DESC', allowOrderingOn: ['name', 'score'] },
      [
        { name: 'C', score: 3 },
        { name: 'A', score: 1 },
        { name: 'B', score: 2 },
      ],
    );

    const res = await request(app).get('/items');

    expect(res.status).toBe(200);
    expect(res.body.data.map(item => item.score)).toEqual([3, 2, 1]);
  });

  test('metaShowOrdering adds the ordering to the response meta', async () => {
    const { app } = await setupTestApp({ metaShowOrdering: true }, [{ name: 'Test' }]);

    const res = await request(app).get('/items');

    expect(res.status).toBe(200);
    expect(res.body.meta.ordering).toBeDefined();
  });

  test('metaShowFilters adds the filters to the response meta', async () => {
    const { app } = await setupTestApp({ metaShowFilters: true }, [{ name: 'Test' }]);

    const res = await request(app).get('/items');

    expect(res.status).toBe(200);
    expect(res.body.meta.filtering).toBeDefined();
  });

  test('allowFiltering: false ignores requested filters', async () => {
    const { app } = await setupTestApp({ allowFiltering: false }, [{ name: 'Test' }]);

    const res = await request(app).get('/items?name=Test');

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
  });

  test('allowOrdering can be switched off without breaking the endpoint', async () => {
    const { app } = await setupTestApp({ allowOrdering: false }, [
      { name: 'Zebra' },
      { name: 'Apple' },
    ]);

    const res = await request(app).get('/items');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  test('disableSubqueryOnIncludeRequest is accepted', async () => {
    const { app } = await setupTestApp({ disableSubqueryOnIncludeRequest: false }, [
      { name: 'Test' },
    ]);

    const res = await request(app).get('/items');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  test('the options combine', async () => {
    const names = Array.from({ length: 15 }, (_, i) => ({
      name: `Item ${String.fromCharCode(90 - i)}`, // Z, Y, X ...
    }));
    const { app } = await setupTestApp(
      {
        defaultPageSize: 5,
        defaultOrderBy: 'name',
        defaultOrderDir: 'ASC',
        metaShowOrdering: true,
      },
      names,
    );

    const res = await request(app).get('/items');

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(5);
    expect(res.body.meta.paging.size).toBe(5);
    expect(res.body.meta.paging.totalPages).toBe(3);
    expect(res.body.meta.ordering).toBeDefined();
    expect(res.body.data[0].name).toMatch(/^Item [K-O]/);
  });
});
