const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const { single, create_apialize } = require('../../src');

// A pre-hook that always throws, so the operation enters its catch/error path.
function boom() {
  throw new Error('boom');
}

// A member-route handler that always throws, so the route enters its error path.
function boomHandler() {
  throw new Error('boom');
}

function buildModels() {
  const sequelize = createTestDb();

  const User = sequelize.define(
    'User',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      name: { type: DataTypes.STRING(100), allowNull: false },
    },
    { tableName: 'ei_users', timestamps: false }
  );

  const Post = sequelize.define(
    'Post',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      title: { type: DataTypes.STRING(200), allowNull: false },
      user_id: { type: DataTypes.INTEGER, allowNull: false },
    },
    { tableName: 'ei_posts', timestamps: false }
  );

  User.hasMany(Post, { foreignKey: 'user_id' });
  Post.belongsTo(User, { foreignKey: 'user_id' });

  return { sequelize, User, Post };
}

describe('error handler inheritance', () => {
  let sequelize;
  let User;
  let Post;

  beforeEach(async () => {
    ({ sequelize, User, Post } = buildModels());
    await sequelize.sync({ force: true });
    await User.create({ name: 'Alice' });
  });

  afterEach(async () => {
    await sequelize.close();
  });

  describe('related endpoints', () => {
    test('inherit the parent single error handler when they define none', async () => {
      const parentError = jest.fn();

      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        single(User, {
          error: parentError,
          related: [
            {
              model: Post,
              operations: ['list'],
              // A throwing pre-hook drives the related list into its error path.
              options: { pre: boom },
            },
          ],
        })
      );

      const res = await request(app).get('/users/1/posts');
      expect(res.status).toBe(500);
      expect(parentError).toHaveBeenCalledTimes(1);
      const [err, info] = parentError.mock.calls[0];
      expect(err).toBeInstanceOf(Error);
      expect(err.message).toBe('boom');
      expect(info.operation).toBe('list');
    });

    test('related endpoint config overrides the inherited parent handler', async () => {
      const parentError = jest.fn();
      const relatedError = jest.fn();

      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        single(User, {
          error: parentError,
          related: [
            {
              model: Post,
              operations: ['list'],
              options: { pre: boom, error: relatedError },
            },
          ],
        })
      );

      const res = await request(app).get('/users/1/posts');
      expect(res.status).toBe(500);
      expect(relatedError).toHaveBeenCalledTimes(1);
      expect(parentError).not.toHaveBeenCalled();
    });

    test('per-operation error overrides both endpoint config and parent', async () => {
      const parentError = jest.fn();
      const relatedError = jest.fn();
      const opError = jest.fn();

      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        single(User, {
          error: parentError,
          related: [
            {
              model: Post,
              operations: ['list'],
              options: { pre: boom, error: relatedError },
              perOperation: { list: { error: opError } },
            },
          ],
        })
      );

      const res = await request(app).get('/users/1/posts');
      expect(res.status).toBe(500);
      expect(opError).toHaveBeenCalledTimes(1);
      expect(relatedError).not.toHaveBeenCalled();
      expect(parentError).not.toHaveBeenCalled();
    });
  });

  describe('member routes', () => {
    test('inherit the parent single error handler when they define none', async () => {
      const parentError = jest.fn();

      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        single(User, {
          error: parentError,
          member_routes: [
            { path: 'boom', method: 'get', handler: boomHandler },
          ],
        })
      );

      const res = await request(app).get('/users/1/boom');
      expect(res.status).toBe(500);
      expect(res.body.success).toBe(false);
      expect(parentError).toHaveBeenCalledTimes(1);
      const [err, info] = parentError.mock.calls[0];
      expect(err.message).toBe('boom');
      expect(info.operation).toBe('single');
      expect(info.source).toBe('member-route');
    });

    test('per-route error overrides the inherited parent handler', async () => {
      const parentError = jest.fn();
      const routeError = jest.fn();

      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        single(User, {
          error: parentError,
          member_routes: [
            {
              path: 'boom',
              method: 'get',
              error: routeError,
              handler: boomHandler,
            },
          ],
        })
      );

      const res = await request(app).get('/users/1/boom');
      expect(res.status).toBe(500);
      expect(routeError).toHaveBeenCalledTimes(1);
      expect(parentError).not.toHaveBeenCalled();
    });
  });

  describe('full precedence chain (instance default -> parent single -> endpoint -> call-site)', () => {
    test('related operation uses the instance-level default when nothing closer is set', async () => {
      const instanceError = jest.fn();
      const apialize = create_apialize({ error: instanceError });

      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        apialize.single(User, {
          related: [
            { model: Post, operations: ['list'], options: { pre: boom } },
          ],
        })
      );

      const res = await request(app).get('/users/1/posts');
      expect(res.status).toBe(500);
      expect(instanceError).toHaveBeenCalledTimes(1);
    });

    test('parent single call-site error overrides the instance default for related operations', async () => {
      const instanceError = jest.fn();
      const singleError = jest.fn();
      const apialize = create_apialize({ error: instanceError });

      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        apialize.single(User, {
          error: singleError,
          related: [
            { model: Post, operations: ['list'], options: { pre: boom } },
          ],
        })
      );

      const res = await request(app).get('/users/1/posts');
      expect(res.status).toBe(500);
      expect(singleError).toHaveBeenCalledTimes(1);
      expect(instanceError).not.toHaveBeenCalled();
    });

    test('related endpoint config overrides the parent single call-site error', async () => {
      const singleError = jest.fn();
      const relatedError = jest.fn();

      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        single(User, {
          error: singleError,
          related: [
            {
              model: Post,
              operations: ['list'],
              options: { pre: boom, error: relatedError },
            },
          ],
        })
      );

      const res = await request(app).get('/users/1/posts');
      expect(res.status).toBe(500);
      expect(relatedError).toHaveBeenCalledTimes(1);
      expect(singleError).not.toHaveBeenCalled();
    });

    test('member route inherits the instance-level default', async () => {
      const instanceError = jest.fn();
      const apialize = create_apialize({ error: instanceError });

      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        apialize.single(User, {
          member_routes: [
            { path: 'boom', method: 'get', handler: boomHandler },
          ],
        })
      );

      const res = await request(app).get('/users/1/boom');
      expect(res.status).toBe(500);
      expect(instanceError).toHaveBeenCalledTimes(1);
      expect(instanceError.mock.calls[0][1].source).toBe('member-route');
    });
  });
});
