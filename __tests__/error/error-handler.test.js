const express = require('express');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { list, create, crud, create_apialize } = require('../../src');

function buildModel() {
  const sequelize = new Sequelize('sqlite::memory:', { logging: false });
  const Item = sequelize.define(
    'Item',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      name: { type: DataTypes.STRING(100), allowNull: false },
    },
    { tableName: 'items', timestamps: false }
  );
  return { sequelize, Item };
}

// A pre-hook that always throws, so the operation enters its catch/error path.
function boom() {
  throw new Error('boom');
}

describe('error handler option', () => {
  describe('per-endpoint error option', () => {
    let sequelize;
    let Item;

    beforeEach(async () => {
      ({ sequelize, Item } = buildModel());
      await sequelize.sync({ force: true });
    });

    afterEach(async () => {
      await sequelize.close();
    });

    test('invokes the supplied error function with (error, info)', async () => {
      const onError = jest.fn();

      const app = express();
      app.use(express.json());
      app.use('/items', list(Item, { pre: boom, error: onError }));

      const res = await request(app).get('/items');
      expect(res.status).toBe(500);

      expect(onError).toHaveBeenCalledTimes(1);
      const [err, info] = onError.mock.calls[0];
      expect(err).toBeInstanceOf(Error);
      expect(err.message).toBe('boom');
      expect(info.operation).toBe('list');
      expect(info.req).toBeDefined();
      expect(info.res).toBeDefined();
    });

    test('reports the operation type for the failing endpoint', async () => {
      const onError = jest.fn();

      const app = express();
      app.use(express.json());
      app.use('/items', create(Item, { pre: boom, error: onError }));

      const res = await request(app).post('/items').send({ name: 'X' });
      expect(res.status).toBe(500);
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError.mock.calls[0][1].operation).toBe('create');
    });

    test('without a custom error function the request still fails gracefully', async () => {
      const app = express();
      app.use(express.json());
      app.use('/items', list(Item, { pre: boom }));

      const res = await request(app).get('/items');
      expect(res.status).toBe(500);
      expect(res.body.success).toBe(false);
    });

    test('throws when error is not a function', () => {
      expect(() => list(Item, { error: 'nope' })).toThrow(
        /error must be a function/
      );
    });
  });

  describe('create_apialize factory error option', () => {
    let sequelize;
    let Item;

    beforeEach(async () => {
      ({ sequelize, Item } = buildModel());
      await sequelize.sync({ force: true });
    });

    afterEach(async () => {
      await sequelize.close();
    });

    test('top-level error applies to every operation', async () => {
      const onError = jest.fn();
      const apialize = create_apialize({ error: onError });

      const app = express();
      app.use(express.json());
      app.use('/items', apialize.list(Item, { pre: boom }));

      const res = await request(app).get('/items');
      expect(res.status).toBe(500);
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError.mock.calls[0][1].operation).toBe('list');
    });

    test('error inside the default block applies to every operation', async () => {
      const onError = jest.fn();
      const apialize = create_apialize({ default: { error: onError } });

      const app = express();
      app.use(express.json());
      app.use('/items', apialize.create(Item, { pre: boom }));

      await request(app).post('/items').send({ name: 'X' });
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError.mock.calls[0][1].operation).toBe('create');
    });

    test('per-operation error overrides the default block', async () => {
      const defaultError = jest.fn();
      const listError = jest.fn();
      const apialize = create_apialize({
        default: { error: defaultError },
        list: { error: listError },
      });

      const app = express();
      app.use(express.json());
      app.use('/items', apialize.list(Item, { pre: boom }));

      await request(app).get('/items');
      expect(listError).toHaveBeenCalledTimes(1);
      expect(defaultError).not.toHaveBeenCalled();
    });

    test('call-site error overrides the instance error', async () => {
      const instanceError = jest.fn();
      const callSiteError = jest.fn();
      const apialize = create_apialize({ error: instanceError });

      const app = express();
      app.use(express.json());
      app.use(
        '/items',
        apialize.list(Item, { pre: boom, error: callSiteError })
      );

      await request(app).get('/items');
      expect(callSiteError).toHaveBeenCalledTimes(1);
      expect(instanceError).not.toHaveBeenCalled();
    });

    test('throws when top-level error is not a function', () => {
      expect(() => create_apialize({ error: 42 })).toThrow(
        /error must be a function/
      );
    });

    test('two instances use independent logging setups', async () => {
      const loggerA = jest.fn();
      const loggerB = jest.fn();
      const apiA = create_apialize({ error: loggerA });
      const apiB = create_apialize({ error: loggerB });

      const app = express();
      app.use(express.json());
      app.use('/a', apiA.list(Item, { pre: boom }));
      app.use('/b', apiB.list(Item, { pre: boom }));

      await request(app).get('/a');
      expect(loggerA).toHaveBeenCalledTimes(1);
      expect(loggerB).not.toHaveBeenCalled();

      await request(app).get('/b');
      expect(loggerB).toHaveBeenCalledTimes(1);
      expect(loggerA).toHaveBeenCalledTimes(1);
    });
  });

  describe('crud error option', () => {
    let sequelize;
    let Item;

    beforeEach(async () => {
      // The throwing pre-hook lives on the model so it reaches the list
      // operation that crud() mounts (crud forwards `error` but not `pre`).
      sequelize = new Sequelize('sqlite::memory:', { logging: false });
      Item = sequelize.define(
        'Item',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          name: { type: DataTypes.STRING(100), allowNull: false },
        },
        {
          tableName: 'items',
          timestamps: false,
          apialize: { default: { pre: boom } },
        }
      );
      await sequelize.sync({ force: true });
    });

    afterEach(async () => {
      await sequelize.close();
    });

    test('error threads into the mounted operations', async () => {
      const onError = jest.fn();

      const app = express();
      app.use(express.json());
      app.use('/items', crud(Item, { error: onError }));

      const res = await request(app).get('/items');
      expect(res.status).toBe(500);
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError.mock.calls[0][1].operation).toBe('list');
    });
  });
});
