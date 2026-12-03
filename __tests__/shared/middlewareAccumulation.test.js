const express = require('express');
const request = require('supertest');
const { DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { createApialize } = require('../../src');

// `middleware` accumulates across configuration levels instead of the more
// specific level replacing it. It runs in this order:
//   createApialize default → createApialize operation block →
//   model apialize.default → model operation default → model named context →
//   call site

describe('middleware accumulates across configuration levels', () => {
  let sequelize;
  let Item;
  let Note;
  let seen;

  const mark = name => (req, res, next) => {
    seen.push(name);
    next();
  };

  const OPERATIONS = ['list', 'search', 'single', 'create', 'update', 'patch', 'destroy'];

  function levels(prefix) {
    const config = { default: { middleware: [mark(`${prefix}:default`)] } };
    OPERATIONS.concat('action').forEach(op => {
      config[op] = { middleware: [mark(`${prefix}:${op}`)] };
    });
    return config;
  }

  beforeAll(async () => {
    sequelize = createTestDb();
    const modelConfig = { default: { middleware: [mark('model:default')] } };
    OPERATIONS.concat('action').forEach(op => {
      modelConfig[op] = {
        default: { middleware: [mark(`model:${op}`)] },
        admin: { middleware: [mark(`model:${op}:admin`)] },
      };
    });
    Item = sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: DataTypes.STRING,
        status: { type: DataTypes.STRING, defaultValue: 'pending' },
      },
      { tableName: 'mw_acc_items', timestamps: false, apialize: modelConfig },
    );
    Note = sequelize.define(
      'Note',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        item_id: DataTypes.INTEGER,
        body: DataTypes.STRING,
      },
      {
        tableName: 'mw_acc_notes',
        timestamps: false,
        apialize: { default: { middleware: [mark('note:model')] } },
      },
    );
    Item.hasMany(Note, { as: 'notes', foreignKey: 'item_id' });
    await sequelize.sync({ force: true });
  });

  beforeEach(async () => {
    seen = [];
    await Note.destroy({ where: {} });
    await Item.destroy({ where: {} });
    await Item.create({ id: 1, name: 'one' });
    await Note.create({ id: 1, item_id: 1, body: 'n' });
  });

  afterAll(async () => {
    await sequelize.close();
  });

  const REQUESTS = {
    list: app => request(app).get('/items'),
    search: app => request(app).post('/items/search').send({}),
    single: app => request(app).get('/items/1'),
    create: app => request(app).post('/items').send({ name: 'two' }),
    update: app => request(app).put('/items/1').send({ name: 'changed' }),
    patch: app => request(app).patch('/items/1').send({ name: 'changed' }),
    destroy: app => request(app).delete('/items/1'),
  };

  test.each(OPERATIONS)('%s: every level runs, least specific first', async op => {
    const api = createApialize(levels('instance'));
    const app = express();
    app.use(express.json());
    app.use('/items', api[op](Item, { middleware: [mark('call')] }));

    const res = await REQUESTS[op](app);

    expect(res.status).toBeLessThan(300);
    expect(seen).toEqual([
      'instance:default',
      `instance:${op}`,
      'model:default',
      `model:${op}`,
      'call',
    ]);
  });

  test.each(OPERATIONS)('%s: a named context adds to the operation default', async op => {
    const app = express();
    app.use(express.json());
    app.use('/items', createApialize()[op](Item, { apializeContext: 'admin' }));

    const res = await REQUESTS[op](app);

    expect(res.status).toBeLessThan(300);
    expect(seen).toEqual(['model:default', `model:${op}`, `model:${op}:admin`]);
  });

  test('action: every level runs, least specific first', async () => {
    const api = createApialize(levels('instance'));
    const app = express();
    app.use(express.json());
    app.use(
      '/items',
      api.action(Item, {
        path: '/:id/touch',
        public: true,
        middleware: [mark('call')],
        handler: () => ({ ok: true }),
      }),
    );

    const res = await request(app).post('/items/1/touch').send({});

    expect(res.status).toBe(200);
    expect(seen).toEqual([
      'instance:default',
      'instance:action',
      'model:default',
      'model:action',
      'call',
    ]);
  });

  test('crud: each operation gets every level, then crud and route middleware', async () => {
    const api = createApialize(levels('instance'));
    const app = express();
    app.use(express.json());
    app.use(
      '/items',
      api.crud(Item, { middleware: [mark('crud')], routes: { list: [mark('route')] } }),
    );

    await request(app).get('/items');

    expect(seen).toEqual([
      'instance:default',
      'instance:list',
      'model:default',
      'model:list',
      'crud',
      'route',
    ]);
  });

  test('related bulk delete: createApialize middleware runs', async () => {
    const app = express();
    app.use(
      '/items',
      createApialize(levels('instance')).single(Item, {
        related: [
          {
            model: Note,
            operations: ['delete'],
            perOperation: { delete: { allowBulkDelete: true } },
          },
        ],
      }),
    );

    const res = await request(app).delete('/items/1/notes?confirm=true');

    expect(res.status).toBe(200);
    expect(seen).toEqual(['instance:default', 'instance:destroy', 'note:model']);
    expect(await Note.count()).toBe(0);
  });

  test('single member route: the single middleware runs once, then the route middleware', async () => {
    const app = express();
    app.use(
      '/items',
      createApialize().single(Item, {
        middleware: [mark('call')],
        memberRoutes: [
          {
            path: 'stats',
            middleware: [mark('member')],
            handler: () => ({ ok: true }),
          },
        ],
      }),
    );

    const res = await request(app).get('/items/1/stats');

    expect(res.status).toBe(200);
    expect(seen).toEqual(['model:default', 'model:single', 'call', 'member']);
  });

  test('related route: createApialize and the related model configuration run, then the related entry', async () => {
    const app = express();
    app.use(
      '/items',
      createApialize(levels('instance')).single(Item, {
        related: [
          {
            model: Note,
            operations: ['list'],
            options: { middleware: [mark('related')] },
            perOperation: { list: { middleware: [mark('related:list')] } },
          },
        ],
      }),
    );

    const res = await request(app).get('/items/1/notes');

    expect(res.status).toBe(200);
    expect(seen).toEqual([
      'instance:default',
      'instance:list',
      'note:model',
      'related',
      'related:list',
    ]);
  });
});
