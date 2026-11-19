const express = require('express');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const {
  list,
  single,
  create,
  update,
  patch,
  destroy,
  search,
  crud,
  create_apialize,
} = require('../../src');

function buildModel() {
  const sequelize = createTestDb();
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

describe('serialize option', () => {
  let sequelize;
  let Item;

  beforeEach(async () => {
    ({ sequelize, Item } = buildModel());
    await sequelize.sync({ force: true });
  });

  afterEach(async () => {
    await sequelize.close();
  });

  async function seed(n) {
    const rows = [];
    for (let i = 1; i <= n; i++) {
      rows.push({ name: `Item ${i}` });
    }
    await Item.bulkCreate(rows);
  }

  describe('default behavior', () => {
    test('without serialize the endpoint returns its default envelope', async () => {
      await seed(2);
      const app = express();
      app.use(express.json());
      app.use('/items', list(Item));

      const res = await request(app).get('/items');
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.data.length).toBe(2);
    });
  });

  describe('per-endpoint serialize', () => {
    test('list: emitted object becomes the response envelope', async () => {
      await seed(3);
      const app = express();
      app.use(express.json());
      app.use(
        '/items',
        list(Item, {
          serialize: (req, context) => ({
            ok: true,
            items: context.payload.data,
            count: context.payload.data.length,
          }),
        })
      );

      const res = await request(app).get('/items');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        ok: true,
        items: expect.any(Array),
        count: 3,
      });
      // Default envelope keys are gone — fully replaced.
      expect(res.body.success).toBeUndefined();
      expect(res.body.data).toBeUndefined();
    });

    test('single: receives req and context with the default envelope', async () => {
      await seed(1);
      const app = express();
      app.use(express.json());

      let received = null;
      app.use(
        '/items',
        single(Item, {
          serialize: (req, context) => {
            received = { method: req.method, payload: context.payload };
            return { item: context.payload.record };
          },
        })
      );

      const res = await request(app).get('/items/1');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ item: { id: 1, name: 'Item 1' } });
      expect(received.method).toBe('GET');
      expect(received.payload.success).toBe(true);
    });

    test('create: envelope replaced while the 201 status is preserved', async () => {
      const app = express();
      app.use(express.json());
      app.use(
        '/items',
        create(Item, {
          serialize: (req, context) => ({ created: context.payload }),
        })
      );

      const res = await request(app).post('/items').send({ name: 'New' });
      expect(res.status).toBe(201);
      expect(res.body.created.success).toBe(true);
      expect(res.body.created.id).toBeDefined();
    });

    test('search: envelope replaced', async () => {
      await seed(5);
      const app = express();
      app.use(express.json());
      app.use(
        '/items',
        search(Item, {
          serialize: (req, context) => ({ rows: context.payload.data }),
        })
      );

      const res = await request(app).post('/items/search').send({});
      expect(res.status).toBe(200);
      expect(res.body.rows.length).toBe(5);
    });

    test('async serialize is awaited', async () => {
      await seed(1);
      const app = express();
      app.use(express.json());
      app.use(
        '/items',
        list(Item, {
          serialize: async (req, context) => {
            await Promise.resolve();
            return { async: true, n: context.payload.data.length };
          },
        })
      );

      const res = await request(app).get('/items');
      expect(res.body).toEqual({ async: true, n: 1 });
    });

    test('runs after post hooks, seeing their mutations', async () => {
      await seed(1);
      const app = express();
      app.use(express.json());
      app.use(
        '/items',
        single(Item, {
          post: (context) => {
            context.payload.record.injected = 'by-post';
          },
          serialize: (req, context) => ({ record: context.payload.record }),
        })
      );

      const res = await request(app).get('/items/1');
      expect(res.body.record.injected).toBe('by-post');
    });

    test('throws when serialize is not a function', () => {
      expect(() => list(Item, { serialize: 'nope' })).toThrow(
        /serialize must be a function/
      );
    });
  });

  describe('update / patch / destroy', () => {
    test('update envelope replaced', async () => {
      await seed(1);
      const app = express();
      app.use(express.json());
      app.use(
        '/items',
        update(Item, {
          serialize: (req, context) => ({ updated: context.payload }),
        })
      );

      const res = await request(app).put('/items/1').send({ name: 'Renamed' });
      expect(res.status).toBe(200);
      expect(res.body.updated.success).toBe(true);
    });

    test('patch envelope replaced', async () => {
      await seed(1);
      const app = express();
      app.use(express.json());
      app.use(
        '/items',
        patch(Item, {
          serialize: (req, context) => ({ patched: context.payload }),
        })
      );

      const res = await request(app).patch('/items/1').send({ name: 'P' });
      expect(res.status).toBe(200);
      expect(res.body.patched.success).toBe(true);
    });

    test('destroy envelope replaced', async () => {
      await seed(1);
      const app = express();
      app.use(express.json());
      app.use(
        '/items',
        destroy(Item, {
          serialize: (req, context) => ({ removed: context.payload }),
        })
      );

      const res = await request(app).delete('/items/1');
      expect(res.status).toBe(200);
      expect(res.body.removed.success).toBe(true);
    });
  });

  describe('serialize_record (per-record serializer)', () => {
    // A reusable record serializer — the kind that would be `serializeCycle`.
    const chip = (record) => ({ id: record.id, label: record.name });

    test('list: applied per-row, envelope shape preserved', async () => {
      await seed(3);
      const app = express();
      app.use(express.json());
      app.use('/items', list(Item, { serialize_record: chip }));

      const res = await request(app).get('/items');
      expect(res.status).toBe(200);
      // Standard envelope is intact...
      expect(res.body.success).toBe(true);
      expect(res.body.meta).toBeDefined();
      // ...but each row is the chip shape.
      expect(res.body.data).toEqual([
        { id: 1, label: 'Item 1' },
        { id: 2, label: 'Item 2' },
        { id: 3, label: 'Item 3' },
      ]);
    });

    test('search: applied per-row', async () => {
      await seed(2);
      const app = express();
      app.use(express.json());
      app.use('/items', search(Item, { serialize_record: chip }));

      const res = await request(app).post('/items/search').send({});
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([
        { id: 1, label: 'Item 1' },
        { id: 2, label: 'Item 2' },
      ]);
    });

    test('single: applied once to the record, envelope preserved', async () => {
      await seed(1);
      const app = express();
      app.use(express.json());
      app.use('/items', single(Item, { serialize_record: chip }));

      const res = await request(app).get('/items/1');
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.record).toEqual({ id: 1, label: 'Item 1' });
    });

    test('the same serializer is reused across list and single', async () => {
      await seed(1);
      const app = express();
      app.use(express.json());
      app.use('/items', list(Item, { serialize_record: chip }));
      app.use('/items', single(Item, { serialize_record: chip }));

      const listed = await request(app).get('/items');
      const got = await request(app).get('/items/1');
      expect(listed.body.data[0]).toEqual({ id: 1, label: 'Item 1' });
      expect(got.body.record).toEqual({ id: 1, label: 'Item 1' });
    });

    test('receives the context as the second argument', async () => {
      await seed(1);
      const app = express();
      app.use(express.json());
      app.use(
        '/items',
        list(Item, {
          serialize_record: (record, context) => ({
            id: record.id,
            op: context.operationType,
            method: context.req.method,
          }),
        })
      );

      const res = await request(app).get('/items');
      expect(res.body.data[0]).toEqual({ id: 1, op: 'list', method: 'GET' });
    });

    test('async per-record serializer is awaited', async () => {
      await seed(2);
      const app = express();
      app.use(express.json());
      app.use(
        '/items',
        list(Item, {
          serialize_record: async (record) => {
            await Promise.resolve();
            return { id: record.id };
          },
        })
      );

      const res = await request(app).get('/items');
      expect(res.body.data).toEqual([{ id: 1 }, { id: 2 }]);
    });

    test('composes with an envelope serializer (record first, then envelope)', async () => {
      await seed(2);
      const app = express();
      app.use(express.json());
      app.use(
        '/items',
        list(Item, {
          serialize_record: chip,
          serialize: (req, context) => ({
            results: context.payload.data,
            total: context.payload.data.length,
          }),
        })
      );

      const res = await request(app).get('/items');
      expect(res.body).toEqual({
        results: [
          { id: 1, label: 'Item 1' },
          { id: 2, label: 'Item 2' },
        ],
        total: 2,
      });
    });

    test('throws when serialize_record is not a function', () => {
      expect(() => list(Item, { serialize_record: 'nope' })).toThrow(
        /serialize_record must be a function/
      );
    });

    test('configurable via create_apialize and reused across operations', async () => {
      await seed(1);
      const apialize = create_apialize({
        default: { serialize_record: chip },
      });

      const app = express();
      app.use(express.json());
      app.use('/items', apialize.crud(Item));

      const listed = await request(app).get('/items');
      expect(listed.body.data[0]).toEqual({ id: 1, label: 'Item 1' });

      const got = await request(app).get('/items/1');
      expect(got.body.record).toEqual({ id: 1, label: 'Item 1' });
    });
  });

  describe('create_apialize + crud', () => {
    test('default-block serialize applies to every operation', async () => {
      await seed(2);
      const apialize = create_apialize({
        default: {
          serialize: (req, context) => ({
            envelope: 'custom',
            operation: context.operationType,
            payload: context.payload,
          }),
        },
      });

      const app = express();
      app.use(express.json());
      app.use('/items', apialize.list(Item));
      app.use('/items', apialize.single(Item));

      const listed = await request(app).get('/items');
      expect(listed.body.envelope).toBe('custom');
      expect(listed.body.operation).toBe('list');
      expect(listed.body.payload.data.length).toBe(2);

      const got = await request(app).get('/items/1');
      expect(got.body.operation).toBe('single');
      expect(got.body.payload.record.id).toBe(1);
    });

    test('per-operation serialize overrides the default block', async () => {
      await seed(1);
      const apialize = create_apialize({
        default: { serialize: () => ({ from: 'default' }) },
        single: { serialize: () => ({ from: 'single' }) },
      });

      const app = express();
      app.use(express.json());
      app.use('/items', apialize.list(Item));
      app.use('/items', apialize.single(Item));

      expect((await request(app).get('/items')).body).toEqual({
        from: 'default',
      });
      expect((await request(app).get('/items/1')).body).toEqual({
        from: 'single',
      });
    });

    test('call-site serialize overrides the instance default', async () => {
      await seed(1);
      const apialize = create_apialize({
        default: { serialize: () => ({ from: 'instance' }) },
      });

      const app = express();
      app.use(express.json());
      app.use(
        '/items',
        apialize.list(Item, { serialize: () => ({ from: 'call-site' }) })
      );

      expect((await request(app).get('/items')).body).toEqual({
        from: 'call-site',
      });
    });

    test('crud serialize applies to all mounted operations with operationType', async () => {
      await seed(1);
      const app = express();
      app.use(express.json());
      app.use(
        '/items',
        crud(Item, {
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
});
