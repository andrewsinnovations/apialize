const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const apializeModule = require('../../src');
const { create_apialize, createApialize } = apializeModule;

// `create_apialize` is the documented name; `createApialize` is kept as a
// historical alias for the same factory.

describe('create_apialize / createApialize alias', () => {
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

  test('both names are exported and are the same function', () => {
    expect(typeof create_apialize).toBe('function');
    expect(typeof createApialize).toBe('function');
    expect(create_apialize).toBe(createApialize);
  });

  test('create_apialize builds a working instance', async () => {
    const apialize = create_apialize({ list: { default_page_size: 1 } });

    const app = express();
    app.use(bodyParser.json());
    app.use('/items', apialize.list(Item));

    const res = await request(app).get('/items');

    expect(res.status).toBe(200);
    expect(res.body.meta.paging.size).toBe(1);
    expect(res.body.data).toHaveLength(1);
  });

  test('instances from either name behave identically', async () => {
    const config = { list: { default_page_size: 1 } };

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
