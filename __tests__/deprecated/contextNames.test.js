/**
 * Deprecated context property names
 *
 * Hooks and records functions read camelCase context properties. The
 * snake_case spellings are still readable: each one is a non-enumerable alias of
 * its camelCase property that reports the deprecation once when read. This
 * file checks every alias, in every operation that builds a context.
 *
 * Every test that uses a deprecated name lives in `__tests__/deprecated/`;
 * `usageGuard.test.js` fails if one appears anywhere else.
 */

const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { list, search, single, create, update, patch, destroy } = require('../../src');
const { setWarningObserver, resetWarnings } = require('../../src/logger');

let warnings;

beforeEach(() => {
  warnings = [];
  resetWarnings();
  setWarningObserver(key => warnings.push(key));
});

afterEach(() => setWarningObserver(null));

describe('context.id_mapping and context.model_options', () => {
  let sequelize;
  let Item;

  beforeEach(async () => {
    sequelize = createTestDb();
    Item = sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        external_id: { type: DataTypes.STRING(20), allowNull: false, unique: true },
        name: { type: DataTypes.STRING(50), allowNull: false },
      },
      { tableName: 'items', timestamps: false },
    );
    await sequelize.sync({ force: true });
    await Item.bulkCreate([
      { external_id: 'e1', name: 'One' },
      { external_id: 'e2', name: 'Two' },
    ]);
  });

  afterEach(async () => {
    await sequelize.close();
  });

  const modelOptions = { attributes: ['id', 'external_id', 'name'] };

  // [operation, builder, method, path, body]. Every row has all five entries:
  // Jest passes a `done` callback in place of a missing trailing argument.
  const operations = [
    ['create', create, 'post', '/items', { external_id: 'e9', name: 'Nine' }],
    ['list', list, 'get', '/items', null],
    ['search', search, 'post', '/items/search', {}],
    ['single', single, 'get', '/items/e1', null],
    ['update', update, 'put', '/items/e1', { external_id: 'e1', name: 'Changed' }],
    ['patch', patch, 'patch', '/items/e1', { name: 'Changed' }],
    ['destroy', destroy, 'delete', '/items/e1', null],
  ];

  test.each(operations)(
    '%s: readable in pre and post hooks, equal to the camelCase properties',
    async (name, builder, method, path, body) => {
      const seen = [];
      const capture = hook => context => {
        seen.push({
          hook,
          idMapping: context.id_mapping,
          sameModelOptions: context.model_options === context.modelOptions,
          enumerable: Object.keys(context).filter(
            key => key === 'id_mapping' || key === 'model_options',
          ),
        });
      };

      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/items',
        builder(
          Item,
          {
            idMapping: 'external_id',
            ...(name === 'create' ? { allowedClientKeys: ['external_id'] } : {}),
            pre: capture('pre'),
            post: capture('post'),
          },
          modelOptions,
        ),
      );

      let call = request(app)[method](path);
      if (body) {
        call = call.send(body);
      }
      const res = await call;

      expect(res.status).toBeLessThan(300);
      expect(seen).toEqual([
        { hook: 'pre', idMapping: 'external_id', sameModelOptions: true, enumerable: [] },
        { hook: 'post', idMapping: 'external_id', sameModelOptions: true, enumerable: [] },
      ]);
      expect(warnings).toEqual(['context property:id_mapping', 'context property:model_options']);
    },
  );

  test('id_mapping defaults to "id" like idMapping', async () => {
    let idMapping;
    const app = express();
    app.use(bodyParser.json());
    app.use(
      '/items',
      create(Item, {
        pre: context => {
          idMapping = context.id_mapping;
        },
      }),
    );

    await request(app).post('/items').send({ external_id: 'e9', name: 'Nine' });

    expect(idMapping).toBe('id');
  });

  test('each hook in an array of hooks can read the aliases', async () => {
    const seen = [];
    const capture = context => {
      seen.push([context.id_mapping, context.model_options === context.modelOptions]);
    };

    const app = express();
    app.use(bodyParser.json());
    app.use(
      '/items',
      create(Item, {
        idMapping: 'external_id',
        allowedClientKeys: ['external_id'],
        pre: [capture, capture],
        post: [capture, capture],
      }),
    );

    await request(app).post('/items').send({ external_id: 'e9', name: 'Nine' });

    expect(seen).toEqual([
      ['external_id', true],
      ['external_id', true],
      ['external_id', true],
      ['external_id', true],
    ]);
  });

  test('camelCase context properties report nothing', async () => {
    const app = express();
    app.use(bodyParser.json());
    app.use(
      '/items',
      list(Item, {
        pre: context => {
          void context.idMapping;
          void context.modelOptions;
        },
      }),
    );

    await request(app).get('/items');

    expect(warnings).toEqual([]);
  });
});

describe('records function context: count_only and ordering order_by', () => {
  function buildRecordsApp(fn) {
    const app = express();
    app.use(bodyParser.json());
    app.use('/items', list(fn));
    return app;
  }

  test('stay readable, are not enumerable, and are reported', async () => {
    let seen;
    const app = buildRecordsApp(context => {
      seen = {
        countOnly: context.countOnly,
        legacyCountOnly: context.count_only,
        orderBy: context.ordering[0].orderBy,
        legacyOrderBy: context.ordering[0].order_by,
        itemKeys: Object.keys(context.ordering[0]),
        contextHasCountOnlyKey: Object.keys(context).includes('count_only'),
      };
      return [{ id: 1 }];
    });

    await request(app).get('/items?api:countOnly=true&api:orderBy=id');

    expect(seen).toEqual({
      countOnly: true,
      legacyCountOnly: true,
      orderBy: 'id',
      legacyOrderBy: 'id',
      itemKeys: ['orderBy', 'direction'],
      contextHasCountOnlyKey: false,
    });
    expect(warnings).toEqual(
      expect.arrayContaining(['context property:count_only', 'ordering key:order_by']),
    );
  });

  test('camelCase records-function properties report nothing', async () => {
    const app = buildRecordsApp(context => {
      void context.countOnly;
      void context.ordering[0].orderBy;
      return [];
    });

    await request(app).get('/items');

    expect(warnings).toEqual([]);
  });
});

describe('context.preResult', () => {
  let sequelize;
  let Item;

  beforeEach(async () => {
    sequelize = createTestDb();
    Item = sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING(50), allowNull: false },
      },
      { tableName: 'items', timestamps: false },
    );
    await sequelize.sync({ force: true });
  });

  afterEach(async () => {
    await sequelize.close();
  });

  test('is a non-enumerable alias of lastPreResult, reported once', async () => {
    let seen;
    const app = express();
    app.use(bodyParser.json());
    app.use(
      '/items',
      create(Item, {
        pre: () => ({ startTime: 1 }),
        post: context => {
          seen = {
            legacy: context.preResult,
            again: context.preResult,
            enumerable: Object.keys(context).includes('preResult'),
          };
        },
      }),
    );

    const res = await request(app).post('/items').send({ name: 'One' });

    expect(res.status).toBe(201);
    expect(seen).toEqual({ legacy: { startTime: 1 }, again: { startTime: 1 }, enumerable: false });
    expect(warnings).toEqual(['context property:preResult']);
  });
});
