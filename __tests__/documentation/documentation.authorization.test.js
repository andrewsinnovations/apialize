/**
 * Documentation Examples Test: authorization.md
 *
 * Mirrors every code sample in documentation/authorization.md to prove the
 * documented `authorize` behavior is accurate.
 */

const express = require('express');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const { list, create_apialize } = require('../../src');

describe('Documentation: authorization.md', () => {
  let sequelize;
  let Item;

  beforeEach(async () => {
    sequelize = createTestDb();
    Item = sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING(100), allowNull: false },
      },
      { tableName: 'items', timestamps: false }
    );
    await sequelize.sync({ force: true });
    await Item.bulkCreate([{ name: 'A' }, { name: 'B' }]);
  });

  afterEach(async () => {
    await sequelize.close();
  });

  describe('Basic usage', () => {
    test('denies unauthorized requests with 403 and allows authorized ones', async () => {
      // app.use('/items', list(Item, { authorize: (req) => req.user != null }));
      const app = express();
      app.use(express.json());

      // Authenticated only when a middleware attached req.user.
      let authed = false;
      app.use((req, _res, next) => {
        if (authed) req.user = { id: 1 };
        next();
      });
      app.use('/items', list(Item, { authorize: (req) => req.user != null }));

      const denied = await request(app).get('/items');
      expect(denied.status).toBe(403);
      expect(denied.body).toEqual({ success: false, error: 'Forbidden' });

      authed = true;
      const allowed = await request(app).get('/items');
      expect(allowed.status).toBe(200);
      expect(allowed.body.data.length).toBe(2);
    });
  });

  describe('Checking a role or header', () => {
    test('app-wide gate on a header', async () => {
      const apialize = create_apialize({
        default: {
          authorize: (req) => req.headers['x-role'] === 'admin',
        },
      });

      const app = express();
      app.use(express.json());
      app.use('/items', apialize.crud(Item));

      expect((await request(app).get('/items')).status).toBe(403);

      const ok = await request(app).get('/items').set('x-role', 'admin');
      expect(ok.status).toBe(200);
    });
  });

  describe('Per-operation gates', () => {
    test('reads open to all, writes restricted', async () => {
      const apialize = create_apialize({
        default: { authorize: () => true },
        create: { authorize: (req) => req.headers['x-role'] === 'admin' },
        destroy: { authorize: (req) => req.headers['x-role'] === 'admin' },
      });

      const app = express();
      app.use(express.json());
      app.use('/items', apialize.crud(Item));

      // GET allowed for everyone
      expect((await request(app).get('/items')).status).toBe(200);

      // POST forbidden without the role
      expect(
        (await request(app).post('/items').send({ name: 'X' })).status
      ).toBe(403);

      // DELETE forbidden without the role
      expect((await request(app).delete('/items/1')).status).toBe(403);

      // With the role, a write succeeds
      const created = await request(app)
        .post('/items')
        .set('x-role', 'admin')
        .send({ name: 'X' });
      expect(created.status).toBe(201);
    });
  });

  describe('Async authorization', () => {
    test('async authorize is awaited', async () => {
      const loadSession = async (req) => {
        await Promise.resolve();
        return { canListItems: req.headers['x-ok'] === 'yes' };
      };

      const app = express();
      app.use(express.json());
      app.use(
        '/items',
        list(Item, {
          authorize: async (req) => {
            const session = await loadSession(req);
            return session?.canListItems === true;
          },
        })
      );

      expect((await request(app).get('/items')).status).toBe(403);
      expect((await request(app).get('/items').set('x-ok', 'yes')).status).toBe(
        200
      );
    });
  });

  describe('Querying inside authorize', () => {
    test('authorize awaits a query via context.models', async () => {
      const Account = sequelize.define(
        'Account',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          role: { type: DataTypes.STRING(20), allowNull: false },
        },
        { tableName: 'accounts', timestamps: false }
      );
      await Account.sync({ force: true });
      await Account.bulkCreate([
        { id: 1, role: 'admin' },
        { id: 2, role: 'user' },
      ]);

      const app = express();
      app.use(express.json());
      app.use(
        '/items',
        list(Item, {
          authorize: async (req, context) => {
            const accountId = Number(req.headers['x-account']);
            if (!accountId) return false;
            const account = await context.models.Account.findByPk(accountId);
            return account != null && account.role === 'admin';
          },
        })
      );

      expect((await request(app).get('/items')).status).toBe(403);
      expect(
        (await request(app).get('/items').set('x-account', '2')).status
      ).toBe(403);
      expect(
        (await request(app).get('/items').set('x-account', '1')).status
      ).toBe(200);
    });
  });
});
