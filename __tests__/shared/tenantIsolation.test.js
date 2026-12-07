const express = require('express');
const request = require('supertest');
const { DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { list, search, single, update, patch, destroy } = require('../../src');

// A tenant condition, wherever it is set, is ANDed with every other condition
// on the query. Nothing set later or by the client replaces it:
// - modelOptions.where with applyWhere, in either mode
// - applyWhere conditions on a list with flattening, when the client filters
// - a model's default scope or a modelOptions scope, when the client or an
//   applyWhere fallback sets a condition on the same field (Sequelize's default
//   merge lets the query's condition replace the scope's)

describe('tenant conditions cannot be replaced', () => {
  let sequelize;
  let Item;
  let ScopedItem;
  let Person;
  let Names;

  beforeAll(async () => {
    sequelize = createTestDb();
    const attributes = {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      tenant_id: DataTypes.INTEGER,
      status: DataTypes.STRING,
    };
    Item = sequelize.define('Item', attributes, {
      tableName: 'tenant_items',
      timestamps: false,
      scopes: { tenant: id => ({ where: { tenant_id: id } }) },
    });
    ScopedItem = sequelize.define('ScopedItem', attributes, {
      tableName: 'tenant_items',
      timestamps: false,
      defaultScope: { where: { tenant_id: 1 } },
    });
    Person = sequelize.define(
      'Person',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        tenant_id: DataTypes.INTEGER,
        login: DataTypes.STRING,
      },
      { tableName: 'tenant_people', timestamps: false },
    );
    Names = sequelize.define(
      'Names',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        person_id: DataTypes.INTEGER,
        first_name: DataTypes.STRING,
      },
      { tableName: 'tenant_names', timestamps: false },
    );
    Person.hasOne(Names, { foreignKey: 'person_id', as: 'Names' });
    await sequelize.sync({ force: true });
  });

  beforeEach(async () => {
    await Item.destroy({ where: {} });
    await Names.destroy({ where: {} });
    await Person.destroy({ where: {} });
    await Item.bulkCreate([
      { id: 1, tenant_id: 1, status: 'open' },
      { id: 2, tenant_id: 2, status: 'open' },
      { id: 3, tenant_id: 1, status: 'closed' },
    ]);
    await Person.bulkCreate([
      { id: 1, tenant_id: 1, login: 'a' },
      { id: 2, tenant_id: 2, login: 'b' },
    ]);
    await Names.bulkCreate([
      { person_id: 1, first_name: 'X' },
      { person_id: 2, first_name: 'X' },
    ]);
  });

  afterAll(async () => {
    await sequelize.close();
  });

  const tenant1 = { where: { tenant_id: 1 } };
  const ids = res => res.body.data.map(row => row.id).sort();

  function appWith(mount) {
    const app = express();
    app.use(express.json());
    mount(app);
    return app;
  }

  describe('modelOptions.where and applyWhere', () => {
    test('list and search keep an applyWhere condition', async () => {
      const options = { pre: c => c.applyWhere({ status: 'closed' }) };
      const app = appWith(a => {
        a.use('/items', list(Item, options, tenant1));
        a.use('/items', search(Item, options, tenant1));
      });

      expect(ids(await request(app).get('/items'))).toEqual([3]);
      expect(ids(await request(app).post('/items/search').send({}))).toEqual([3]);
    });

    test('list and search keep modelOptions.where under an applyWhere fallback on its field', async () => {
      const options = { pre: c => c.applyWhere({ tenant_id: 2 }, { mode: 'fallback' }) };
      const app = appWith(a => {
        a.use('/items', list(Item, options, tenant1));
        a.use('/items', search(Item, options, tenant1));
      });

      expect(ids(await request(app).get('/items'))).toEqual([]);
      expect(ids(await request(app).post('/items/search').send({}))).toEqual([]);
    });
  });

  test('a list with flattening keeps applyWhere conditions when the client filters', async () => {
    const app = appWith(a =>
      a.use(
        '/people',
        list(Person, {
          flattening: { model: Names, as: 'Names', attributes: ['first_name'] },
          pre: c => c.applyWhere({ tenant_id: 1 }),
        }),
      ),
    );

    expect(ids(await request(app).get('/people'))).toEqual([1]);
    expect(ids(await request(app).get('/people?login:neq=zzz'))).toEqual([1]);
    expect(ids(await request(app).get('/people?first_name=X'))).toEqual([1]);
  });

  describe('scopes', () => {
    test('a client filter cannot replace the default scope', async () => {
      const app = appWith(a => {
        a.use('/items', list(ScopedItem));
        a.use('/items', search(ScopedItem));
      });

      expect(ids(await request(app).get('/items'))).toEqual([1, 3]);
      expect(ids(await request(app).get('/items?tenant_id=2'))).toEqual([]);
      expect(
        ids(
          await request(app)
            .post('/items/search')
            .send({ filtering: { tenant_id: 2 } }),
        ),
      ).toEqual([]);
      expect(ids(await request(app).get('/items?status=open'))).toEqual([1]);
    });

    test('a client filter cannot replace a modelOptions scope', async () => {
      const scoped = { scopes: [{ name: 'tenant', args: [1] }] };
      const app = appWith(a => {
        a.use('/items', list(Item, {}, scoped));
        a.use('/items', search(Item, {}, scoped));
      });

      expect(ids(await request(app).get('/items'))).toEqual([1, 3]);
      expect(ids(await request(app).get('/items?tenant_id=2'))).toEqual([]);
      expect(
        ids(
          await request(app)
            .post('/items/search')
            .send({ filtering: { tenant_id: 2 } }),
        ),
      ).toEqual([]);
    });

    test('an applyWhere fallback cannot replace the default scope on any operation', async () => {
      const options = { pre: c => c.applyWhere({ tenant_id: 2 }, { mode: 'fallback' }) };
      const app = appWith(a => {
        a.use('/items', list(ScopedItem, options));
        a.use('/items', single(ScopedItem, options));
        a.use('/items', update(ScopedItem, options));
        a.use('/items', patch(ScopedItem, options));
        a.use('/items', destroy(ScopedItem, options));
      });

      expect(ids(await request(app).get('/items'))).toEqual([]);
      expect((await request(app).get('/items/2')).status).toBe(404);
      expect((await request(app).put('/items/2').send({ status: 'x' })).status).toBe(404);
      expect((await request(app).patch('/items/2').send({ status: 'x' })).status).toBe(404);
      expect((await request(app).delete('/items/2')).status).toBe(404);
      expect(await Item.findByPk(2).then(item => item.status)).toBe('open');
    });

    test('the default scope still applies to records of its own tenant', async () => {
      const app = appWith(a => {
        a.use('/items', single(ScopedItem));
        a.use('/items', patch(ScopedItem));
      });

      expect((await request(app).get('/items/1')).status).toBe(200);
      expect((await request(app).get('/items/2')).status).toBe(404);
      expect((await request(app).patch('/items/1').send({ status: 'done' })).status).toBe(200);
      expect((await request(app).patch('/items/2').send({ status: 'done' })).status).toBe(404);
    });
  });
});
