const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const { create_apialize } = require('../../src');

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
    }
  );
}

describe('create_apialize', () => {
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
      expect(() => create_apialize('nope')).toThrow(/must be an object/);
      expect(() => create_apialize([])).toThrow(/must be an object/);
    });

    test('rejects unknown top-level keys', () => {
      expect(() => create_apialize({ serach: {} })).toThrow(/unknown key/);
    });

    test('rejects non-object operation blocks', () => {
      expect(() => create_apialize({ list: 25 })).toThrow(
        /must be an object of option defaults/
      );
    });

    test('exposes the resolved defaults', () => {
      const cfg = { default: { id_mapping: 'uuid' } };
      const apialize = create_apialize(cfg);
      expect(apialize.defaults).toBe(cfg);
    });
  });

  describe('default block applies across operations', () => {
    test('id_mapping from default is used by list and single', async () => {
      const apialize = create_apialize({ default: { id_mapping: 'uuid' } });

      const app = express();
      app.use(bodyParser.json());
      app.use('/widgets', apialize.list(Widget));
      app.use('/widgets', apialize.single(Widget));

      await seed(2);

      const listRes = await request(app).get('/widgets');
      expect(listRes.status).toBe(200);
      // id should be the uuid value, not the numeric primary key
      expect(listRes.body.data.map((r) => r.id).sort()).toEqual(['u-1', 'u-2']);

      const singleRes = await request(app).get('/widgets/u-1');
      expect(singleRes.status).toBe(200);
      expect(singleRes.body.record.id).toBe('u-1');
      expect(singleRes.body.record.uuid).toBeUndefined();
    });
  });

  describe('per-operation block', () => {
    test('search page-size defaults are applied (camelCase keys)', async () => {
      const apialize = create_apialize({
        search: { defaultPageSize: 25, maxPageSize: 200 },
      });

      const app = express();
      app.use(bodyParser.json());
      app.use('/widgets', apialize.search(Widget));

      await seed(30);

      // No page_size in body -> instance default of 25
      const res = await request(app).post('/widgets/search').send({});
      expect(res.status).toBe(200);
      expect(res.body.data.length).toBe(25);
      expect(res.body.meta.paging.size).toBe(25);
    });

    test('list page-size defaults are applied (snake_case keys)', async () => {
      const apialize = create_apialize({
        list: { default_page_size: 10 },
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
      const apialize = create_apialize({ list: { default_page_size: 5 } });

      const app = express();
      app.use(bodyParser.json());
      app.use('/widgets', apialize.list(Widget, { default_page_size: 3 }));

      await seed(8);

      const res = await request(app).get('/widgets');
      expect(res.status).toBe(200);
      expect(res.body.data.length).toBe(3);
    });

    test('model apialize config overrides instance defaults', async () => {
      const Gadget = defineModel(sequelize, 'Gadget', 'gadgets', {
        list: { default: { default_page_size: 4 } },
      });
      await Gadget.sync({ force: true });
      for (let i = 1; i <= 10; i++) {
        await Gadget.create({ uuid: `g-${i}`, name: `Gadget ${i}` });
      }

      const apialize = create_apialize({ list: { default_page_size: 7 } });

      const app = express();
      app.use(bodyParser.json());
      app.use('/gadgets', apialize.list(Gadget));

      const res = await request(app).get('/gadgets');
      expect(res.status).toBe(200);
      // model-level config (4) wins over instance default (7)
      expect(res.body.data.length).toBe(4);
    });

    test('per-operation block overrides default block', async () => {
      const apialize = create_apialize({
        default: { default_page_size: 9 },
        list: { default_page_size: 2 },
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
      const apialize = create_apialize({ default: { id_mapping: 'uuid' } });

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
