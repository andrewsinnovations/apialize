const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { DataTypes, Op } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { single, update, patch, destroy, createApialize } = require('../../src');

// single and destroy (and related bulk delete and GET/DELETE member routes)
// copy query parameters into their where clause. Those are client filters, so
// they are checked against allowFilteringOn / blockFilteringOn like list and
// search filters: an unknown or disallowed column is a 400. POST, PUT and
// PATCH never read query parameters as conditions.

describe('query parameter filters on single and delete', () => {
  let sequelize;
  let User;
  let Doc;

  beforeAll(async () => {
    sequelize = createTestDb();
    User = sequelize.define(
      'User',
      { id: { type: DataTypes.INTEGER, primaryKey: true } },
      { tableName: 'qfl_users', timestamps: false },
    );
    Doc = sequelize.define(
      'Doc',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING(50), allowNull: false },
        status: { type: DataTypes.STRING(20), allowNull: false },
        secret: { type: DataTypes.STRING(50) },
        orgId: { type: DataTypes.INTEGER, field: 'org_id' },
        user_id: { type: DataTypes.INTEGER },
      },
      { tableName: 'qfl_docs', timestamps: false },
    );
    await sequelize.sync({ force: true });
  });

  beforeEach(async () => {
    await Doc.destroy({ where: {} });
    await User.destroy({ where: {} });
    await User.bulkCreate([{ id: 1 }, { id: 2 }]);
    await Doc.bulkCreate([
      { id: 1, name: 'one', status: 'draft', secret: 'x', orgId: 10, user_id: 1 },
      { id: 2, name: 'two', status: 'published', secret: 'y', orgId: 20, user_id: 1 },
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

  const unchanged = async () => {
    const docs = await Doc.findAll({ order: [['id', 'ASC']] });
    return docs.map(d => `${d.id}:${d.name}`);
  };
  const ORIGINAL = ['1:one', '2:two'];

  const memberRoute = {
    path: 'peek',
    method: 'get',
    handler: req => ({ id: req.apialize.record.id }),
  };

  // Each route, how to mount it with options, and a request carrying ?<filter>.
  const routes = [
    ['single GET', o => single(Doc, o), (r, q) => r.get(`/docs/1?${q}`)],
    ['single HEAD', o => single(Doc, o), (r, q) => r.head(`/docs/1?${q}`)],
    [
      'member route',
      o => single(Doc, { ...o, memberRoutes: [memberRoute] }),
      (r, q) => r.get(`/docs/1/peek?${q}`),
    ],
    ['destroy', o => destroy(Doc, o), (r, q) => r.delete(`/docs/1?${q}`)],
  ];

  describe('POST, PUT and PATCH ignore query parameters', () => {
    const writes = [
      [
        'update',
        o => update(Doc, o),
        (r, q) => r.put(`/docs/1?${q}`).send({ name: 'changed', status: 'draft' }),
      ],
      ['patch', o => patch(Doc, o), (r, q) => r.patch(`/docs/1?${q}`).send({ name: 'changed' })],
      [
        'member route (PUT)',
        o => single(Doc, { ...o, memberRoutes: [{ ...memberRoute, method: 'put' }] }),
        (r, q) => r.put(`/docs/1/peek?${q}`),
      ],
    ];

    test.each(writes)('%s: a non-matching value does not filter', async (_n, build, send) => {
      const app = buildApp(a => a.use('/docs', build({})));

      const res = await send(request(app), 'status=published');

      expect(res.status).toBe(200);
    });

    test.each(writes)(
      '%s: blocked, disallowed and unknown columns are not errors',
      async (_n, build, send) => {
        const app = buildApp(a =>
          a.use('/docs', build({ allowFilteringOn: ['status'], blockFilteringOn: ['secret'] })),
        );

        for (const q of ['secret=x', 'name=zzz', 'no_such_column=1']) {
          const res = await send(request(app), q);
          expect([q, res.status]).toEqual([q, 200]);
        }
      },
    );

    test('create: query parameters do not reach the where clause', async () => {
      const { create } = require('../../src');
      let where;
      const app = buildApp(a =>
        a.use(
          '/docs',
          create(Doc, {
            pre: ctx => {
              where = { ...ctx.apialize.options.where };
            },
          }),
        ),
      );

      const res = await request(app)
        .post('/docs?status=published&secret=x')
        .send({ name: 'three', status: 'draft' });

      expect(res.status).toBe(201);
      expect(where).toEqual({});
    });
  });

  describe('blockFilteringOn', () => {
    test.each(routes)(
      '%s: a blocked column is a 400 and changes nothing',
      async (_n, build, send) => {
        const app = buildApp(a => a.use('/docs', build({ blockFilteringOn: ['secret'] })));

        const res = await send(request(app), 'secret=x');

        expect(res.status).toBe(400);
        expect(await unchanged()).toEqual(ORIGINAL);
      },
    );

    test.each(routes)('%s: an unblocked column still filters', async (_n, build, send) => {
      const app = buildApp(a => a.use('/docs', build({ blockFilteringOn: ['secret'] })));

      const match = await send(request(app), 'status=draft');
      expect(match.status).toBeLessThan(300);
    });

    test.each(routes)(
      '%s: an unblocked column that does not match is a 404',
      async (_n, build, send) => {
        const app = buildApp(a => a.use('/docs', build({ blockFilteringOn: ['secret'] })));

        const miss = await send(request(app), 'status=published');

        expect(miss.status).toBe(404);
        expect(await unchanged()).toEqual(ORIGINAL);
      },
    );
  });

  describe('allowFilteringOn', () => {
    test.each(routes)('%s: a column not in the list is a 400', async (_n, build, send) => {
      const app = buildApp(a => a.use('/docs', build({ allowFilteringOn: ['status'] })));

      const res = await send(request(app), 'secret=x');

      expect(res.status).toBe(400);
      expect(await unchanged()).toEqual(ORIGINAL);
    });

    test.each(routes)('%s: a column in the list filters', async (_n, build, send) => {
      const app = buildApp(a => a.use('/docs', build({ allowFilteringOn: ['status'] })));

      const res = await send(request(app), 'status=draft');

      expect(res.status).toBeLessThan(300);
    });
  });

  describe('a column is matched by every name it has', () => {
    // The attribute is orgId, its database column org_id, and its alias org.
    const names = ['orgId', 'org_id', 'org'];

    test.each(names)('blocking %s blocks the column under every name', async listed => {
      const app = buildApp(a =>
        a.use('/docs', single(Doc, { aliases: { org: 'orgId' }, blockFilteringOn: [listed] })),
      );

      for (const sent of names) {
        const res = await request(app).get(`/docs/1?${sent}=10`);
        expect([sent, res.status]).toEqual([sent, 400]);
      }
    });

    test.each(names)('allowing %s allows the column under every name', async listed => {
      const app = buildApp(a =>
        a.use('/docs', single(Doc, { aliases: { org: 'orgId' }, allowFilteringOn: [listed] })),
      );

      for (const sent of names) {
        const match = await request(app).get(`/docs/1?${sent}=10`);
        const miss = await request(app).get(`/docs/1?${sent}=20`);
        expect([sent, match.status, miss.status]).toEqual([sent, 200, 404]);
      }
    });
  });

  test.each(routes)('%s: an unknown column is a 400, not a 500', async (_n, build, send) => {
    const app = buildApp(a => a.use('/docs', build({})));

    const res = await send(request(app), 'no_such_column=1');

    expect(res.status).toBe(400);
    expect(await unchanged()).toEqual(ORIGINAL);
  });

  test('formatError receives INVALID_QUERY with the reason', async () => {
    let seen;
    const app = buildApp(a =>
      a.use(
        '/docs',
        single(Doc, {
          blockFilteringOn: ['secret'],
          formatError: error => {
            seen = error;
            return undefined;
          },
        }),
      ),
    );

    const res = await request(app).get('/docs/1?secret=x');

    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ success: false, error: 'Bad request' });
    expect(seen).toMatchObject({
      code: 'INVALID_QUERY',
      field: 'secret',
      reason: "Field 'secret' is not allowed",
    });
  });

  test('a createApialize default applies the lists to every filtering route, including crud', async () => {
    const apialize = createApialize({ default: { blockFilteringOn: ['secret'] } });
    const app = buildApp(a => a.use('/docs', apialize.crud(Doc)));

    const responses = [
      await request(app).get('/docs?secret=x'),
      await request(app).get('/docs/1?secret=x'),
      await request(app).delete('/docs/1?secret=x'),
    ];

    expect(responses.map(r => r.status)).toEqual([400, 400, 400]);
    expect(await unchanged()).toEqual(ORIGINAL);
  });

  test('a createApialize default applies the lists to member routes', async () => {
    const apialize = createApialize({ default: { blockFilteringOn: ['secret'] } });
    const app = buildApp(a =>
      a.use('/docs', apialize.single(Doc, { memberRoutes: [memberRoute] })),
    );

    const blocked = await request(app).get('/docs/1/peek?secret=x');
    const allowed = await request(app).get('/docs/1/peek?status=draft');

    expect(blocked.status).toBe(400);
    expect(allowed.status).toBe(200);
  });

  describe('related routes', () => {
    const mountRelated = (relatedOptions, deleteOptions = {}) =>
      buildApp(a =>
        a.use(
          '/users',
          single(User, {
            related: [
              {
                model: Doc,
                foreignKey: 'user_id',
                operations: ['get', 'patch', 'delete'],
                options: relatedOptions,
                perOperation: { delete: { allowBulkDelete: true, ...deleteOptions } },
              },
            ],
          }),
        ),
      );

    test('the lists apply to related member routes', async () => {
      const app = mountRelated({ blockFilteringOn: ['secret'] });

      const responses = [
        await request(app).get('/users/1/docs/1?secret=x'),
        await request(app).delete('/users/1/docs/1?secret=x'),
      ];

      expect(responses.map(r => r.status)).toEqual([400, 400]);
      expect(await unchanged()).toEqual(ORIGINAL);

      // PATCH ignores the query string.
      const patched = await request(app)
        .patch('/users/1/docs/1?secret=x')
        .send({ name: 'changed' });
      expect(patched.status).toBe(200);
    });

    test('bulk delete: a blocked column is a 400 on the dry run and the confirmed delete', async () => {
      const app = mountRelated({ blockFilteringOn: ['secret'] });

      const dry = await request(app).delete('/users/1/docs?secret=x');
      const confirmed = await request(app).delete('/users/1/docs?confirm=true&secret=x');

      expect(dry.status).toBe(400);
      expect(confirmed.status).toBe(400);
      expect(await unchanged()).toEqual(ORIGINAL);
    });

    test('bulk delete: confirm is not a filter, and allowed columns still filter', async () => {
      const app = mountRelated({ allowFilteringOn: ['status'] });

      const res = await request(app).delete('/users/1/docs?confirm=true&status=draft');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ success: true, deleted: 1, ids: [1] });
      expect(await unchanged()).toEqual(['2:two']);
    });

    test("the parent's foreign key set by apialize is not a client filter", async () => {
      // The parent filter sets user_id before query parameters are copied, so a
      // client's ?user_id is ignored rather than checked or applied.
      const app = mountRelated({ blockFilteringOn: ['user_id'] });

      const res = await request(app).get('/users/1/docs/1?user_id=2');

      expect(res.status).toBe(200);
      expect(res.body.record.id).toBe(1);
    });
  });

  describe('modelOptions.where cannot be overridden by a query parameter', () => {
    const draftsOnly = { where: { status: 'draft' } };

    const writeRoutes = [
      ['single GET', () => single(Doc, {}, draftsOnly), r => r.get('/docs/2?status=published')],
      ['single HEAD', () => single(Doc, {}, draftsOnly), r => r.head('/docs/2?status=published')],
      [
        'member route',
        () => single(Doc, { memberRoutes: [memberRoute] }, draftsOnly),
        r => r.get('/docs/2/peek?status=published'),
      ],
      [
        'update',
        () => update(Doc, {}, draftsOnly),
        r => r.put('/docs/2?status=published').send({ name: 'changed', status: 'published' }),
      ],
      [
        'patch',
        () => patch(Doc, {}, draftsOnly),
        r => r.patch('/docs/2?status=published').send({ name: 'changed' }),
      ],
      ['destroy', () => destroy(Doc, {}, draftsOnly), r => r.delete('/docs/2?status=published')],
    ];

    test.each(writeRoutes)(
      '%s: a record outside it is a 404 and unchanged',
      async (_n, build, send) => {
        const app = buildApp(a => a.use('/docs', build()));

        const res = await send(request(app));

        expect(res.status).toBe(404);
        expect(await unchanged()).toEqual(ORIGINAL);
      },
    );
  });

  test('patch with no updatable fields still applies the request filters', async () => {
    const tenant = (req, res, next) => {
      req.apialize.applyWhere({ orgId: { [Op.in]: [10] } });
      next();
    };
    const app = buildApp(a =>
      a.use('/docs', patch(Doc, { middleware: [tenant], allowedFields: ['name'] })),
    );

    const other = await request(app).patch('/docs/2').send({});
    const own = await request(app).patch('/docs/1').send({});

    expect(other.status).toBe(404);
    expect(own.status).toBe(200);
  });

  describe('a write cannot move the record out of the where clause', () => {
    const tenant = (req, res, next) => {
      req.apialize.applyWhere({ orgId: { [Op.in]: [10] } });
      next();
    };
    const writes = [
      [
        'update',
        (o, mo) => update(Doc, o, mo),
        (r, body) => r.put('/docs/1').send({ name: 'one', status: 'draft', ...body }),
      ],
      ['patch', (o, mo) => patch(Doc, o, mo), (r, body) => r.patch('/docs/1').send(body)],
    ];

    test.each(writes)('%s: an applyWhere tenant filter (Op.in, ANDed)', async (_n, build, send) => {
      const app = buildApp(a => a.use('/docs', build({ middleware: [tenant] })));

      const moved = await send(request(app), { orgId: 20 });
      expect(moved.status).toBe(404);
      expect((await Doc.findByPk(1)).orgId).toBe(10);

      const kept = await send(request(app), { name: 'renamed', orgId: 10 });
      expect(kept.status).toBe(200);
      expect((await Doc.findByPk(1)).name).toBe('renamed');
    });

    test.each(writes)('%s: modelOptions.where', async (_n, build, send) => {
      const app = buildApp(a => a.use('/docs', build({}, { where: { status: 'draft' } })));

      const res = await send(request(app), { status: 'published' });

      expect(res.status).toBe(404);
      expect((await Doc.findByPk(1)).status).toBe('draft');
    });

    test.each(writes)(
      '%s: post hooks do not run and nothing is committed',
      async (_n, build, send) => {
        const post = jest.fn();
        const app = buildApp(a => a.use('/docs', build({ middleware: [tenant], post })));

        const res = await send(request(app), { orgId: 20, name: 'changed' });

        expect(res.status).toBe(404);
        expect(post).not.toHaveBeenCalled();
        expect(await unchanged()).toEqual(ORIGINAL);
      },
    );
  });
});
