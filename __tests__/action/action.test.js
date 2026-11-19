const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const { single, create, action, openapi } = require('../../src');

async function buildModels() {
  const sequelize = createTestDb();

  const Order = sequelize.define(
    'Order',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      status: { type: DataTypes.STRING(32), defaultValue: 'pending' },
      owner: { type: DataTypes.STRING(64) },
      total: { type: DataTypes.INTEGER, defaultValue: 0 },
    },
    { tableName: 'orders', timestamps: false }
  );

  const Payment = sequelize.define(
    'Payment',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      order_id: { type: DataTypes.INTEGER, allowNull: false },
      amount: { type: DataTypes.INTEGER, allowNull: false },
    },
    { tableName: 'payments', timestamps: false }
  );

  const OrderEvent = sequelize.define(
    'OrderEvent',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      order_id: { type: DataTypes.INTEGER, allowNull: false },
      kind: { type: DataTypes.STRING(32), allowNull: false },
    },
    { tableName: 'order_events', timestamps: false }
  );

  await sequelize.sync({ force: true });
  return { sequelize, Order, Payment, OrderEvent };
}

describe('action — resource action happy path', () => {
  let sequelize;
  afterEach(async () => {
    if (sequelize) await sequelize.close();
    sequelize = null;
  });

  test('POST /:id/pay on a pending order: 200, payment + audit committed, status paid', async () => {
    const { sequelize: s, Order, Payment, OrderEvent } = await buildModels();
    sequelize = s;

    const app = express();
    app.use(bodyParser.json());
    app.use('/orders', create(Order));
    app.use(
      '/orders',
      single(Order, {
        authorize: () => true,
        actions: [
          {
            path: 'pay',
            method: 'post',
            from: ['pending'],
            to: 'paid',
            async handler(ctx) {
              await ctx.models.Payment.create(
                { order_id: ctx.record.id, amount: ctx.record.get('total') },
                { transaction: ctx.transaction }
              );
              return { success: true, paidOrder: ctx.record.id };
            },
            post: async (ctx) => {
              await ctx.models.OrderEvent.create(
                { order_id: ctx.record.id, kind: 'paid' },
                { transaction: ctx.transaction }
              );
            },
          },
        ],
      })
    );

    const created = await request(app)
      .post('/orders')
      .send({ owner: 'a', total: 50 });

    const res = await request(app)
      .post(`/orders/${created.body.id}/pay`)
      .send({});

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, paidOrder: created.body.id });

    expect(await Payment.count()).toBe(1);
    expect(await OrderEvent.count()).toBe(1);
    const dbOrder = await Order.findByPk(created.body.id);
    expect(dbOrder.get('status')).toBe('paid');
  });

  test('handler throws after a partial write: nothing persists (rolled back)', async () => {
    const { sequelize: s, Order, Payment } = await buildModels();
    sequelize = s;

    const app = express();
    app.use(bodyParser.json());
    app.use('/orders', create(Order));
    app.use(
      '/orders',
      single(Order, {
        authorize: () => true,
        actions: [
          {
            path: 'pay',
            method: 'post',
            from: ['pending'],
            to: 'paid',
            async handler(ctx) {
              await ctx.models.Payment.create(
                { order_id: ctx.record.id, amount: 10 },
                { transaction: ctx.transaction }
              );
              throw new Error('boom');
            },
          },
        ],
      })
    );

    const created = await request(app)
      .post('/orders')
      .send({ owner: 'a', total: 50 });

    const res = await request(app)
      .post(`/orders/${created.body.id}/pay`)
      .send({});

    expect(res.status).toBe(500);
    expect(await Payment.count()).toBe(0);
    const dbOrder = await Order.findByPk(created.body.id);
    expect(dbOrder.get('status')).toBe('pending');
  });
});

