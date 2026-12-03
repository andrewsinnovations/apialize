const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { list, search, create, single, createApialize } = require('../../src');

// Filters and bulk create bodies are size-limited, so a client cannot crash a
// handler with a deeply nested filter or build a huge query with a wide one:
// - maxFilterDepth (search): `and` / `or` nesting, default 10
// - maxFilterConditions (list, search, bulk delete): default 500
// - maxInListSize (list, search, bulk delete): values in one list, default 1000
// - maxBulkCreate (create): items in a bulk create, default 1000
// A filter over a limit is a 400 INVALID_QUERY; a bulk create over its limit
// is a 400 BULK_TOO_LARGE. 0 turns a limit off.

function nestedAnd(levels, leaf = { id: 1 }) {
  let filter = leaf;
  for (let i = 0; i < levels; i++) {
    filter = { and: [filter] };
  }
  return filter;
}

const range = n => Array.from({ length: n }, (_v, i) => i + 1);

describe('request size limits', () => {
  let sequelize;
  let Item;
  let User;
  let Post;

  beforeAll(async () => {
    sequelize = createTestDb();
    Item = sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING(50), allowNull: false },
      },
      { tableName: 'rl_items', timestamps: false },
    );
    User = sequelize.define(
      'User',
      { id: { type: DataTypes.INTEGER, primaryKey: true } },
      { tableName: 'rl_users', timestamps: false },
    );
    Post = sequelize.define(
      'Post',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true },
        user_id: { type: DataTypes.INTEGER, allowNull: false },
      },
      { tableName: 'rl_posts', timestamps: false },
    );
    await sequelize.sync({ force: true });
  });

  beforeEach(async () => {
    await Item.destroy({ where: {} });
    await Post.destroy({ where: {} });
    await User.destroy({ where: {} });
    await Item.bulkCreate([
      { id: 1, name: 'one' },
      { id: 2, name: 'two' },
    ]);
    await User.create({ id: 1 });
    await Post.bulkCreate([
      { id: 1, user_id: 1 },
      { id: 2, user_id: 1 },
    ]);
  });

  afterAll(async () => {
    await sequelize.close();
  });

  function itemApp({ listOptions = {}, searchOptions = {}, createOptions = {} } = {}, api) {
    const builders = api || { list, search, create };
    const app = express();
    app.use(bodyParser.json({ limit: '5mb' }));
    app.use('/items', builders.list(Item, listOptions));
    app.use('/items', builders.search(Item, searchOptions));
    app.use('/items', builders.create(Item, { allowBulkCreate: true, ...createOptions }));
    return app;
  }

  function bulkDeleteApp(deleteOptions = {}) {
    const app = express();
    app.use(
      '/users',
      single(User, {
        related: [
          {
            model: Post,
            operations: ['delete'],
            perOperation: { delete: { allowBulkDelete: true, ...deleteOptions } },
          },
        ],
      }),
    );
    return app;
  }

  const searchFor = (app, filtering) => request(app).post('/items/search').send({ filtering });

  describe('maxFilterDepth (search)', () => {
    test('a deeply nested filter is a 400, not a crash', async () => {
      // Built as a string: the test client cannot serialize it either.
      const body = `{"filtering":${'{"and":['.repeat(4000)}{"id":1}${']}'.repeat(4000)}}`;

      const res = await request(itemApp())
        .post('/items/search')
        .set('Content-Type', 'application/json')
        .send(body);

      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ success: false });
    });

    test('10 levels pass and 11 are refused by default', async () => {
      const app = itemApp();

      const ok = await searchFor(app, nestedAnd(10));
      const tooDeep = await searchFor(app, nestedAnd(11));

      expect(ok.status).toBe(200);
      expect(ok.body.data.map(r => r.id)).toEqual([1]);
      expect(tooDeep.status).toBe(400);
    });

    test('or groups count too', async () => {
      let filter = { id: 1 };
      for (let i = 0; i < 11; i++) {
        filter = { or: [filter] };
      }

      const res = await searchFor(itemApp(), filter);

      expect(res.status).toBe(400);
    });

    test('objects nested inside a condition value count too', async () => {
      let value = 'x';
      for (let i = 0; i < 20; i++) {
        value = { a: value };
      }

      const res = await searchFor(itemApp(), { name: { contains: value } });

      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ success: false });
    });

    test('it is configurable, and 0 turns it off', async () => {
      const strict = itemApp({ searchOptions: { maxFilterDepth: 2 } });
      const off = itemApp({ searchOptions: { maxFilterDepth: 0 } });

      expect((await searchFor(strict, nestedAnd(2))).status).toBe(200);
      expect((await searchFor(strict, nestedAnd(3))).status).toBe(400);
      expect((await searchFor(off, nestedAnd(50))).status).toBe(200);
    });
  });

  describe('maxFilterConditions', () => {
    test('search: more than 500 field comparisons are refused by default', async () => {
      const app = itemApp();
      const or = n => ({ or: range(n).map(id => ({ id })) });

      expect((await searchFor(app, or(500))).status).toBe(200);
      expect((await searchFor(app, or(501))).status).toBe(400);
    });

    test('search: each operator is a condition', async () => {
      const app = itemApp({ searchOptions: { maxFilterConditions: 2 } });

      const two = await searchFor(app, { id: { gte: 1, lte: 2 } });
      const three = await searchFor(app, { id: { gte: 1, lte: 2 }, name: 'one' });

      expect(two.status).toBe(200);
      expect(three.status).toBe(400);
    });

    test('list: configurable', async () => {
      const app = itemApp({ listOptions: { maxFilterConditions: 1 } });

      expect((await request(app).get('/items?id=1')).status).toBe(200);
      expect((await request(app).get('/items?id=1&name=one')).status).toBe(400);
    });

    test('bulk delete: configurable, and nothing is deleted', async () => {
      const app = bulkDeleteApp({ maxFilterConditions: 1 });

      const res = await request(app).delete('/users/1/posts?confirm=true&id=1&user_id=1');

      expect(res.status).toBe(400);
      expect(await Post.count()).toBe(2);
    });
  });

  describe('maxInListSize', () => {
    test('search: an in list over 1000 values is refused by default', async () => {
      const app = itemApp();

      const ok = await searchFor(app, { id: { in: range(1000) } });
      const tooMany = await searchFor(app, { id: { notIn: range(1001) } });

      expect(ok.status).toBe(200);
      expect(tooMany.status).toBe(400);
    });

    test('list: ?field:in= is held to it', async () => {
      const app = itemApp({ listOptions: { maxInListSize: 3 } });

      expect((await request(app).get('/items?id:in=1,2,3')).status).toBe(200);
      expect((await request(app).get('/items?id:in=1,2,3,4')).status).toBe(400);
    });

    test('bulk delete: held to it, and nothing is deleted', async () => {
      const app = bulkDeleteApp({ maxInListSize: 1 });

      const ids = await request(app).delete('/users/1/posts?confirm=true&id:in=1,2');
      const repeated = await request(app).delete('/users/1/posts?confirm=true&id=1&id=2');

      expect(ids.status).toBe(400);
      expect(repeated.status).toBe(400);
      expect(await Post.count()).toBe(2);
    });

    test('0 turns it off', async () => {
      const app = itemApp({ searchOptions: { maxInListSize: 0 } });

      const res = await searchFor(app, { id: { in: range(1500) } });

      expect(res.status).toBe(200);
    });
  });

  describe('maxBulkCreate', () => {
    const rows = n => range(n).map(i => ({ name: `n${i}` }));

    test('more than 1000 items are refused by default, and nothing is created', async () => {
      const app = itemApp();

      const res = await request(app).post('/items').send(rows(1001));

      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ success: false });
      expect(await Item.count()).toBe(2);
    });

    test('configurable, and 0 turns it off', async () => {
      const strict = itemApp({ createOptions: { maxBulkCreate: 2 } });
      const off = itemApp({ createOptions: { maxBulkCreate: 0 } });

      expect((await request(strict).post('/items').send(rows(2))).status).toBe(201);
      expect((await request(strict).post('/items').send(rows(3))).status).toBe(400);
      expect((await request(off).post('/items').send(rows(1200))).status).toBe(201);
    });

    test('formatError receives BULK_TOO_LARGE', async () => {
      let seen;
      const app = itemApp({
        createOptions: {
          maxBulkCreate: 1,
          formatError: error => {
            seen = error;
            return undefined;
          },
        },
      });

      await request(app).post('/items').send(rows(2));

      expect(seen).toMatchObject({ code: 'BULK_TOO_LARGE' });
    });
  });

  describe('configuration', () => {
    test('formatError receives INVALID_QUERY with the reason', async () => {
      let seen;
      const app = itemApp({
        searchOptions: {
          formatError: error => {
            seen = error;
            return undefined;
          },
        },
      });

      await searchFor(app, nestedAnd(11));

      expect(seen).toMatchObject({ code: 'INVALID_QUERY' });
      expect(seen.reason).toMatch(/nesting exceeds 10 levels/);
    });

    test('a createApialize default applies', async () => {
      const api = createApialize({ search: { maxInListSize: 2 } });
      const app = itemApp({}, api);

      const res = await searchFor(app, { id: { in: [1, 2, 3] } });

      expect(res.status).toBe(400);
    });

    test.each([
      ['maxFilterDepth', -1],
      ['maxFilterConditions', 1.5],
      ['maxInListSize', '10'],
    ])('%s: %p is refused at setup', (name, value) => {
      expect(() => search(Item, { [name]: value })).toThrow(/non-negative integer/);
    });

    test('maxBulkCreate: a bad value is refused at setup', () => {
      expect(() => create(Item, { maxBulkCreate: -5 })).toThrow(/non-negative integer/);
    });
  });
});
