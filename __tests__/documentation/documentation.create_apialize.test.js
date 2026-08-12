/**
 * Documentation Examples Test: index.md (Quick Start) & create_apialize.md
 *
 * Validates that the code samples shown for `create_apialize` actually work:
 * the shared-instance Quick Start, mounting operations off the instance,
 * importing operations directly, the documented precedence rules, model_options,
 * and OpenAPI generation through the instance helpers.
 */

const express = require('express');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const {
  create_apialize,
  list,
  single,
  create,
  patch,
  destroy,
  search,
} = require('../../src');

describe('Documentation: create_apialize', () => {
  let sequelize;

  afterEach(async () => {
    if (sequelize) {
      await sequelize.close();
      sequelize = null;
    }
  });

  function defineItem() {
    return sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING(100), allowNull: false },
        price: { type: DataTypes.DECIMAL(10, 2) },
      },
      { tableName: 'items', timestamps: false }
    );
  }

  async function seedItems(Item, count) {
    const rows = [];
    for (let i = 1; i <= count; i++) {
      rows.push({ name: `Item ${i}`, price: i });
    }
    await Item.bulkCreate(rows);
  }

  describe('index.md - Quick Start', () => {
    // The shared instance documented in index.md:
    //   module.exports = create_apialize({
    //     default: { id_mapping: 'id' },
    //     search: { defaultPageSize: 25, maxPageSize: 200 },
    //   });
    function buildApialize() {
      return create_apialize({
        default: {
          id_mapping: 'id',
        },
        search: {
          defaultPageSize: 25,
          maxPageSize: 200,
        },
      });
    }

    test('apialize.crud(Item) mounts a working CRUD surface', async () => {
      sequelize = new Sequelize('sqlite::memory:', { logging: false });
      const Item = defineItem();
      await sequelize.sync({ force: true });

      const apialize = buildApialize();
      const app = express();
      app.use(express.json());
      app.use('/items', apialize.crud(Item));

      // POST /items
      const created = await request(app)
        .post('/items')
        .send({ name: 'Widget', price: 9.99 });
      expect(created.status).toBe(201);
      expect(created.body.success).toBe(true);
      expect(created.body.id).toBeDefined();
      const id = created.body.id;

      // GET /items
      const listed = await request(app).get('/items');
      expect(listed.status).toBe(200);
      expect(listed.body.data.map((r) => r.name)).toContain('Widget');

      // GET /items/:id
      const got = await request(app).get(`/items/${id}`);
      expect(got.status).toBe(200);
      expect(got.body.record.name).toBe('Widget');

      // PUT /items/:id
      const updated = await request(app)
        .put(`/items/${id}`)
        .send({ name: 'Widget v2', price: 10 });
      expect(updated.status).toBe(200);
      expect(updated.body.success).toBe(true);

      // PATCH /items/:id
      const patched = await request(app)
        .patch(`/items/${id}`)
        .send({ name: 'Widget v3' });
      expect(patched.status).toBe(200);
      expect(patched.body.success).toBe(true);

      // POST /items/search
      const searched = await request(app).post('/items/search').send({});
      expect(searched.status).toBe(200);
      expect(searched.body.success).toBe(true);

      // DELETE /items/:id
      const removed = await request(app).delete(`/items/${id}`);
      expect(removed.status).toBe(200);
      expect(removed.body.success).toBe(true);
    });

    test('search uses the configured defaultPageSize of 25', async () => {
      sequelize = new Sequelize('sqlite::memory:', { logging: false });
      const Item = defineItem();
      await sequelize.sync({ force: true });
      await seedItems(Item, 30);

      const apialize = buildApialize();
      const app = express();
      app.use(express.json());
      app.use('/items', apialize.crud(Item));

      const res = await request(app).post('/items/search').send({});
      expect(res.status).toBe(200);
      expect(res.body.data.length).toBe(25);
      expect(res.body.meta.paging.size).toBe(25);
    });

    test('search caps page size at the configured maxPageSize of 200', async () => {
      sequelize = new Sequelize('sqlite::memory:', { logging: false });
      const Item = defineItem();
      await sequelize.sync({ force: true });
      await seedItems(Item, 30);

      const apialize = buildApialize();
      const app = express();
      app.use(express.json());
      app.use('/items', apialize.crud(Item));

      const res = await request(app)
        .post('/items/search')
        .send({ paging: { size: 5000 } });
      expect(res.status).toBe(200);
      expect(res.body.meta.paging.size).toBe(200);
    });
  });

  describe('index.md - Individual Operations', () => {
    test('operations are available on the shared instance', async () => {
      sequelize = new Sequelize('sqlite::memory:', { logging: false });
      const Item = defineItem();
      await sequelize.sync({ force: true });

      const apialize = create_apialize({ default: { id_mapping: 'id' } });
      const app = express();
      app.use(express.json());
      app.use('/items', apialize.list(Item));
      app.use('/items', apialize.single(Item));
      app.use('/items', apialize.create(Item));
      app.use('/items', apialize.patch(Item));
      app.use('/items', apialize.destroy(Item));
      app.use('/items', apialize.search(Item));

      const created = await request(app).post('/items').send({ name: 'Solo' });
      expect(created.status).toBe(201);

      const listed = await request(app).get('/items');
      expect(listed.status).toBe(200);
      expect(listed.body.data.map((r) => r.name)).toEqual(['Solo']);
    });

    test('operations can still be imported directly from the package', async () => {
      sequelize = new Sequelize('sqlite::memory:', { logging: false });
      const Item = defineItem();
      await sequelize.sync({ force: true });

      const app = express();
      app.use(express.json());
      app.use('/items', list(Item));
      app.use('/items', single(Item));
      app.use('/items', create(Item));
      app.use('/items', patch(Item));
      app.use('/items', destroy(Item));
      app.use('/items', search(Item));

      const created = await request(app)
        .post('/items')
        .send({ name: 'Direct' });
      expect(created.status).toBe(201);

      const listed = await request(app).get('/items');
      expect(listed.status).toBe(200);
      expect(listed.body.data.map((r) => r.name)).toEqual(['Direct']);
    });
  });

  describe('create_apialize.md - configuration shape', () => {
    test('default block plus per-operation blocks (snake_case and camelCase)', async () => {
      // const apialize = create_apialize({
      //   default: { id_mapping: 'uuid' },
      //   list: { default_page_size: 25, allow_filtering_on: ['name'] },
      // });
      sequelize = new Sequelize('sqlite::memory:', { logging: false });
      const Item = sequelize.define(
        'Item',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          uuid: { type: DataTypes.STRING(50), unique: true, allowNull: false },
          name: { type: DataTypes.STRING(100), allowNull: false },
        },
        { tableName: 'items', timestamps: false }
      );
      await sequelize.sync({ force: true });
      for (let i = 1; i <= 30; i++) {
        await Item.create({ uuid: `u-${i}`, name: i <= 5 ? 'match' : 'other' });
      }

      const apialize = create_apialize({
        default: { id_mapping: 'uuid' },
        list: { default_page_size: 25, allow_filtering_on: ['name'] },
      });

      const app = express();
      app.use(express.json());
      app.use('/items', apialize.list(Item));

      // id_mapping from default block: ids are uuids
      const listed = await request(app).get('/items');
      expect(listed.status).toBe(200);
      expect(listed.body.data.length).toBe(25); // list default_page_size
      expect(typeof listed.body.data[0].id).toBe('string');
      expect(listed.body.data[0].id).toMatch(/^u-/);

      // allow_filtering_on from the list block
      const filtered = await request(app).get('/items?name=match');
      expect(filtered.status).toBe(200);
      expect(filtered.body.data.length).toBe(5);
    });
  });

  describe('create_apialize.md - precedence', () => {
    async function setup(modelApialize) {
      sequelize = new Sequelize('sqlite::memory:', { logging: false });
      const Item = sequelize.define(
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
          ...(modelApialize ? { apialize: modelApialize } : {}),
        }
      );
      await sequelize.sync({ force: true });
      await seedItems(Item, 12);
      return Item;
    }

    test('instance default is used when nothing more specific is set', async () => {
      const Item = await setup();
      const apialize = create_apialize({ list: { default_page_size: 25 } });

      const app = express();
      app.use(express.json());
      app.use('/items', apialize.list(Item));

      const res = await request(app).get('/items');
      expect(res.body.data.length).toBe(12); // fewer than the 25 default
    });

    test('call-site options override instance defaults', async () => {
      const Item = await setup();
      const apialize = create_apialize({ list: { default_page_size: 25 } });

      const app = express();
      app.use(express.json());
      app.use('/items', apialize.list(Item, { default_page_size: 5 }));

      const res = await request(app).get('/items');
      expect(res.body.data.length).toBe(5);
    });

    test('model apialize config overrides instance defaults', async () => {
      const Item = await setup({ list: { default: { default_page_size: 3 } } });
      const apialize = create_apialize({ list: { default_page_size: 25 } });

      const app = express();
      app.use(express.json());
      app.use('/items', apialize.list(Item));

      const res = await request(app).get('/items');
      expect(res.body.data.length).toBe(3);
    });

    test('per-operation block overrides the default block', async () => {
      const Item = await setup();
      const apialize = create_apialize({
        default: { default_page_size: 25 },
        list: { default_page_size: 4 },
      });

      const app = express();
      app.use(express.json());
      app.use('/items', apialize.list(Item));

      const res = await request(app).get('/items');
      expect(res.body.data.length).toBe(4);
    });
  });

  describe('create_apialize.md - model_options', () => {
    test('default.model_options applies scopes to operations', async () => {
      sequelize = new Sequelize('sqlite::memory:', { logging: false });
      const Item = sequelize.define(
        'Item',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          name: { type: DataTypes.STRING(100), allowNull: false },
          status: { type: DataTypes.STRING(20) },
        },
        {
          tableName: 'items',
          timestamps: false,
          scopes: {
            active: { where: { status: 'active' } },
          },
        }
      );
      await sequelize.sync({ force: true });
      await Item.bulkCreate([
        { name: 'A', status: 'active' },
        { name: 'B', status: 'inactive' },
        { name: 'C', status: 'active' },
      ]);

      const apialize = create_apialize({
        default: { model_options: { scopes: ['active'] } },
      });

      const app = express();
      app.use(express.json());
      app.use('/items', apialize.list(Item));

      const res = await request(app).get('/items');
      expect(res.status).toBe(200);
      expect(res.body.data.map((r) => r.name).sort()).toEqual(['A', 'C']);
    });
  });

  describe('create_apialize.md - OpenAPI', () => {
    test('instance mount + openapi.fromApp generate a spec', async () => {
      sequelize = new Sequelize('sqlite::memory:', { logging: false });
      const User = sequelize.define(
        'User',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          email: { type: DataTypes.STRING(120), allowNull: false },
        },
        { tableName: 'users', timestamps: false }
      );
      await sequelize.sync({ force: true });

      const apialize = create_apialize({ default: { id_mapping: 'id' } });

      const app = express();
      app.use(express.json());
      apialize.mount(app, '/users', apialize.crud(User));

      const spec = apialize.openapi.fromApp(app, {
        info: { title: 'My API', version: '1.0.0' },
      });

      expect(spec.openapi).toBe('3.1.0');
      expect(spec.info).toMatchObject({ title: 'My API', version: '1.0.0' });
      expect(spec.paths['/users']).toBeDefined();
      expect(spec.paths['/users'].get).toBeDefined();
      expect(spec.paths['/users'].post).toBeDefined();
      expect(spec.paths['/users/{id}']).toBeDefined();
    });
  });

  describe('create_apialize.md - Error logging', () => {
    // A pre-hook that always throws, so the operation hits its error path.
    function boom() {
      throw new Error('boom');
    }

    test('top-level error shortcut is called as (error, info)', async () => {
      sequelize = new Sequelize('sqlite::memory:', { logging: false });
      const Item = defineItem();
      await sequelize.sync({ force: true });

      // const apialize = create_apialize({
      //   error: (err, info) => { myLogger.error({ err, operation: info.operation }, err.message); },
      // });
      const calls = [];
      const apialize = create_apialize({
        error: (err, info) => {
          calls.push({ message: err.message, operation: info.operation });
        },
      });

      const app = express();
      app.use(express.json());
      app.use('/items', apialize.list(Item, { pre: boom }));

      const res = await request(app).get('/items');
      expect(res.status).toBe(500);
      expect(calls).toEqual([{ message: 'boom', operation: 'list' }]);
    });

    test('default block error with a per-operation override', async () => {
      sequelize = new Sequelize('sqlite::memory:', { logging: false });
      const Item = defineItem();
      await sequelize.sync({ force: true });

      // const apialize = create_apialize({
      //   default: { error: defaultLogger },
      //   create: { error: alertOnCreateFailure },
      // });
      const defaultLogger = jest.fn();
      const alertOnCreateFailure = jest.fn();
      const apialize = create_apialize({
        default: { error: defaultLogger },
        create: { error: alertOnCreateFailure },
      });

      const app = express();
      app.use(express.json());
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
      sequelize = new Sequelize('sqlite::memory:', { logging: false });
      const Item = defineItem();
      await sequelize.sync({ force: true });

      const instanceLogger = jest.fn();
      const listLogger = jest.fn();
      const apialize = create_apialize({ error: instanceLogger });

      const app = express();
      app.use(express.json());
      // app.use('/users', apialize.list(User, { error: listLogger }));
      app.use('/items', apialize.list(Item, { pre: boom, error: listLogger }));

      await request(app).get('/items');
      expect(listLogger).toHaveBeenCalledTimes(1);
      expect(instanceLogger).not.toHaveBeenCalled();
    });

    test('different instances use independent logging setups', async () => {
      sequelize = new Sequelize('sqlite::memory:', { logging: false });
      const Item = defineItem();
      await sequelize.sync({ force: true });

      const loggerA = jest.fn();
      const loggerB = jest.fn();
      const apiA = create_apialize({ error: loggerA });
      const apiB = create_apialize({ error: loggerB });

      const app = express();
      app.use(express.json());
      app.use('/a', apiA.list(Item, { pre: boom }));
      app.use('/b', apiB.list(Item, { pre: boom }));

      await request(app).get('/a');
      await request(app).get('/b');

      expect(loggerA).toHaveBeenCalledTimes(1);
      expect(loggerB).toHaveBeenCalledTimes(1);
    });

    test('the built-in pino fallback handles errors when none is configured', async () => {
      sequelize = new Sequelize('sqlite::memory:', { logging: false });
      const Item = defineItem();
      await sequelize.sync({ force: true });

      const apialize = create_apialize({ default: { id_mapping: 'id' } });

      const app = express();
      app.use(express.json());
      app.use('/items', apialize.list(Item, { pre: boom }));

      const res = await request(app).get('/items');
      expect(res.status).toBe(500);
      expect(res.body.success).toBe(false);
    });
  });

  describe('create_apialize.md - Custom response serializer', () => {
    test('default-block serializer wraps every response', async () => {
      sequelize = new Sequelize('sqlite::memory:', { logging: false });
      const Item = defineItem();
      await sequelize.sync({ force: true });
      await seedItems(Item, 2);

      // const apialize = create_apialize({
      //   default: {
      //     serialize: (req, context) => ({
      //       status: 'ok', operation: context.operationType, result: context.payload,
      //     }),
      //   },
      // });
      const apialize = create_apialize({
        default: {
          serialize: (req, context) => ({
            status: 'ok',
            operation: context.operationType,
            result: context.payload,
          }),
        },
      });

      const app = express();
      app.use(express.json());
      app.use('/items', apialize.list(Item));

      const res = await request(app).get('/items');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('ok');
      expect(res.body.operation).toBe('list');
      expect(res.body.result.data.length).toBe(2);
    });

    test('per-operation serializer overrides the default block', async () => {
      sequelize = new Sequelize('sqlite::memory:', { logging: false });
      const Item = defineItem();
      await sequelize.sync({ force: true });
      await seedItems(Item, 1);

      // const apialize = create_apialize({
      //   default: { serialize: wrapEnvelope },
      //   single: { serialize: (req, context) => context.payload.record },
      // });
      const apialize = create_apialize({
        default: {
          serialize: (req, context) => ({ wrapped: context.payload }),
        },
        single: { serialize: (req, context) => context.payload.record },
      });

      const app = express();
      app.use(express.json());
      app.use('/items', apialize.single(Item));

      const res = await request(app).get('/items/1');
      // single returns the bare record, not the wrapped envelope
      expect(res.body.wrapped).toBeUndefined();
      expect(res.body).toMatchObject({ id: 1, name: 'Item 1' });
    });

    test('call-site serializer overrides the instance serializer', async () => {
      sequelize = new Sequelize('sqlite::memory:', { logging: false });
      const Item = defineItem();
      await sequelize.sync({ force: true });
      await seedItems(Item, 1);

      const apialize = create_apialize({
        default: { serialize: () => ({ from: 'instance' }) },
      });

      const app = express();
      app.use(express.json());
      app.use(
        '/items',
        apialize.list(Item, { serialize: () => ({ from: 'call-site' }) })
      );

      const res = await request(app).get('/items');
      expect(res.body).toEqual({ from: 'call-site' });
    });

    test('crud serializer applies to all operations, branching on operationType', async () => {
      sequelize = new Sequelize('sqlite::memory:', { logging: false });
      const Item = defineItem();
      await sequelize.sync({ force: true });
      await seedItems(Item, 1);

      const apialize = create_apialize({});

      const app = express();
      app.use(express.json());
      app.use(
        '/items',
        apialize.crud(Item, {
          serialize: (req, context) => ({
            op: context.operationType,
            body: context.payload,
          }),
        })
      );

      const listed = await request(app).get('/items');
      expect(listed.body.op).toBe('list');

      const created = await request(app).post('/items').send({ name: 'C' });
      expect(created.status).toBe(201);
      expect(created.body.op).toBe('create');
    });
  });

  describe('create_apialize.md - Per-record serializer', () => {
    test('serialize_record reshapes records, keeping the envelope', async () => {
      sequelize = new Sequelize('sqlite::memory:', { logging: false });
      const Cycle = sequelize.define(
        'Cycle',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          name: { type: DataTypes.STRING(100), allowNull: false },
        },
        { tableName: 'cycles', timestamps: false }
      );
      await sequelize.sync({ force: true });
      await Cycle.bulkCreate([{ name: 'Q1' }, { name: 'Q2' }]);

      // const serializeCycle = (cycle) => ({ id: cycle.id, name: cycle.name });
      // const apialize = create_apialize({ default: { serialize_record: serializeCycle } });
      const serializeCycle = (cycle) => ({ id: cycle.id, label: cycle.name });
      const apialize = create_apialize({
        default: { serialize_record: serializeCycle },
      });

      const app = express();
      app.use(express.json());
      app.use('/cycles', apialize.crud(Cycle));

      // list: per-row, envelope intact
      const listed = await request(app).get('/cycles');
      expect(listed.body.success).toBe(true);
      expect(listed.body.meta).toBeDefined();
      expect(listed.body.data).toEqual([
        { id: 1, label: 'Q1' },
        { id: 2, label: 'Q2' },
      ]);

      // single: once, envelope intact
      const got = await request(app).get('/cycles/1');
      expect(got.body.success).toBe(true);
      expect(got.body.record).toEqual({ id: 1, label: 'Q1' });
    });
  });
});
