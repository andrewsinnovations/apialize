const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { DataTypes, Op } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { single } = require('../../src');

// Related bulk delete (DELETE /parent/:id/<related>) reads its query string as
// list does: ?field=value and ?field:operator=value, checked against
// allowFilteringOn / blockFilteringOn and resolved through aliases. The filters
// are ANDed with the parent filter, applyWhere conditions and
// modelOptions.where, so they can only narrow what is deleted.

describe('related bulk delete: list-style query filters', () => {
  let sequelize;
  let User;
  let Post;

  beforeAll(async () => {
    sequelize = createTestDb();
    User = sequelize.define(
      'User',
      { id: { type: DataTypes.INTEGER, primaryKey: true } },
      { tableName: 'bdf_users', timestamps: false },
    );
    Post = sequelize.define(
      'Post',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true },
        title: { type: DataTypes.STRING(100), allowNull: false },
        status: { type: DataTypes.STRING(20), allowNull: false },
        views: { type: DataTypes.INTEGER, allowNull: false },
        note: { type: DataTypes.STRING(100), allowNull: true },
        secret: { type: DataTypes.STRING(50), allowNull: true },
        user_id: { type: DataTypes.INTEGER, allowNull: false },
      },
      { tableName: 'bdf_posts', timestamps: false },
    );
    await sequelize.sync({ force: true });
  });

  beforeEach(async () => {
    await Post.destroy({ where: {} });
    await User.destroy({ where: {} });
    await User.bulkCreate([{ id: 1 }, { id: 2 }]);
    await Post.bulkCreate([
      { id: 1, title: 'Alpha draft', status: 'draft', views: 5, note: null, user_id: 1 },
      { id: 2, title: 'Beta', status: 'published', views: 50, note: 'x', user_id: 1 },
      { id: 3, title: 'Gamma draft', status: 'draft', views: 500, note: 'y', user_id: 1 },
      { id: 4, title: 'Other draft', status: 'draft', views: 5, note: null, user_id: 2 },
    ]);
  });

  afterAll(async () => {
    await sequelize.close();
  });

  function buildApp({ options = {}, deleteOptions = {}, modelOptions } = {}) {
    const app = express();
    app.use(bodyParser.json());
    app.use(
      '/users',
      single(User, {
        related: [
          {
            model: Post,
            operations: ['delete'],
            options,
            perOperation: {
              delete: { allowBulkDelete: true, ...deleteOptions, modelOptions },
            },
          },
        ],
      }),
    );
    return app;
  }

  const remaining = async () => (await Post.findAll({ order: [['id', 'ASC']] })).map(p => p.id);

  describe('operators', () => {
    const cases = [
      ['equality', 'status=draft', [1, 3]],
      ['in', 'id:in=1,2', [1, 2]],
      ['notIn', 'id:notIn=1,2', [3]],
      ['neq', 'status:neq=draft', [2]],
      ['gt', 'views:gt=10', [2, 3]],
      ['lte', 'views:lte=50', [1, 2]],
      ['icontains', 'title:icontains=DRAFT', [1, 3]],
      ['startsWith', 'title:startsWith=Be', [2]],
      ['isNull', 'note:isNull', [1]],
      ['notNull', 'note:notNull', [2, 3]],
      ['combined', 'status=draft&views:gte=100', [3]],
      ['a range on one field', 'views:gt=1&views:lt=100', [1, 2]],
      ['a repeated parameter is in', 'status=draft&status=published&views:lt=100', [1, 2]],
    ];

    test.each(cases)('%s: the dry run lists the matches', async (_n, query, ids) => {
      const app = buildApp();

      const res = await request(app).delete(`/users/1/posts?${query}`);

      expect(res.status).toBe(200);
      expect(res.body.ids.slice().sort((a, b) => a - b)).toEqual(ids);
      expect(await remaining()).toEqual([1, 2, 3, 4]);
    });

    test.each(cases)(
      '%s: the confirmed delete removes only the matches',
      async (_n, query, ids) => {
        const app = buildApp();

        const res = await request(app).delete(`/users/1/posts?confirm=true&${query}`);

        expect(res.status).toBe(200);
        expect(res.body.deleted).toBe(ids.length);
        const left = await remaining();
        expect(left).toEqual([1, 2, 3, 4].filter(id => !ids.includes(id)));
      },
    );
  });

  describe('a plain value is an exact match', () => {
    beforeEach(async () => {
      await Post.bulkCreate([
        { id: 5, title: 'AB_1', status: 'archived', views: 1, user_id: 1 },
        { id: 6, title: 'ABX1', status: 'archived', views: 1, user_id: 1 },
        { id: 7, title: 'ab_1', status: 'archived', views: 1, user_id: 1 },
      ]);
    });

    test('_ and % are not wildcards', async () => {
      const app = buildApp();

      const underscore = await request(app).delete('/users/1/posts?title=AB_1');
      const percent = await request(app).delete('/users/1/posts?title=%25');

      expect(underscore.body.ids).toEqual([5]);
      expect(percent.body.ids).toEqual([]);
    });

    test('it is case-sensitive; use :ieq for a case-insensitive match', async () => {
      const app = buildApp();

      const exact = await request(app).delete('/users/1/posts?title=ab_1');
      const ieq = await request(app).delete('/users/1/posts?title:ieq=AB_1');

      expect(exact.body.ids).toEqual([7]);
      expect(ieq.body.ids.slice().sort()).toEqual([5, 7]);
    });
  });

  test('no filters: every record of the parent, and none of another parent', async () => {
    const app = buildApp();

    const res = await request(app).delete('/users/1/posts?confirm=true');

    expect(res.body).toMatchObject({ success: true, deleted: 3 });
    expect(await remaining()).toEqual([4]);
  });

  describe('scope', () => {
    test("a filter on the parent's foreign key cannot widen it", async () => {
      const app = buildApp();

      const res = await request(app).delete('/users/1/posts?confirm=true&user_id:in=1,2');

      expect(res.body.deleted).toBe(3);
      expect(await remaining()).toEqual([4]);
    });

    test('an or-style list cannot widen an applyWhere tenant filter', async () => {
      const tenant = (req, res, next) => {
        req.apialize.applyWhere({ views: { [Op.lt]: 100 } });
        next();
      };
      const app = buildApp({ deleteOptions: { middleware: [tenant] } });

      const res = await request(app).delete('/users/1/posts?confirm=true&id:in=1,2,3,4');

      expect(res.body.ids.slice().sort()).toEqual([1, 2]);
      expect(await remaining()).toEqual([3, 4]);
    });

    test('modelOptions.where still applies', async () => {
      const app = buildApp({ modelOptions: { where: { status: 'draft' } } });

      const res = await request(app).delete('/users/1/posts?confirm=true&views:lt=1000');

      expect(res.body.ids.slice().sort()).toEqual([1, 3]);
      expect(await remaining()).toEqual([2, 4]);
    });

    test('pre hooks see the client filters in context.where', async () => {
      const util = require('util');
      let seen;
      const app = buildApp({
        deleteOptions: {
          pre: ctx => {
            seen = util.inspect(ctx.where, { depth: 10 });
          },
        },
      });

      await request(app).delete('/users/1/posts?status=draft&views:gt=10');

      expect(seen).toContain("status: 'draft'");
      expect(seen).toMatch(/views: \{ Symbol\(gt\): '10' \}/);
      expect(seen).toContain('user_id: 1');
    });
  });

  describe('allow and block lists', () => {
    test('blockFilteringOn: a blocked field is a 400 with or without an operator', async () => {
      const app = buildApp({ deleteOptions: { blockFilteringOn: ['secret'] } });

      for (const q of ['secret=x', 'secret:icontains=x', 'secret:isNull', 'secret:ieq=x']) {
        const dry = await request(app).delete(`/users/1/posts?${q}`);
        const confirmed = await request(app).delete(`/users/1/posts?confirm=true&${q}`);
        expect([q, dry.status, confirmed.status]).toEqual([q, 400, 400]);
      }
      expect(await remaining()).toEqual([1, 2, 3, 4]);
    });

    test('allowFilteringOn: any other field is a 400', async () => {
      const app = buildApp({ deleteOptions: { allowFilteringOn: ['status'] } });

      expect((await request(app).delete('/users/1/posts?views:gt=1')).status).toBe(400);
      const ok = await request(app).delete('/users/1/posts?confirm=true&status:in=draft');
      expect(ok.status).toBe(200);
      expect(await remaining()).toEqual([2, 4]);
    });

    test('the related options apply to bulk delete', async () => {
      const app = buildApp({ options: { blockFilteringOn: ['secret'] } });

      expect((await request(app).delete('/users/1/posts?secret=x')).status).toBe(400);
    });

    test('aliases: ieq by the external name', async () => {
      const app = buildApp({ deleteOptions: { aliases: { headline: 'title' } } });

      const res = await request(app).delete('/users/1/posts?headline:ieq=beta');

      expect(res.body.ids).toEqual([2]);
    });

    test('allowFilteringOn applies to ieq', async () => {
      const app = buildApp({ deleteOptions: { allowFilteringOn: ['status'] } });

      expect((await request(app).delete('/users/1/posts?title:ieq=beta')).status).toBe(400);
    });

    test('aliases: filter by the external name', async () => {
      const app = buildApp({ deleteOptions: { aliases: { headline: 'title' } } });

      const res = await request(app).delete(
        '/users/1/posts?confirm=true&headline:startsWith=Alpha',
      );

      expect(res.body.ids).toEqual([1]);
      expect(await remaining()).toEqual([2, 3, 4]);
    });
  });

  describe('bad filters are a 400 and delete nothing', () => {
    const bad = [
      ['an unknown column', 'no_such_column=1'],
      ['an unknown column with an operator', 'no_such_column:gt=1'],
      ['an unknown operator', 'views:bogus=1'],
      ['a value of the wrong type', 'views:gt=abc'],
      ['a related model path', 'User.id=1'],
    ];

    test.each(bad)('%s', async (_n, query) => {
      const app = buildApp();

      const res = await request(app).delete(`/users/1/posts?confirm=true&${query}`);

      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ success: false });
      expect(await remaining()).toEqual([1, 2, 3, 4]);
    });

    test('authorize runs first: a refused request is a 403, not a 400', async () => {
      const app = buildApp({ deleteOptions: { authorize: () => false } });

      const res = await request(app).delete('/users/1/posts?no_such_column=1');

      expect(res.status).toBe(403);
    });

    test('formatError receives INVALID_QUERY', async () => {
      let seen;
      const app = buildApp({
        deleteOptions: {
          formatError: error => {
            seen = error;
            return undefined;
          },
        },
      });

      await request(app).delete('/users/1/posts?no_such_column=1');

      expect(seen).toMatchObject({ code: 'INVALID_QUERY' });
    });
  });
});
