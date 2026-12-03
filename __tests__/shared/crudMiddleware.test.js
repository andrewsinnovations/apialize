const express = require('express');
const request = require('supertest');
const { DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { crud } = require('../../src');

// crud passes its `middleware` and `routes` to each operation's `middleware`
// option. Middleware accumulates, so they run after the middleware from model
// configuration rather than replacing it.

describe('crud middleware and configured middleware', () => {
  let sequelize;
  let Item;
  let seen;

  const mark = name => (req, res, next) => {
    seen.push(name);
    next();
  };

  beforeAll(async () => {
    sequelize = createTestDb();
    Item = sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: DataTypes.STRING,
      },
      {
        tableName: 'crud_mw_items',
        timestamps: false,
        apialize: { default: { middleware: [mark('model')] } },
      },
    );
    await sequelize.sync({ force: true });
    await Item.create({ name: 'one' });
  });

  beforeEach(() => {
    seen = [];
  });

  afterAll(async () => {
    await sequelize.close();
  });

  function appWith(options) {
    const app = express();
    app.use(express.json());
    app.use('/items', crud(Item, options));
    return app;
  }

  test('without crud middleware, every operation keeps the model middleware', async () => {
    const app = appWith();

    await request(app).get('/items');
    await request(app).get('/items/1');

    expect(seen).toEqual(['model', 'model']);
  });

  test('a routes entry runs after the model middleware, for that operation only', async () => {
    const app = appWith({ routes: { list: [mark('cache')] } });

    await request(app).get('/items');
    await request(app).get('/items/1');

    expect(seen).toEqual(['model', 'cache', 'model']);
  });

  test('shared middleware runs before route middleware', async () => {
    const app = appWith({ middleware: [mark('auth')], routes: { list: [mark('cache')] } });

    await request(app).get('/items');
    await request(app).get('/items/1');

    expect(seen).toEqual(['model', 'auth', 'cache', 'model', 'auth']);
  });
});
