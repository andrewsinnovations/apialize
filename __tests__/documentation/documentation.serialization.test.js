/**
 * Documentation Examples Test: serialization.md
 *
 * Mirrors every code sample in documentation/serialization.md to prove the
 * documented `serialize_record` (per-record) and `serialize` (envelope)
 * behavior is accurate.
 */

const express = require('express');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const { list, crud, create_apialize } = require('../../src');

describe('Documentation: serialization.md', () => {
  let sequelize;
  let Product;

  beforeEach(async () => {
    sequelize = createTestDb();
    Product = sequelize.define(
      'Product',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING(100), allowNull: false },
        price: { type: DataTypes.INTEGER },
      },
      { tableName: 'products', timestamps: false }
    );
    await sequelize.sync({ force: true });
    await Product.bulkCreate([
      { name: 'Alpha', price: 10 },
      { name: 'Beta', price: 20 },
    ]);
  });

  afterEach(async () => {
    await sequelize.close();
  });

  describe('Default envelopes', () => {
    test('list returns { success, meta, data }', async () => {
      const app = express();
      app.use(express.json());
      app.use('/products', list(Product));

      const res = await request(app).get('/products');
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.meta).toBeDefined();
      expect(res.body.data).toEqual([
        { id: 1, name: 'Alpha', price: 10 },
        { id: 2, name: 'Beta', price: 20 },
      ]);
    });
  });

  describe('Per-record serialization (serialize_record)', () => {
    test('one reused record-shaping function across list and single', async () => {
      const serializeProduct = (product) => ({
        id: product.id,
        title: product.name,
      });

      const apialize = create_apialize({
        default: { serialize_record: serializeProduct },
      });

      const app = express();
      app.use(express.json());
      app.use('/products', apialize.crud(Product));

      const listed = await request(app).get('/products');
      expect(listed.body.success).toBe(true);
      expect(listed.body.meta).toBeDefined();
      expect(listed.body.data).toEqual([
        { id: 1, title: 'Alpha' },
        { id: 2, title: 'Beta' },
      ]);

      const got = await request(app).get('/products/1');
      expect(got.body.success).toBe(true);
      expect(got.body.record).toEqual({ id: 1, title: 'Alpha' });
    });

    test('the context exposes operationType', async () => {
      const app = express();
      app.use(express.json());
      app.use(
        '/products',
        list(Product, {
          serialize_record: (record, context) => ({
            id: record.id,
            via: context.operationType,
          }),
        })
      );

      const res = await request(app).get('/products');
      expect(res.body.success).toBe(true);
      expect(res.body.data).toEqual([
        { id: 1, via: 'list' },
        { id: 2, via: 'list' },
      ]);
    });
  });

  describe('Envelope serialization (serialize)', () => {
    test('list envelope fully replaced', async () => {
      const app = express();
      app.use(express.json());
      app.use(
        '/products',
        list(Product, {
          serialize: (req, context) => ({
            ok: true,
            products: context.payload.data,
          }),
        })
      );

      const res = await request(app).get('/products');
      expect(res.body).toEqual({
        ok: true,
        products: [
          { id: 1, name: 'Alpha', price: 10 },
          { id: 2, name: 'Beta', price: 20 },
        ],
      });
    });

    test('crud serialize applies to every operation, branching on operationType', async () => {
      const app = express();
      app.use(express.json());
      app.use(
        '/products',
        crud(Product, {
          serialize: (req, context) => ({
            operation: context.operationType,
            payload: context.payload,
          }),
        })
      );

      const listed = await request(app).get('/products');
      expect(listed.body.operation).toBe('list');
      expect(listed.body.payload.data).toBeDefined();

      const created = await request(app)
        .post('/products')
        .send({ name: 'Gamma' });
      expect(created.status).toBe(201);
      expect(created.body.operation).toBe('create');
      expect(created.body.payload.id).toBeDefined();
    });
  });

  describe('Composing both', () => {
    test('serialize_record runs first, then serialize', async () => {
      const app = express();
      app.use(express.json());
      app.use(
        '/products',
        list(Product, {
          serialize_record: (product) => ({
            id: product.id,
            title: product.name,
          }),
          serialize: (req, context) => ({
            items: context.payload.data,
            total: context.payload.data.length,
          }),
        })
      );

      const res = await request(app).get('/products');
      expect(res.body).toEqual({
        items: [
          { id: 1, title: 'Alpha' },
          { id: 2, title: 'Beta' },
        ],
        total: 2,
      });
    });
  });

  describe('Where to configure', () => {
    test('instance default vs per-endpoint override', async () => {
      const apialize = create_apialize({
        default: { serialize_record: (p) => ({ id: p.id, title: p.name }) },
      });

      const app = express();
      app.use(express.json());
      app.use('/products', apialize.list(Product));
      app.use(
        '/catalog',
        apialize.list(Product, {
          serialize_record: (p) => ({ id: p.id, name: p.name, price: p.price }),
        })
      );

      const products = await request(app).get('/products');
      expect(products.body.data[0]).toEqual({ id: 1, title: 'Alpha' });

      const catalog = await request(app).get('/catalog');
      expect(catalog.body.data[0]).toEqual({
        id: 1,
        name: 'Alpha',
        price: 10,
      });
    });
  });

  describe('Async serializers', () => {
    test('async serialize_record is awaited per row', async () => {
      const getStock = async (id) => {
        await Promise.resolve();
        return id * 100;
      };

      const app = express();
      app.use(express.json());
      app.use(
        '/products',
        list(Product, {
          serialize_record: async (product) => {
            const stock = await getStock(product.id);
            return { id: product.id, title: product.name, stock };
          },
        })
      );

      const res = await request(app).get('/products');
      expect(res.body.data).toEqual([
        { id: 1, title: 'Alpha', stock: 100 },
        { id: 2, title: 'Beta', stock: 200 },
      ]);
    });
  });
});
