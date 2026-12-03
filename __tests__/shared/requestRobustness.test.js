const express = require('express');
const request = require('supertest');
const { DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { list, create, single } = require('../../src');

// Failures and odd input are reported as such, not silently turned into
// something else:
// - a failed parent lookup on a related route is an error, not "no parent"
// - string length limits count characters, not UTF-16 units
// - list restores req.body even when the query fails
// - development logging never prints the request body
// - a "__proto__" key in a JSON body does not change the values' prototype

describe('request robustness', () => {
  let sequelize;
  let User;
  let Post;
  let Item;

  beforeAll(async () => {
    sequelize = createTestDb();
    User = sequelize.define(
      'User',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        external_id: DataTypes.STRING,
      },
      { tableName: 'rr_users', timestamps: false },
    );
    Post = sequelize.define(
      'Post',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        user_id: DataTypes.INTEGER,
        title: DataTypes.STRING,
      },
      { tableName: 'rr_posts', timestamps: false },
    );
    Item = sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: DataTypes.STRING(5),
      },
      { tableName: 'rr_items', timestamps: false },
    );
    await sequelize.sync({ force: true });
  });

  beforeEach(async () => {
    await Post.destroy({ where: {} });
    await User.destroy({ where: {} });
    await Item.destroy({ where: {} });
    await User.create({ id: 1, external_id: 'u1' });
    await Post.bulkCreate([
      { user_id: 1, title: 'a' },
      { user_id: 1, title: 'b' },
    ]);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await sequelize.close();
  });

  describe('related routes: a failed parent lookup is an error', () => {
    function relatedApp() {
      const app = express();
      app.use(
        '/users',
        single(User, {
          idMapping: 'external_id',
          related: [
            {
              model: Post,
              foreignKey: 'user_id',
              operations: ['list', 'delete'],
              perOperation: { delete: { allowBulkDelete: true } },
            },
          ],
        }),
      );
      return app;
    }

    test('list answers 500, not an empty list', async () => {
      jest.spyOn(User, 'findOne').mockRejectedValue(new Error('connection lost'));

      const res = await request(relatedApp()).get('/users/u1/posts');

      expect(res.status).toBe(500);
    });

    test('bulk delete answers 500 and deletes nothing', async () => {
      jest.spyOn(User, 'findOne').mockRejectedValue(new Error('connection lost'));

      const res = await request(relatedApp()).delete('/users/u1/posts?confirm=true');

      expect(res.status).toBe(500);
      expect(await Post.count()).toBe(2);
    });

    test('a parent that does not exist is still not an error', async () => {
      const res = await request(relatedApp()).get('/users/nobody/posts');

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([]);
    });
  });

  describe('string length counts characters', () => {
    function itemApp() {
      const app = express();
      app.use(express.json());
      app.use('/items', create(Item));
      return app;
    }

    test('five emoji fit a STRING(5)', async () => {
      const res = await request(itemApp()).post('/items').send({ name: '😀😀😀😀😀' });

      expect(res.status).toBe(201);
    });

    test('six emoji do not', async () => {
      const res = await request(itemApp()).post('/items').send({ name: '😀😀😀😀😀😀' });

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/at most 5 characters/);
    });
  });

  test('list restores req.body when the query fails', async () => {
    jest.spyOn(Post, 'findAndCountAll').mockRejectedValue(new Error('connection lost'));
    jest.spyOn(Post, 'findAll').mockRejectedValue(new Error('connection lost'));
    let bodyAfter;
    const app = express();
    app.use((req, res, next) => {
      req.body = { untouched: true };
      res.on('finish', () => {
        bodyAfter = req.body;
      });
      next();
    });
    app.use('/posts', list(Post));

    const res = await request(app).get('/posts');

    expect(res.status).toBe(500);
    expect(bodyAfter).toEqual({ untouched: true });
  });

  test('development logging does not print the request body', async () => {
    const env = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const app = express();
      app.use(express.json());
      app.use('/posts', require('../../src').search(Post));

      const res = await request(app)
        .post('/posts/search')
        .send({ filtering: { nope: 1 }, password: 'hunter2' });

      expect(res.status).toBe(400);
      expect(warn).toHaveBeenCalled();
      expect(JSON.stringify(warn.mock.calls)).not.toContain('hunter2');
    } finally {
      process.env.NODE_ENV = env;
    }
  });

  test('a "__proto__" key in the body does not change the values prototype', async () => {
    let values;
    const app = express();
    app.use(express.json());
    app.use(
      '/items',
      create(Item, {
        pre: context => {
          values = context.req.apialize.values;
        },
      }),
    );

    const res = await request(app)
      .post('/items')
      .set('Content-Type', 'application/json')
      .send('{"__proto__":{"isAdmin":true},"name":"x"}');

    expect(res.status).toBe(201);
    expect(Object.getPrototypeOf(values)).toBe(Object.prototype);
    expect(values.isAdmin).toBeUndefined();
    expect(values.name).toBe('x');
  });
});
