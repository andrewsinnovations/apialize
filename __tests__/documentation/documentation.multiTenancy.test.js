/**
 * Documentation Examples Test: multiTenancy.md
 *
 * Runs the page's examples and checks each claim it makes.
 */

const express = require('express');
const request = require('supertest');
const { DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { createApialize } = require('../../src');

describe('Documentation Examples: multiTenancy.md', () => {
  let sequelize;
  let Order;
  let Note;

  const attributes = {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tenant_id: DataTypes.INTEGER,
    number: DataTypes.STRING,
    total: DataTypes.INTEGER,
  };

  beforeAll(async () => {
    sequelize = createTestDb();
    Order = sequelize.define('Order', attributes, {
      tableName: 'mt_orders',
      timestamps: false,
    });
    Note = sequelize.define(
      'Note',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        order_id: DataTypes.INTEGER,
        tenant_id: DataTypes.INTEGER,
        body: DataTypes.STRING,
      },
      { tableName: 'mt_notes', timestamps: false },
    );
    Order.hasMany(Note, { as: 'notes', foreignKey: 'order_id' });
    await sequelize.sync({ force: true });
  });

  beforeEach(async () => {
    await Note.destroy({ where: {} });
    await Order.destroy({ where: {} });
    await Order.bulkCreate([
      { id: 1, tenant_id: 1, number: 'A-1', total: 10 },
      { id: 2, tenant_id: 2, number: 'B-1', total: 20 },
    ]);
    await Note.bulkCreate([
      { id: 1, order_id: 1, tenant_id: 1, body: 'mine' },
      { id: 2, order_id: 2, tenant_id: 2, body: 'theirs' },
    ]);
  });

  afterAll(async () => {
    await sequelize.close();
  });

  // Documentation: Recommended Setup
  function scopeToTenant(req, res, next) {
    const tenantId = req.user.tenantId;
    req.apialize.applyWhere({ tenant_id: tenantId });
    req.apialize.setValue('tenant_id', tenantId);
    next();
  }

  // Stands in for the application's authentication middleware.
  function authenticate(req, res, next) {
    req.user = { tenantId: 1 };
    next();
  }

  function tenantApp(mount) {
    const apialize = createApialize({
      default: { middleware: [authenticate, scopeToTenant] },
    });
    const app = express();
    app.use(express.json());
    mount(app, apialize);
    return app;
  }

  describe('What It Covers', () => {
    test('every operation only sees the tenant records', async () => {
      const app = tenantApp((a, apialize) => a.use('/orders', apialize.crud(Order)));

      const listed = await request(app).get('/orders');
      expect(listed.body.data.map(o => o.id)).toEqual([1]);
      const searched = await request(app).post('/orders/search').send({});
      expect(searched.body.data.map(o => o.id)).toEqual([1]);

      expect((await request(app).get('/orders/1')).status).toBe(200);
      expect((await request(app).get('/orders/2')).status).toBe(404);
      expect((await request(app).put('/orders/2').send({ number: 'x' })).status).toBe(404);
      expect((await request(app).patch('/orders/2').send({ number: 'x' })).status).toBe(404);
      expect((await request(app).delete('/orders/2')).status).toBe(404);
      expect(await Order.findByPk(2).then(o => o.number)).toBe('B-1');
    });

    test('writes store the request tenant, whatever the body says', async () => {
      const app = tenantApp((a, apialize) => a.use('/orders', apialize.crud(Order)));

      const created = await request(app).post('/orders').send({ number: 'A-2', tenant_id: 2 });
      expect(created.status).toBe(201);
      expect(await Order.findByPk(created.body.id).then(o => o.tenant_id)).toBe(1);

      const moved = await request(app).patch('/orders/1').send({ tenant_id: 2 });
      expect(moved.status).toBe(200);
      expect(await Order.findByPk(1).then(o => o.tenant_id)).toBe(1);
    });

    test('middleware, hooks and options added elsewhere cannot remove it', async () => {
      const app = tenantApp((a, apialize) =>
        a.use(
          '/orders',
          apialize.list(Order, {
            middleware: [(req, res, next) => next()],
            pre: [() => {}],
            allowFilteringOn: ['tenant_id'],
          }),
        ),
      );

      const res = await request(app).get('/orders');
      expect(res.body.data.map(o => o.id)).toEqual([1]);
    });

    test('related routes and actions run it too', async () => {
      const app = tenantApp((a, apialize) => {
        a.use(
          '/orders',
          apialize.single(Order, { related: [{ model: Note, operations: ['list'] }] }),
        );
        a.use(
          '/orders',
          apialize.action(Order, {
            path: '/:id/close',
            public: true,
            handler: context => ({ number: context.record.number }),
          }),
        );
      });

      const notes = await request(app).get('/orders/1/notes');
      expect(notes.body.data.map(n => n.id)).toEqual([1]);
      expect((await request(app).post('/orders/2/close').send({})).status).toBe(404);
    });

    test('client filters on the tenant field can only narrow the result', async () => {
      const app = tenantApp((a, apialize) =>
        a.use('/orders', apialize.crud(Order, { allowFilteringOn: ['tenant_id'] })),
      );

      expect((await request(app).get('/orders?tenant_id=2')).body.data).toEqual([]);
      const searched = await request(app)
        .post('/orders/search')
        .send({ filtering: { tenant_id: 2 } });
      expect(searched.body.data).toEqual([]);
    });
  });

  describe('Keeping Clients Out of the Tenant Field', () => {
    test('allowedFields rejects a body that sends tenant_id, but middleware still sets it', async () => {
      const app = tenantApp((a, apialize) =>
        a.use('/orders', apialize.create(Order, { allowedFields: ['number', 'total'] })),
      );

      const rejected = await request(app).post('/orders').send({ number: 'A-3', tenant_id: 2 });
      expect(rejected.status).toBe(400);

      const created = await request(app).post('/orders').send({ number: 'A-3', total: 5 });
      expect(created.status).toBe(201);
      expect(await Order.findByPk(created.body.id).then(o => o.tenant_id)).toBe(1);
    });

    test('a pre hook can set a field allowedFields leaves out', async () => {
      const app = express();
      app.use(express.json());
      app.use(
        '/orders',
        createApialize().create(Order, {
          allowedFields: ['number'],
          pre: context => context.setValue('tenant_id', 1),
        }),
      );

      const created = await request(app).post('/orders').send({ number: 'A-5' });
      expect(created.status).toBe(201);
      expect(await Order.findByPk(created.body.id).then(o => o.tenant_id)).toBe(1);
    });

    test('blockedFields also lets middleware set the field', async () => {
      const app = tenantApp((a, apialize) =>
        a.use('/orders', apialize.create(Order, { blockedFields: ['tenant_id'] })),
      );

      expect((await request(app).post('/orders').send({ tenant_id: 2 })).status).toBe(400);
      const created = await request(app).post('/orders').send({ number: 'A-4' });
      expect(created.status).toBe(201);
      expect(await Order.findByPk(created.body.id).then(o => o.tenant_id)).toBe(1);
    });
  });

  describe('How Conditions and Options Combine', () => {
    test('a fallback condition is replaced by a condition already set on its field', async () => {
      const app = tenantApp((a, apialize) =>
        a.use(
          '/orders',
          apialize.list(Order, {
            pre: context => context.applyWhere({ number: 'A-1' }, { mode: 'fallback' }),
            allowFilteringOn: ['number'],
          }),
        ),
      );

      // The query parameter set `number` first, so the fallback is skipped.
      const res = await request(app).get('/orders?number=A-2');
      expect(res.body.data).toEqual([]);
      const unset = await request(app).get('/orders');
      expect(unset.body.data.map(o => o.number)).toEqual(['A-1']);
    });
  });

  describe('What Not to Use for Tenancy', () => {
    test('a named context modelOptions replaces the default modelOptions.where', async () => {
      const Scoped = sequelize.define('ScopedOrder', attributes, {
        tableName: 'mt_orders',
        timestamps: false,
        apialize: {
          default: { modelOptions: { where: { tenant_id: 1 } } },
          list: { admin: { modelOptions: { where: { total: 20 } } } },
        },
      });
      const app = express();
      app.use('/orders', createApialize().list(Scoped, { apializeContext: 'admin' }));

      const res = await request(app).get('/orders');
      expect(res.body.data.map(o => o.tenant_id)).toEqual([2]);
    });
  });

  describe('Sequelize Scopes', () => {
    test('a plain Sequelize query replaces the scope condition on the same field', async () => {
      const Scoped = sequelize.define('DefaultScopedOrder', attributes, {
        tableName: 'mt_orders',
        timestamps: false,
        defaultScope: { where: { tenant_id: 1 } },
      });

      const rows = await Scoped.findAll({ where: { tenant_id: 2 } });
      expect(rows.map(o => o.id)).toEqual([2]);
    });

    test('apialize ANDs the scope conditions with the query', async () => {
      const Scoped = sequelize.define('ApializeScopedOrder', attributes, {
        tableName: 'mt_orders',
        timestamps: false,
        defaultScope: { where: { tenant_id: 1 } },
      });
      const app = express();
      app.use(express.json());
      app.use('/orders', createApialize().crud(Scoped, { allowFilteringOn: ['tenant_id'] }));

      expect((await request(app).get('/orders')).body.data.map(o => o.id)).toEqual([1]);
      expect((await request(app).get('/orders?tenant_id=2')).body.data).toEqual([]);
    });

    test("whereMergeStrategy: 'and' in define applies to every model", async () => {
      const db = createTestDb({ define: { whereMergeStrategy: 'and' } });
      const Scoped = db.define('Order', attributes, {
        tableName: 'mt_define_orders',
        timestamps: false,
        defaultScope: { where: { tenant_id: 1 } },
      });
      await db.sync({ force: true });
      await Scoped.unscoped().bulkCreate([
        { id: 1, tenant_id: 1 },
        { id: 2, tenant_id: 2 },
      ]);

      const rows = await Scoped.findAll({ where: { tenant_id: 2 } });
      expect(rows).toEqual([]);
      await db.close();
    });

    test("whereMergeStrategy: 'and' makes Sequelize AND them too", async () => {
      const Scoped = sequelize.define('AndScopedOrder', attributes, {
        tableName: 'mt_orders',
        timestamps: false,
        defaultScope: { where: { tenant_id: 1 } },
        whereMergeStrategy: 'and',
      });

      const rows = await Scoped.findAll({ where: { tenant_id: 2 } });
      expect(rows).toEqual([]);
    });
  });
});
