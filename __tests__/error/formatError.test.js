const express = require('express');
const request = require('supertest');
const { DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const {
  list,
  single,
  create,
  update,
  patch,
  destroy,
  action,
  createApialize,
} = require('../../src');

async function buildApp() {
  const sequelize = createTestDb();
  const Owner = sequelize.define(
    'Owner',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      external_id: { type: DataTypes.STRING(50), unique: true },
    },
    { tableName: 'owners', timestamps: false },
  );
  const Item = sequelize.define(
    'Item',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      name: { type: DataTypes.STRING(100), allowNull: false },
      qty: { type: DataTypes.INTEGER },
      status: { type: DataTypes.STRING(20), defaultValue: 'pending' },
      owner_id: { type: DataTypes.INTEGER },
    },
    { tableName: 'items', timestamps: false },
  );
  Item.belongsTo(Owner, { as: 'owner', foreignKey: 'owner_id' });
  await sequelize.sync({ force: true });

  const app = express();
  app.use(express.json());
  return { sequelize, Item, Owner, app };
}

// A pre-hook that always throws, so the operation reaches its catch-all.
function boom() {
  throw new Error('database exploded');
}

describe('formatError option', () => {
  let ctx;
  const silentLogger = jest.fn();
  const originalEnv = process.env.NODE_ENV;

  beforeEach(async () => {
    ctx = await buildApp();
    silentLogger.mockReset();
  });

  afterEach(async () => {
    process.env.NODE_ENV = originalEnv;
    await ctx.sequelize.close();
  });

  describe('unexpected errors', () => {
    test('without formatError the message stays masked outside development', async () => {
      ctx.app.use('/items', list(ctx.Item, { pre: boom, error: silentLogger }));

      const res = await request(ctx.app).get('/items').expect(500);
      expect(res.body).toEqual({
        success: false,
        error: 'Internal Server Error',
        operation: 'list',
      });
    });

    test('without formatError the real message is shown in development', async () => {
      process.env.NODE_ENV = 'development';
      ctx.app.use('/items', list(ctx.Item, { pre: boom, error: silentLogger }));

      const res = await request(ctx.app).get('/items').expect(500);
      expect(res.body.error).toBe('database exploded');
    });

    test('a returned string is sent in production, unmasked', async () => {
      const formatError = jest.fn(error => `Failed: ${error.message}`);
      ctx.app.use('/items', list(ctx.Item, { pre: boom, error: silentLogger, formatError }));

      const res = await request(ctx.app).get('/items').expect(500);
      expect(res.body).toEqual({
        success: false,
        error: 'Failed: database exploded',
        operation: 'list',
      });

      const [error, req, context] = formatError.mock.calls[0];
      expect(error).toMatchObject({
        status: 500,
        code: 'INTERNAL',
        message: 'database exploded',
        operation: 'list',
      });
      expect(error.cause).toBeInstanceOf(Error);
      expect(req.method).toBe('GET');
      expect(context).toBeUndefined();
    });

    test('a returned object replaces the whole body; the status is kept', async () => {
      ctx.app.use(
        '/items',
        list(ctx.Item, {
          pre: boom,
          error: silentLogger,
          formatError: error => ({ ok: false, code: error.code }),
        }),
      );

      const res = await request(ctx.app).get('/items').expect(500);
      expect(res.body).toEqual({ ok: false, code: 'INTERNAL' });
    });

    test('returning undefined keeps the masked default', async () => {
      ctx.app.use(
        '/items',
        list(ctx.Item, { pre: boom, error: silentLogger, formatError: () => undefined }),
      );

      const res = await request(ctx.app).get('/items').expect(500);
      expect(res.body.error).toBe('Internal Server Error');
    });

    test('a throwing formatError falls back to the default and is logged', async () => {
      const hookError = new Error('formatter broke');
      ctx.app.use(
        '/items',
        list(ctx.Item, {
          pre: boom,
          error: silentLogger,
          formatError: () => {
            throw hookError;
          },
        }),
      );

      const res = await request(ctx.app).get('/items').expect(500);
      expect(res.body.error).toBe('Internal Server Error');
      const hookLog = silentLogger.mock.calls.find(call => call[1].source === 'formatError');
      expect(hookLog[0]).toBe(hookError);
    });

    test('an async formatError is awaited', async () => {
      ctx.app.use(
        '/items',
        list(ctx.Item, {
          pre: boom,
          error: silentLogger,
          formatError: async () => 'Async message',
        }),
      );

      const res = await request(ctx.app).get('/items').expect(500);
      expect(res.body.error).toBe('Async message');
    });
  });

  describe('errors apialize sends itself', () => {
    test('NOT_FOUND on single, with the operation context', async () => {
      const formatError = jest.fn(() => 'No such item.');
      ctx.app.use('/items', single(ctx.Item, { formatError }));

      const res = await request(ctx.app).get('/items/999').expect(404);
      expect(res.body).toEqual({ success: false, error: 'No such item.' });

      const [error, , context] = formatError.mock.calls[0];
      expect(error).toMatchObject({ status: 404, code: 'NOT_FOUND', message: 'Not Found' });
      expect(context.model).toBeDefined();
    });

    test('NOT_FOUND on update, patch and destroy', async () => {
      const formatError = error => `${error.operation}: ${error.code}`;
      ctx.app.use('/u', update(ctx.Item, { formatError }));
      ctx.app.use('/p', patch(ctx.Item, { formatError }));
      ctx.app.use('/d', destroy(ctx.Item, { formatError }));

      expect((await request(ctx.app).put('/u/9').send({ name: 'x' })).body.error).toBe(
        'update: NOT_FOUND',
      );
      expect((await request(ctx.app).patch('/p/9').send({ name: 'x' })).body.error).toBe(
        'patch: NOT_FOUND',
      );
      expect((await request(ctx.app).delete('/d/9')).body.error).toBe('destroy: NOT_FOUND');
    });

    test('FORBIDDEN, with the operation context', async () => {
      const formatError = jest.fn(() => 'You cannot see items.');
      ctx.app.use('/items', list(ctx.Item, { authorize: () => false, formatError }));

      const res = await request(ctx.app).get('/items').expect(403);
      expect(res.body).toEqual({ success: false, error: 'You cannot see items.' });
      expect(formatError.mock.calls[0][0].code).toBe('FORBIDDEN');
      expect(formatError.mock.calls[0][2].operationType).toBe('list');
    });

    test('FIELD_NOT_ALLOWED names the field', async () => {
      const formatError = jest.fn(error => `You may not set ${error.field}.`);
      ctx.app.use('/items', create(ctx.Item, { allowedFields: ['name'], formatError }));

      const res = await request(ctx.app).post('/items').send({ name: 'a', qty: 1 }).expect(400);
      expect(res.body.error).toBe('You may not set qty.');
      expect(formatError.mock.calls[0][0].code).toBe('FIELD_NOT_ALLOWED');
    });

    test('RELATION_NOT_FOUND sees the relationNotFound message, field and value', async () => {
      const formatError = jest.fn(() => undefined);
      ctx.app.use(
        '/items',
        create(ctx.Item, {
          relationIdMapping: [{ model: ctx.Owner, idField: 'external_id' }],
          relationNotFound: { owner_id: 'Unknown owner.' },
          formatError,
        }),
      );

      const res = await request(ctx.app)
        .post('/items')
        .send({ name: 'a', owner_id: 'nobody' })
        .expect(400);
      expect(res.body.error).toBe('Unknown owner.');
      expect(formatError.mock.calls[0][0]).toMatchObject({
        code: 'RELATION_NOT_FOUND',
        message: 'Unknown owner.',
        field: 'owner_id',
        value: 'nobody',
      });
    });

    test('VALIDATION_FAILED names the field and keeps details in the default body', async () => {
      const formatError = jest.fn(error => `${error.field} is invalid`);
      ctx.app.use('/items', create(ctx.Item, { formatError }));

      const res = await request(ctx.app)
        .post('/items')
        .send({ name: 'a', qty: 'many' })
        .expect(400);
      expect(res.body.error).toBe('qty is invalid');
      expect(formatError.mock.calls[0][0].code).toBe('VALIDATION_FAILED');
    });

    test('EMPTY_BODY and BULK_NOT_ALLOWED', async () => {
      const formatError = error => error.code;
      ctx.app.use('/items', create(ctx.Item, { formatError }));

      expect((await request(ctx.app).post('/items').send({})).body.error).toBe('EMPTY_BODY');
      expect(
        (
          await request(ctx.app)
            .post('/items')
            .send([{ name: 'a' }])
        ).body.error,
      ).toBe('BULK_NOT_ALLOWED');
    });

    test('INVALID_QUERY carries the specific reason', async () => {
      const formatError = jest.fn(error => error.reason);
      ctx.app.use(
        '/items',
        list(ctx.Item, { allowFilteringOn: ['name'], error: silentLogger, formatError }),
      );

      const res = await request(ctx.app).get('/items?qty=1').expect(400);
      expect(formatError.mock.calls[0][0]).toMatchObject({
        status: 400,
        code: 'INVALID_QUERY',
        message: res.body.error,
      });
      expect(res.body.error).toMatch(/qty/);
    });

    test('INVALID_STATE and NOT_FOUND on an action', async () => {
      const item = await ctx.Item.create({ name: 'a', status: 'approved' });
      ctx.app.use(
        '/items',
        action(ctx.Item, {
          path: '/:id/approve',
          public: true,
          from: ['pending'],
          to: 'approved',
          handler: () => ({ ok: true }),
          formatError: error => `${error.code}:${error.value ?? ''}`,
        }),
      );

      const conflict = await request(ctx.app).post(`/items/${item.id}/approve`).expect(409);
      expect(conflict.body.error).toBe('INVALID_STATE:approved');

      const missing = await request(ctx.app).post('/items/999/approve').expect(404);
      expect(missing.body.error).toBe('NOT_FOUND:');
    });

    test('member routes inherit the single formatError', async () => {
      ctx.app.use(
        '/items',
        single(ctx.Item, {
          formatError: error => `member ${error.code}`,
          memberRoutes: [{ path: '/summary', handler: () => ({ ok: true }) }],
        }),
      );

      const res = await request(ctx.app).get('/items/999/summary').expect(404);
      expect(res.body.error).toBe('member NOT_FOUND');
    });
  });

  describe('validation failures are not written', () => {
    test('create does not insert the record', async () => {
      ctx.app.use('/items', create(ctx.Item));

      await request(ctx.app).post('/items').send({ name: 'a', qty: 'many' }).expect(400);
      expect(await ctx.Item.count()).toBe(0);
    });

    test('patch does not update the record', async () => {
      const item = await ctx.Item.create({ name: 'a', qty: 1 });
      ctx.app.use('/items', patch(ctx.Item));

      await request(ctx.app).patch(`/items/${item.id}`).send({ qty: 'many' }).expect(400);
      await item.reload();
      expect(item.qty).toBe(1);
    });
  });

  describe('returning an Error hands it to Express', () => {
    // An application error handler, mounted after the apialize routes.
    function mountAppErrorHandler(app, seen, order) {
      app.use((err, req, res, _next) => {
        seen.push(err);
        if (order) order.push('middleware');
        res.status(err.status || 500).json({ handled: err.message });
      });
    }

    test('the exact Error reaches the app error middleware, after the error logger', async () => {
      const seen = [];
      const order = [];
      const returned = new Error('No such item');
      returned.status = 404;
      const logger = jest.fn(() => order.push('logger'));

      ctx.app.use('/items', single(ctx.Item, { error: logger, formatError: () => returned }));
      mountAppErrorHandler(ctx.app, seen, order);

      const res = await request(ctx.app).get('/items/999').expect(404);
      expect(res.body).toEqual({ handled: 'No such item' });
      expect(seen).toEqual([returned]);
      expect(seen[0]).toBe(returned);
      expect(logger).toHaveBeenCalledWith(
        returned,
        expect.objectContaining({ operation: 'single', source: 'formatError' }),
      );
      expect(order).toEqual(['logger', 'middleware']);
    });

    test("without app error middleware, Express's default handler responds", async () => {
      const returned = new Error('teapot');
      returned.status = 418;
      ctx.app.use('/items', single(ctx.Item, { error: silentLogger, formatError: () => returned }));

      await request(ctx.app).get('/items/999').expect(418);
    });

    test('the transaction is rolled back and post hooks do not run', async () => {
      const seen = [];
      const post = jest.fn();
      ctx.app.use(
        '/items',
        create(ctx.Item, {
          allowedFields: ['name'],
          pre: async context => {
            await ctx.Owner.create(
              { external_id: 'from-pre' },
              { transaction: context.transaction },
            );
          },
          post,
          error: silentLogger,
          formatError: () => Object.assign(new Error('Field rejected'), { status: 422 }),
        }),
      );
      mountAppErrorHandler(ctx.app, seen);

      await request(ctx.app).post('/items').send({ name: 'a', qty: 1 }).expect(422);
      expect(seen).toHaveLength(1);
      expect(post).not.toHaveBeenCalled();
      expect(await ctx.Owner.count()).toBe(0);
      expect(await ctx.Item.count()).toBe(0);
    });

    test('an Error for an unexpected error is handed off too', async () => {
      const seen = [];
      const returned = new Error('Service unavailable');
      returned.status = 503;
      ctx.app.use(
        '/items',
        list(ctx.Item, { pre: boom, error: silentLogger, formatError: () => returned }),
      );
      mountAppErrorHandler(ctx.app, seen);

      const res = await request(ctx.app).get('/items').expect(503);
      expect(res.body).toEqual({ handled: 'Service unavailable' });
      expect(seen[0]).toBe(returned);
    });

    test('an Error for a forbidden request is handed off', async () => {
      const seen = [];
      const returned = Object.assign(new Error('Sign in first'), { status: 401 });
      ctx.app.use(
        '/items',
        list(ctx.Item, {
          authorize: () => false,
          error: silentLogger,
          formatError: () => returned,
        }),
      );
      mountAppErrorHandler(ctx.app, seen);

      await request(ctx.app).get('/items').expect(401);
      expect(seen[0]).toBe(returned);
    });

    test('member routes hand off once, past their own error middleware', async () => {
      const seen = [];
      const returned = Object.assign(new Error('Missing'), { status: 404 });
      const formatError = jest.fn(() => returned);
      const logger = jest.fn();
      ctx.app.use(
        '/items',
        single(ctx.Item, {
          error: logger,
          formatError,
          memberRoutes: [{ path: '/summary', handler: () => ({ ok: true }) }],
        }),
      );
      mountAppErrorHandler(ctx.app, seen);

      await request(ctx.app).get('/items/999/summary').expect(404);
      expect(seen).toEqual([returned]);
      expect(formatError).toHaveBeenCalledTimes(1);
      expect(logger).toHaveBeenCalledTimes(1);
    });

    test('related routes hand off once, past their own error middleware', async () => {
      const seen = [];
      const owner = await ctx.Owner.create({ external_id: 'o1' });
      const returned = Object.assign(new Error('Missing'), { status: 404 });
      const formatError = jest.fn(() => returned);
      ctx.app.use(
        '/owners',
        single(ctx.Owner, {
          error: silentLogger,
          formatError,
          related: [{ model: ctx.Item, foreignKey: 'owner_id', operations: ['get'] }],
        }),
      );
      mountAppErrorHandler(ctx.app, seen);

      await request(ctx.app).get(`/owners/${owner.id}/items/999`).expect(404);
      expect(seen).toEqual([returned]);
      expect(formatError).toHaveBeenCalledTimes(1);
    });
  });

  describe('an error response ends the operation', () => {
    test('pre-hook writes are rolled back and post hooks skipped after a 400', async () => {
      const post = jest.fn();
      ctx.app.use(
        '/items',
        create(ctx.Item, {
          allowedFields: ['name'],
          pre: async context => {
            await ctx.Owner.create(
              { external_id: 'from-pre' },
              { transaction: context.transaction },
            );
          },
          post,
        }),
      );

      await request(ctx.app).post('/items').send({ name: 'a', qty: 1 }).expect(400);
      expect(post).not.toHaveBeenCalled();
      expect(await ctx.Owner.count()).toBe(0);
    });

    test('formatError can still query through the transaction', async () => {
      ctx.app.use(
        '/items',
        create(ctx.Item, {
          allowedFields: ['name'],
          pre: async context => {
            await ctx.Owner.create(
              { external_id: 'from-pre' },
              { transaction: context.transaction },
            );
          },
          formatError: async (error, req, context) => {
            const owners = await ctx.Owner.count({ transaction: context.transaction });
            return `${error.code} with ${owners} pending owner(s)`;
          },
        }),
      );

      const res = await request(ctx.app).post('/items').send({ name: 'a', qty: 1 }).expect(400);
      expect(res.body.error).toBe('FIELD_NOT_ALLOWED with 1 pending owner(s)');
      expect(await ctx.Owner.count()).toBe(0);
    });
  });

  describe('configuration', () => {
    test('createApialize accepts a top-level formatError for every operation', async () => {
      const api = createApialize({ formatError: error => `app: ${error.code}` });
      ctx.app.use('/items', api.single(ctx.Item));
      ctx.app.use('/items', api.create(ctx.Item));

      expect((await request(ctx.app).get('/items/9')).body.error).toBe('app: NOT_FOUND');
      expect((await request(ctx.app).post('/items').send({})).body.error).toBe('app: EMPTY_BODY');
    });

    test('an operation formatError overrides the createApialize one', async () => {
      const api = createApialize({ formatError: () => 'app' });
      ctx.app.use('/items', api.single(ctx.Item, { formatError: () => 'route' }));

      expect((await request(ctx.app).get('/items/9')).body.error).toBe('route');
    });

    test('rejects a formatError that is not a function', () => {
      expect(() => list(ctx.Item, { formatError: 'nope' })).toThrow(
        /formatError must be a function/,
      );
      expect(() =>
        action(ctx.Item, { path: '/x', public: true, handler: () => 1, formatError: 1 }),
      ).toThrow(/formatError must be a function/);
      expect(() => createApialize({ formatError: 'nope' })).toThrow(
        /formatError must be a function/,
      );
    });
  });
});
