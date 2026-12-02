const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { createApialize } = require('../../src');

function defineModel(sequelize, name, tableName, apialize) {
  return sequelize.define(
    name,
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      uuid: { type: DataTypes.STRING(50), unique: true, allowNull: false },
      name: { type: DataTypes.STRING(100), allowNull: false },
    },
    {
      tableName,
      timestamps: false,
      ...(apialize ? { apialize } : {}),
    },
  );
}

describe('createApialize', () => {
  let sequelize;
  let Widget;

  beforeAll(async () => {
    sequelize = createTestDb();
    Widget = defineModel(sequelize, 'Widget', 'widgets');
    await sequelize.sync({ force: true });
  });

  beforeEach(async () => {
    await Widget.destroy({ where: {} });
  });

  afterAll(async () => {
    await sequelize.close();
  });

  async function seed(count) {
    const rows = [];
    for (let i = 1; i <= count; i++) {
      rows.push({ uuid: `u-${i}`, name: `Widget ${i}` });
    }
    await Widget.bulkCreate(rows);
  }

  describe('configuration validation', () => {
    test('rejects a non-object config', () => {
      expect(() => createApialize('nope')).toThrow(/must be an object/);
      expect(() => createApialize([])).toThrow(/must be an object/);
    });

    test('rejects unknown top-level keys', () => {
      expect(() => createApialize({ serach: {} })).toThrow(/unknown key/);
    });

    test('rejects non-object operation blocks', () => {
      expect(() => createApialize({ list: 25 })).toThrow(/must be an object of option defaults/);
    });

    test('exposes the resolved defaults', () => {
      const cfg = { default: { idMapping: 'uuid' } };
      const apialize = createApialize(cfg);
      expect(apialize.defaults).toBe(cfg);
    });
  });

  describe('default block applies across operations', () => {
    test('idMapping from default is used by list and single', async () => {
      const apialize = createApialize({ default: { idMapping: 'uuid' } });

      const app = express();
      app.use(bodyParser.json());
      app.use('/widgets', apialize.list(Widget));
      app.use('/widgets', apialize.single(Widget));

      await seed(2);

      const listRes = await request(app).get('/widgets');
      expect(listRes.status).toBe(200);
      // id should be the uuid value, not the numeric primary key
      expect(listRes.body.data.map(r => r.id).sort()).toEqual(['u-1', 'u-2']);

      const singleRes = await request(app).get('/widgets/u-1');
      expect(singleRes.status).toBe(200);
      expect(singleRes.body.record.id).toBe('u-1');
      expect(singleRes.body.record.uuid).toBeUndefined();
    });
  });

  describe('per-operation block', () => {
    test('search page-size defaults are applied (camelCase keys)', async () => {
      const apialize = createApialize({
        search: { defaultPageSize: 25, maxPageSize: 200 },
      });

      const app = express();
      app.use(bodyParser.json());
      app.use('/widgets', apialize.search(Widget));

      await seed(30);

      // No pageSize in body -> instance default of 25
      const res = await request(app).post('/widgets/search').send({});
      expect(res.status).toBe(200);
      expect(res.body.data.length).toBe(25);
      expect(res.body.meta.paging.size).toBe(25);
    });

    test('list page-size defaults are applied', async () => {
      const apialize = createApialize({
        list: { defaultPageSize: 10 },
      });

      const app = express();
      app.use(bodyParser.json());
      app.use('/widgets', apialize.list(Widget));

      await seed(15);

      const res = await request(app).get('/widgets');
      expect(res.status).toBe(200);
      expect(res.body.data.length).toBe(10);
    });
  });

  describe('precedence', () => {
    test('call-site options override instance defaults', async () => {
      const apialize = createApialize({ list: { defaultPageSize: 5 } });

      const app = express();
      app.use(bodyParser.json());
      app.use('/widgets', apialize.list(Widget, { defaultPageSize: 3 }));

      await seed(8);

      const res = await request(app).get('/widgets');
      expect(res.status).toBe(200);
      expect(res.body.data.length).toBe(3);
    });

    test('model apialize config overrides instance defaults', async () => {
      const Gadget = defineModel(sequelize, 'Gadget', 'gadgets', {
        list: { default: { defaultPageSize: 4 } },
      });
      await Gadget.sync({ force: true });
      for (let i = 1; i <= 10; i++) {
        await Gadget.create({ uuid: `g-${i}`, name: `Gadget ${i}` });
      }

      const apialize = createApialize({ list: { defaultPageSize: 7 } });

      const app = express();
      app.use(bodyParser.json());
      app.use('/gadgets', apialize.list(Gadget));

      const res = await request(app).get('/gadgets');
      expect(res.status).toBe(200);
      // model-level config (4) wins over instance default (7)
      expect(res.body.data.length).toBe(4);
    });

    test('per-operation block overrides default block', async () => {
      const apialize = createApialize({
        default: { defaultPageSize: 9 },
        list: { defaultPageSize: 2 },
      });

      const app = express();
      app.use(bodyParser.json());
      app.use('/widgets', apialize.list(Widget));

      await seed(6);

      const res = await request(app).get('/widgets');
      expect(res.status).toBe(200);
      expect(res.body.data.length).toBe(2);
    });
  });

  describe('crud()', () => {
    test('threads instance defaults into every mounted operation', async () => {
      const apialize = createApialize({ default: { idMapping: 'uuid' } });

      const app = express();
      app.use(bodyParser.json());
      app.use('/widgets', apialize.crud(Widget));

      await seed(1);

      const listRes = await request(app).get('/widgets');
      expect(listRes.status).toBe(200);
      expect(listRes.body.data[0].id).toBe('u-1');

      const singleRes = await request(app).get('/widgets/u-1');
      expect(singleRes.status).toBe(200);
      expect(singleRes.body.record.id).toBe('u-1');
    });
  });
});
