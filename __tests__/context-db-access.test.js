// Verifies that the new hooks (authorize, serialize, serialize_record, error)
// can reach all models via `context.models` / `context.model` and await DB
// queries inside them.

const express = require('express');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('./fixtures/sqljs-test-helper');
const { list, create_apialize } = require('../src');

describe('context DB access + await in new hooks', () => {
  let sequelize;
  let Account;
  let Widget;
  let AuditLog;

  beforeEach(async () => {
    sequelize = createTestDb();

    Account = sequelize.define(
      'Account',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        role: { type: DataTypes.STRING(20), allowNull: false },
      },
      { tableName: 'accounts', timestamps: false }
    );
    Widget = sequelize.define(
      'Widget',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING(100), allowNull: false },
        account_id: { type: DataTypes.INTEGER },
      },
      { tableName: 'widgets', timestamps: false }
    );
    AuditLog = sequelize.define(
      'AuditLog',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        message: { type: DataTypes.STRING(200) },
      },
      { tableName: 'audit_logs', timestamps: false }
    );

    await sequelize.sync({ force: true });
    await Account.bulkCreate([
      { id: 1, role: 'admin' },
      { id: 2, role: 'user' },
    ]);
    await Widget.bulkCreate([
      { name: 'W1', account_id: 1 },
      { name: 'W2', account_id: 2 },
    ]);
  });

  afterEach(async () => {
    await sequelize.close();
  });

  test('context.models exposes every model', async () => {
    let keys = null;
    const app = express();
    app.use(express.json());
    app.use(
      '/widgets',
      list(Widget, {
        authorize: (req, context) => {
          keys = Object.keys(context.models);
          return true;
        },
      })
    );

    await request(app).get('/widgets');
    expect(keys).toEqual(
      expect.arrayContaining(['Account', 'Widget', 'AuditLog'])
    );
  });

  test('authorize can await a DB query to decide access', async () => {
    const app = express();
    app.use(express.json());
    app.use(
      '/widgets',
      list(Widget, {
        authorize: async (req, context) => {
          const id = Number(req.headers['x-account']);
          if (!id) return false;
          const account = await context.models.Account.findByPk(id);
          return account != null && account.role === 'admin';
        },
      })
    );

    // No account -> denied
    expect((await request(app).get('/widgets')).status).toBe(403);
    // Non-admin -> denied
    expect(
      (await request(app).get('/widgets').set('x-account', '2')).status
    ).toBe(403);
    // Admin -> allowed
    const ok = await request(app).get('/widgets').set('x-account', '1');
    expect(ok.status).toBe(200);
    expect(ok.body.data.length).toBe(2);
  });

  test('serialize can await a DB query via context.models', async () => {
    const app = express();
    app.use(express.json());
    app.use(
      '/widgets',
      list(Widget, {
        serialize: async (req, context) => {
          const accountCount = await context.models.Account.count();
          return { widgets: context.payload.data, accountCount };
        },
      })
    );

    const res = await request(app).get('/widgets');
    expect(res.status).toBe(200);
    expect(res.body.accountCount).toBe(2);
    expect(res.body.widgets.length).toBe(2);
  });

  test('serialize_record can await a per-row DB query via context.models', async () => {
    const app = express();
    app.use(express.json());
    app.use(
      '/widgets',
      list(Widget, {
        serialize_record: async (widget, context) => {
          const account = await context.models.Account.findByPk(
            widget.account_id
          );
          return {
            id: widget.id,
            name: widget.name,
            ownerRole: account ? account.role : null,
          };
        },
      })
    );

    const res = await request(app).get('/widgets');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([
      { id: 1, name: 'W1', ownerRole: 'admin' },
      { id: 2, name: 'W2', ownerRole: 'user' },
    ]);
  });

  test('context.model is the current operation model', async () => {
    let modelName = null;
    const app = express();
    app.use(express.json());
    app.use(
      '/widgets',
      list(Widget, {
        serialize: (req, context) => {
          modelName = context.model.name;
          return context.payload;
        },
      })
    );

    await request(app).get('/widgets');
    expect(modelName).toBe('Widget');
  });

  test('error handler can await a DB write that completes before the response', async () => {
    const app = express();
    app.use(express.json());
    app.use(
      '/widgets',
      list(Widget, {
        pre: () => {
          throw new Error('boom');
        },
        // Typical real usage: persist an audit record asynchronously.
        error: async (err) => {
          await AuditLog.create({ message: err.message });
        },
      })
    );

    const res = await request(app).get('/widgets');
    expect(res.status).toBe(500);

    // Because the error handler is awaited, the row is written by the time the
    // response returns.
    const logs = await AuditLog.findAll();
    expect(logs.map((l) => l.message)).toEqual(['boom']);
  });

  test('a rejecting error handler does not mask the 500 response', async () => {
    const app = express();
    app.use(express.json());
    app.use(
      '/widgets',
      list(Widget, {
        pre: () => {
          throw new Error('boom');
        },
        error: async () => {
          throw new Error('logger blew up');
        },
      })
    );

    const res = await request(app).get('/widgets');
    expect(res.status).toBe(500);
    expect(res.body.success).toBe(false);
  });

  test('all of the above work through create_apialize too', async () => {
    const apialize = create_apialize({
      default: {
        serialize_record: async (widget, context) => {
          const account = await context.models.Account.findByPk(
            widget.account_id
          );
          return { id: widget.id, role: account ? account.role : null };
        },
      },
    });

    const app = express();
    app.use(express.json());
    app.use('/widgets', apialize.list(Widget));

    const res = await request(app).get('/widgets');
    expect(res.body.data).toEqual([
      { id: 1, role: 'admin' },
      { id: 2, role: 'user' },
    ]);
  });
});
