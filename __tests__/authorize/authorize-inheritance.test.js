const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const { single, create_apialize } = require('../../src');

const allow = () => true;
const deny = () => false;

function buildModels() {
  const sequelize = createTestDb();

  const User = sequelize.define(
    'User',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      name: { type: DataTypes.STRING(100), allowNull: false },
    },
    { tableName: 'ai_users', timestamps: false }
  );

  const Post = sequelize.define(
    'Post',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      title: { type: DataTypes.STRING(200), allowNull: false },
      user_id: { type: DataTypes.INTEGER, allowNull: false },
    },
    { tableName: 'ai_posts', timestamps: false }
  );

  User.hasMany(Post, { foreignKey: 'user_id' });
  Post.belongsTo(User, { foreignKey: 'user_id' });

  return { sequelize, User, Post };
}

describe('authorize inheritance', () => {
  let sequelize;
  let User;
  let Post;

  beforeEach(async () => {
    ({ sequelize, User, Post } = buildModels());
    await sequelize.sync({ force: true });
    await User.create({ id: 1, name: 'Alice' });
    await Post.create({ id: 1, title: 'Hello', user_id: 1 });
  });

  afterEach(async () => {
    await sequelize.close();
  });

  describe('related endpoints', () => {
    test('inherit the parent single authorize gate (deny -> 403)', async () => {
      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        single(User, {
          authorize: deny,
          related: [{ model: Post, operations: ['list'] }],
        })
      );

      const res = await request(app).get('/users/1/posts');
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ success: false, error: 'Forbidden' });
    });

    test('inherit the parent single authorize gate (allow -> 200)', async () => {
      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        single(User, {
          authorize: allow,
          related: [{ model: Post, operations: ['list'] }],
        })
      );

      const res = await request(app).get('/users/1/posts');
      expect(res.status).toBe(200);
      expect(res.body.data.length).toBe(1);
    });

    test('related endpoint config overrides the inherited gate', async () => {
      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        single(User, {
          authorize: deny, // parent denies
          related: [
            {
              model: Post,
              operations: ['list'],
              options: { authorize: allow }, // related re-opens it
            },
          ],
        })
      );

      const res = await request(app).get('/users/1/posts');
      expect(res.status).toBe(200);
      expect(res.body.data.length).toBe(1);
    });

    test('per-operation authorize overrides both endpoint config and parent', async () => {
      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        single(User, {
          authorize: allow,
          related: [
            {
              model: Post,
              operations: ['list'],
              options: { authorize: allow },
              perOperation: { list: { authorize: deny } },
            },
          ],
        })
      );

      const res = await request(app).get('/users/1/posts');
      expect(res.status).toBe(403);
    });

    test('inherits the instance-level authorize default', async () => {
      const apialize = create_apialize({ default: { authorize: deny } });

      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        apialize.single(User, {
          related: [{ model: Post, operations: ['list'] }],
        })
      );

      const res = await request(app).get('/users/1/posts');
      expect(res.status).toBe(403);
    });
  });

  describe('member routes', () => {
    test('inherit the parent single authorize gate (deny -> 403, handler not run)', async () => {
      const handler = jest.fn(() => ({ success: true }));

      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        single(User, {
          authorize: deny,
          member_routes: [{ path: 'action', method: 'get', handler }],
        })
      );

      const res = await request(app).get('/users/1/action');
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ success: false, error: 'Forbidden' });
      expect(handler).not.toHaveBeenCalled();
    });

    test('inherit the parent single authorize gate (allow -> handler runs)', async () => {
      const handler = jest.fn(() => ({ success: true, ok: 1 }));

      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        single(User, {
          authorize: allow,
          member_routes: [{ path: 'action', method: 'get', handler }],
        })
      );

      const res = await request(app).get('/users/1/action');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ success: true, ok: 1 });
      expect(handler).toHaveBeenCalledTimes(1);
    });

    test('per-route authorize overrides the inherited gate', async () => {
      const handler = jest.fn(() => ({ success: true }));

      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        single(User, {
          authorize: deny, // parent denies
          member_routes: [
            { path: 'action', method: 'get', authorize: allow, handler },
          ],
        })
      );

      const res = await request(app).get('/users/1/action');
      expect(res.status).toBe(200);
      expect(handler).toHaveBeenCalledTimes(1);
    });

    test('per-route authorize can deny while the parent allows', async () => {
      const handler = jest.fn(() => ({ success: true }));

      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        single(User, {
          authorize: allow,
          member_routes: [
            { path: 'action', method: 'get', authorize: deny, handler },
          ],
        })
      );

      const res = await request(app).get('/users/1/action');
      expect(res.status).toBe(403);
      expect(handler).not.toHaveBeenCalled();
    });

    test('no gate is applied when no authorize is configured anywhere', async () => {
      const handler = jest.fn(() => ({ success: true }));

      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        single(User, {
          member_routes: [{ path: 'action', method: 'get', handler }],
        })
      );

      const res = await request(app).get('/users/1/action');
      expect(res.status).toBe(200);
      expect(handler).toHaveBeenCalledTimes(1);
    });

    test('member route inherits the instance-level authorize default', async () => {
      const apialize = create_apialize({ default: { authorize: deny } });

      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        apialize.single(User, {
          member_routes: [
            { path: 'action', method: 'get', handler: () => ({ ok: 1 }) },
          ],
        })
      );

      const res = await request(app).get('/users/1/action');
      expect(res.status).toBe(403);
    });

    test('the gate receives (req, context) and runs before the record loads', async () => {
      let seen = null;

      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        single(User, {
          member_routes: [
            {
              path: 'action',
              method: 'get',
              authorize: (req, context) => {
                seen = {
                  method: req.method,
                  paramId: req.params.id,
                  // record is loaded AFTER the gate, so it must be absent here
                  hasRecord: typeof context.record !== 'undefined',
                };
                return true;
              },
              handler: () => ({ ok: 1 }),
            },
          ],
        })
      );

      const res = await request(app).get('/users/1/action');
      expect(res.status).toBe(200);
      expect(seen.method).toBe('GET');
      expect(seen.paramId).toBe('1');
      expect(seen.hasRecord).toBe(false);
    });

    test('throws when a per-route authorize is not a function', () => {
      expect(() =>
        single(User, {
          member_routes: [
            { path: 'action', method: 'get', authorize: 'nope', handler() {} },
          ],
        })
      ).toThrow(/authorize must be a function/);
    });
  });
});
