/**
 * Documentation Examples Test: actions.md
 *
 * This test file validates that the code examples in documentation/actions.md
 * work as expected and produce the documented outputs. Each `describe` block
 * mirrors a code block in the document (referenced by its heading).
 */

const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const { single, action, create_apialize, openapi } = require('../../src');

async function buildOrderModels() {
  const sequelize = createTestDb();

  const Order = sequelize.define(
    'Order',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      tenant_id: { type: DataTypes.INTEGER, allowNull: false },
      status: { type: DataTypes.STRING(32), defaultValue: 'pending' },
      total: { type: DataTypes.INTEGER, defaultValue: 0 },
    },
    { tableName: 'doc_actions_orders', timestamps: false }
  );

  const Payment = sequelize.define(
    'Payment',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      order_id: { type: DataTypes.INTEGER, allowNull: false },
      amount: { type: DataTypes.INTEGER, allowNull: false },
    },
    { tableName: 'doc_actions_payments', timestamps: false }
  );

  const OrderEvent = sequelize.define(
    'OrderEvent',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      order_id: { type: DataTypes.INTEGER, allowNull: false },
      kind: { type: DataTypes.STRING(32), allowNull: false },
    },
    { tableName: 'doc_actions_order_events', timestamps: false }
  );

  await sequelize.sync({ force: true });
  return { sequelize, Order, Payment, OrderEvent };
}

