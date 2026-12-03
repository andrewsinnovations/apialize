const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { destroy, single } = require('../../src');

// DELETE /:id must honor modelOptions.where: a record outside it is not found,
// and request filters (query params) can narrow it but never override it.

describe('destroy honors modelOptions.where', () => {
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
      { tableName: 'dmw_users', timestamps: false },
    );

    Post = sequelize.define(
      'Post',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        title: { type: DataTypes.STRING(200), allowNull: false },
        status: { type: DataTypes.STRING(20), allowNull: false },
        user_id: { type: DataTypes.INTEGER, allowNull: false },
      },
      { tableName: 'dmw_posts', timestamps: false },
    );

    await sequelize.sync({ force: true });
  });

  beforeEach(async () => {
    await Post.destroy({ where: {} });
    await User.destroy({ where: {} });
    await User.create({ id: 1, name: 'owner' });
    await Post.bulkCreate([
      { id: 1, title: 'draft', status: 'draft', user_id: 1 },
      { id: 2, title: 'published', status: 'published', user_id: 1 },
    ]);
  });

  afterAll(async () => {
    await sequelize.close();
  });

  const remainingIds = async () => (await Post.findAll({ order: [['id', 'ASC']] })).map(p => p.id);

  describe('destroy()', () => {
    let app;

    beforeEach(() => {
      app = express();
      app.use(bodyParser.json());
      app.use('/posts', destroy(Post, {}, { where: { status: 'draft' } }));
    });

    test('deletes a record inside modelOptions.where', async () => {
      const res = await request(app).delete('/posts/1');

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ success: true, id: '1' });
      expect(await remainingIds()).toEqual([2]);
    });

    test('returns 404 for a record outside modelOptions.where', async () => {
      const res = await request(app).delete('/posts/2');

      expect(res.status).toBe(404);
      expect(await remainingIds()).toEqual([1, 2]);
    });

    test('a query param cannot override modelOptions.where', async () => {
      const res = await request(app).delete('/posts/2?status=published');

      expect(res.status).toBe(404);
      expect(await remainingIds()).toEqual([1, 2]);
    });
  });

  describe('related member DELETE', () => {
    let app;

    beforeEach(() => {
      app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        single(User, {
          related: [
            {
              model: Post,
              operations: ['delete'],
              perOperation: {
                delete: { modelOptions: { where: { status: 'draft' } } },
              },
            },
          ],
        }),
      );
    });

    test('deletes a record inside modelOptions.where', async () => {
      const res = await request(app).delete('/users/1/posts/1');

      expect(res.status).toBe(200);
      expect(await remainingIds()).toEqual([2]);
    });

    test('returns 404 for a record outside modelOptions.where', async () => {
      const res = await request(app).delete('/users/1/posts/2');

      expect(res.status).toBe(404);
      expect(await remainingIds()).toEqual([1, 2]);
    });
  });
});
