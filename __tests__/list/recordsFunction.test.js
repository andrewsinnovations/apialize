const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { list, create, single } = require('../../src');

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
  app.use('/items', list(fn, options));
  return app;
}

describe('list: records function in place of a model', () => {
  test('returns the records the function produced in the standard envelope', async () => {
    const app = buildApp(() => RECORDS);

    const res = await request(app).get('/items');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toEqual(RECORDS);
    expect(res.body.meta.paging).toEqual({
      page: 1,
      size: 100,
      totalPages: 1,
      count: 3,
    });
  });

  test('an async function and a promise-returning function both work', async () => {
    const app = buildApp(async () => {
      return RECORDS.slice(0, 1);
    });

    const res = await request(app).get('/items');

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([RECORDS[0]]);
    expect(res.body.meta.paging.count).toBe(1);
  });

  test('receives the operation context with the resolved request intent', async () => {
    let seen = null;
    const app = buildApp(context => {
      seen = context;
      return [];
    });

    await request(app).get('/items?category=A&api:page=2&api:pageSize=2');

    expect(seen).toBeTruthy();
    expect(seen.operationType).toBe('list');
    expect(seen.model).toBeNull();
    expect(typeof seen.req).toBe('object');
    expect(typeof seen.res).toBe('object');
    expect(typeof seen.cancelOperation).toBe('function');
    expect(seen.filtering).toEqual({ category: 'A' });
    expect(seen.ordering).toEqual([{ orderBy: 'id', direction: 'ASC' }]);
    expect(seen.paging).toEqual({ page: 2, size: 2, limit: 2, offset: 2 });
    expect(seen.countOnly).toBe(false);
  });

  test('exposes operator filters and requested ordering', async () => {
    let seen = null;
    const app = buildApp(context => {
      seen = { filtering: context.filtering, ordering: context.ordering };
      return [];
    });

    await request(app).get('/items?name:contains=al&api:orderBy=-name,id');

    expect(seen.filtering).toEqual({ name: { contains: 'al' } });
    expect(seen.ordering).toEqual([
      { orderBy: 'name', direction: 'DESC' },
      { orderBy: 'id', direction: 'ASC' },
    ]);
  });

  test('accepts the { rows, count } shape so the function can page itself', async () => {
    const app = buildApp(context => {
      const offset = context.paging.offset;
      const limit = context.paging.limit;
      return { rows: RECORDS.slice(offset, offset + limit), count: 57 };
    });

    const res = await request(app).get('/items?api:page=2&api:pageSize=2');

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([RECORDS[2]]);
    expect(res.body.meta.paging).toEqual({
      page: 2,
      size: 2,
      totalPages: 29,
      count: 57,
    });
  });

  test('honors idMapping when normalizing the returned records', async () => {
    const app = buildApp(
      () => [
        { uuid: 'u-1', name: 'Alpha' },
        { uuid: 'u-2', name: 'Bravo' },
      ],
      { idMapping: 'uuid' },
    );

    const res = await request(app).get('/items');

    expect(res.body.data).toEqual([
      { id: 'u-1', name: 'Alpha' },
      { id: 'u-2', name: 'Bravo' },
    ]);
  });

  test('default ordering resolves id to the configured idMapping', async () => {
    let ordering = null;
    const app = buildApp(
      context => {
        ordering = context.ordering;
        return [];
      },
      { idMapping: 'uuid' },
    );

    await request(app).get('/items');

    expect(ordering).toEqual([{ orderBy: 'uuid', direction: 'ASC' }]);
  });

  test('applies field aliases in both directions', async () => {
    let filtering = null;
    const app = buildApp(
      context => {
        filtering = context.filtering;
        return [{ id: 1, person_name: 'Alpha' }];
      },
      { aliases: { name: 'person_name' } },
    );

    const res = await request(app).get('/items?name=Alpha');

    expect(filtering).toEqual({ person_name: 'Alpha' });
    expect(res.body.data).toEqual([{ id: 1, name: 'Alpha' }]);
  });

  test('api:countOnly returns just the count and flags the context', async () => {
    let countOnly = null;
    const app = buildApp(context => {
      countOnly = context.countOnly;
      return RECORDS;
    });

    const res = await request(app).get('/items?api:countOnly=true');

    expect(countOnly).toBe(true);
    expect(res.body).toEqual({ success: true, meta: { paging: { count: 3 } } });
  });

  test('rejects filtering on a blocked field before the function runs', async () => {
    const fn = jest.fn(() => RECORDS);
    const app = buildApp(fn, { blockFilteringOn: ['secret'] });

    const res = await request(app).get('/items?secret=1');

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(fn).not.toHaveBeenCalled();
  });

  test('rejects ordering on a field outside the allowlist', async () => {
    const fn = jest.fn(() => RECORDS);
    const app = buildApp(fn, { allowOrderingOn: ['name'] });

    const res = await request(app).get('/items?api:orderBy=category');

    expect(res.status).toBe(400);
    expect(fn).not.toHaveBeenCalled();
  });

  test('allowFiltering: false keeps query filters out of the context', async () => {
    let filtering = null;
    const app = buildApp(
      context => {
        filtering = context.filtering;
        return [];
      },
      { allowFiltering: false },
    );

    await request(app).get('/items?category=A');

    expect(filtering).toEqual({});
  });

  test('runs pre and post hooks, authorize and serializers around the function', async () => {
    const calls = [];
    const app = buildApp(
      context => {
        calls.push('records');
        expect(context.lastPreResult).toBe('from-pre');
        expect(context.allPreResults).toEqual(['from-pre']);
        return RECORDS.slice(0, 2);
      },
      {
        authorize: () => {
          calls.push('authorize');
          return true;
        },
        pre: context => {
          calls.push('pre');
          expect(context.filtering).toBeUndefined();
          return 'from-pre';
        },
        post: context => {
          calls.push('post');
          context.payload.meta.extra = context.payload.data.length;
        },
        serializeRecord: record => ({ label: record.name }),
      },
    );

    const res = await request(app).get('/items');

    expect(calls).toEqual(['authorize', 'pre', 'records', 'post']);
    expect(res.body.data).toEqual([{ label: 'Alpha' }, { label: 'Bravo' }]);
    expect(res.body.meta.extra).toBe(2);
  });

  test('a denied authorize gate never calls the function', async () => {
    const fn = jest.fn(() => RECORDS);
    const app = buildApp(fn, { authorize: () => false });

    const res = await request(app).get('/items');

    expect(res.status).toBe(403);
    expect(fn).not.toHaveBeenCalled();
  });

  test('a pre hook may override the paging handed to the function', async () => {
    let paging = null;
    const app = buildApp(
      context => {
        paging = context.paging;
        return [];
      },
      {
        pre: context => {
          context.applyOptions({ limit: 5, offset: 10 });
        },
      },
    );

    await request(app).get('/items?api:pageSize=2');

    expect(paging.limit).toBe(5);
    expect(paging.offset).toBe(10);
  });

  test('a pre hook may override the ordering handed to the function', async () => {
    let ordering = null;
    const app = buildApp(
      context => {
        ordering = context.ordering;
        return [];
      },
      {
        metaShowOrdering: true,
        pre: context => {
          context.applyOptions({ order: [['category', 'DESC']] });
        },
      },
    );

    const res = await request(app).get('/items?api:orderBy=name');

    expect(ordering).toEqual([{ orderBy: 'category', direction: 'DESC' }]);
    expect(res.body.meta.ordering).toEqual([{ orderBy: 'category', direction: 'DESC' }]);
  });

  test('the function may cancel the operation', async () => {
    const app = buildApp(context => {
      return context.cancelOperation(422, { success: false, error: 'nope' });
    });

    const res = await request(app).get('/items');

    expect(res.status).toBe(422);
    expect(res.body).toEqual({ success: false, error: 'nope' });
  });

  test('a function that sends its own response is left alone', async () => {
    const app = buildApp(context => {
      context.res.status(204).end();
    });

    const res = await request(app).get('/items');

    expect(res.status).toBe(204);
  });

  test('returning nothing is treated as an empty result set', async () => {
    const app = buildApp(() => undefined);

    const res = await request(app).get('/items');

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
    expect(res.body.meta.paging.count).toBe(0);
  });

  test('returning something that is not a record set fails loudly', async () => {
    const app = buildApp(() => 'not records', { error: () => {} });

    const res = await request(app).get('/items');

    expect(res.status).toBe(500);
    expect(res.body.success).toBe(false);
  });

  test('an error thrown by the function goes through the error funnel', async () => {
    const seen = [];
    const app = buildApp(
      () => {
        throw new Error('boom');
      },
      { error: error => seen.push(error.message) },
    );

    const res = await request(app).get('/items');

    expect(res.status).toBe(500);
    expect(seen).toEqual(['boom']);
  });

  test('metaShowOrdering and metaShowFilters describe the request', async () => {
    const app = buildApp(() => RECORDS, {
      metaShowOrdering: true,
      metaShowFilters: true,
    });

    const res = await request(app).get('/items?category=A&api:orderBy=-name');

    expect(res.body.meta.ordering).toEqual([{ orderBy: 'name', direction: 'DESC' }]);
    expect(res.body.meta.filtering).toEqual({ category: 'A' });
  });

  test('operations that act on a single record reject a function', () => {
    const fn = () => [];
    expect(() => create(fn)).toThrow(/does not accept a function/);
    expect(() => single(fn)).toThrow(/does not accept a function/);
  });
});
