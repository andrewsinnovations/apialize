const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { single } = require('../../src');

// Bulk delete on a related collection (DELETE /parent/:id/<related>) must run
// through the same lifecycle as the member DELETE: authorize, model scopes,
// modelOptions.where, pre/post hooks and the transaction.

describe('bulk delete on related collections honors the request lifecycle', () => {
  let sequelize;
  let User;
  let Post;

  beforeAll(async () => {
    sequelize = createTestDb();

    User = sequelize.define(
      'User',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING(100), allowNull: false },
      },
      { tableName: 'bdl_users', timestamps: false },
    );

    Post = sequelize.define(
      'Post',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        title: { type: DataTypes.STRING(200), allowNull: false },
        status: { type: DataTypes.STRING(20), allowNull: false },
        user_id: { type: DataTypes.INTEGER, allowNull: false },
      },
      {
        tableName: 'bdl_posts',
        timestamps: false,
        scopes: { drafts: { where: { status: 'draft' } } },
      },
    );

    await sequelize.sync({ force: true });
  });

  beforeEach(async () => {
    await Post.destroy({ where: {} });
    await User.destroy({ where: {} });
    await User.bulkCreate([
      { id: 1, name: 'owner' },
      { id: 2, name: 'other' },
    ]);
    await Post.bulkCreate([
      { title: 'd1', status: 'draft', user_id: 1 },
      { title: 'p1', status: 'published', user_id: 1 },
      { title: 'other', status: 'draft', user_id: 2 },
    ]);
  });

  afterAll(async () => {
    await sequelize.close();
  });

  function buildApp(relatedOptions = {}, deleteOptions = {}) {
    const app = express();
    app.use(bodyParser.json());
    app.use(
      '/users',
      single(User, {
        related: [
          {
            model: Post,
            operations: ['list', 'get', 'delete'],
            options: relatedOptions,
            perOperation: {
              delete: Object.assign({ allowBulkDelete: true }, deleteOptions),
            },
          },
        ],
      }),
    );
    return app;
  }

  const titlesFor = async userId =>
    (await Post.findAll({ where: { user_id: userId }, order: [['id', 'ASC']] })).map(p => p.title);

  test('authorize on the related options blocks the bulk delete', async () => {
    const app = buildApp({ authorize: () => false });

    const res = await request(app).delete('/users/1/posts?confirm=true');

    expect(res.status).toBe(403);
    expect(await titlesFor(1)).toEqual(['d1', 'p1']);
  });

  test('authorize on perOperation.delete blocks the bulk delete', async () => {
    const app = buildApp({}, { authorize: () => false });

    const res = await request(app).delete('/users/1/posts?confirm=true');

    expect(res.status).toBe(403);
    expect(await titlesFor(1)).toEqual(['d1', 'p1']);
  });

  test('authorize also gates the dry run, so ids are not leaked', async () => {
    const app = buildApp({ authorize: () => false });

    const res = await request(app).delete('/users/1/posts');

    expect(res.status).toBe(403);
    expect(res.body.ids).toBeUndefined();
  });

  test('authorize that allows the request still deletes', async () => {
    const app = buildApp({ authorize: req => req.headers['x-role'] === 'admin' });

    const denied = await request(app).delete('/users/1/posts?confirm=true');
    expect(denied.status).toBe(403);

    const allowed = await request(app).delete('/users/1/posts?confirm=true').set('x-role', 'admin');
    expect(allowed.status).toBe(200);
    expect(allowed.body).toMatchObject({ success: true, deleted: 2 });
    expect(await titlesFor(1)).toEqual([]);
    expect(await titlesFor(2)).toEqual(['other']);
  });

  test('model scopes limit what the bulk delete removes', async () => {
    const app = buildApp({ modelOptions: { scopes: ['drafts'] } });

    const dry = await request(app).delete('/users/1/posts');
    expect(dry.body).toMatchObject({ success: true, confirmRequired: true });
    expect(dry.body.ids).toHaveLength(1);

    const res = await request(app).delete('/users/1/posts?confirm=true');
    expect(res.status).toBe(200);
    expect(res.body.deleted).toBe(1);
    expect(await titlesFor(1)).toEqual(['p1']);
  });

  test('modelOptions.where limits the bulk delete and query params cannot override it', async () => {
    const app = buildApp({}, { modelOptions: { where: { status: 'draft' } } });

    const res = await request(app).delete('/users/1/posts?confirm=true&status=published');
    expect(res.status).toBe(200);
    expect(res.body.deleted).toBe(0);
    expect(await titlesFor(1)).toEqual(['d1', 'p1']);

    const res2 = await request(app).delete('/users/1/posts?confirm=true');
    expect(res2.body.deleted).toBe(1);
    expect(await titlesFor(1)).toEqual(['p1']);
  });

  test('pre and post hooks run and can tell a dry run from a confirmed delete', async () => {
    const calls = [];
    const app = buildApp(
      {},
      {
        pre: ctx => {
          calls.push(['pre', ctx.bulk, ctx.dryRun]);
        },
        post: ctx => {
          calls.push(['post', ctx.dryRun, ctx.ids.length]);
        },
      },
    );

    await request(app).delete('/users/1/posts');
    await request(app).delete('/users/1/posts?confirm=yes');

    expect(calls).toEqual([
      ['pre', true, true],
      ['post', true, 2],
      ['pre', true, false],
      ['post', false, 2],
    ]);
  });

  test('a pre hook that cancels prevents the delete', async () => {
    const app = buildApp(
      {},
      {
        pre: ctx => ctx.cancelOperation(409, { success: false, error: 'locked' }),
      },
    );

    const res = await request(app).delete('/users/1/posts?confirm=true');

    expect(res.status).toBe(409);
    expect(await titlesFor(1)).toEqual(['d1', 'p1']);
  });

  test('a post hook that throws rolls the delete back', async () => {
    const app = buildApp(
      {},
      {
        post: () => {
          throw new Error('boom');
        },
      },
    );

    const res = await request(app).delete('/users/1/posts?confirm=true');

    expect(res.status).toBe(500);
    expect(await titlesFor(1)).toEqual(['d1', 'p1']);
  });

  test('the confirm flag is not treated as a filter', async () => {
    const app = buildApp();

    const res = await request(app).delete('/users/1/posts?confirm=1');

    expect(res.status).toBe(200);
    expect(res.body.deleted).toBe(2);
    expect(await titlesFor(2)).toEqual(['other']);
  });
});