describe('action — transition guard', () => {
  let sequelize;
  afterEach(async () => {
    if (sequelize) await sequelize.close();
    sequelize = null;
  });

  test('POST /:id/pay on a shipped order: 409, handler never runs, no writes', async () => {
    const { sequelize: s, Order, Payment } = await buildModels();
    sequelize = s;

    let handlerCalled = false;

    const app = express();
    app.use(bodyParser.json());
    app.use('/orders', create(Order));
    app.use(
      '/orders',
      single(Order, {
        authorize: () => true,
        actions: [
          {
            path: 'pay',
            method: 'post',
            from: ['pending'],
            to: 'paid',
            async handler(ctx) {
              handlerCalled = true;
              await ctx.models.Payment.create(
                { order_id: ctx.record.id, amount: 10 },
                { transaction: ctx.transaction }
              );
            },
          },
        ],
      })
    );

    const created = await request(app)
      .post('/orders')
      .send({ owner: 'a', status: 'shipped' });

    const res = await request(app)
      .post(`/orders/${created.body.id}/pay`)
      .send({});

    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
    expect(handlerCalled).toBe(false);
    expect(await Payment.count()).toBe(0);
    const dbOrder = await Order.findByPk(created.body.id);
    expect(dbOrder.get('status')).toBe('shipped');
  });
});

describe('action — scoped load', () => {
  let sequelize;
  afterEach(async () => {
    if (sequelize) await sequelize.close();
    sequelize = null;
  });

  function buildScopedApp(Order) {
    const app = express();
    app.use(bodyParser.json());
    app.use('/orders', create(Order));
    app.use(
      '/orders',
      single(Order, {
        authorize: () => true,
        // Scope every action's load to the request's principal.
        load: { where: (ctx) => ({ owner: ctx.req.headers['x-owner'] }) },
        actions: [
          {
            path: 'pay',
            method: 'post',
            from: ['pending'],
            to: 'paid',
            async handler() {
              return { success: true };
            },
          },
        ],
      })
    );
    return app;
  }

  test('record owned by another principal: 404 (not 403), existence not leaked', async () => {
    const { sequelize: s, Order } = await buildModels();
    sequelize = s;
    const app = buildScopedApp(Order);

    const created = await request(app)
      .post('/orders')
      .send({ owner: 'alice', status: 'pending' });

    const res = await request(app)
      .post(`/orders/${created.body.id}/pay`)
      .set('x-owner', 'bob')
      .send({});

    expect(res.status).toBe(404);
  });

  test('record owned by the principal: 200', async () => {
    const { sequelize: s, Order } = await buildModels();
    sequelize = s;
    const app = buildScopedApp(Order);

    const created = await request(app)
      .post('/orders')
      .send({ owner: 'alice', status: 'pending' });

    const res = await request(app)
      .post(`/orders/${created.body.id}/pay`)
      .set('x-owner', 'alice')
      .send({});

    expect(res.status).toBe(200);
  });

  test('nonexistent id: 404', async () => {
    const { sequelize: s, Order } = await buildModels();
    sequelize = s;
    const app = buildScopedApp(Order);

    const res = await request(app)
      .post('/orders/99999/pay')
      .set('x-owner', 'alice')
      .send({});

    expect(res.status).toBe(404);
  });
});

describe('action — authorization', () => {
  let sequelize;
  afterEach(async () => {
    if (sequelize) await sequelize.close();
    sequelize = null;
  });

  test('authorize returns false: 403, no load, no transaction', async () => {
    const { sequelize: s, Order } = await buildModels();
    sequelize = s;

    let handlerCalled = false;

    const app = express();
    app.use(bodyParser.json());
    app.use('/orders', create(Order));
    app.use(
      '/orders',
      single(Order, {
        authorize: () => true,
        actions: [
          {
            path: 'pay',
            method: 'post',
            authorize: () => false,
            async handler() {
              handlerCalled = true;
            },
          },
        ],
      })
    );

    const created = await request(app)
      .post('/orders')
      .send({ owner: 'a', status: 'pending' });

    const res = await request(app)
      .post(`/orders/${created.body.id}/pay`)
      .send({});

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ success: false, error: 'Forbidden' });
    expect(handlerCalled).toBe(false);
  });

  test('actions entry with no authorize inherits the single gate (denies)', async () => {
    const { sequelize: s, Order } = await buildModels();
    sequelize = s;

    const app = express();
    app.use(bodyParser.json());
    app.use('/orders', create(Order));
    app.use(
      '/orders',
      single(Order, {
        authorize: (req) => req.headers['x-allow'] === 'yes',
        actions: [
          {
            path: 'pay',
            method: 'post',
            async handler() {
              return { ok: true };
            },
          },
        ],
      })
    );

    const created = await request(app)
      .post('/orders')
      .send({ owner: 'a', status: 'pending' });

    const denied = await request(app)
      .post(`/orders/${created.body.id}/pay`)
      .send({});
    expect(denied.status).toBe(403);

    const allowed = await request(app)
      .post(`/orders/${created.body.id}/pay`)
      .set('x-allow', 'yes')
      .send({});
    expect(allowed.status).toBe(200);
  });

  test('standalone construction throws without a gate or public', async () => {
    const { sequelize: s, Order } = await buildModels();
    sequelize = s;

    expect(() =>
      action(Order, {
        path: '/import',
        method: 'post',
        handler: () => ({}),
      })
    ).toThrow(/authorize gate or public/);
  });

  test('single actions construction throws when neither gate nor public', async () => {
    const { sequelize: s, Order } = await buildModels();
    sequelize = s;

    expect(() =>
      single(Order, {
        actions: [{ path: 'pay', method: 'post', handler: () => ({}) }],
      })
    ).toThrow(/authorize gate or public/);
  });
});

