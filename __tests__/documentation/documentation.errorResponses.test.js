/**
 * Documentation Examples Test: errorResponses.md (Error Handling)
 *
 * Validates the examples and every behavioral statement in
 * documentation/errorResponses.md: the error process for detected and thrown
 * errors, the `error` logger, the default responses, `formatError` return
 * values (including handing an `Error` to Express), its arguments, every error
 * code, the examples, where the options can be set, and how they relate to
 * other options.
 */

const express = require('express');
const request = require('supertest');
const { DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { createApialize, list, search, single, create, action } = require('../../src');

describe('Documentation Examples: errorResponses.md (Error Handling)', () => {
  let sequelize;
  let Owner;
  let Item;
  const originalEnv = process.env.NODE_ENV;

  // A hook that always throws, so the operation reaches its thrown-error path.
  function boom() {
    throw new Error('boom');
  }

  // A logger that records calls without writing to stderr.
  function recordingLogger() {
    const calls = [];
    const logger = jest.fn((err, info) => {
      calls.push({ err, info });
    });
    logger.calls = calls;
    return logger;
  }

  function newApp() {
    const app = express();
    app.use(express.json());
    return app;
  }

  // The application's own error middleware, mounted after the apialize routes.
  function mountAppErrorMiddleware(app, seen) {
    app.use((err, req, res, _next) => {
      if (seen) seen.push(err);
      res.status(err.status || 500).json({ message: err.message });
    });
  }

  beforeEach(async () => {
    sequelize = createTestDb();

    Owner = sequelize.define(
      'Owner',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        external_id: { type: DataTypes.STRING(50), unique: true, allowNull: false },
        name: { type: DataTypes.STRING(100) },
      },
      { tableName: 'doc_err_owners', timestamps: false, apialize: { apializeId: 'external_id' } },
    );

    Item = sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING(100), allowNull: false },
        qty: { type: DataTypes.INTEGER },
        status: { type: DataTypes.STRING(20), defaultValue: 'pending' },
        owner_id: { type: DataTypes.INTEGER },
      },
      { tableName: 'doc_err_items', timestamps: false },
    );

    Item.belongsTo(Owner, { as: 'owner', foreignKey: 'owner_id' });
    Owner.hasMany(Item, { as: 'items', foreignKey: 'owner_id' });

    await sequelize.sync({ force: true });
  });

  afterEach(async () => {
    process.env.NODE_ENV = originalEnv;
    await sequelize.close();
  });

  describe('Overview', () => {
    test('without either option, a thrown error gets the default response', async () => {
      const app = newApp();
      app.use('/items', list(Item, { pre: boom }));

      const res = await request(app).get('/items').expect(500);
      expect(res.body).toEqual({
        success: false,
        error: 'Internal Server Error',
        operation: 'list',
      });
    });
  });

  describe('Quick Reference', () => {
    function quickReference(myLogger) {
      return createApialize({
        error: (err, info) => myLogger.error({ err, operation: info.operation }, err.message),
        // eslint-disable-next-line no-unused-vars -- signature shown as documented
        formatError: (error, req, context) => {
          if (error.code === 'NOT_FOUND') return 'That record does not exist.';
          if (error.code === 'INTERNAL') return 'Something went wrong. Please try again.';
          return undefined;
        },
      });
    }

    test('NOT_FOUND and INTERNAL get the custom messages; others keep the default', async () => {
      const myLogger = { error: jest.fn() };
      const apialize = quickReference(myLogger);
      const app = newApp();
      app.use('/items', apialize.single(Item));
      app.use('/broken', apialize.list(Item, { pre: boom }));
      app.use('/strict', apialize.create(Item, { allowedFields: ['name'] }));

      const missing = await request(app).get('/items/999').expect(404);
      expect(missing.body).toEqual({ success: false, error: 'That record does not exist.' });

      const broken = await request(app).get('/broken').expect(500);
      expect(broken.body.error).toBe('Something went wrong. Please try again.');

      const strict = await request(app).post('/strict').send({ name: 'a', qty: 1 }).expect(400);
      expect(strict.body).toEqual({ success: false, error: "Field 'qty' is not allowed" });
    });

    test('the error logger receives the thrown error and its operation', async () => {
      const myLogger = { error: jest.fn() };
      const app = newApp();
      app.use('/broken', quickReference(myLogger).list(Item, { pre: boom }));

      await request(app).get('/broken').expect(500);
      expect(myLogger.error).toHaveBeenCalledTimes(1);
      const [fields, message] = myLogger.error.mock.calls[0];
      expect(fields.operation).toBe('list');
      expect(fields.err.message).toBe('boom');
      expect(message).toBe('boom');
    });
  });

  describe('The Error Process: errors apialize detects', () => {
    test('1. the error is classified with a code, status and message', async () => {
      const formatError = jest.fn(() => undefined);
      const app = newApp();
      app.use('/items', single(Item, { formatError }));

      await request(app).get('/items/999').expect(404);
      expect(formatError.mock.calls[0][0]).toMatchObject({
        code: 'NOT_FOUND',
        status: 404,
        message: 'Not Found',
      });
    });

    test('2. formatError runs while the transaction is open', async () => {
      const app = newApp();
      app.use(
        '/items',
        create(Item, {
          allowedFields: ['name'],
          pre: async context => {
            await Owner.create({ external_id: 'from-pre' }, { transaction: context.transaction });
          },
          formatError: async (error, req, context) => {
            const owners = await Owner.count({ transaction: context.transaction });
            return `owners visible: ${owners}`;
          },
        }),
      );

      const res = await request(app).post('/items').send({ name: 'a', qty: 1 }).expect(400);
      expect(res.body.error).toBe('owners visible: 1');
    });

    test('3. the operation ends: rollback, no post hook, commit or serializer', async () => {
      const post = jest.fn();
      const serialize = jest.fn(() => ({ serialized: true }));
      const app = newApp();
      app.use(
        '/items',
        create(Item, {
          allowedFields: ['name'],
          pre: async context => {
            await Owner.create({ external_id: 'from-pre' }, { transaction: context.transaction });
          },
          post,
          serialize,
        }),
      );

      const res = await request(app).post('/items').send({ name: 'a', qty: 1 }).expect(400);
      expect(res.body.error).toBe("Field 'qty' is not allowed");
      expect(post).not.toHaveBeenCalled();
      expect(serialize).not.toHaveBeenCalled();
      expect(await Owner.count()).toBe(0);
      expect(await Item.count()).toBe(0);
    });

    test('4. a string, object or nothing is sent by apialize', async () => {
      const app = newApp();
      app.use('/s', single(Item, { formatError: () => 'gone' }));
      app.use('/o', single(Item, { formatError: () => ({ gone: true }) }));
      app.use('/n', single(Item, { formatError: () => undefined }));

      expect((await request(app).get('/s/1').expect(404)).body).toEqual({
        success: false,
        error: 'gone',
      });
      expect((await request(app).get('/o/1').expect(404)).body).toEqual({ gone: true });
      expect((await request(app).get('/n/1').expect(404)).body).toEqual({
        success: false,
        error: 'Not Found',
      });
    });

    test('4. an Error is logged, then handed to Express', async () => {
      const order = [];
      const returned = Object.assign(new Error('gone'), { status: 410 });
      const logger = jest.fn(() => order.push('logger'));
      const app = newApp();
      app.use('/items', single(Item, { error: logger, formatError: () => returned }));
      app.use((err, req, res, _next) => {
        order.push('middleware');
        res.status(err.status).json({ message: err.message });
      });

      await request(app).get('/items/1').expect(410);
      expect(logger).toHaveBeenCalledWith(
        returned,
        expect.objectContaining({ operation: 'single' }),
      );
      expect(order).toEqual(['logger', 'middleware']);
    });

    test('detected errors are not logged unless formatError returns an Error', async () => {
      const logger = jest.fn();
      const app = newApp();
      app.use('/a', single(Item, { error: logger }));
      app.use('/b', single(Item, { error: logger, formatError: () => 'gone' }));
      app.use('/c', list(Item, { error: logger, authorize: () => false }));

      await request(app).get('/a/1').expect(404);
      await request(app).get('/b/1').expect(404);
      await request(app).get('/c').expect(403);
      expect(logger).not.toHaveBeenCalled();
    });
  });

  describe('The Error Process: errors that are thrown', () => {
    test('1. an error before the commit rolls the transaction back', async () => {
      const app = newApp();
      app.use(
        '/items',
        create(Item, {
          error: jest.fn(),
          pre: async context => {
            await Owner.create({ external_id: 'from-pre' }, { transaction: context.transaction });
          },
          post: () => {
            throw new Error('post hook failed');
          },
        }),
      );

      await request(app).post('/items').send({ name: 'a' }).expect(500);
      expect(await Owner.count()).toBe(0);
      expect(await Item.count()).toBe(0);
    });

    test('1. an error in serialize is reported, but the write stands', async () => {
      const app = newApp();
      app.use(
        '/items',
        create(Item, {
          error: jest.fn(),
          serialize: () => {
            throw new Error('serializer failed');
          },
        }),
      );

      await request(app).post('/items').send({ name: 'a' }).expect(500);
      expect(await Item.count()).toBe(1);
    });

    test('2. the thrown error is passed to the error logger', async () => {
      const logger = recordingLogger();
      const app = newApp();
      app.use('/items', list(Item, { pre: boom, error: logger }));

      await request(app).get('/items').expect(500);
      expect(logger.calls).toHaveLength(1);
      expect(logger.calls[0].err.message).toBe('boom');
      expect(logger.calls[0].info.operation).toBe('list');
    });

    test('3. a ValidationError or statusCode 400 becomes a 400; anything else a 500', async () => {
      const validationError = Object.assign(new Error('bad input'), { name: 'ValidationError' });
      const statusError = Object.assign(new Error('bad input'), { statusCode: 400 });
      const app = newApp();
      const quiet = { error: jest.fn() };
      app.use(
        '/v',
        list(Item, {
          ...quiet,
          pre: () => {
            throw validationError;
          },
        }),
      );
      app.use(
        '/s',
        list(Item, {
          ...quiet,
          pre: () => {
            throw statusError;
          },
        }),
      );
      app.use('/i', list(Item, { ...quiet, pre: boom }));

      expect((await request(app).get('/v').expect(400)).body.error).toBe('Bad request');
      expect((await request(app).get('/s').expect(400)).body.error).toBe('Bad request');
      expect((await request(app).get('/i').expect(500)).body.error).toBe('Internal Server Error');
    });

    test('4. formatError gets the thrown error as cause, and no context', async () => {
      const thrown = new Error('boom');
      const formatError = jest.fn(() => undefined);
      const app = newApp();
      app.use(
        '/items',
        list(Item, {
          error: jest.fn(),
          pre: () => {
            throw thrown;
          },
          formatError,
        }),
      );

      await request(app).get('/items').expect(500);
      const [error, req, context] = formatError.mock.calls[0];
      expect(error.cause).toBe(thrown);
      expect(req.method).toBe('GET');
      expect(context).toBeUndefined();
    });

    test('5. a returned Error is logged as well, then handed to Express', async () => {
      const logger = recordingLogger();
      const returned = Object.assign(new Error('unavailable'), { status: 503 });
      const seen = [];
      const app = newApp();
      app.use('/items', list(Item, { pre: boom, error: logger, formatError: () => returned }));
      mountAppErrorMiddleware(app, seen);

      await request(app).get('/items').expect(503);
      expect(logger.calls.map(call => call.err.message)).toEqual(['boom', 'unavailable']);
      expect(logger.calls[1].info.source).toBe('formatError');
      expect(seen).toEqual([returned]);
    });
  });

  describe('Logging Errors (error)', () => {
    test('error receives (error, info) with operation, source, req and res', async () => {
      const logger = recordingLogger();
      const app = newApp();
      app.use('/items', list(Item, { pre: boom, error: logger }));

      await request(app).get('/items').expect(500);
      const { info } = logger.calls[0];
      expect(info.operation).toBe('list');
      expect(info.req.method).toBe('GET');
      expect(typeof info.res.status).toBe('function');
    });

    test("source is 'HEAD' for a failing HEAD request", async () => {
      const logger = recordingLogger();
      const app = newApp();
      app.use(
        '/items',
        single(Item, {
          error: logger,
          pre: () => {
            throw new Error('boom');
          },
        }),
      );

      await request(app).head('/items/1').expect(500);
      expect(logger.calls[0].info.source).toBe('HEAD');
    });

    test("source is 'formatError' for an Error from formatError", async () => {
      const logger = recordingLogger();
      const app = newApp();
      app.use('/items', single(Item, { error: logger, formatError: () => new Error('x') }));
      mountAppErrorMiddleware(app);

      await request(app).get('/items/1').expect(500);
      expect(logger.calls[0].info.source).toBe('formatError');
    });

    test('top-level error shortcut is called as (error, info)', async () => {
      const calls = [];
      const apialize = createApialize({
        error: (err, info) => {
          calls.push({ message: err.message, operation: info.operation });
        },
      });

      const app = newApp();
      app.use('/items', apialize.list(Item, { pre: boom }));

      const res = await request(app).get('/items');
      expect(res.status).toBe(500);
      expect(calls).toEqual([{ message: 'boom', operation: 'list' }]);
    });

    test('default block error with a per-operation override', async () => {
      // const apialize = createApialize({
      //   default: { error: defaultLogger },
      //   create: { error: alertOnCreateFailure },
      // });
      const defaultLogger = jest.fn();
      const alertOnCreateFailure = jest.fn();
      const apialize = createApialize({
        default: { error: defaultLogger },
        create: { error: alertOnCreateFailure },
      });

      const app = newApp();
      app.use('/items', apialize.create(Item, { pre: boom }));
      app.use('/items', apialize.list(Item, { pre: boom }));

      // create failures go to the create-specific handler
      await request(app).post('/items').send({ name: 'X' });
      expect(alertOnCreateFailure).toHaveBeenCalledTimes(1);
      expect(defaultLogger).not.toHaveBeenCalled();

      // list falls back to the default-block handler
      await request(app).get('/items');
      expect(defaultLogger).toHaveBeenCalledTimes(1);
      expect(alertOnCreateFailure).toHaveBeenCalledTimes(1);
    });

    test('call-site error overrides the instance logger', async () => {
      const instanceLogger = jest.fn();
      const listLogger = jest.fn();
      const apialize = createApialize({ error: instanceLogger });

      const app = newApp();
      // app.use('/users', apialize.list(User, { error: listLogger }));
      app.use('/items', apialize.list(Item, { pre: boom, error: listLogger }));

      await request(app).get('/items');
      expect(listLogger).toHaveBeenCalledTimes(1);
      expect(instanceLogger).not.toHaveBeenCalled();
    });

    test('different instances use independent logging setups', async () => {
      const loggerA = jest.fn();
      const loggerB = jest.fn();
      const apiA = createApialize({ error: loggerA });
      const apiB = createApialize({ error: loggerB });

      const app = newApp();
      app.use('/a', apiA.list(Item, { pre: boom }));
      app.use('/b', apiB.list(Item, { pre: boom }));

      await request(app).get('/a');
      await request(app).get('/b');

      expect(loggerA).toHaveBeenCalledTimes(1);
      expect(loggerB).toHaveBeenCalledTimes(1);
    });

    test('the built-in pino fallback handles errors when none is configured', async () => {
      const apialize = createApialize({ default: { idMapping: 'id' } });

      const app = newApp();
      app.use('/items', apialize.list(Item, { pre: boom }));

      const res = await request(app).get('/items');
      expect(res.status).toBe(500);
      expect(res.body.success).toBe(false);
    });
  });

  describe('Default Responses', () => {
    test('detected errors are sent with their message in every environment', async () => {
      process.env.NODE_ENV = 'production';
      const app = newApp();
      app.use('/items', create(Item, { allowedFields: ['name'] }));

      const res = await request(app).post('/items').send({ name: 'a', qty: 1 }).expect(400);
      expect(res.body).toEqual({ success: false, error: "Field 'qty' is not allowed" });
    });

    test('validation failures include details', async () => {
      const app = newApp();
      app.use('/items', create(Item));

      const res = await request(app).post('/items').send({ qty: 1 }).expect(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error).toBe('Validation failed');
      expect(res.body.details).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'name' })]),
      );
    });

    test('thrown errors are masked outside development', async () => {
      process.env.NODE_ENV = 'production';
      const quiet = { error: jest.fn() };
      const app = newApp();
      app.use('/i', list(Item, { ...quiet, pre: boom }));
      app.use(
        '/b',
        list(Item, {
          ...quiet,
          pre: () => {
            throw Object.assign(new Error('secret detail'), { statusCode: 400 });
          },
        }),
      );

      expect((await request(app).get('/i').expect(500)).body).toEqual({
        success: false,
        error: 'Internal Server Error',
        operation: 'list',
      });
      expect((await request(app).get('/b').expect(400)).body).toEqual({
        success: false,
        error: 'Bad request',
        operation: 'list',
      });
    });

    test('the real message is sent when NODE_ENV=development', async () => {
      process.env.NODE_ENV = 'development';
      const app = newApp();
      app.use('/items', list(Item, { error: jest.fn(), pre: boom }));

      const res = await request(app).get('/items').expect(500);
      expect(res.body.error).toBe('boom');
    });
  });

  describe('Customizing Responses (formatError)', () => {
    test('a string replaces the error text of the default body (details kept)', async () => {
      const app = newApp();
      app.use('/items', create(Item, { formatError: () => 'Please check your input.' }));

      const res = await request(app).post('/items').send({ qty: 1 }).expect(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error).toBe('Please check your input.');
      expect(Array.isArray(res.body.details)).toBe(true);
    });

    test('any other object is sent as the body, with the original status', async () => {
      const app = newApp();
      app.use('/items', single(Item, { formatError: error => ({ problem: error.code }) }));

      const res = await request(app).get('/items/1').expect(404);
      expect(res.body).toEqual({ problem: 'NOT_FOUND' });
    });

    test('undefined or null keeps the default response', async () => {
      const app = newApp();
      app.use('/u', single(Item, { formatError: () => undefined }));
      app.use('/n', single(Item, { formatError: () => null }));

      for (const path of ['/u/1', '/n/1']) {
        const res = await request(app).get(path).expect(404);
        expect(res.body).toEqual({ success: false, error: 'Not Found' });
      }
    });

    test('what formatError returns is used regardless of NODE_ENV', async () => {
      process.env.NODE_ENV = 'production';
      const app = newApp();
      app.use(
        '/items',
        list(Item, { error: jest.fn(), pre: boom, formatError: error => error.message }),
      );

      const res = await request(app).get('/items').expect(500);
      expect(res.body.error).toBe('boom');
    });

    test('formatError may be async', async () => {
      const app = newApp();
      app.use('/items', single(Item, { formatError: async () => 'async message' }));

      const res = await request(app).get('/items/1').expect(404);
      expect(res.body.error).toBe('async message');
    });

    test('if formatError throws, the default is sent and the error is logged', async () => {
      const logger = recordingLogger();
      const hookError = new Error('formatter failed');
      const app = newApp();
      app.use(
        '/items',
        single(Item, {
          error: logger,
          formatError: () => {
            throw hookError;
          },
        }),
      );

      const res = await request(app).get('/items/1').expect(404);
      expect(res.body).toEqual({ success: false, error: 'Not Found' });
      expect(logger.calls[0].err).toBe(hookError);
      expect(logger.calls[0].info.source).toBe('formatError');
    });
  });

  describe('Returning an Error', () => {
    // createApialize({
    //   formatError: error => {
    //     if (error.code === 'NOT_FOUND') {
    //       return Object.assign(new Error('Project not found'), { status: 404 });
    //     }
    //     return undefined;
    //   },
    // });
    function documentedInstance(extra) {
      return createApialize(
        Object.assign(
          {
            formatError: error => {
              if (error.code === 'NOT_FOUND') {
                return Object.assign(new Error('Project not found'), { status: 404 });
              }
              return undefined;
            },
          },
          extra,
        ),
      );
    }

    test("the application's error middleware responds", async () => {
      const app = newApp();
      app.use('/projects', documentedInstance({ error: jest.fn() }).single(Item));
      // app.use((err, req, res, next) => {
      //   res.status(err.status || 500).json({ message: err.message });
      // });
      // eslint-disable-next-line no-unused-vars -- Express needs all four arguments
      app.use((err, req, res, next) => {
        res.status(err.status || 500).json({ message: err.message });
      });

      const res = await request(app).get('/projects/999').expect(404);
      expect(res.body).toEqual({ message: 'Project not found' });
    });

    test('the exact object returned is passed to next(), unchanged', async () => {
      const returned = new Error('exact');
      const seen = [];
      const app = newApp();
      app.use('/items', single(Item, { error: jest.fn(), formatError: () => returned }));
      mountAppErrorMiddleware(app, seen);

      await request(app).get('/items/1').expect(500);
      expect(seen).toHaveLength(1);
      expect(seen[0]).toBe(returned);
      expect(Object.keys(seen[0])).toEqual([]);
    });

    test("without app middleware, Express's handler uses err.status and shows the stack", async () => {
      const app = newApp();
      app.use('/projects', documentedInstance({ error: jest.fn() }).single(Item));

      const res = await request(app).get('/projects/999').expect(404);
      expect(res.headers['content-type']).toMatch(/text\/html/);
      expect(res.text).toMatch(/Error: Project not found/);
    });

    test('without app middleware in production, only the status text is sent', async () => {
      process.env.NODE_ENV = 'production';
      const app = newApp();
      app.use('/projects', documentedInstance({ error: jest.fn() }).single(Item));

      const res = await request(app).get('/projects/999').expect(404);
      expect(res.text).toMatch(/Not Found/);
      expect(res.text).not.toMatch(/Project not found/);
    });

    test('Express honours err.statusCode as well', async () => {
      const app = newApp();
      app.use(
        '/items',
        single(Item, {
          error: jest.fn(),
          formatError: () => Object.assign(new Error('teapot'), { statusCode: 418 }),
        }),
      );

      await request(app).get('/items/1').expect(418);
    });

    test('on member and related routes it is logged and formatted only once', async () => {
      const owner = await Owner.create({ external_id: 'o1' });
      const logger = jest.fn();
      const formatError = jest.fn(() => Object.assign(new Error('gone'), { status: 404 }));
      const seen = [];
      const app = newApp();
      app.use(
        '/owners',
        single(Owner, {
          error: logger,
          formatError,
          memberRoutes: [{ path: '/summary', handler: () => ({ ok: true }) }],
          related: [{ model: Item, foreignKey: 'owner_id', operations: ['get'] }],
        }),
      );
      mountAppErrorMiddleware(app, seen);

      await request(app).get('/owners/999/summary').expect(404);
      await request(app).get(`/owners/${owner.id}/items/999`).expect(404);
      expect(seen).toHaveLength(2);
      expect(formatError).toHaveBeenCalledTimes(2);
      expect(logger).toHaveBeenCalledTimes(2);
    });
  });

  describe('Arguments', () => {
    async function captureFirst(mount, send) {
      const formatError = jest.fn(() => undefined);
      const app = newApp();
      mount(app, formatError);
      await send(request(app));
      return formatError.mock.calls[0];
    }

    test('status, code, message and operation', async () => {
      const [error] = await captureFirst(
        (app, formatError) => app.use('/items', single(Item, { formatError })),
        agent => agent.get('/items/1'),
      );
      expect(error).toMatchObject({
        status: 404,
        code: 'NOT_FOUND',
        message: 'Not Found',
        operation: 'single',
      });
    });

    test('field for FIELD_NOT_ALLOWED', async () => {
      const [error] = await captureFirst(
        (app, formatError) =>
          app.use('/items', create(Item, { allowedFields: ['name'], formatError })),
        agent => agent.post('/items').send({ name: 'a', qty: 1 }),
      );
      expect(error).toMatchObject({ code: 'FIELD_NOT_ALLOWED', field: 'qty' });
    });

    test('field and value for RELATION_NOT_FOUND', async () => {
      const [error] = await captureFirst(
        (app, formatError) => app.use('/items', create(Item, { formatError })),
        agent => agent.post('/items').send({ name: 'a', owner_id: 'nobody' }),
      );
      expect(error).toMatchObject({
        code: 'RELATION_NOT_FOUND',
        field: 'owner_id',
        value: 'nobody',
      });
    });

    test('field for a VALIDATION_FAILED type check', async () => {
      const [error] = await captureFirst(
        (app, formatError) => app.use('/items', create(Item, { formatError })),
        agent => agent.post('/items').send({ name: 'a', qty: 'many' }),
      );
      expect(error).toMatchObject({ code: 'VALIDATION_FAILED', field: 'qty', value: 'many' });
    });

    test('details for a VALIDATION_FAILED model validation', async () => {
      const [error] = await captureFirst(
        (app, formatError) => app.use('/items', create(Item, { formatError })),
        agent => agent.post('/items').send({ qty: 1 }),
      );
      expect(error.code).toBe('VALIDATION_FAILED');
      expect(error.details).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'name' })]),
      );
    });

    test('value for INVALID_STATE', async () => {
      const item = await Item.create({ name: 'a', status: 'approved' });
      const [error] = await captureFirst(
        (app, formatError) =>
          app.use(
            '/items',
            action(Item, {
              path: '/:id/approve',
              public: true,
              from: ['pending'],
              to: 'approved',
              handler: () => ({}),
              formatError,
            }),
          ),
        agent => agent.post(`/items/${item.id}/approve`),
      );
      expect(error).toMatchObject({ code: 'INVALID_STATE', status: 409, value: 'approved' });
    });

    test('reason for INVALID_QUERY', async () => {
      const [error] = await captureFirst(
        (app, formatError) =>
          app.use(
            '/items',
            list(Item, { allowFilteringOn: ['name'], error: jest.fn(), formatError }),
          ),
        agent => agent.get('/items?qty=1'),
      );
      expect(error.code).toBe('INVALID_QUERY');
      expect(error.reason).toMatch(/qty/);
    });

    test('cause for thrown errors only', async () => {
      const [thrown] = await captureFirst(
        (app, formatError) =>
          app.use('/items', list(Item, { pre: boom, error: jest.fn(), formatError })),
        agent => agent.get('/items'),
      );
      expect(thrown.cause.message).toBe('boom');

      const [detected] = await captureFirst(
        (app, formatError) => app.use('/items', single(Item, { formatError })),
        agent => agent.get('/items/1'),
      );
      expect(detected.cause).toBeUndefined();
    });

    test('context is the operation context for detected errors', async () => {
      const [, req, context] = await captureFirst(
        (app, formatError) => app.use('/items', single(Item, { formatError })),
        agent => agent.get('/items/1'),
      );
      expect(req.method).toBe('GET');
      expect(context.operationType).toBe('single');
      expect(typeof context.applyWhere).toBe('function');
    });

    test('context is req.apialize on member routes', async () => {
      const [, req, context] = await captureFirst(
        (app, formatError) =>
          app.use(
            '/items',
            single(Item, {
              formatError,
              memberRoutes: [{ path: '/summary', handler: () => ({}) }],
            }),
          ),
        agent => agent.get('/items/999/summary'),
      );
      expect(context).toBe(req.apialize);
    });
  });

  describe('Error Codes', () => {
    // Each code from the table, with the status it is sent with.
    function codeOf(formatError) {
      return formatError.mock.calls[0][0].code;
    }

    async function expectCode(mount, send, code, status) {
      const formatError = jest.fn(() => undefined);
      const app = newApp();
      mount(app, formatError);
      await send(request(app)).expect(status);
      expect(codeOf(formatError)).toBe(code);
    }

    test('NOT_FOUND (404): a missing record', async () => {
      await expectCode(
        (app, formatError) => app.use('/items', single(Item, { formatError })),
        agent => agent.get('/items/999'),
        'NOT_FOUND',
        404,
      );
    });

    test("NOT_FOUND (404): a related route's parent, through the single's idMapping", async () => {
      await expectCode(
        (app, formatError) =>
          app.use(
            '/owners',
            single(Owner, {
              idMapping: 'external_id',
              formatError,
              related: [{ model: Item, foreignKey: 'owner_id', operations: ['post'] }],
            }),
          ),
        agent => agent.post('/owners/missing/items').send({ name: 'a' }),
        'NOT_FOUND',
        404,
      );
    });

    test("NOT_FOUND (404): an action's record", async () => {
      await expectCode(
        (app, formatError) =>
          app.use(
            '/items',
            action(Item, { path: '/:id/run', public: true, handler: () => ({}), formatError }),
          ),
        agent => agent.post('/items/999/run'),
        'NOT_FOUND',
        404,
      );
    });

    test('FORBIDDEN (403)', async () => {
      await expectCode(
        (app, formatError) =>
          app.use('/items', list(Item, { authorize: () => false, formatError })),
        agent => agent.get('/items'),
        'FORBIDDEN',
        403,
      );
    });

    test('FIELD_NOT_ALLOWED (400): allowedFields, blockedFields and allowedClientKeys', async () => {
      await expectCode(
        (app, formatError) =>
          app.use('/items', create(Item, { allowedFields: ['name'], formatError })),
        agent => agent.post('/items').send({ name: 'a', qty: 1 }),
        'FIELD_NOT_ALLOWED',
        400,
      );
      await expectCode(
        (app, formatError) =>
          app.use('/items', create(Item, { blockedFields: ['qty'], formatError })),
        agent => agent.post('/items').send({ name: 'a', qty: 1 }),
        'FIELD_NOT_ALLOWED',
        400,
      );
      // A create that sets a key field allowedClientKeys does not name
      await expectCode(
        (app, formatError) => app.use('/items', create(Item, { formatError })),
        agent => agent.post('/items').send({ id: 99, name: 'a' }),
        'FIELD_NOT_ALLOWED',
        400,
      );
    });

    test('RELATION_NOT_FOUND (400)', async () => {
      await expectCode(
        (app, formatError) => app.use('/items', create(Item, { formatError })),
        agent => agent.post('/items').send({ name: 'a', owner_id: 'nobody' }),
        'RELATION_NOT_FOUND',
        400,
      );
    });

    test('VALIDATION_FAILED (400): type checks and model validation', async () => {
      await expectCode(
        (app, formatError) => app.use('/items', create(Item, { formatError })),
        agent => agent.post('/items').send({ name: 'a', qty: 'many' }),
        'VALIDATION_FAILED',
        400,
      );
      await expectCode(
        (app, formatError) => app.use('/items', create(Item, { formatError })),
        agent => agent.post('/items').send({ qty: 1 }),
        'VALIDATION_FAILED',
        400,
      );
    });

    test('EMPTY_BODY (400)', async () => {
      await expectCode(
        (app, formatError) => app.use('/items', create(Item, { formatError })),
        agent => agent.post('/items').send({}),
        'EMPTY_BODY',
        400,
      );
    });

    test('INVALID_BODY (400): a non-object body, and a non-object bulk item', async () => {
      await expectCode(
        (app, formatError) => {
          app.use((req, res, next) => {
            req.body = 'not an object';
            next();
          });
          app.use('/items', create(Item, { formatError }));
        },
        agent => agent.post('/items'),
        'INVALID_BODY',
        400,
      );
      await expectCode(
        (app, formatError) =>
          app.use('/items', create(Item, { allowBulkCreate: true, formatError })),
        agent => agent.post('/items').send([{ name: 'a' }, 5]),
        'INVALID_BODY',
        400,
      );
    });

    test('BULK_NOT_ALLOWED (400)', async () => {
      await expectCode(
        (app, formatError) => app.use('/items', create(Item, { formatError })),
        agent => agent.post('/items').send([{ name: 'a' }]),
        'BULK_NOT_ALLOWED',
        400,
      );
    });

    test('BULK_TOO_LARGE (400)', async () => {
      await expectCode(
        (app, formatError) =>
          app.use('/items', create(Item, { allowBulkCreate: true, maxBulkCreate: 1, formatError })),
        agent => agent.post('/items').send([{ name: 'a' }, { name: 'b' }]),
        'BULK_TOO_LARGE',
        400,
      );
    });

    test('INVALID_QUERY (400): a filter over a size limit', async () => {
      await expectCode(
        (app, formatError) => app.use('/items', search(Item, { maxInListSize: 1, formatError })),
        agent => agent.post('/items/search').send({ filtering: { id: { in: [1, 2] } } }),
        'INVALID_QUERY',
        400,
      );
    });

    test('INVALID_STATE (409)', async () => {
      const item = await Item.create({ name: 'a', status: 'approved' });
      await expectCode(
        (app, formatError) =>
          app.use(
            '/items',
            action(Item, {
              path: '/:id/approve',
              public: true,
              from: ['pending'],
              to: 'approved',
              handler: () => ({}),
              formatError,
            }),
          ),
        agent => agent.post(`/items/${item.id}/approve`),
        'INVALID_STATE',
        409,
      );
    });

    test('INVALID_QUERY (400): filtering and ordering', async () => {
      await expectCode(
        (app, formatError) =>
          app.use(
            '/items',
            list(Item, { allowFilteringOn: ['name'], error: jest.fn(), formatError }),
          ),
        agent => agent.get('/items?qty=1'),
        'INVALID_QUERY',
        400,
      );
      await expectCode(
        (app, formatError) => app.use('/items', search(Item, { error: jest.fn(), formatError })),
        agent => agent.post('/items/search').send({ ordering: [{ orderBy: 'nope' }] }),
        'INVALID_QUERY',
        400,
      );
    });

    test('BAD_REQUEST (400): any other thrown ValidationError or statusCode 400', async () => {
      await expectCode(
        (app, formatError) =>
          app.use(
            '/items',
            list(Item, {
              error: jest.fn(),
              pre: () => {
                throw Object.assign(new Error('nope'), { statusCode: 400 });
              },
              formatError,
            }),
          ),
        agent => agent.get('/items'),
        'BAD_REQUEST',
        400,
      );
    });

    test('INTERNAL (500): any other thrown error', async () => {
      await expectCode(
        (app, formatError) =>
          app.use('/items', list(Item, { pre: boom, error: jest.fn(), formatError })),
        agent => agent.get('/items'),
        'INTERNAL',
        500,
      );
    });
  });

  describe('Examples', () => {
    test('Translate messages', async () => {
      const messages = {
        en: { NOT_FOUND: 'Not found.', FORBIDDEN: 'Access denied.' },
        fr: { NOT_FOUND: 'Introuvable.', FORBIDDEN: 'Accès refusé.' },
      };

      const apialize = createApialize({
        formatError: (error, req) => {
          const lang = req.acceptsLanguages('en', 'fr') || 'en';
          return messages[lang][error.code];
        },
      });

      const app = newApp();
      app.use('/items', apialize.single(Item));
      app.use('/locked', apialize.list(Item, { authorize: () => false }));
      app.use('/strict', apialize.create(Item, { allowedFields: ['name'] }));

      const fr = await request(app).get('/items/1').set('Accept-Language', 'fr').expect(404);
      expect(fr.body.error).toBe('Introuvable.');
      const en = await request(app).get('/locked').set('Accept-Language', 'en').expect(403);
      expect(en.body.error).toBe('Access denied.');

      // Codes without an entry return undefined and keep the default message.
      const other = await request(app)
        .post('/strict')
        .set('Accept-Language', 'fr')
        .send({ name: 'a', qty: 1 })
        .expect(400);
      expect(other.body.error).toBe("Field 'qty' is not allowed");
    });

    test('Use your own error format', async () => {
      const apialize = createApialize({
        error: jest.fn(),
        formatError: error => ({
          error: {
            code: error.code,
            message: error.code === 'INTERNAL' ? 'Unexpected error' : error.message,
            field: error.field,
          },
        }),
      });

      const app = newApp();
      app.use('/strict', apialize.create(Item, { allowedFields: ['name'] }));
      app.use('/broken', apialize.list(Item, { pre: boom }));

      const strict = await request(app).post('/strict').send({ name: 'a', qty: 1 }).expect(400);
      expect(strict.body).toEqual({
        error: { code: 'FIELD_NOT_ALLOWED', message: "Field 'qty' is not allowed", field: 'qty' },
      });

      const broken = await request(app).get('/broken').expect(500);
      expect(broken.body).toEqual({ error: { code: 'INTERNAL', message: 'Unexpected error' } });
    });

    test('Show internal messages to staff only', async () => {
      process.env.NODE_ENV = 'production';
      const options = {
        error: jest.fn(),
        pre: boom,
        formatError: (error, req) => {
          if (error.code === 'INTERNAL' && req.user && req.user.isStaff) {
            return error.message;
          }
          return undefined;
        },
      };

      const app = newApp();
      app.use((req, res, next) => {
        req.user = { isStaff: req.get('x-staff') === 'yes' };
        next();
      });
      app.use('/items', list(Item, options));

      const staff = await request(app).get('/items').set('x-staff', 'yes').expect(500);
      expect(staff.body.error).toBe('boom');
      const customer = await request(app).get('/items').expect(500);
      expect(customer.body.error).toBe('Internal Server Error');
    });
  });

  describe('Where to Set It', () => {
    test('on a single operation', async () => {
      const logger = jest.fn();
      const app = newApp();
      app.use('/items', list(Item, { pre: boom, error: logger, formatError: () => 'op' }));

      expect((await request(app).get('/items').expect(500)).body.error).toBe('op');
      expect(logger).toHaveBeenCalledTimes(1);
    });

    test('in a createApialize block', async () => {
      const apialize = createApialize({ single: { formatError: () => 'block' } });
      const app = newApp();
      app.use('/items', apialize.single(Item));

      expect((await request(app).get('/items/1').expect(404)).body.error).toBe('block');
    });

    test('as top-level createApialize shortcuts', async () => {
      const logger = jest.fn();
      const apialize = createApialize({ error: logger, formatError: () => 'top' });
      const app = newApp();
      app.use('/items', apialize.list(Item, { pre: boom }));

      expect((await request(app).get('/items').expect(500)).body.error).toBe('top');
      expect(logger).toHaveBeenCalledTimes(1);
    });

    test('in Model.options.apialize', async () => {
      const Configured = sequelize.define(
        'Configured',
        { name: DataTypes.STRING },
        {
          tableName: 'doc_err_configured',
          timestamps: false,
          apialize: { default: { formatError: () => 'from model' } },
        },
      );
      await Configured.sync();
      const app = newApp();
      app.use('/configured', single(Configured));

      expect((await request(app).get('/configured/1').expect(404)).body.error).toBe('from model');
    });

    test('the call site takes precedence over createApialize', async () => {
      const apialize = createApialize({ formatError: () => 'instance' });
      const app = newApp();
      app.use('/items', apialize.single(Item, { formatError: () => 'call site' }));

      expect((await request(app).get('/items/1').expect(404)).body.error).toBe('call site');
    });

    test('related routes, member routes and actions inherit both options', async () => {
      const owner = await Owner.create({ external_id: 'o1' });
      const logger = jest.fn();
      const app = newApp();
      app.use(
        '/owners',
        single(Owner, {
          error: logger,
          formatError: error => `inherited ${error.code}`,
          memberRoutes: [{ path: '/summary', handler: () => ({}) }],
          related: [{ model: Item, foreignKey: 'owner_id', operations: ['get'] }],
          actions: [{ path: '/explode', public: true, handler: boom }],
        }),
      );

      expect((await request(app).get('/owners/999/summary').expect(404)).body.error).toBe(
        'inherited NOT_FOUND',
      );
      expect((await request(app).get(`/owners/${owner.id}/items/999`).expect(404)).body.error).toBe(
        'inherited NOT_FOUND',
      );
      expect((await request(app).post(`/owners/${owner.id}/explode`).expect(500)).body.error).toBe(
        'inherited INTERNAL',
      );
      expect(logger).toHaveBeenCalledTimes(1);
    });

    test('a nested entry can set its own', async () => {
      const app = newApp();
      app.use(
        '/owners',
        single(Owner, {
          formatError: () => 'parent',
          memberRoutes: [
            { path: '/summary', handler: () => ({}), formatError: () => 'member route' },
          ],
        }),
      );

      expect((await request(app).get('/owners/999/summary').expect(404)).body.error).toBe(
        'member route',
      );
    });
  });

  describe('Relation to Other Options', () => {
    test('relationNotFound runs first; formatError sees its message and can override it', async () => {
      const formatError = jest.fn(error => `${error.message} (${error.code})`);
      const app = newApp();
      app.use(
        '/items',
        create(Item, { relationNotFound: { owner_id: 'Unknown owner.' }, formatError }),
      );

      const res = await request(app)
        .post('/items')
        .send({ name: 'a', owner_id: 'nobody' })
        .expect(400);
      expect(formatError.mock.calls[0][0].message).toBe('Unknown owner.');
      expect(res.body.error).toBe('Unknown owner. (RELATION_NOT_FOUND)');
    });

    test('cancelOperation responses do not pass through formatError', async () => {
      const formatError = jest.fn(() => 'formatted');
      const app = newApp();
      app.use(
        '/items',
        list(Item, {
          formatError,
          pre: context => context.cancelOperation(409, { success: false, error: 'Busy' }),
        }),
      );

      const res = await request(app).get('/items').expect(409);
      expect(res.body).toEqual({ success: false, error: 'Busy' });
      expect(formatError).not.toHaveBeenCalled();
    });

    test('serialize and serializeRecord shape successful responses only', async () => {
      const serialize = jest.fn(() => ({ serialized: true }));
      const serializeRecord = jest.fn(record => record);
      const app = newApp();
      app.use('/items', single(Item, { serialize, serializeRecord }));

      const res = await request(app).get('/items/1').expect(404);
      expect(res.body).toEqual({ success: false, error: 'Not Found' });
      expect(serialize).not.toHaveBeenCalled();
      expect(serializeRecord).not.toHaveBeenCalled();
    });

    test('HEAD requests send no body and do not call formatError', async () => {
      const formatError = jest.fn(() => 'formatted');
      const app = newApp();
      app.use('/items', single(Item, { formatError }));

      const res = await request(app).head('/items/999').expect(404);
      expect(res.text).toBeUndefined();
      expect(formatError).not.toHaveBeenCalled();
    });
  });
});
