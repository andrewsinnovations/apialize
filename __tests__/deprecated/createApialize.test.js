const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const apializeModule = require('../../src');
const { create_apialize, createApialize } = apializeModule;
const { setWarningObserver, resetWarnings } = require('../../src/logger');
const { resetDeprecationWarnings } = require('../../src/optionAliases');

// `createApialize` is the documented name; `create_apialize` is the deprecated
// spelling, kept working for existing callers and reported when used.

// Deprecation warnings are captured, never written to stderr, during these tests.
beforeEach(() => setWarningObserver(() => {}));
afterEach(() => setWarningObserver(null));

describe('createApialize and the deprecated create_apialize name', () => {
  let sequelize;
  let Item;

  beforeEach(async () => {
    sequelize = createTestDb();
    Item = sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING(50), allowNull: false },
      },
      { tableName: 'alias_items', timestamps: false },
    );
    await sequelize.sync({ force: true });
    await Item.bulkCreate([{ name: 'Alpha' }, { name: 'Bravo' }]);
  });

  afterEach(async () => {
    await sequelize.close();
  });

  test('both names are exported, and the deprecated one reports itself', () => {
    const seen = [];
    resetDeprecationWarnings();
    resetWarnings();
    setWarningObserver(key => seen.push(key));

    expect(typeof create_apialize).toBe('function');
    expect(typeof createApialize).toBe('function');

    create_apialize({});
    createApialize({});

    setWarningObserver(null);
    expect(seen).toEqual(['function:create_apialize']);
  });

  test('the deprecated name builds a working instance', async () => {
    const apialize = create_apialize({ list: { defaultPageSize: 1 } });

    const app = express();
    app.use(bodyParser.json());
    app.use('/items', apialize.list(Item));

    const res = await request(app).get('/items');

    expect(res.status).toBe(200);
    expect(res.body.meta.paging.size).toBe(1);
    expect(res.body.data).toHaveLength(1);
  });

  test('instances built from either name behave identically', async () => {
    const config = { list: { defaultPageSize: 1 } };

    const app = express();
    app.use(bodyParser.json());
    app.use('/snake', create_apialize(config).list(Item));
    app.use('/camel', createApialize(config).list(Item));

    const snake = await request(app).get('/snake');
    const camel = await request(app).get('/camel');

    expect(snake.body).toEqual(camel.body);
  });

  test('both names expose the same instance surface', () => {
    const snake = create_apialize({});
    const camel = createApialize({});

    expect(Object.keys(snake).sort()).toEqual(Object.keys(camel).sort());
    expect(Object.keys(snake)).toEqual(
      expect.arrayContaining([
        'crud',
        'list',
        'single',
        'create',
        'update',
        'patch',
        'destroy',
        'search',
        'action',
        'defaults',
      ]),
    );
  });
});
