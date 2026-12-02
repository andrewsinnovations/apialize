const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { list, create } = require('../../src');

async function build({ listOptions = {}, modelOptions = {} } = {}) {
  const sequelize = createTestDb();
  const Item = sequelize.define(
    'Item',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      name: { type: DataTypes.STRING(100), allowNull: false },
      category: { type: DataTypes.STRING(50), allowNull: false },
      price: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
    },
    { tableName: 'count_only_items', timestamps: false },
  );

  await sequelize.sync({ force: true });

  const app = express();
  app.use(bodyParser.json());
  app.use('/items', create(Item));
  app.use('/items', list(Item, listOptions, modelOptions));

  return { sequelize, Item, app };
}

async function seedItems(app) {
  await request(app)
    .post('/items')
    .send({ name: 'Laptop', category: 'electronics', price: 999.99 });
  await request(app)
    .post('/items')
    .send({ name: 'Headphones', category: 'electronics', price: 149.99 });
  await request(app).post('/items').send({ name: 'Coffee Maker', category: 'home', price: 79.99 });
  await request(app).post('/items').send({ name: 'Blender', category: 'home', price: 49.99 });
  await request(app)
    .post('/items')
    .send({ name: 'Keyboard', category: 'electronics', price: 89.99 });
}

describe('list countOnly', () => {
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

    const res = await request(app).get('/items?api:countOnly=true');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.meta.paging.count).toBe(5);
    expect(res.body.data).toBeUndefined();
  });

  test('returns count with filters applied', async () => {
    const { sequelize: s, app } = await build();
    sequelize = s;
    await seedItems(app);

    const res = await request(app).get('/items?category=electronics&api:countOnly=true');
    expect(res.status).toBe(200);
    expect(res.body.meta.paging.count).toBe(3);
    expect(res.body.data).toBeUndefined();
  });

  test('returns count zero when no records match', async () => {
    const { sequelize: s, app } = await build();
    sequelize = s;
    await seedItems(app);

    const res = await request(app).get('/items?category=nonexistent&api:countOnly=true');
    expect(res.status).toBe(200);
    expect(res.body.meta.paging.count).toBe(0);
  });

  test('countOnly does not include page, size, or totalPages', async () => {
    const { sequelize: s, app } = await build();
    sequelize = s;
    await seedItems(app);

    const res = await request(app).get('/items?api:countOnly=true');
    expect(res.body.meta.paging).toEqual({ count: 5 });
  });

  test('countOnly=false returns normal response', async () => {
    const { sequelize: s, app } = await build();
    sequelize = s;
    await seedItems(app);

    const res = await request(app).get('/items?api:countOnly=false');
    expect(res.status).toBe(200);
    expect(res.body.data).toBeInstanceOf(Array);
    expect(res.body.data.length).toBe(5);
  });

  test('countOnly=1 is treated as true', async () => {
    const { sequelize: s, app } = await build();
    sequelize = s;
    await seedItems(app);

    const res = await request(app).get('/items?api:countOnly=1');
    expect(res.status).toBe(200);
    expect(res.body.meta.paging.count).toBe(5);
    expect(res.body.data).toBeUndefined();
  });

  test('countOnly respects modelOptions.where', async () => {
    const { sequelize: s, app } = await build({
      modelOptions: { where: { category: 'home' } },
    });
    sequelize = s;
    await seedItems(app);

    const res = await request(app).get('/items?api:countOnly=true');
    expect(res.status).toBe(200);
    expect(res.body.meta.paging.count).toBe(2);
  });

  test('countOnly respects middleware where conditions', async () => {
    const scopeMiddleware = (req, _res, next) => {
      req.apialize.applyWhere({ category: 'electronics' });
      next();
    };

    const { sequelize: s, app } = await build({
      listOptions: { middleware: [scopeMiddleware] },
    });
    sequelize = s;
    await seedItems(app);

    const res = await request(app).get('/items?api:countOnly=true');
    expect(res.status).toBe(200);
    expect(res.body.meta.paging.count).toBe(3);
  });

  test('countOnly with operator filters', async () => {
    const { sequelize: s, app } = await build();
    sequelize = s;
    await seedItems(app);

    const res = await request(app).get('/items?price:gte=100&api:countOnly=true');
    expect(res.status).toBe(200);
    expect(res.body.meta.paging.count).toBe(2);
  });
});
