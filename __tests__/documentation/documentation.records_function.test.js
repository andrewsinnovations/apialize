/**
 * Documentation Examples Test: records_function.md
 *
 * This test file validates that the code examples in
 * documentation/records_function.md work as expected and produce the
 * documented outputs.
 */

const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const {
  list,
  search,
  single,
  create,
  update,
  patch,
  destroy,
} = require('../../src');

describe('Documentation Examples: records_function.md', () => {
  function buildApp(mount) {
    const app = express();
    app.use(bodyParser.json());
    mount(app);
    return app;
  }

  describe('Basic Usage', () => {
    test('a records function produces the documented envelope', async () => {
      const someUpstreamApi = {
        fetchItems: async () => [{ id: 1, name: 'Alpha' }],
      };

      const app = buildApp((app) =>
        app.use(
          '/items',
          list(async (context) => {
            void context;
            const rows = await someUpstreamApi.fetchItems();
            return rows;
          })
        )
      );

      const res = await request(app).get('/items');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        data: [{ id: 1, name: 'Alpha' }],
        meta: {
          paging: { count: 1, page: 1, size: 100, total_pages: 1 },
        },
      });
    });

    test('options are supplied exactly as they are for a model', async () => {
      const fetchItems = () => [{ id: 1, name: 'Alpha' }];

      const app = buildApp((app) =>
        app.use(
          '/items',
          list(fetchItems, {
            default_page_size: 25,
            block_filtering_on: ['internal_notes'],
            authorize: (req) => Boolean(req.user),
            post: (context) => {
              context.payload.meta.source = 'upstream';
            },
          })
        )
      );

      const denied = await request(app).get('/items');
      expect(denied.status).toBe(403);

      // Simulate an authenticated request.
      const authedApp = buildApp((app) => {
        app.use((req, _res, next) => {
          req.user = { id: 1 };
          next();
        });
        app.use(
          '/items',
          list(fetchItems, {
            default_page_size: 25,
            block_filtering_on: ['internal_notes'],
            authorize: (req) => Boolean(req.user),
            post: (context) => {
              context.payload.meta.source = 'upstream';
            },
          })
        );
      });

      const res = await request(authedApp).get('/items');
      expect(res.status).toBe(200);
      expect(res.body.meta.paging.size).toBe(25);
      expect(res.body.meta.source).toBe('upstream');

      const blocked = await request(authedApp).get('/items?internal_notes=x');
      expect(blocked.status).toBe(400);
    });

    test('search keeps its mount and accepts a custom path', async () => {
      const fetchItems = () => [{ id: 1, name: 'Alpha' }];

      const app = buildApp((app) =>
        app.use('/items', search(fetchItems, { path: '/query' }))
      );

      const res = await request(app).post('/items/query').send({});
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([{ id: 1, name: 'Alpha' }]);
    });

    test('only list and search accept a records function', () => {
      const fetchItems = () => [];

      expect(() => single(fetchItems)).toThrow(/does not accept a function/);
      expect(() => create(fetchItems)).toThrow(/does not accept a function/);
      expect(() => update(fetchItems)).toThrow(/does not accept a function/);
      expect(() => patch(fetchItems)).toThrow(/does not accept a function/);
      expect(() => destroy(fetchItems)).toThrow(/does not accept a function/);
    });
  });

  describe('What the Function Receives', () => {
    test('a list filter arrives in the documented shape', async () => {
      let filtering = null;

      const app = buildApp((app) =>
        app.use(
          '/items',
          list((context) => {
            filtering = context.filtering;
            return [];
          })
        )
      );

      await request(app).get('/items?name:contains=al&category=A');

      expect(filtering).toEqual({
        name: { contains: 'al' },
        category: 'A',
      });
    });

    test('search and/or branches are passed through as-is', async () => {
      let filtering = null;

      const app = buildApp((app) =>
        app.use(
          '/items',
          search((context) => {
            filtering = context.filtering;
            return [];
          })
        )
      );

      await request(app)
        .post('/items/search')
        .send({ filtering: { or: [{ category: 'A' }, { category: 'B' }] } });

      expect(filtering).toEqual({
        or: [{ category: 'A' }, { category: 'B' }],
      });
    });

    test('aliases are resolved in, and mapped back out', async () => {
      let filtering = null;

      const app = buildApp((app) =>
        app.use(
          '/items',
          list(
            (context) => {
              filtering = context.filtering;
              return [{ id: 1, person_name: 'Alpha' }];
            },
            { aliases: { name: 'person_name' } }
          )
        )
      );

      const res = await request(app).get('/items?name=Alpha');

      expect(filtering).toEqual({ person_name: 'Alpha' });
      expect(res.body.data).toEqual([{ id: 1, name: 'Alpha' }]);
    });

    test('context.model is null and there is no model behind the endpoint', async () => {
      let model = 'unset';

      const app = buildApp((app) =>
        app.use(
          '/items',
          list((context) => {
            model = context.model;
            return [];
          })
        )
      );

      await request(app).get('/items');

      expect(model).toBeNull();
    });
  });

  describe('What the Function Returns', () => {
    test('an array reports its own length as the count', async () => {
      const app = buildApp((app) =>
        app.use(
          '/items',
          list(() => [{ id: 1 }, { id: 2 }])
        )
      );

      const res = await request(app).get('/items');
      expect(res.body.meta.paging.count).toBe(2);
    });

    test('{ rows, count } reports an unpaged total', async () => {
      const app = buildApp((app) =>
        app.use(
          '/items',
          list(() => ({ rows: [{ id: 1 }], count: 57 }))
        )
      );

      const res = await request(app).get('/items?api:page_size=10');
      expect(res.body.data).toEqual([{ id: 1 }]);
      expect(res.body.meta.paging.count).toBe(57);
      expect(res.body.meta.paging.total_pages).toBe(6);
    });

    test('returning nothing is an empty result set', async () => {
      const app = buildApp((app) =>
        app.use(
          '/items',
          list(() => {})
        )
      );

      const res = await request(app).get('/items');
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([]);
      expect(res.body.meta.paging.count).toBe(0);
    });

    test('anything else fails with a 500', async () => {
      const app = buildApp((app) =>
        app.use(
          '/items',
          list(() => 42, { error: () => {} })
        )
      );

      const res = await request(app).get('/items');
      expect(res.status).toBe(500);
      expect(res.body.success).toBe(false);
    });
  });

  describe('Examples', () => {
    test('proxying an upstream API with { rows, count }', async () => {
      const upstream = {
        query: async ({ offset, status }) => ({
          accounts: [{ id: offset + 1, status }],
          total: 130,
        }),
      };

      const app = buildApp((app) =>
        app.use(
          '/partners',
          list(
            async (context) => {
              const body = await upstream.query({
                offset: context.paging.offset,
                limit: context.paging.limit,
                status: context.filtering.status ?? '',
              });
              return { rows: body.accounts, count: body.total };
            },
            {
              default_page_size: 50,
              allow_filtering_on: ['status'],
              authorize: () => true,
            }
          )
        )
      );

      const res = await request(app).get('/partners?status=active&api:page=2');

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([{ id: 51, status: 'active' }]);
      expect(res.body.meta.paging).toEqual({
        page: 2,
        size: 50,
        count: 130,
        total_pages: 3,
      });

      const blocked = await request(app).get('/partners?region=west');
      expect(blocked.status).toBe(400);
    });

    test('honoring the requested ordering', async () => {
      const cache = {
        all: async () => [{ name: 'Bravo' }, { name: 'Alpha' }],
      };

      const fetchItems = async (context) => {
        const rows = await cache.all();
        const [{ order_by, direction }] = context.ordering;

        return rows.sort((a, b) => {
          const result = String(a[order_by]).localeCompare(String(b[order_by]));
          return direction === 'DESC' ? -result : result;
        });
      };

      const app = buildApp((app) => app.use('/items', list(fetchItems)));

      const asc = await request(app).get('/items?api:order_by=name');
      expect(asc.body.data.map((row) => row.name)).toEqual(['Alpha', 'Bravo']);

      const desc = await request(app).get('/items?api:order_by=-name');
      expect(desc.body.data.map((row) => row.name)).toEqual(['Bravo', 'Alpha']);
    });

    test('answering a count-only request cheaply', async () => {
      const store = {
        count: async () => 41,
        query: async () => [{ id: 1 }],
      };

      const fetchItems = async (context) => {
        if (context.count_only) {
          return { rows: [], count: await store.count(context.filtering) };
        }
        return store.query(context.filtering, context.paging);
      };

      const app = buildApp((app) => app.use('/items', list(fetchItems)));

      const res = await request(app).get('/items?api:count_only=1');
      expect(res.body).toEqual({
        success: true,
        meta: { paging: { count: 41 } },
      });

      const full = await request(app).get('/items');
      expect(full.body.data).toEqual([{ id: 1 }]);
    });

    test('refusing a request from inside the function', async () => {
      const fetchItems = async (context) => {
        if (!context.filtering.tenant_id) {
          return context.cancel_operation(400, {
            success: false,
            error: 'tenant_id is required',
          });
        }
        return [{ id: 1 }];
      };

      const app = buildApp((app) => app.use('/items', list(fetchItems)));

      const rejected = await request(app).get('/items');
      expect(rejected.status).toBe(400);
      expect(rejected.body).toEqual({
        success: false,
        error: 'tenant_id is required',
      });

      const accepted = await request(app).get('/items?tenant_id=7');
      expect(accepted.status).toBe(200);
      expect(accepted.body.data).toEqual([{ id: 1 }]);
    });
  });

  describe('Notes and Limitations', () => {
    test('a pre hook shapes the window the function receives', async () => {
      let paging = null;

      const app = buildApp((app) =>
        app.use(
          '/items',
          list(
            (context) => {
              paging = context.paging;
              return [];
            },
            {
              pre: (context) => {
                context.apply_options({ limit: 5, offset: 10 });
              },
            }
          )
        )
      );

      await request(app).get('/items?api:page_size=100');

      expect(paging.limit).toBe(5);
      expect(paging.offset).toBe(10);
    });

    test('the request intent is not yet resolved inside a pre hook', async () => {
      let insidePre = 'unset';

      const app = buildApp((app) =>
        app.use(
          '/items',
          list(() => [], {
            pre: (context) => {
              insidePre = context.filtering;
            },
          })
        )
      );

      await request(app).get('/items?category=A');

      expect(insidePre).toBeUndefined();
    });
  });
});
