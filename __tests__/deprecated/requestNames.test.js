/**
 * Deprecated snake_case request names
 *
 * Requests use camelCase: the `api:*` query parameters, the search body, its
 * `ordering` items and the filter operators. The snake_case spellings are still
 * read, and this file is where they are exercised: each test sends the
 * deprecated name, checks the endpoint behaves as if the camelCase name had been
 * sent, and checks the deprecation was reported.
 *
 * Every test that uses a deprecated name lives in `__tests__/deprecated/`;
 * `usageGuard.test.js` fails if one appears anywhere else.
 */

const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { list, search, single } = require('../../src');
const { setWarningObserver, resetWarnings } = require('../../src/logger');

let warnings;

beforeEach(() => {
  warnings = [];
  resetWarnings();
  setWarningObserver(key => warnings.push(key));
});

afterEach(() => setWarningObserver(null));

describe('deprecated request names', () => {
  let sequelize;
  let app;

  beforeEach(async () => {
    sequelize = createTestDb();
    const Item = sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING(100), allowNull: false },
        note: { type: DataTypes.STRING(100), allowNull: true },
        score: { type: DataTypes.INTEGER, allowNull: false },
        active: { type: DataTypes.BOOLEAN, allowNull: false },
      },
      { tableName: 'items', timestamps: true, paranoid: true },
    );
    await sequelize.sync({ force: true });
    await Item.bulkCreate([
      { name: 'Apple', note: null, score: 1, active: true },
      { name: 'Banana', note: '', score: 2, active: false },
      { name: 'Cherry', note: 'red', score: 3, active: true },
      { name: 'Damson', note: 'plum', score: 4, active: false },
    ]);
    await Item.destroy({ where: { name: 'Damson' } });

    app = express();
    app.use(bodyParser.json());
    const options = { allowIncludeDeleted: true, metaShowOrdering: true };
    app.use('/items', list(Item, options));
    app.use('/items', search(Item, options));
    app.use('/items', single(Item));
  });

  afterEach(async () => {
    await sequelize.close();
  });

  const names = res => res.body.data.map(row => row.name);

  describe('api:* query parameters', () => {
    test('api:page_size reads as api:pageSize', async () => {
      const res = await request(app).get('/items?api:page_size=2');
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(res.body.meta.paging.totalPages).toBe(2);
      expect(warnings).toContain('query parameter:api:page_size');
    });

    test('api:order_by and api:order_dir read as api:orderBy and api:orderDir', async () => {
      const res = await request(app).get('/items?api:order_by=score&api:order_dir=DESC');
      expect(names(res)).toEqual(['Cherry', 'Banana', 'Apple']);
      expect(res.body.meta.ordering).toEqual([{ orderBy: 'score', direction: 'DESC' }]);
      expect(warnings).toEqual(
        expect.arrayContaining(['query parameter:api:order_by', 'query parameter:api:order_dir']),
      );
    });

    test('api:count_only reads as api:countOnly', async () => {
      const res = await request(app).get('/items?api:count_only=true');
      expect(res.body).toEqual({ success: true, meta: { paging: { count: 3 } } });
      expect(warnings).toContain('query parameter:api:count_only');
    });

    test('api:include_deleted reads as api:includeDeleted', async () => {
      const res = await request(app).get('/items?api:include_deleted=true');
      expect(res.body.data).toHaveLength(4);
      expect(warnings).toContain('query parameter:api:include_deleted');
    });

    test('the camelCase parameter wins when both are sent', async () => {
      const res = await request(app).get('/items?api:pageSize=1&api:page_size=3');
      expect(res.body.data).toHaveLength(1);
    });

    test('a snake_case filter operator in a query key reads as camelCase', async () => {
      const res = await request(app).get('/items?name:starts_with=Ch');
      expect(names(res)).toEqual(['Cherry']);
      expect(warnings).toContain('filter operator:starts_with');
    });
  });

  describe('search body', () => {
    test('count_only reads as countOnly', async () => {
      const res = await request(app).post('/items/search').send({ count_only: true });
      expect(res.body).toEqual({ success: true, meta: { paging: { count: 3 } } });
      expect(warnings).toContain('search body key:count_only');
    });

    test('include_deleted reads as includeDeleted', async () => {
      const res = await request(app).post('/items/search').send({ include_deleted: true });
      expect(res.body.data).toHaveLength(4);
      expect(warnings).toContain('search body key:include_deleted');
    });

    test('paging.page_size reads as paging.size', async () => {
      const res = await request(app)
        .post('/items/search')
        .send({ paging: { page_size: 1 } });
      expect(res.body.data).toHaveLength(1);
      expect(res.body.meta.paging.size).toBe(1);
      expect(warnings).toContain('paging key:page_size');
    });

    test.each(['order_by', 'orderby'])('ordering %s reads as orderBy', async legacy => {
      const res = await request(app)
        .post('/items/search')
        .send({ ordering: [{ [legacy]: 'score', direction: 'DESC' }] });
      expect(names(res)).toEqual(['Cherry', 'Banana', 'Apple']);
      expect(warnings).toContain(`ordering key:${legacy}`);
    });

    const operatorCases = [
      ['not_in', { name: { not_in: ['Apple', 'Banana'] } }, ['Cherry']],
      ['not_contains', { name: { not_contains: 'an' } }, ['Apple', 'Cherry']],
      ['not_icontains', { name: { not_icontains: 'AN' } }, ['Apple', 'Cherry']],
      ['starts_with', { name: { starts_with: 'Ap' } }, ['Apple']],
      ['ends_with', { name: { ends_with: 'na' } }, ['Banana']],
      ['not_starts_with', { name: { not_starts_with: 'Ap' } }, ['Banana', 'Cherry']],
      ['not_ends_with', { name: { not_ends_with: 'na' } }, ['Apple', 'Cherry']],
      ['is_true', { active: { is_true: true } }, ['Apple', 'Cherry']],
      ['is_false', { active: { is_false: true } }, ['Banana']],
      ['is_null', { note: { is_null: true } }, ['Apple']],
      ['not_null', { note: { not_null: true } }, ['Banana', 'Cherry']],
      ['is_empty', { note: { is_empty: true } }, ['Apple', 'Banana']],
      ['not_empty', { note: { not_empty: true } }, ['Cherry']],
    ];

    test.each(operatorCases)(
      'filter operator %s still works',
      async (legacy, filtering, expected) => {
        const res = await request(app)
          .post('/items/search')
          .send({ filtering, ordering: [{ orderBy: 'name' }] });
        expect(res.status).toBe(200);
        expect(names(res)).toEqual(expected);
        expect(warnings).toContain(`filter operator:${legacy}`);
      },
    );

    test('operators are renamed inside and/or branches', async () => {
      const res = await request(app)
        .post('/items/search')
        .send({
          filtering: { or: [{ name: { starts_with: 'Ap' } }, { name: { ends_with: 'na' } }] },
          ordering: [{ orderBy: 'name' }],
        });
      expect(names(res)).toEqual(['Apple', 'Banana']);
    });
  });

  test('camelCase requests report nothing', async () => {
    await request(app).get(
      '/items?api:pageSize=2&api:orderBy=score&api:orderDir=DESC&name:notIn=Apple',
    );
    await request(app)
      .post('/items/search')
      .send({
        filtering: { note: { notNull: true }, name: { startsWith: 'B' } },
        ordering: [{ orderBy: 'name', direction: 'ASC' }],
        paging: { page: 1, size: 2 },
        includeDeleted: false,
      });
    expect(warnings).toEqual([]);
  });

  test('responses use camelCase keys', async () => {
    const res = await request(app).get('/items?api:pageSize=2');
    expect(res.body.meta.paging).toEqual({ page: 1, size: 2, totalPages: 2, count: 3 });
    expect(JSON.stringify(res.body)).not.toMatch(/total_pages|order_by/);
  });
});