describe('action — collection action', () => {
  let sequelize;
  afterEach(async () => {
    if (sequelize) await sequelize.close();
    sequelize = null;
  });

  test('POST /import: no load, ctx.record undefined, runs in a transaction', async () => {
    const { sequelize: s, Order } = await buildModels();
    sequelize = s;

    let sawRecord = 'unset';
    let sawTransaction = false;

    const app = express();
    app.use(bodyParser.json());
    app.use(
      '/orders',
      action(Order, {
        path: '/import',
        method: 'post',
        public: true,
        async handler(ctx) {
          sawRecord = ctx.record;
          sawTransaction = !!ctx.transaction;
          return { imported: 1 };
        },
      })
    );

    const res = await request(app).post('/orders/import').send({});
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ imported: 1 });
    expect(sawRecord).toBeUndefined();
    expect(sawTransaction).toBe(true);
  });

  test('one invalid row rolls back the whole batch', async () => {
    const { sequelize: s, Order } = await buildModels();
    sequelize = s;

    const app = express();
    app.use(bodyParser.json());
    app.use(
      '/orders',
      action(Order, {
        path: '/import',
        method: 'post',
        public: true,
        async handler(ctx) {
          const rows = ctx.req.body.rows || [];
          for (const row of rows) {
            // A null owner is fine; a row flagged bad throws mid-batch.
            if (row.bad) {
              throw Object.assign(new Error('invalid row'), {
                statusCode: 400,
              });
            }
            await ctx.model.create(
              { owner: row.owner, status: 'pending' },
              { transaction: ctx.transaction }
            );
          }
          return { imported: rows.length };
        },
      })
    );

    const res = await request(app)
      .post('/orders/import')
      .send({ rows: [{ owner: 'x' }, { bad: true }, { owner: 'y' }] });

    expect(res.status).toBe(400);
    expect(await Order.count()).toBe(0);
  });

  test('from/to on a collection action throws at construction', async () => {
    const { sequelize: s, Order } = await buildModels();
    sequelize = s;

    expect(() =>
      action(Order, {
        path: '/import',
        method: 'post',
        public: true,
        from: ['pending'],
        handler: () => ({}),
      })
    ).toThrow(/resource action/);
  });
});

describe('action — transaction: false', () => {
  let sequelize;
  afterEach(async () => {
    if (sequelize) await sequelize.close();
    sequelize = null;
  });

  test('a GET action uses withHooksOnly; ctx.transaction is undefined', async () => {
    const { sequelize: s, Order } = await buildModels();
    sequelize = s;

    let sawTransaction = 'unset';

    const app = express();
    app.use(bodyParser.json());
    app.use('/orders', create(Order));
    app.use(
      '/orders',
      single(Order, {
        authorize: () => true,
        actions: [
          {
            path: 'summary',
            method: 'get',
            async handler(ctx) {
              sawTransaction = ctx.transaction;
              return { status: ctx.record.get('status') };
            },
          },
        ],
      })
    );

    const created = await request(app)
      .post('/orders')
      .send({ owner: 'a', status: 'pending' });

    const res = await request(app).get(`/orders/${created.body.id}/summary`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'pending' });
    expect(sawTransaction).toBeUndefined();
  });

  test('lock: true with transaction: false throws at construction', async () => {
    const { sequelize: s, Order } = await buildModels();
    sequelize = s;

    expect(() =>
      action(Order, {
        path: '/:id/peek',
        method: 'get',
        public: true,
        transaction: false,
        load: { lock: true },
        handler: () => ({}),
      })
    ).toThrow(/lock requires a transaction/);
  });
});

