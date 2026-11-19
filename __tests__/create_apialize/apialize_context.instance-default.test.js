const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const { create_apialize } = require('../../src');

// The context that selects a model's per-context config block may be named at
// the call site or come from a create_apialize default. Both have to select the
// block; the call site is the more specific layer and wins.

function buildModel(sequelize) {
  return sequelize.define(
    'Item',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      name: { type: DataTypes.STRING(50), allowNull: false },
      category: { type: DataTypes.STRING(50), allowNull: false },
    },
    {
      tableName: 'ctx_items',
      timestamps: false,
      apialize: {
        list: {
          admin: { default_page_size: 5, meta_show_ordering: true },
          public: { default_page_size: 2 },
        },
        single: {
          admin: { model_options: { where: { category: 'A' } } },
        },
        action: {
          admin: { status_field: 'category' },
        },
      },
    }
  );
}

describe('apialize_context supplied as an instance-level default', () => {
  let sequelize;
  let Item;

  beforeEach(async () => {
    sequelize = createTestDb();
    Item = buildModel(sequelize);
    await sequelize.sync({ force: true });
    await Item.bulkCreate([
      { name: 'Alpha', category: 'A' },
      { name: 'Bravo', category: 'B' },
      { name: 'Charlie', category: 'A' },
    ]);
  });

  afterEach(async () => {
    await sequelize.close();
  });

  function buildApp(mount) {
    const app = express();
    app.use(bodyParser.json());
    mount(app);
    return app;
  }

  test('selects the model config block for an operation', async () => {
    const apialize = create_apialize({
      default: { apialize_context: 'admin' },
    });

    const app = buildApp((app) => app.use('/items', apialize.list(Item)));

    const res = await request(app).get('/items');

    expect(res.status).toBe(200);
    expect(res.body.meta.paging.size).toBe(5);
    // The same block also turns ordering metadata on.
    expect(res.body.meta.ordering).toEqual([
      { order_by: 'id', direction: 'ASC' },
    ]);
  });

  test('a per-operation instance block selects the context too', async () => {
    const apialize = create_apialize({
      list: { apialize_context: 'public' },
    });

    const app = buildApp((app) => app.use('/items', apialize.list(Item)));

    const res = await request(app).get('/items');

    expect(res.body.meta.paging.size).toBe(2);
  });

  test('a call-site context overrides the instance default', async () => {
    const apialize = create_apialize({
      default: { apialize_context: 'admin' },
    });

    const app = buildApp((app) =>
      app.use('/items', apialize.list(Item, { apialize_context: 'public' }))
    );

    const res = await request(app).get('/items');

    expect(res.body.meta.paging.size).toBe(2);
  });

  test('selects the model_options block as well as the options block', async () => {
    const apialize = create_apialize({
      default: { apialize_context: 'admin' },
    });

    const app = buildApp((app) => app.use('/items', apialize.single(Item)));

    // The admin block scopes single to category 'A'.
    const inScope = await request(app).get('/items/1');
    expect(inScope.status).toBe(200);
    expect(inScope.body.record.name).toBe('Alpha');

    const outOfScope = await request(app).get('/items/2');
    expect(outOfScope.status).toBe(404);
  });

  test('the scoped model_options block applies to HEAD as well as GET', async () => {
    const apialize = create_apialize({
      default: { apialize_context: 'admin' },
    });

    const app = buildApp((app) => app.use('/items', apialize.single(Item)));

    const inScope = await request(app).head('/items/1');
    expect(inScope.status).toBe(200);

    const outOfScope = await request(app).head('/items/2');
    expect(outOfScope.status).toBe(404);
  });

  test('actions resolve their config block from the instance context', async () => {
    const apialize = create_apialize({
      default: { apialize_context: 'admin' },
    });

    const app = buildApp((app) =>
      app.use(
        '/items',
        apialize.action(Item, {
          path: '/:id/promote',
          method: 'post',
          public: true,
          // The admin block points status_field at 'category'.
          from: ['B'],
          to: 'A',
          handler: () => ({ success: true }),
        })
      )
    );

    // Item 2 is category 'B', so the transition guard admits it.
    const allowed = await request(app).post('/items/2/promote');
    expect(allowed.status).toBe(200);

    const reloaded = await Item.findByPk(2);
    expect(reloaded.category).toBe('A');

    // Item 1 is already 'A', so the same guard rejects it.
    const rejected = await request(app).post('/items/1/promote');
    expect(rejected.status).toBe(409);
  });

  test('no context anywhere still falls back to the default block', async () => {
    const apialize = create_apialize({});

    const app = buildApp((app) => app.use('/items', apialize.list(Item)));

    const res = await request(app).get('/items');

    expect(res.body.meta.paging.size).toBe(100);
    expect(res.body.meta.ordering).toBeUndefined();
  });
});
