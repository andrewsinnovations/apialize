const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { search } = require('../../src');

// A records function stands in for the model: it receives the operation
// context (like an action handler) and returns the rows the query would have
// produced. No Sequelize model is involved anywhere in these tests.

const RECORDS = [
  { id: 1, name: 'Alpha', category: 'A' },
  { id: 2, name: 'Bravo', category: 'B' },
  { id: 3, name: 'Charlie', category: 'A' },
];

function buildApp(fn, options = {}) {
  const app = express();
  app.use(bodyParser.json());
  app.use('/items', search(fn, options));
  return app;
}

describe('search: records function in place of a model', () => {
  test('returns the records the function produced in the standard envelope', async () => {
    const app = buildApp(() => RECORDS);

    const res = await request(app).post('/items/search').send({});

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toEqual(RECORDS);
    expect(res.body.meta.paging).toEqual({
      page: 1,
      size: 100,
      total_pages: 1,
      count: 3,
    });
  });

  test('hands the search body through as filtering, ordering and paging', async () => {
    let seen = null;
    const app = buildApp((context) => {
      seen = context;
      return [];
    });

    await request(app)
      .post('/items/search')
      .send({
        filtering: { category: 'A', score: { gte: 10 } },
        ordering: [{ order_by: 'name', direction: 'desc' }],
        paging: { page: 3, size: 5 },
      });

    expect(seen.operationType).toBe('search');
    expect(seen.model).toBeNull();
    expect(seen.filtering).toEqual({ category: 'A', score: { gte: 10 } });
    expect(seen.ordering).toEqual([{ order_by: 'name', direction: 'DESC' }]);
    expect(seen.paging).toEqual({ page: 3, size: 5, limit: 5, offset: 10 });
  });

  test('preserves and/or filter trees', async () => {
    let filtering = null;
    const app = buildApp((context) => {
      filtering = context.filtering;
      return [];
    });

    await request(app)
      .post('/items/search')
      .send({
        filtering: {
          or: [{ category: 'A' }, { and: [{ category: 'B' }, { id: 2 }] }],
        },
      });

    expect(filtering).toEqual({
      or: [{ category: 'A' }, { and: [{ category: 'B' }, { id: 2 }] }],
    });
  });

  test('validates fields inside and/or branches against the block list', async () => {
    const fn = jest.fn(() => RECORDS);
    const app = buildApp(fn, { block_filtering_on: ['secret'] });

    const res = await request(app)
      .post('/items/search')
      .send({ filtering: { or: [{ category: 'A' }, { secret: 1 }] } });

    expect(res.status).toBe(400);
    expect(fn).not.toHaveBeenCalled();
  });

  test('accepts the { rows, count } shape so the function can page itself', async () => {
    const app = buildApp((context) => {
      const { offset, limit } = context.paging;
      return { rows: RECORDS.slice(offset, offset + limit), count: 12 };
    });

    const res = await request(app)
      .post('/items/search')
      .send({ paging: { page: 2, size: 2 } });

    expect(res.body.data).toEqual([RECORDS[2]]);
    expect(res.body.meta.paging).toEqual({
      page: 2,
      size: 2,
      total_pages: 6,
      count: 12,
    });
  });

  test('count_only returns just the count', async () => {
    let countOnly = null;
    const app = buildApp((context) => {
      countOnly = context.count_only;
      return { rows: [], count: 41 };
    });

    const res = await request(app)
      .post('/items/search')
      .send({ count_only: true });

    expect(countOnly).toBe(true);
    expect(res.body).toEqual({
      success: true,
      meta: { paging: { count: 41 } },
    });
  });

  test('max_page_size still caps what the function is asked for', async () => {
    let paging = null;
    const app = buildApp(
      (context) => {
        paging = context.paging;
        return [];
      },
      { max_page_size: 10 }
    );

    await request(app)
      .post('/items/search')
      .send({ paging: { page: 1, size: 500 } });

    expect(paging.size).toBe(10);
    expect(paging.limit).toBe(10);
  });

  test('honors id_mapping and a custom mount path', async () => {
    const app = buildApp(() => [{ uuid: 'u-1', name: 'Alpha' }], {
      id_mapping: 'uuid',
      path: '/query',
    });

    const res = await request(app).post('/items/query').send({});

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([{ id: 'u-1', name: 'Alpha' }]);
  });

  test('runs the full lifecycle around the function', async () => {
    const calls = [];
    const app = buildApp(
      () => {
        calls.push('records');
        return RECORDS.slice(0, 1);
      },
      {
        authorize: () => {
          calls.push('authorize');
          return true;
        },
        pre: () => calls.push('pre'),
        post: () => calls.push('post'),
        serialize: (req, context) => ({
          items: context.payload.data,
          total: context.payload.meta.paging.count,
        }),
      }
    );

    const res = await request(app).post('/items/search').send({});

    expect(calls).toEqual(['authorize', 'pre', 'records', 'post']);
    expect(res.body).toEqual({ items: [RECORDS[0]], total: 1 });
  });

  test('the function may cancel the operation', async () => {
    const app = buildApp((context) =>
      context.cancel_operation(409, { success: false, error: 'conflict' })
    );

    const res = await request(app).post('/items/search').send({});

    expect(res.status).toBe(409);
    expect(res.body).toEqual({ success: false, error: 'conflict' });
  });

  test('meta_show_ordering reports the ordering the function was given', async () => {
    const app = buildApp(() => RECORDS, { meta_show_ordering: true });

    const res = await request(app)
      .post('/items/search')
      .send({ ordering: [{ order_by: 'name', direction: 'DESC' }] });

    expect(res.body.meta.ordering).toEqual([
      { order_by: 'name', direction: 'DESC' },
    ]);
  });
});
