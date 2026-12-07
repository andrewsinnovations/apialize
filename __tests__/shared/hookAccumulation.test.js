const express = require('express');
const request = require('supertest');
const { DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { createApialize } = require('../../src');

// `pre` and `post` hooks accumulate across configuration levels, like
// `middleware`, instead of the more specific level replacing them. They run in
// this order:
//   createApialize default → createApialize operation block →
//   model apialize.default → model operation default → model named context →
//   call site

describe('pre and post hooks accumulate across configuration levels', () => {
  let sequelize;
  let Item;
  let Note;
  let seen;

  // A pre and a post hook that record `name`. Either may be a single function
  // or an array, so both forms are covered.
  const hooks = name => ({
    pre: [
      () => {
        seen.push(`pre:${name}`);
      },
    ],
    post: () => {
      seen.push(`post:${name}`);
    },
  });

  const OPERATIONS = ['list', 'search', 'single', 'create', 'update', 'patch', 'destroy'];

  function levels(prefix) {
    const config = { default: hooks(`${prefix}:default`) };
    OPERATIONS.concat('action').forEach(op => {
      config[op] = hooks(`${prefix}:${op}`);
    });
    return config;
  }

  // The names in the order they run, as pre hooks and then post hooks.
  const expected = names => names.map(n => `pre:${n}`).concat(names.map(n => `post:${n}`));

  beforeAll(async () => {
    sequelize = createTestDb();
    const modelConfig = { default: hooks('model:default') };
    OPERATIONS.concat('action').forEach(op => {
      modelConfig[op] = {
        default: hooks(`model:${op}`),
        admin: hooks(`model:${op}:admin`),
      };
    });
    Item = sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: DataTypes.STRING,
      },
      { tableName: 'hook_acc_items', timestamps: false, apialize: modelConfig },
    );
    Note = sequelize.define(
      'Note',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        item_id: DataTypes.INTEGER,
        body: DataTypes.STRING,
      },
      {
        tableName: 'hook_acc_notes',
        timestamps: false,
        apialize: { default: hooks('note:model') },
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
    app.use('/items', api[op](Item, hooks('call')));

    const res = await REQUESTS[op](app);

    expect(res.status).toBeLessThan(300);
    expect(seen).toEqual(
      expected(['instance:default', `instance:${op}`, 'model:default', `model:${op}`, 'call']),
    );
  });

  test.each(OPERATIONS)('%s: a named context adds to the operation default', async op => {
    const app = express();
    app.use(express.json());
    app.use('/items', createApialize()[op](Item, { apializeContext: 'admin' }));

    const res = await REQUESTS[op](app);

    expect(res.status).toBeLessThan(300);
    expect(seen).toEqual(expected(['model:default', `model:${op}`, `model:${op}:admin`]));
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
        ...hooks('call'),
        handler: () => ({ ok: true }),
      }),
    );

    const res = await request(app).post('/items/1/touch').send({});

    expect(res.status).toBe(200);
    expect(seen).toEqual(
      expected(['instance:default', 'instance:action', 'model:default', 'model:action', 'call']),
    );
  });

  test('crud: each operation gets every level, then the crud hooks', async () => {
    const api = createApialize(levels('instance'));
    const app = express();
    app.use(express.json());
    app.use('/items', api.crud(Item, hooks('crud')));

    await request(app).get('/items');

    expect(seen).toEqual(
      expected(['instance:default', 'instance:list', 'model:default', 'model:list', 'crud']),
    );
  });

  test('related route: createApialize and related model hooks run, then the related entry', async () => {
    const app = express();
    app.use(
      '/items',
      createApialize(levels('instance')).single(Item, {
        related: [
          {
            model: Note,
            operations: ['list'],
            options: hooks('related'),
            perOperation: { list: hooks('related:list') },
          },
        ],
      }),
    );

    const res = await request(app).get('/items/1/notes');

    expect(res.status).toBe(200);
    expect(seen).toEqual(
      expected(['instance:default', 'instance:list', 'note:model', 'related', 'related:list']),
    );
  });

  test('related bulk delete: createApialize and related model hooks run', async () => {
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
    expect(seen).toEqual(expected(['instance:default', 'instance:destroy', 'note:model']));
    expect(await Note.count()).toBe(0);
  });

  test('lastPreResult is what the last pre hook returned, even nothing', async () => {
    let lastPreResult;
    const api = createApialize({
      default: { pre: () => ({ startTime: 1 }) },
    });
    const app = express();
    app.use(
      '/items',
      api.list(Item, {
        pre: () => {}, // runs last and returns nothing
        post: context => {
          lastPreResult = context.lastPreResult;
        },
      }),
    );

    await request(app).get('/items');

    expect(lastPreResult).toBeUndefined();
  });

  test('allPreResults holds every pre hook return value, across levels, in run order', async () => {
    let all;
    const api = createApialize({ default: { pre: () => 'instance' } });
    const app = express();
    app.use(
      '/items',
      api.list(Note, {
        pre: [() => undefined, () => 'call'],
        post: context => {
          all = context.allPreResults;
        },
      }),
    );

    await request(app).get('/items');

    // Note's model configuration adds a pre hook that returns nothing.
    expect(all).toEqual(['instance', undefined, undefined, 'call']);
  });

  test('pre: [] does not switch off hooks from other levels', async () => {
    const app = express();
    app.use(express.json());
    app.use('/items', createApialize().list(Item, { pre: [], post: [] }));

    await request(app).get('/items');

    expect(seen).toEqual(expected(['model:default', 'model:list']));
  });

  test('a cancelled pre hook stops the hooks after it', async () => {
    const api = createApialize({
      default: {
        pre: context => {
          seen.push('pre:instance');
          return context.cancelOperation(403, { success: false, error: 'Forbidden' });
        },
      },
    });
    const app = express();
    app.use('/items', api.list(Item, hooks('call')));

    const res = await request(app).get('/items');

    expect(res.status).toBe(403);
    expect(seen).toEqual(['pre:instance']);
  });
});
