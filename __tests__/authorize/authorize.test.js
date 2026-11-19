const express = require('express');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const {
  list,
  single,
  create,
  destroy,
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

const allow = () => true;
const deny = () => false;

describe('authorize option', () => {
  let sequelize;
  let Item;

  beforeEach(async () => {
    ({ sequelize, Item } = buildModel());
    await sequelize.sync({ force: true });
    await Item.bulkCreate([{ name: 'A' }, { name: 'B' }]);
  });

  afterEach(async () => {
    await sequelize.close();
  });

  describe('per-endpoint', () => {
    test('allows the call when authorize returns true', async () => {
      const app = express();
      app.use(express.json());
      app.use('/items', list(Item, { authorize: allow }));

      const res = await request(app).get('/items');
      expect(res.status).toBe(200);
      expect(res.body.data.length).toBe(2);
    });

    test('denies with 403 Forbidden when authorize returns false', async () => {
      const app = express();
      app.use(express.json());
      app.use('/items', list(Item, { authorize: deny }));

      const res = await request(app).get('/items');
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ success: false, error: 'Forbidden' });
    });

    test('receives (req, context)', async () => {
      let seen = null;
      const app = express();
      app.use(express.json());
      app.use(
        '/items',
        list(Item, {
          authorize: (req, context) => {
            seen = { method: req.method, op: context.operationType };
            return true;
          },
        })
      );

      await request(app).get('/items');
      expect(seen).toEqual({ method: 'GET', op: 'list' });
    });

    test('async authorize is awaited', async () => {
      const app = express();
      app.use(express.json());
      app.use(
        '/items',
        list(Item, {
          authorize: async () => {
            await Promise.resolve();
            return false;
          },
        })
      );

      const res = await request(app).get('/items');
      expect(res.status).toBe(403);
    });

    test('a falsy (non-boolean) return fails closed', async () => {
      const app = express();
      app.use(express.json());
      app.use('/items', list(Item, { authorize: () => undefined }));

      const res = await request(app).get('/items');
      expect(res.status).toBe(403);
    });

    test('denial runs before pre hooks and any query', async () => {
      const preRan = jest.fn();
      const app = express();
      app.use(express.json());
      app.use('/items', list(Item, { authorize: deny, pre: preRan }));

      const res = await request(app).get('/items');
      expect(res.status).toBe(403);
      expect(preRan).not.toHaveBeenCalled();
    });

    test('denied create does not write a record', async () => {
      const app = express();
      app.use(express.json());
      app.use('/items', create(Item, { authorize: deny }));

      const res = await request(app).post('/items').send({ name: 'Nope' });
      expect(res.status).toBe(403);

      const count = await Item.count();
      expect(count).toBe(2); // unchanged
    });

    test('allowed create still returns 201', async () => {
      const app = express();
      app.use(express.json());
      app.use('/items', create(Item, { authorize: allow }));

      const res = await request(app).post('/items').send({ name: 'Yes' });
      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
    });

    test('denied destroy leaves the record', async () => {
      const app = express();
      app.use(express.json());
      app.use('/items', destroy(Item, { authorize: deny }));

      const res = await request(app).delete('/items/1');
      expect(res.status).toBe(403);
      expect(await Item.count()).toBe(2);
    });

    test('throws when authorize is not a function', () => {
      expect(() => list(Item, { authorize: 'nope' })).toThrow(
        /authorize must be a function/
      );
    });
  });

  describe('single GET and HEAD', () => {
    test('GET is denied with 403', async () => {
      const app = express();
      app.use(express.json());
      app.use('/items', single(Item, { authorize: deny }));

      const res = await request(app).get('/items/1');
      expect(res.status).toBe(403);
    });

    test('HEAD is denied with 403', async () => {
      const app = express();
      app.use(express.json());
      app.use('/items', single(Item, { authorize: deny }));

      const res = await request(app).head('/items/1');
      expect(res.status).toBe(403);
    });

    test('HEAD is allowed (200) when authorized and the record exists', async () => {
      const app = express();
      app.use(express.json());
      app.use('/items', single(Item, { authorize: allow }));

      const res = await request(app).head('/items/1');
      expect(res.status).toBe(200);
    });
  });

  describe('create_apialize + crud', () => {
    test('default-block authorize applies to every operation', async () => {
      const apialize = create_apialize({ default: { authorize: deny } });

      const app = express();
      app.use(express.json());
      app.use('/items', apialize.list(Item));
      app.use('/items', apialize.single(Item));

      expect((await request(app).get('/items')).status).toBe(403);
      expect((await request(app).get('/items/1')).status).toBe(403);
    });

    test('per-operation authorize overrides the default block', async () => {
      const apialize = create_apialize({
        default: { authorize: deny },
        list: { authorize: allow },
      });

      const app = express();
      app.use(express.json());
      app.use('/items', apialize.list(Item));
      app.use('/items', apialize.single(Item));

      expect((await request(app).get('/items')).status).toBe(200);
      expect((await request(app).get('/items/1')).status).toBe(403);
    });

    test('call-site authorize overrides the instance default', async () => {
      const apialize = create_apialize({ default: { authorize: deny } });

      const app = express();
      app.use(express.json());
      app.use('/items', apialize.list(Item, { authorize: allow }));

      expect((await request(app).get('/items')).status).toBe(200);
    });

    test('authorize can inspect the request (e.g. a header/role)', async () => {
      const apialize = create_apialize({
        default: {
          authorize: (req) => req.headers['x-role'] === 'admin',
        },
      });

      const app = express();
      app.use(express.json());
      app.use('/items', apialize.crud(Item));

      const denied = await request(app).get('/items');
      expect(denied.status).toBe(403);

      const allowed = await request(app).get('/items').set('x-role', 'admin');
      expect(allowed.status).toBe(200);
      expect(allowed.body.data.length).toBe(2);
    });

    test('crud authorize applies to all mounted operations', async () => {
      const app = express();
      app.use(express.json());
      app.use('/items', crud(Item, { authorize: deny }));

      expect((await request(app).get('/items')).status).toBe(403);
      expect((await request(app).get('/items/1')).status).toBe(403);
      expect(
        (await request(app).post('/items').send({ name: 'X' })).status
      ).toBe(403);
      expect((await request(app).delete('/items/1')).status).toBe(403);
      expect(await Item.count()).toBe(2);
    });
  });
});