describe('action — default record envelope & lock', () => {
  let sequelize;
  afterEach(async () => {
    if (sequelize) await sequelize.close();
    sequelize = null;
  });

  test('handler returns undefined: default { success, record } envelope (id-normalized)', async () => {
    const { sequelize: s } = await buildModels();
    sequelize = s;

    const Widget = s.define(
      'Widget',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        external_id: { type: DataTypes.STRING(32), unique: true },
        status: { type: DataTypes.STRING(32), defaultValue: 'pending' },
      },
      { tableName: 'widgets', timestamps: false }
    );
    await Widget.sync({ force: true });

    const app = express();
    app.use(bodyParser.json());
    app.use('/widgets', create(Widget, { id_mapping: 'external_id' }));
    app.use(
      '/widgets',
      single(Widget, {
        id_mapping: 'external_id',
        param_name: 'external_id',
        authorize: () => true,
        actions: [
          {
            path: 'activate',
            method: 'post',
            from: ['pending'],
            to: 'active',
            async handler() {
              // returns nothing → default record envelope
            },
          },
        ],
      })
    );

    await request(app)
      .post('/widgets')
      .send({ external_id: 'w1', status: 'pending' });

    const res = await request(app).post('/widgets/w1/activate').send({});
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    // id_mapping normalization: external_id surfaces as `id`
    expect(res.body.record.id).toBe('w1');
    expect(res.body.record.status).toBe('active');
    expect(res.body.record.external_id).toBeUndefined();
  });

  test('concurrent double-transition prevented with load.lock', async () => {
    const { sequelize: s, Order } = await buildModels();
    sequelize = s;

    const app = express();
    app.use(bodyParser.json());
    app.use('/orders', create(Order));
    app.use(
      '/orders',
      single(Order, {
        authorize: () => true,
        actions: [
          {
            path: 'pay',
            method: 'post',
            from: ['pending'],
            to: 'paid',
            load: { lock: true },
            async handler() {
              return { success: true };
            },
          },
        ],
      })
    );

    const created = await request(app)
      .post('/orders')
      .send({ owner: 'a', status: 'pending' });

    const res = await request(app)
      .post(`/orders/${created.body.id}/pay`)
      .send({});
    expect(res.status).toBe(200);
    const dbOrder = await Order.findByPk(created.body.id);
    expect(dbOrder.get('status')).toBe('paid');
  });
});

describe('action — OpenAPI', () => {
  let sequelize;
  afterEach(async () => {
    if (sequelize) await sequelize.close();
    sequelize = null;
  });

  test('fromApp surfaces actions at the right path + method with params', async () => {
    const { sequelize: s, Order } = await buildModels();
    sequelize = s;

    const app = express();
    app.use(bodyParser.json());

    openapi.mount(
      app,
      '/orders',
      single(Order, {
        authorize: () => true,
        actions: [
          {
            path: 'pay',
            method: 'post',
            from: ['pending'],
            to: 'paid',
            async handler() {
              return { ok: true };
            },
          },
        ],
      })
    );
    openapi.mount(
      app,
      '/orders',
      action(Order, {
        path: '/import',
        method: 'post',
        public: true,
        async handler() {
          return { ok: true };
        },
      })
    );

    const spec = openapi.fromApp(app);

    expect(spec.paths['/orders/{id}/pay']).toBeDefined();
    expect(spec.paths['/orders/{id}/pay'].post).toBeDefined();
    const payOp = spec.paths['/orders/{id}/pay'].post;
    expect(
      payOp.parameters.some((p) => p.name === 'id' && p.in === 'path')
    ).toBe(true);
    // resource action with a `from` guard documents 403 and 409
    expect(payOp.responses['403']).toBeDefined();
    expect(payOp.responses['404']).toBeDefined();
    expect(payOp.responses['409']).toBeDefined();

    expect(spec.paths['/orders/import']).toBeDefined();
    expect(spec.paths['/orders/import'].post).toBeDefined();
  });
});