describe('Documentation Examples: actions.md', () => {
  let sequelize;

  afterEach(async () => {
    if (sequelize) {
      await sequelize.close();
      sequelize = null;
    }
  });

  describe('Quick start', () => {
    // Injects the `req.user` the doc snippet's authorize/load functions read.
    function withUser(user) {
      return (req, _res, next) => {
        req.user = user;
        next();
      };
    }

    async function buildApp(user) {
      const {
        sequelize: s,
        Order,
        Payment,
        OrderEvent,
      } = await buildOrderModels();
      sequelize = s;

      const app = express();
      app.use(bodyParser.json());
      app.use(withUser(user));

      // As an entry on a single (inherits the single's authorize + load):
      app.use(
        '/orders',
        single(Order, {
          authorize: (req) => Boolean(req.user),
          load: { where: (ctx) => ({ tenant_id: ctx.req.user.tenantId }) },
          actions: [
            {
              path: 'pay', // → POST /orders/:id/pay
              method: 'post',
              from: ['pending'], // only a pending order may be paid
              to: 'paid', // status becomes 'paid' on success
              async handler(ctx) {
                await ctx.models.Payment.create(
                  { order_id: ctx.record.id, amount: ctx.record.get('total') },
                  { transaction: ctx.transaction }
                );
                return { success: true, paidOrder: ctx.record.id };
              },
              // a post hook on the same transaction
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

      // As a standalone collection verb (no record id):
      app.use(
        '/orders',
        action(Order, {
          path: '/import', // → POST /orders/import
          method: 'post',
          authorize: (req) => req.user?.isAdmin === true,
          async handler(ctx) {
            // ctx.record is undefined; the whole batch is one transaction.
            const rows = ctx.req.body.rows || [];
            for (const row of rows) {
              await ctx.model.create(row, { transaction: ctx.transaction });
            }
            return { imported: rows.length };
          },
        })
      );

      return { app, Order, Payment, OrderEvent };
    }

    test('POST /orders/:id/pay pays a pending order, persists payment + event, sets status paid', async () => {
      const { app, Order, Payment, OrderEvent } = await buildApp({
        tenantId: 7,
        isAdmin: false,
      });

      const order = await Order.create({
        tenant_id: 7,
        status: 'pending',
        total: 50,
      });

      const res = await request(app).post(`/orders/${order.id}/pay`).send({});
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ success: true, paidOrder: order.id });

      expect(await Payment.count()).toBe(1);
      const payment = await Payment.findOne();
      expect(payment.get('amount')).toBe(50);
      expect(await OrderEvent.count()).toBe(1);

      const reloaded = await Order.findByPk(order.id);
      expect(reloaded.get('status')).toBe('paid');
    });

    test('the inherited load scopes the action to the user tenant (404 cross-tenant)', async () => {
      const { app, Order } = await buildApp({ tenantId: 7, isAdmin: false });

      // Order belongs to a different tenant than the request principal.
      const order = await Order.create({
        tenant_id: 999,
        status: 'pending',
        total: 50,
      });

      const res = await request(app).post(`/orders/${order.id}/pay`).send({});
      expect(res.status).toBe(404);
    });

    test('POST /orders/import imports a batch in one transaction (admin only)', async () => {
      const { app, Order } = await buildApp({ tenantId: 7, isAdmin: true });

      const res = await request(app)
        .post('/orders/import')
        .send({
          rows: [
            { tenant_id: 7, status: 'pending', total: 1 },
            { tenant_id: 7, status: 'pending', total: 2 },
          ],
        });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ imported: 2 });
      expect(await Order.count()).toBe(2);
    });

    test('POST /orders/import is forbidden for a non-admin', async () => {
      const { app } = await buildApp({ tenantId: 7, isAdmin: false });

      const res = await request(app).post('/orders/import').send({ rows: [] });
      expect(res.status).toBe(403);
    });
  });

  describe('Scoped load', () => {
    // Mirrors the `action(Order, { path: '/:id/pay', load: { where, lock } })`
    // example under "Scoped load".
    test('locked, tenant-scoped pay action transitions a pending order', async () => {
      const { sequelize: s, Order } = await buildOrderModels();
      sequelize = s;

      const app = express();
      app.use(bodyParser.json());
      app.use((req, _res, next) => {
        req.user = { tenantId: 3 };
        next();
      });

      app.use(
        '/orders',
        action(Order, {
          path: '/:id/pay',
          authorize: (req) => Boolean(req.user),
          from: ['pending'],
          to: 'paid',
          load: {
            where: (ctx) => ({ tenant_id: ctx.req.user.tenantId }),
            lock: true, // SELECT … FOR UPDATE (transactional actions only)
          },
          async handler() {
            return { success: true };
          },
        })
      );

      const order = await Order.create({ tenant_id: 3, status: 'pending' });

      const ok = await request(app).post(`/orders/${order.id}/pay`).send({});
      expect(ok.status).toBe(200);
      expect((await Order.findByPk(order.id)).get('status')).toBe('paid');

      // A record from another tenant is not visible: 404, not 403.
      const other = await Order.create({ tenant_id: 99, status: 'pending' });
      const denied = await request(app)
        .post(`/orders/${other.id}/pay`)
        .send({});
      expect(denied.status).toBe(404);
    });
  });

  describe('Instance defaults', () => {
    // Mirrors the `create_apialize({ action: { status_field: 'state' } })`
    // example: the instance-level default supplies status_field for the action.
    test('the action block default supplies status_field for instance actions', async () => {
      const { sequelize: s } = await buildOrderModels();
      sequelize = s;

      // A model whose status column is `state` rather than `status`.
      const Ticket = s.define(
        'Ticket',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          state: { type: DataTypes.STRING(32), defaultValue: 'pending' },
        },
        { tableName: 'doc_actions_tickets', timestamps: false }
      );
      await Ticket.sync({ force: true });

      const myErrorLogger = () => {};
      const apialize = create_apialize({
        default: { error: myErrorLogger },
        action: { status_field: 'state' },
      });

      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/tickets',
        apialize.action(Ticket, {
          path: '/:id/close',
          authorize: () => true,
          from: ['pending'],
          to: 'closed',
          async handler() {
            return { success: true };
          },
        })
      );

      const ticket = await Ticket.create({ state: 'pending' });

      const res = await request(app)
        .post(`/tickets/${ticket.id}/close`)
        .send({});
      expect(res.status).toBe(200);
      // `to` wrote the instance-default status_field (`state`).
      expect((await Ticket.findByPk(ticket.id)).get('state')).toBe('closed');

      // The guard reads the same field: a closed ticket can't be closed again.
      const again = await request(app)
        .post(`/tickets/${ticket.id}/close`)
        .send({});
      expect(again.status).toBe(409);
    });
  });

  describe('OpenAPI', () => {
    // Mirrors the `openapi.fromApp(app)` example.
    test('fromApp surfaces the pay and import actions at their paths', async () => {
      const { sequelize: s, Order } = await buildOrderModels();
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
                return { success: true };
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
            return { imported: 0 };
          },
        })
      );

      const spec = openapi.fromApp(app);
      expect(spec.paths['/orders/{id}/pay'].post).toBeDefined(); // the pay action
      expect(spec.paths['/orders/import'].post).toBeDefined(); // the import action
    });
  });
});
