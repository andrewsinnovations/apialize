const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { list, single, create, destroy, search } = require('../../src');

async function build({
  paranoid = true,
  listOptions = {},
  singleOptions = {},
  destroyOptions = {},
  searchOptions = {},
} = {}) {
  const sequelize = new Sequelize('sqlite::memory:', { logging: false });
  const Item = sequelize.define(
    'Item',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      name: { type: DataTypes.STRING(100), allowNull: false },
    },
    {
      tableName: 'paranoid_items',
      timestamps: true,
      paranoid,
    }
  );
  await sequelize.sync({ force: true });

  const app = express();
  app.use(bodyParser.json());
  app.use('/items', create(Item));
  app.use('/items', list(Item, listOptions));
  app.use('/items', search(Item, searchOptions));
  app.use('/items', single(Item, singleOptions));
  app.use('/items', destroy(Item, destroyOptions));

  return { sequelize, Item, app };
}

async function seed(app, names) {
  const ids = [];
  for (const name of names) {
    const res = await request(app).post('/items').send({ name });
    ids.push(res.body.id);
  }
  return ids;
}

describe('paranoid (soft-delete) awareness', () => {
  let sequelize;

  afterEach(async () => {
    if (sequelize) {
      await sequelize.close();
      sequelize = null;
    }
  });

  describe('destroy on a paranoid model', () => {
    test('soft-deletes by default; row remains with deletedAt set', async () => {
      const { sequelize: s, Item, app } = await build();
      sequelize = s;

      const [id] = await seed(app, ['A']);

      const del = await request(app).delete(`/items/${id}`);
      expect(del.status).toBe(200);
      expect(del.body).toMatchObject({ success: true });

      // Without paranoid:false, Sequelize won't return the row
      const stillVisible = await Item.findByPk(id);
      expect(stillVisible).toBeNull();

      // With paranoid:false, the row is still there and has deletedAt
      const found = await Item.findByPk(id, { paranoid: false });
      expect(found).not.toBeNull();
      expect(found.deletedAt).toBeTruthy();
    });

    test('api:force=1 hard-deletes when allow_force_destroy is true', async () => {
      const { sequelize: s, Item, app } = await build({
        destroyOptions: { allow_force_destroy: true },
      });
      sequelize = s;

      const [id] = await seed(app, ['A']);

      const del = await request(app).delete(`/items/${id}?api:force=1`);
      expect(del.status).toBe(200);

      const found = await Item.findByPk(id, { paranoid: false });
      expect(found).toBeNull();
    });

    test('api:force=1 is ignored when allow_force_destroy is false (default)', async () => {
      const { sequelize: s, Item, app } = await build();
      sequelize = s;

      const [id] = await seed(app, ['A']);

      const del = await request(app).delete(`/items/${id}?api:force=1`);
      expect(del.status).toBe(200);

      // Still soft-deleted
      const found = await Item.findByPk(id, { paranoid: false });
      expect(found).not.toBeNull();
      expect(found.deletedAt).toBeTruthy();
    });

    test('api:force=1 is ignored on a non-paranoid model (no error)', async () => {
      const { sequelize: s, Item, app } = await build({
        paranoid: false,
        destroyOptions: { allow_force_destroy: true },
      });
      sequelize = s;

      const [id] = await seed(app, ['A']);

      const del = await request(app).delete(`/items/${id}?api:force=1`);
      expect(del.status).toBe(200);

      const found = await Item.findByPk(id);
      expect(found).toBeNull();
    });
  });

  describe('list on a paranoid model', () => {
    test('excludes soft-deleted rows by default', async () => {
      const { sequelize: s, app } = await build();
      sequelize = s;

      const [id1] = await seed(app, ['A', 'B', 'C']);
      await request(app).delete(`/items/${id1}`);

      const res = await request(app).get('/items');
      expect(res.status).toBe(200);
      expect(res.body.data.map((r) => r.name).sort()).toEqual(['B', 'C']);
      expect(res.body.meta.paging.count).toBe(2);
    });

    test('api:include_deleted=1 is ignored by default (must be opted in)', async () => {
      const { sequelize: s, app } = await build();
      sequelize = s;

      const [id1] = await seed(app, ['A', 'B', 'C']);
      await request(app).delete(`/items/${id1}`);

      const res = await request(app).get('/items?api:include_deleted=1');
      expect(res.status).toBe(200);
      expect(res.body.data.map((r) => r.name).sort()).toEqual(['B', 'C']);
    });

    test('api:include_deleted=1 returns soft-deleted rows when allow_include_deleted: true', async () => {
      const { sequelize: s, app } = await build({
        listOptions: { allow_include_deleted: true },
      });
      sequelize = s;

      const [id1] = await seed(app, ['A', 'B', 'C']);
      await request(app).delete(`/items/${id1}`);

      const res = await request(app).get('/items?api:include_deleted=1');
      expect(res.status).toBe(200);
      expect(res.body.data.map((r) => r.name).sort()).toEqual([
        'A',
        'B',
        'C',
      ]);
      expect(res.body.meta.paging.count).toBe(3);
    });

    test('api:include_deleted is reserved (not treated as a filter)', async () => {
      const { sequelize: s, app } = await build();
      sequelize = s;

      await seed(app, ['A', 'B']);

      // Bogus value shouldn't 400 or be applied as filter
      const res = await request(app).get('/items?api:include_deleted=0');
      expect(res.status).toBe(200);
      expect(res.body.data.length).toBe(2);
    });

    test('allow_include_deleted: false suppresses the opt-in (even if explicitly set)', async () => {
      const { sequelize: s, app } = await build({
        listOptions: { allow_include_deleted: false },
      });
      sequelize = s;

      const [id1] = await seed(app, ['A', 'B']);
      await request(app).delete(`/items/${id1}`);

      const res = await request(app).get('/items?api:include_deleted=1');
      expect(res.status).toBe(200);
      expect(res.body.data.map((r) => r.name)).toEqual(['B']);
    });

    test('include_deleted is inert on a non-paranoid model', async () => {
      const { sequelize: s, app } = await build({ paranoid: false });
      sequelize = s;

      await seed(app, ['A', 'B']);

      const res = await request(app).get('/items?api:include_deleted=1');
      expect(res.status).toBe(200);
      expect(res.body.data.length).toBe(2);
    });
  });

  describe('search on a paranoid model', () => {
    test('include_deleted in body is ignored by default (must be opted in)', async () => {
      const { sequelize: s, app } = await build();
      sequelize = s;

      const [id1] = await seed(app, ['A', 'B', 'C']);
      await request(app).delete(`/items/${id1}`);

      const res = await request(app)
        .post('/items/search')
        .send({ include_deleted: true });
      expect(res.body.data.map((r) => r.name).sort()).toEqual(['B', 'C']);
    });

    test('include_deleted in body returns soft-deleted rows when allow_include_deleted: true', async () => {
      const { sequelize: s, app } = await build({
        searchOptions: { allow_include_deleted: true },
      });
      sequelize = s;

      const [id1] = await seed(app, ['A', 'B', 'C']);
      await request(app).delete(`/items/${id1}`);

      const without = await request(app).post('/items/search').send({});
      expect(without.body.data.map((r) => r.name).sort()).toEqual([
        'B',
        'C',
      ]);

      const withDeleted = await request(app)
        .post('/items/search')
        .send({ include_deleted: true });
      expect(withDeleted.body.data.map((r) => r.name).sort()).toEqual([
        'A',
        'B',
        'C',
      ]);
    });

    test('api:include_deleted=1 query param also works on search when opted in', async () => {
      const { sequelize: s, app } = await build({
        searchOptions: { allow_include_deleted: true },
      });
      sequelize = s;

      const [id1] = await seed(app, ['A', 'B', 'C']);
      await request(app).delete(`/items/${id1}`);

      const res = await request(app)
        .post('/items/search?api:include_deleted=1')
        .send({});
      expect(res.body.data.map((r) => r.name).sort()).toEqual([
        'A',
        'B',
        'C',
      ]);
    });
  });

  describe('single on a paranoid model', () => {
    test('returns 404 for soft-deleted row by default', async () => {
      const { sequelize: s, app } = await build();
      sequelize = s;

      const [id] = await seed(app, ['A']);
      await request(app).delete(`/items/${id}`);

      const res = await request(app).get(`/items/${id}`);
      expect(res.status).toBe(404);
    });

    test('api:include_deleted=1 is ignored by default (must be opted in)', async () => {
      const { sequelize: s, app } = await build();
      sequelize = s;

      const [id] = await seed(app, ['A']);
      await request(app).delete(`/items/${id}`);

      const res = await request(app).get(
        `/items/${id}?api:include_deleted=1`
      );
      expect(res.status).toBe(404);
    });

    test('api:include_deleted=1 returns the soft-deleted row when allow_include_deleted: true', async () => {
      const { sequelize: s, app } = await build({
        singleOptions: { allow_include_deleted: true },
      });
      sequelize = s;

      const [id] = await seed(app, ['A']);
      await request(app).delete(`/items/${id}`);

      const res = await request(app).get(
        `/items/${id}?api:include_deleted=1`
      );
      expect(res.status).toBe(200);
      expect(res.body.record).toMatchObject({ id, name: 'A' });
    });

    test('HEAD: 404 by default; api:include_deleted=1 also 404 unless opted in', async () => {
      const { sequelize: s, app } = await build();
      sequelize = s;

      const [id] = await seed(app, ['A']);
      await request(app).delete(`/items/${id}`);

      const plain = await request(app).head(`/items/${id}`);
      expect(plain.status).toBe(404);

      // Default: opt-in flag NOT set, so include_deleted is ignored
      const withFlag = await request(app).head(
        `/items/${id}?api:include_deleted=1`
      );
      expect(withFlag.status).toBe(404);
    });

    test('HEAD: with allow_include_deleted: true, include_deleted returns 200', async () => {
      const { sequelize: s, app } = await build({
        singleOptions: { allow_include_deleted: true },
      });
      sequelize = s;

      const [id] = await seed(app, ['A']);
      await request(app).delete(`/items/${id}`);

      const without = await request(app).head(`/items/${id}`);
      expect(without.status).toBe(404);

      const withDeleted = await request(app).head(
        `/items/${id}?api:include_deleted=1`
      );
      expect(withDeleted.status).toBe(200);
    });

    test('allow_include_deleted: false suppresses the opt-in (explicit form)', async () => {
      const { sequelize: s, app } = await build({
        singleOptions: { allow_include_deleted: false },
      });
      sequelize = s;

      const [id] = await seed(app, ['A']);
      await request(app).delete(`/items/${id}`);

      const res = await request(app).get(
        `/items/${id}?api:include_deleted=1`
      );
      expect(res.status).toBe(404);
    });
  });
});
