const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const { search, create } = require('../../src');

async function build({ searchOptions = {}, modelOptions = {} } = {}) {
  const sequelize = createTestDb();
  const Item = sequelize.define(
    'Item',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      name: { type: DataTypes.STRING(100), allowNull: false },
      category: { type: DataTypes.STRING(50), allowNull: false },
      price: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
    },
    { tableName: 'search_count_items', timestamps: false }
  );

  await sequelize.sync({ force: true });

  const app = express();
  app.use(bodyParser.json());
  app.use('/items', create(Item));
  app.use('/items', search(Item, searchOptions, modelOptions));

  return { sequelize, Item, app };
}

async function seedItems(app) {
  await request(app)
    .post('/items')
    .send({ name: 'Laptop', category: 'electronics', price: 999.99 });
  await request(app)
    .post('/items')
    .send({ name: 'Headphones', category: 'electronics', price: 149.99 });
  await request(app)
    .post('/items')
    .send({ name: 'Coffee Maker', category: 'home', price: 79.99 });
  await request(app)
    .post('/items')
    .send({ name: 'Blender', category: 'home', price: 49.99 });
  await request(app)
    .post('/items')
    .send({ name: 'Keyboard', category: 'electronics', price: 89.99 });
}

describe('search count_only', () => {
  let sequelize;

  afterEach(async () => {
    if (sequelize) {
      await sequelize.close();
      sequelize = null;
    }
  });

  test('returns only count with no data array', async () => {
    const { sequelize: s, app } = await build();
    sequelize = s;
    await seedItems(app);

    const res = await request(app)
      .post('/items/search')
      .send({ count_only: true });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.meta.paging.count).toBe(5);
    expect(res.body.data).toBeUndefined();
  });

  test('returns count with filters applied', async () => {
    const { sequelize: s, app } = await build();
    sequelize = s;
    await seedItems(app);

    const res = await request(app)
      .post('/items/search')
      .send({
        count_only: true,
        filtering: { category: 'electronics' },
      });
    expect(res.status).toBe(200);
    expect(res.body.meta.paging.count).toBe(3);
    expect(res.body.data).toBeUndefined();
  });

  test('returns count with operator filters', async () => {
    const { sequelize: s, app } = await build();
    sequelize = s;
    await seedItems(app);

    const res = await request(app)
      .post('/items/search')
      .send({
        count_only: true,
        filtering: { price: { gte: 100 } },
      });
    expect(res.status).toBe(200);
    expect(res.body.meta.paging.count).toBe(2);
  });

  test('returns count with AND/OR filters', async () => {
    const { sequelize: s, app } = await build();
    sequelize = s;
    await seedItems(app);

    const res = await request(app)
      .post('/items/search')
      .send({
        count_only: true,
        filtering: {
          or: [{ category: 'home' }, { price: { gte: 500 } }],
        },
      });
    expect(res.status).toBe(200);
    // home: Blender + Coffee Maker, price >= 500: Laptop
    expect(res.body.meta.paging.count).toBe(3);
  });

  test('returns count zero when no records match', async () => {
    const { sequelize: s, app } = await build();
    sequelize = s;
    await seedItems(app);

    const res = await request(app)
      .post('/items/search')
      .send({
        count_only: true,
        filtering: { category: 'nonexistent' },
      });
    expect(res.status).toBe(200);
    expect(res.body.meta.paging.count).toBe(0);
  });

  test('count_only does not include page, size, or total_pages', async () => {
    const { sequelize: s, app } = await build();
    sequelize = s;
    await seedItems(app);

    const res = await request(app)
      .post('/items/search')
      .send({ count_only: true });
    expect(res.body.meta.paging).toEqual({ count: 5 });
  });

  test('count_only false returns normal response', async () => {
    const { sequelize: s, app } = await build();
    sequelize = s;
    await seedItems(app);

    const res = await request(app)
      .post('/items/search')
      .send({ count_only: false });
    expect(res.status).toBe(200);
    expect(res.body.data).toBeInstanceOf(Array);
    expect(res.body.data.length).toBe(5);
  });

  test('count_only respects modelOptions.where', async () => {
    const { sequelize: s, app } = await build({
      modelOptions: { where: { category: 'home' } },
    });
    sequelize = s;
    await seedItems(app);

    const res = await request(app)
      .post('/items/search')
      .send({ count_only: true });
    expect(res.status).toBe(200);
    expect(res.body.meta.paging.count).toBe(2);
  });

  test('count_only respects middleware where conditions', async () => {
    const scopeMiddleware = (req, _res, next) => {
      req.apialize.apply_where({ category: 'electronics' });
      next();
    };

    const { sequelize: s, app } = await build({
      searchOptions: { middleware: [scopeMiddleware] },
    });
    sequelize = s;
    await seedItems(app);

    const res = await request(app)
      .post('/items/search')
      .send({ count_only: true });
    expect(res.status).toBe(200);
    expect(res.body.meta.paging.count).toBe(3);
  });

  test('count_only ignores ordering and paging in body', async () => {
    const { sequelize: s, app } = await build();
    sequelize = s;
    await seedItems(app);

    const res = await request(app)
      .post('/items/search')
      .send({
        count_only: true,
        ordering: { order_by: 'name', direction: 'DESC' },
        paging: { page: 2, size: 2 },
      });
    expect(res.status).toBe(200);
    // Should return total count regardless of paging
    expect(res.body.meta.paging.count).toBe(5);
  });
});
