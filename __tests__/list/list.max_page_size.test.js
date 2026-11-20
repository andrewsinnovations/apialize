const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const { list } = require('../../src');

describe('list operation: max_page_size', () => {
  let sequelize;

  afterEach(async () => {
    if (sequelize) {
      await sequelize.close();
      sequelize = null;
    }
  });

  async function setupTestApp(config, itemCount = 1500) {
    sequelize = createTestDb();
    const Item = sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING(100), allowNull: false },
      },
      { tableName: 'items', timestamps: false },
    );

    await sequelize.sync({ force: true });

    const items = [];
    for (let i = 1; i <= itemCount; i++) {
      items.push({ name: `Item ${i}` });
    }
    await Item.bulkCreate(items);

    const app = express();
    app.use(bodyParser.json());
    app.use('/items', list(Item, config));

    return { Item, app };
  }

  test('should enforce default max_page_size of 1000', async () => {
    const { app } = await setupTestApp({});

    const res = await request(app).get('/items?api:page_size=5000');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(1000);
    expect(res.body.meta.paging.size).toBe(1000);
  });

  test('should allow page sizes below the max', async () => {
    const { app } = await setupTestApp({});

    const res = await request(app).get('/items?api:page_size=50');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(50);
    expect(res.body.meta.paging.size).toBe(50);
  });

  test('should allow overriding max_page_size in endpoint configuration', async () => {
    const { app } = await setupTestApp({ max_page_size: 200 });

    const res = await request(app).get('/items?api:page_size=500');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(200);
    expect(res.body.meta.paging.size).toBe(200);
  });

  test('should allow page sizes below the custom max', async () => {
    const { app } = await setupTestApp({ max_page_size: 200 });

    const res = await request(app).get('/items?api:page_size=100');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(100);
    expect(res.body.meta.paging.size).toBe(100);
  });

  test('should use default_page_size when no page_size query param is given', async () => {
    const { app } = await setupTestApp({
      default_page_size: 10,
      max_page_size: 50,
    });

    const res = await request(app).get('/items');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(10);
    expect(res.body.meta.paging.size).toBe(10);
  });

  test('should cap page_size at max even when default_page_size is higher', async () => {
    const { app } = await setupTestApp({
      default_page_size: 500,
      max_page_size: 200,
    });

    const res = await request(app).get('/items');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(200);
    expect(res.body.meta.paging.size).toBe(200);
  });
});
