const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { DataTypes, Op } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { list, search, single, update, patch, destroy } = require('../../src');

// applyWhere(where, { mode }): 'and' (default) ANDs the condition in so it can
// only narrow; 'fallback' sets it only if its key is not set yet. Query
// parameters reach the where clause before middleware and hooks run, so the
// client can be the one who set the key.

describe('applyWhere modes', () => {
  let sequelize;
  let User;
  let Doc;

  beforeAll(async () => {
    sequelize = createTestDb();
    User = sequelize.define(
      'User',
      { id: { type: DataTypes.INTEGER, primaryKey: true } },
      { tableName: 'awm_users', timestamps: false },
    );
    Doc = sequelize.define(
      'Doc',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        organization_id: { type: DataTypes.INTEGER, allowNull: false },
        status: { type: DataTypes.STRING(20), allowNull: false },
        user_id: { type: DataTypes.INTEGER },
      },
      { tableName: 'awm_docs', timestamps: false },
    );
    await sequelize.sync({ force: true });
  });

  beforeEach(async () => {
    await Doc.destroy({ where: {} });
    await User.destroy({ where: {} });
    await User.create({ id: 1 });
    await Doc.bulkCreate([
      { id: 1, organization_id: 10, status: 'active', user_id: 1 },
      { id: 2, organization_id: 20, status: 'active', user_id: 1 },
      { id: 3, organization_id: 10, status: 'archived', user_id: 1 },
    ]);
  });

  afterAll(async () => {
    await sequelize.close();
  });

  const buildApp = mount => {
    const app = express();
    app.use(bodyParser.json());
    mount(app);
    return app;
  };

  const middlewareApplying = (where, options) => (req, res, next) => {
    req.apialize.applyWhere(where, options);
    next();
  };

  const ids = res => res.body.data.map(d => d.id).sort();
  const docIds = async () => (await Doc.findAll({ order: [['id', 'ASC']] })).map(d => d.id);

  describe("'and' is the default", () => {
    test('a second applyWhere on the same key narrows instead of replacing', async () => {
      const app = buildApp(a =>
        a.use(
          '/docs',
          list(Doc, {
            pre: ctx => {
              ctx.applyWhere({ status: 'active' });
              ctx.applyWhere({ status: 'archived' });
            },
          }),
        ),
      );

      const res = await request(app).get('/docs');

      expect(ids(res)).toEqual([]);
    });

    test("{ mode: 'and' } behaves the same as no options", async () => {
      const app = buildApp(a =>
        a.use(
          '/docs',
          list(Doc, {
            pre: ctx => {
              ctx.applyWhere({ status: 'active' }, { mode: 'and' });
              ctx.applyWhere({ organization_id: 10 });
            },
          }),
        ),
      );

      const res = await request(app).get('/docs');

      expect(ids(res)).toEqual([1]);
    });

    test("a client's query parameter cannot override it", async () => {
      const app = buildApp(a =>
        a.use('/docs', destroy(Doc, { middleware: [middlewareApplying({ organization_id: 10 })] })),
      );

      const res = await request(app).delete('/docs/2?organization_id=20');

      expect(res.status).toBe(404);
      expect(await docIds()).toEqual([1, 2, 3]);
    });

    test('removeWhere + applyWhere changes a condition set with fallback', async () => {
      const app = buildApp(a =>
        a.use(
          '/docs',
          list(Doc, {
            pre: ctx => {
              ctx.applyWhere({ status: 'active' }, { mode: 'fallback' });
              ctx.removeWhere('status');
              ctx.applyWhere({ status: 'archived' });
            },
          }),
        ),
      );

      const res = await request(app).get('/docs');

      expect(ids(res)).toEqual([3]);
    });
  });

  describe("'fallback'", () => {
    test('applies when the key is not set', async () => {
      const app = buildApp(a =>
        a.use(
          '/docs',
          list(Doc, { pre: ctx => ctx.applyWhere({ status: 'active' }, { mode: 'fallback' }) }),
        ),
      );

      const res = await request(app).get('/docs');

      expect(ids(res)).toEqual([1, 2]);
    });

    test('keeps a condition the server set earlier', async () => {
      const app = buildApp(a =>
        a.use(
          '/docs',
          list(Doc, {
            pre: ctx => {
              ctx.applyWhere({ status: 'archived' }, { mode: 'fallback' });
              ctx.applyWhere({ status: 'active' }, { mode: 'fallback' });
            },
          }),
        ),
      );

      const res = await request(app).get('/docs');

      expect(ids(res)).toEqual([3]);
    });

    test("the client's query parameter wins: never use it for access control", async () => {
      const app = buildApp(a =>
        a.use(
          '/docs',
          destroy(Doc, {
            middleware: [middlewareApplying({ organization_id: 10 }, { mode: 'fallback' })],
          }),
        ),
      );

      const res = await request(app).delete('/docs/2?organization_id=20');

      expect(res.status).toBe(200);
      expect(await docIds()).toEqual([1, 3]);
    });
  });

  describe("'and'", () => {
    const tenant = { organization_id: { [Op.in]: [10] } };

    test('narrows an existing condition on the same key', async () => {
      const app = buildApp(a =>
        a.use(
          '/docs',
          list(Doc, {
            pre: ctx => {
              ctx.applyWhere({ organization_id: { [Op.in]: [10, 20] } });
              ctx.applyWhere({ organization_id: 20 }, { mode: 'and' });
            },
          }),
        ),
      );

      const res = await request(app).get('/docs');

      expect(ids(res)).toEqual([2]);
    });

    test('a later applyWhere or removeWhere on the key cannot widen it', async () => {
      const app = buildApp(a =>
        a.use(
          '/docs',
          list(Doc, {
            pre: ctx => {
              ctx.applyWhere(tenant, { mode: 'and' });
              ctx.applyWhere({ organization_id: { [Op.in]: [10, 20] } });
              ctx.removeWhere('organization_id');
            },
          }),
        ),
      );

      const res = await request(app).get('/docs');

      expect(ids(res)).toEqual([1, 3]);
    });

    test('a later fallback on the key cannot widen it either', async () => {
      const app = buildApp(a =>
        a.use(
          '/docs',
          list(Doc, {
            pre: ctx => {
              ctx.applyWhere(tenant, { mode: 'and' });
              ctx.applyWhere({ organization_id: 20 }, { mode: 'fallback' });
            },
          }),
        ),
      );

      const res = await request(app).get('/docs');

      expect(ids(res)).toEqual([]);
    });

    test('several and conditions all apply', async () => {
      const app = buildApp(a =>
        a.use(
          '/docs',
          list(Doc, {
            pre: ctx => {
              ctx.applyWhere(tenant, { mode: 'and' });
              ctx.applyWhere({ status: 'active' }, { mode: 'and' });
            },
          }),
        ),
      );

      const res = await request(app).get('/docs');

      expect(ids(res)).toEqual([1]);
    });

    // A user in organization 10 attacks record 2 (organization 20), adding
    // ?organization_id=20 where the operation copies query parameters.
    const attacks = [
      ['list', a => a.use('/docs', list(Doc, opts())), r => r.get('/docs?organization_id=20')],
      [
        'search',
        a => a.use('/docs', search(Doc, opts())),
        r => r.post('/docs/search').send({ filtering: { organization_id: 20 } }),
      ],
      [
        'single',
        a => a.use('/docs', single(Doc, opts())),
        r => r.get('/docs/2?organization_id=20'),
      ],
      [
        'update',
        a => a.use('/docs', update(Doc, opts())),
        r => r.put('/docs/2?organization_id=20').send({ organization_id: 20, status: 'hacked' }),
      ],
      [
        'patch',
        a => a.use('/docs', patch(Doc, opts())),
        r => r.patch('/docs/2?organization_id=20').send({ status: 'hacked' }),
      ],
      [
        'destroy',
        a => a.use('/docs', destroy(Doc, opts())),
        r => r.delete('/docs/2?organization_id=20'),
      ],
      [
        'bulk delete',
        a =>
          a.use(
            '/users',
            single(User, {
              related: [
                {
                  model: Doc,
                  operations: ['delete'],
                  options: opts(),
                  perOperation: { delete: { allowBulkDelete: true } },
                },
              ],
            }),
          ),
        r => r.delete('/users/1/docs?confirm=true&organization_id=20'),
      ],
    ];
    function opts() {
      return { middleware: [middlewareApplying(tenant, { mode: 'and' })] };
    }

    // What each operation must answer: nothing from organization 20.
    const expected = {
      list: { status: 200, body: { data: [] } },
      search: { status: 200, body: { data: [] } },
      single: { status: 404 },
      update: { status: 404 },
      patch: { status: 404 },
      destroy: { status: 404 },
      'bulk delete': { status: 200, body: { deleted: 0, ids: [] } },
    };

    test.each(attacks)(
      '%s: the tenant filter holds against a client-supplied organization_id',
      async (name, mount, send) => {
        const app = buildApp(mount);

        const res = await send(request(app));

        expect(res.status).toBe(expected[name].status);
        if (expected[name].body) {
          expect(res.body).toMatchObject(expected[name].body);
        }
        const doc2 = await Doc.findByPk(2);
        expect(doc2).not.toBeNull();
        expect(doc2.status).toBe('active');
      },
    );

    test("list and search still return the tenant's own records", async () => {
      const app = buildApp(a => {
        a.use('/docs', list(Doc, opts()));
        a.use('/docs', search(Doc, opts()));
      });

      const listed = await request(app).get('/docs');
      const searched = await request(app).post('/docs/search').send({});

      expect(ids(listed)).toEqual([1, 3]);
      expect(ids(searched)).toEqual([1, 3]);
    });
  });

  describe('options are validated', () => {
    const runPre = async pre => {
      let caught;
      const app = buildApp(a =>
        a.use(
          '/docs',
          list(Doc, {
            pre: ctx => {
              try {
                pre(ctx);
              } catch (err) {
                caught = err;
                throw err;
              }
            },
          }),
        ),
      );
      const res = await request(app).get('/docs');
      return { res, caught };
    };

    test('an unknown mode throws', async () => {
      const { res, caught } = await runPre(ctx => ctx.applyWhere({ a: 1 }, { mode: 'force' }));

      expect(res.status).toBe(500);
      expect(caught.message).toMatch(/unknown mode 'force'/);
      expect(caught.message).toMatch(/'and', 'fallback'/);
    });

    test("'replace' is not a mode, and the error points to removeWhere", async () => {
      const { res, caught } = await runPre(ctx => ctx.applyWhere({ a: 1 }, { mode: 'replace' }));

      expect(res.status).toBe(500);
      expect(caught.message).toMatch(/there is no 'replace' mode/);
      expect(caught.message).toMatch(/removeWhere/);
    });

    test('an unknown option throws', async () => {
      const { caught } = await runPre(ctx => ctx.applyWhere({ a: 1 }, { onlyIfNotSet: true }));

      expect(caught.message).toMatch(/unknown option 'onlyIfNotSet'/);
    });

    test('options that are not an object throw', async () => {
      const { caught } = await runPre(ctx => ctx.applyWhere({ a: 1 }, 'and'));

      expect(caught.message).toMatch(/options must be an object/);
    });

    test('applyMultipleWhere validates and passes the mode on', async () => {
      const bad = await runPre(ctx => ctx.applyMultipleWhere([{ a: 1 }], { mode: 'nope' }));
      expect(bad.caught.message).toMatch(/applyMultipleWhere: unknown mode 'nope'/);

      const app = buildApp(a =>
        a.use(
          '/docs',
          list(Doc, {
            pre: ctx => {
              ctx.applyWhere({ status: 'archived' }, { mode: 'fallback' });
              ctx.applyMultipleWhere([{ status: 'active' }, { organization_id: 10 }], {
                mode: 'fallback',
              });
            },
          }),
        ),
      );
      const res = await request(app).get('/docs');
      expect(ids(res)).toEqual([3]);
    });
  });

  test('applyWhereIfNotExists has been removed', async () => {
    let seen;
    const app = buildApp(a =>
      a.use(
        '/docs',
        list(Doc, {
          middleware: [
            (req, res, next) => {
              seen = {
                req: typeof req.apialize.applyWhereIfNotExists,
                reqSnake: typeof req.apialize.apply_where_if_not_exists,
              };
              next();
            },
          ],
          pre: ctx => {
            seen.ctx = typeof ctx.applyWhereIfNotExists;
            seen.ctxSnake = typeof ctx.apply_where_if_not_exists;
          },
        }),
      ),
    );

    await request(app).get('/docs');

    expect(seen).toEqual({
      req: 'undefined',
      reqSnake: 'undefined',
      ctx: 'undefined',
      ctxSnake: 'undefined',
    });
  });
});
