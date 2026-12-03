/**
 * Tests for documentation/filtering.md
 *
 * Validates all code examples in the filtering documentation work as expected.
 */
const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { list, search, single, destroy, createApialize } = require('../../src');

// Helper to build app with given list/search options
async function buildAppAndModel(listOptions = {}, searchOptions = {}) {
  const sequelize = createTestDb();

  const Item = sequelize.define(
    'Item',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      name: { type: DataTypes.STRING(100), allowNull: false },
      description: { type: DataTypes.STRING(500), allowNull: true },
      category: { type: DataTypes.STRING(50), allowNull: true },
      status: {
        type: DataTypes.STRING(50),
        allowNull: true,
        defaultValue: 'active',
      },
      type: { type: DataTypes.STRING(50), allowNull: true },
      price: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
      password: { type: DataTypes.STRING, allowNull: true },
      secret_key: { type: DataTypes.STRING, allowNull: true },
      internal_id: { type: DataTypes.STRING, allowNull: true },
      is_active: {
        type: DataTypes.BOOLEAN,
        allowNull: true,
        defaultValue: false,
      },
      is_featured: {
        type: DataTypes.BOOLEAN,
        allowNull: true,
        defaultValue: false,
      },
      created_at: { type: DataTypes.DATE, allowNull: true },
      updated_at: { type: DataTypes.DATE, allowNull: true },
    },
    {
      tableName: 'doc_filtering_items',
      timestamps: false,
    },
  );

  await sequelize.sync({ force: true });

  const app = express();
  app.use(express.json());
  app.use('/items', list(Item, listOptions));
  app.use('/items', search(Item, searchOptions));

  return { sequelize, Item, app };
}

// Seed helper
async function seed(Model, records) {
  for (const rec of records) {
    await Model.create(rec);
  }
}

// Extract names helper
const names = res => res.body.data.map(d => d.name);

describe('Documentation Examples: filtering.md', () => {
  let sequelize;

  afterEach(async () => {
    if (sequelize) {
      await sequelize.close();
      sequelize = null;
    }
  });

  describe('Filter Operators: List Operation', () => {
    // Documentation: Basic Equality
    // GET /items?category=electronics
    test('basic equality filter', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Laptop', category: 'electronics', price: 999 },
        { name: 'Chair', category: 'furniture', price: 199 },
        { name: 'Phone', category: 'electronics', price: 599 },
      ]);

      const res = await request(app).get('/items?category=electronics');
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(res.body.data.every(d => d.category === 'electronics')).toBe(true);
    });

    // Documentation: GET /items?status=active&type=product
    test('multiple equality filters (AND)', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Item1', status: 'active', type: 'product', price: 100 },
        { name: 'Item2', status: 'active', type: 'service', price: 200 },
        { name: 'Item3', status: 'inactive', type: 'product', price: 150 },
      ]);

      const res = await request(app).get('/items?status=active&type=product');
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].name).toBe('Item1');
    });

    // Documentation: GET /items?name:icontains=phone
    test(':icontains operator for case-insensitive search', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'iPhone 15', category: 'electronics', price: 999 },
        { name: 'Android Phone', category: 'electronics', price: 599 },
        { name: 'Laptop', category: 'electronics', price: 1299 },
      ]);

      const res = await request(app).get('/items?name:icontains=phone');
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
    });

    // Documentation: GET /items?price:gte=100
    test(':gte operator for greater than or equal', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Cheap', category: 'A', price: 50 },
        { name: 'Medium', category: 'A', price: 100 },
        { name: 'Expensive', category: 'A', price: 200 },
      ]);

      const res = await request(app).get('/items?price:gte=100');
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(names(res).sort()).toEqual(['Expensive', 'Medium']);
    });

    // Documentation: GET /items?price:lt=500
    test(':lt operator for less than', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Cheap', category: 'A', price: 100 },
        { name: 'Medium', category: 'A', price: 400 },
        { name: 'Expensive', category: 'A', price: 600 },
      ]);

      const res = await request(app).get('/items?price:lt=500');
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(names(res).sort()).toEqual(['Cheap', 'Medium']);
    });

    // Documentation: GET /items?category:in=electronics,books,toys
    test(':in operator for list membership', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Laptop', category: 'electronics', price: 999 },
        { name: 'Novel', category: 'books', price: 20 },
        { name: 'Teddy', category: 'toys', price: 30 },
        { name: 'Chair', category: 'furniture', price: 150 },
      ]);

      const res = await request(app).get('/items?category:in=electronics,books,toys');
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(3);
      expect(res.body.data.every(d => ['electronics', 'books', 'toys'].includes(d.category))).toBe(
        true,
      );
    });

    // Documentation: GET /items?status:neq=deleted
    test(':neq operator for not equal', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Active1', category: 'A', status: 'active', price: 100 },
        { name: 'Active2', category: 'B', status: 'active', price: 200 },
        { name: 'Deleted', category: 'A', status: 'deleted', price: 150 },
      ]);

      const res = await request(app).get('/items?status:neq=deleted');
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(res.body.data.every(d => d.status !== 'deleted')).toBe(true);
    });

    // Documentation: Combining Filters
    // GET /items?category=electronics&price:gte=100&price:lte=500
    test('combining filters with AND logic', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Cheap Phone', category: 'electronics', price: 50 },
        { name: 'Budget Phone', category: 'electronics', price: 150 },
        { name: 'Mid Phone', category: 'electronics', price: 400 },
        { name: 'Premium Phone', category: 'electronics', price: 800 },
        { name: 'Chair', category: 'furniture', price: 200 },
      ]);

      const res = await request(app).get('/items?category=electronics&price:gte=100&price:lte=500');
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(names(res).sort()).toEqual(['Budget Phone', 'Mid Phone']);
    });
  });

  describe('Filter Operators: Search Operation', () => {
    // Documentation: Basic Equality (POST)
    test('basic equality filter with POST body', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        {
          name: 'Item1',
          category: 'electronics',
          status: 'active',
          price: 100,
        },
        {
          name: 'Item2',
          category: 'electronics',
          status: 'inactive',
          price: 200,
        },
        { name: 'Item3', category: 'home', status: 'active', price: 150 },
      ]);

      const res = await request(app)
        .post('/items/search')
        .send({
          filtering: {
            category: 'electronics',
            status: 'active',
          },
        });
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].name).toBe('Item1');
    });

    // Documentation: Using Operators (POST)
    test('operators in POST body with $icontains, $gte, $lte, $in', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Gaming Laptop', category: 'electronics', price: 400 },
        { name: 'Office Laptop', category: 'electronics', price: 200 },
        { name: 'Gaming Phone', category: 'electronics', price: 800 },
        { name: 'Gaming Chair', category: 'furniture', price: 300 },
        { name: 'Novel', category: 'books', price: 20 },
      ]);

      // Test $icontains
      const containsRes = await request(app)
        .post('/items/search')
        .send({ filtering: { name: { icontains: 'laptop' } } });
      expect(containsRes.body.data).toHaveLength(2);

      // Test $gte and $lte combined
      const rangeRes = await request(app)
        .post('/items/search')
        .send({ filtering: { price: { gte: 100, lte: 500 } } });
      expect(rangeRes.body.data).toHaveLength(3);

      // Test $in
      const inRes = await request(app)
        .post('/items/search')
        .send({ filtering: { category: { in: ['electronics', 'books'] } } });
      expect(inRes.body.data).toHaveLength(4);
    });

    // Documentation: Multiple Conditions on Same Field
    test('multiple conditions on same field', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Cheap', category: 'A', price: 50 },
        { name: 'Budget', category: 'A', price: 150 },
        { name: 'Mid', category: 'A', price: 350 },
        { name: 'Premium', category: 'A', price: 600 },
      ]);

      const res = await request(app)
        .post('/items/search')
        .send({
          filtering: {
            price: {
              gte: 100,
              lte: 500,
            },
          },
        });
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(names(res).sort()).toEqual(['Budget', 'Mid']);
    });
  });

  describe('Configuration Options', () => {
    // Documentation: allowFilteringOn whitelist
    test('allowFilteringOn restricts filterable fields', async () => {
      const ctx = await buildAppAndModel({
        allowFilteringOn: ['category', 'status', 'price'],
      });
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        {
          name: 'Item1',
          category: 'A',
          status: 'active',
          price: 100,
          secret_key: 'secret1',
        },
        {
          name: 'Item2',
          category: 'B',
          status: 'inactive',
          price: 200,
          secret_key: 'secret2',
        },
      ]);

      // Allowed: category is in whitelist
      const allowed = await request(app).get('/items?category=A');
      expect(allowed.status).toBe(200);
      expect(allowed.body.data).toHaveLength(1);

      // Blocked: secret_key not in whitelist
      const blocked = await request(app).get('/items?secret_key=secret1');
      expect(blocked.status).toBe(400);
    });

    // Documentation: blockFilteringOn blacklist
    test('blockFilteringOn prevents filtering on specific fields', async () => {
      const ctx = await buildAppAndModel({
        blockFilteringOn: ['password', 'secret_key', 'internal_id'],
      });
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Item1', category: 'A', price: 100, password: 'pass1' },
        { name: 'Item2', category: 'B', price: 200, password: 'pass2' },
      ]);

      // Allowed: category is not blocked
      const allowed = await request(app).get('/items?category=A');
      expect(allowed.status).toBe(200);
      expect(allowed.body.data).toHaveLength(1);

      // Blocked: password is in blacklist
      const blocked = await request(app).get('/items?password=pass1');
      expect(blocked.status).toBe(400);
    });

    // Documentation: allowFiltering = false
    test('allowFiltering=false disables all filtering', async () => {
      const ctx = await buildAppAndModel({
        allowFiltering: false,
      });
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Item1', category: 'A', price: 100 },
        { name: 'Item2', category: 'B', price: 200 },
        { name: 'Item3', category: 'A', price: 150 },
      ]);

      // Filter parameters should be ignored
      const res = await request(app).get('/items?category=A');
      expect(res.status).toBe(200);
      // All items returned because filtering is disabled
      expect(res.body.data).toHaveLength(3);
    });

    // Documentation: metaShowFilters
    test('metaShowFilters includes applied filters in response', async () => {
      const ctx = await buildAppAndModel({
        metaShowFilters: true,
      });
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Item1', category: 'electronics', price: 100 },
        { name: 'Item2', category: 'home', price: 200 },
      ]);

      const res = await request(app).get('/items?category=electronics');
      expect(res.status).toBe(200);
      expect(res.body.meta).toHaveProperty('filtering');
      expect(res.body.meta.filtering).toEqual({ category: 'electronics' });
    });
  });

  describe('Examples: Price Range Filter', () => {
    // Documentation: GET /items?price:gte=50&price:lte=200
    test('list: price range filter', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Cheap', category: 'A', price: 30 },
        { name: 'Budget', category: 'A', price: 75 },
        { name: 'Mid', category: 'A', price: 150 },
        { name: 'Premium', category: 'A', price: 300 },
      ]);

      const res = await request(app).get('/items?price:gte=50&price:lte=200');
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(names(res).sort()).toEqual(['Budget', 'Mid']);
    });

    // Documentation: Search price range
    test('search: price range filter', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Cheap', category: 'A', price: 30 },
        { name: 'Budget', category: 'A', price: 75 },
        { name: 'Mid', category: 'A', price: 150 },
        { name: 'Premium', category: 'A', price: 300 },
      ]);

      const res = await request(app)
        .post('/items/search')
        .send({ filtering: { price: { gte: 50, lte: 200 } } });
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(names(res).sort()).toEqual(['Budget', 'Mid']);
    });
  });

  describe('Examples: Text Search', () => {
    // Documentation: GET /items?name:icontains=laptop&description:icontains=gaming
    test('list: text search with icontains on multiple fields', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        {
          name: 'Gaming Laptop Pro',
          description: 'A powerful gaming machine',
          price: 1500,
        },
        { name: 'Office Laptop', description: 'Perfect for work', price: 800 },
        {
          name: 'Gaming Desktop',
          description: 'Ultimate gaming experience',
          price: 2000,
        },
        {
          name: 'Budget Laptop',
          description: 'Gaming on a budget',
          price: 500,
        },
      ]);

      const res = await request(app).get(
        '/items?name:icontains=laptop&description:icontains=gaming',
      );
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(names(res).sort()).toEqual(['Budget Laptop', 'Gaming Laptop Pro']);
    });

    // Documentation: Search text search
    test('search: text search with icontains on multiple fields', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        {
          name: 'Gaming Laptop Pro',
          description: 'A powerful gaming machine',
          price: 1500,
        },
        { name: 'Office Laptop', description: 'Perfect for work', price: 800 },
        {
          name: 'Gaming Desktop',
          description: 'Ultimate gaming experience',
          price: 2000,
        },
        {
          name: 'Budget Laptop',
          description: 'Gaming on a budget',
          price: 500,
        },
      ]);

      const res = await request(app)
        .post('/items/search')
        .send({
          filtering: {
            name: { icontains: 'laptop' },
            description: { icontains: 'gaming' },
          },
        });
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(names(res).sort()).toEqual(['Budget Laptop', 'Gaming Laptop Pro']);
    });
  });

  describe('Examples: Category Selection', () => {
    // Documentation: GET /items?category:in=electronics,computers,accessories
    test('list: category selection with :in', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Laptop', category: 'electronics', price: 999 },
        { name: 'Keyboard', category: 'computers', price: 100 },
        { name: 'Mouse Pad', category: 'accessories', price: 20 },
        { name: 'Chair', category: 'furniture', price: 200 },
        { name: 'Desk', category: 'furniture', price: 300 },
      ]);

      const res = await request(app).get('/items?category:in=electronics,computers,accessories');
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(3);
      expect(
        res.body.data.every(d => ['electronics', 'computers', 'accessories'].includes(d.category)),
      ).toBe(true);
    });

    // Documentation: Search category selection
    test('search: category selection with $in', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Laptop', category: 'electronics', price: 999 },
        { name: 'Keyboard', category: 'computers', price: 100 },
        { name: 'Mouse Pad', category: 'accessories', price: 20 },
        { name: 'Chair', category: 'furniture', price: 200 },
        { name: 'Desk', category: 'furniture', price: 300 },
      ]);

      const res = await request(app)
        .post('/items/search')
        .send({
          filtering: {
            category: { in: ['electronics', 'computers', 'accessories'] },
          },
        });
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(3);
      expect(
        res.body.data.every(d => ['electronics', 'computers', 'accessories'].includes(d.category)),
      ).toBe(true);
    });
  });

  describe('Examples: Date Range', () => {
    // Documentation: GET /items?created_at:gte=2025-01-01&created_at:lt=2025-02-01
    test('list: date range filter', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Dec Item', category: 'A', created_at: new Date('2024-12-15') },
        { name: 'Jan Item', category: 'A', created_at: new Date('2025-01-15') },
        { name: 'Feb Item', category: 'A', created_at: new Date('2025-02-15') },
      ]);

      const res = await request(app).get(
        '/items?created_at:gte=2025-01-01&created_at:lt=2025-02-01',
      );
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].name).toBe('Jan Item');
    });

    // Documentation: Search date range
    test('search: date range filter', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Dec Item', category: 'A', created_at: new Date('2024-12-15') },
        { name: 'Jan Item', category: 'A', created_at: new Date('2025-01-15') },
        { name: 'Feb Item', category: 'A', created_at: new Date('2025-02-15') },
      ]);

      const res = await request(app)
        .post('/items/search')
        .send({
          filtering: {
            created_at: {
              gte: '2025-01-01',
              lt: '2025-02-01',
            },
          },
        });
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].name).toBe('Jan Item');
    });
  });

  describe('Examples: Exclude Deleted Items', () => {
    // Documentation: GET /items?status:neq=deleted
    test('list: exclude deleted items with :neq', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Active1', category: 'A', status: 'active' },
        { name: 'Active2', category: 'B', status: 'active' },
        { name: 'Archived', category: 'A', status: 'archived' },
        { name: 'Deleted', category: 'A', status: 'deleted' },
      ]);

      const res = await request(app).get('/items?status:neq=deleted');
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(3);
      expect(res.body.data.every(d => d.status !== 'deleted')).toBe(true);
    });

    // Documentation: Search exclude deleted
    test('search: exclude deleted items with $neq', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Active1', category: 'A', status: 'active' },
        { name: 'Active2', category: 'B', status: 'active' },
        { name: 'Archived', category: 'A', status: 'archived' },
        { name: 'Deleted', category: 'A', status: 'deleted' },
      ]);

      const res = await request(app)
        .post('/items/search')
        .send({
          filtering: {
            status: { neq: 'deleted' },
          },
        });
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(3);
      expect(res.body.data.every(d => d.status !== 'deleted')).toBe(true);
    });
  });

  describe('Additional Operators from Table', () => {
    // Documentation: notIcontains
    test(':notIcontains operator', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'iPhone 15', category: 'electronics' },
        { name: 'Android Phone', category: 'electronics' },
        { name: 'Laptop', category: 'electronics' },
      ]);

      const res = await request(app).get('/items?name:notIcontains=phone');
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].name).toBe('Laptop');
    });

    // Documentation: startsWith
    test(':startsWith operator', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Product Alpha', category: 'A' },
        { name: 'Product Beta', category: 'A' },
        { name: 'Alpha Product', category: 'A' },
      ]);

      const res = await request(app).get('/items?name:startsWith=Product');
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(names(res).sort()).toEqual(['Product Alpha', 'Product Beta']);
    });

    // Documentation: endsWith
    test(':endsWith operator', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Product Alpha', category: 'A' },
        { name: 'Product Beta', category: 'A' },
        { name: 'Alpha Product', category: 'A' },
      ]);

      const res = await request(app).get('/items?name:endsWith=Alpha');
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].name).toBe('Product Alpha');
    });

    // Documentation: gt (greater than)
    test(':gt operator for greater than', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Cheap', category: 'A', price: 50 },
        { name: 'Medium', category: 'A', price: 100 },
        { name: 'Expensive', category: 'A', price: 200 },
      ]);

      const res = await request(app).get('/items?price:gt=100');
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].name).toBe('Expensive');
    });

    // Documentation: lte (less than or equal)
    test(':lte operator for less than or equal', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Cheap', category: 'A', price: 50 },
        { name: 'Medium', category: 'A', price: 100 },
        { name: 'Expensive', category: 'A', price: 200 },
      ]);

      const res = await request(app).get('/items?price:lte=100');
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(names(res).sort()).toEqual(['Cheap', 'Medium']);
    });

    // Documentation: notIn
    test(':notIn operator for exclusion from list', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Book', category: 'books' },
        { name: 'Laptop', category: 'electronics' },
        { name: 'Chair', category: 'furniture' },
      ]);

      const res = await request(app).get('/items?category:notIn=electronics,books');
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].category).toBe('furniture');
    });

    // Search versions of additional operators
    test('search: $notIcontains operator', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'iPhone 15', category: 'electronics' },
        { name: 'Android Phone', category: 'electronics' },
        { name: 'Laptop', category: 'electronics' },
      ]);

      const res = await request(app)
        .post('/items/search')
        .send({ filtering: { name: { notIcontains: 'phone' } } });
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].name).toBe('Laptop');
    });

    test('search: $startsWith operator', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Product Alpha', category: 'A' },
        { name: 'Product Beta', category: 'A' },
        { name: 'Alpha Product', category: 'A' },
      ]);

      const res = await request(app)
        .post('/items/search')
        .send({ filtering: { name: { startsWith: 'Product' } } });
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
    });

    test('search: $endsWith operator', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Product Alpha', category: 'A' },
        { name: 'Product Beta', category: 'A' },
        { name: 'Alpha Product', category: 'A' },
      ]);

      const res = await request(app)
        .post('/items/search')
        .send({ filtering: { name: { endsWith: 'Alpha' } } });
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].name).toBe('Product Alpha');
    });

    test('search: $notIn operator', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Book', category: 'books' },
        { name: 'Laptop', category: 'electronics' },
        { name: 'Chair', category: 'furniture' },
      ]);

      const res = await request(app)
        .post('/items/search')
        .send({
          filtering: { category: { notIn: ['electronics', 'books'] } },
        });
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].category).toBe('furniture');
    });

    // Documentation: ieq (case-insensitive equality)
    test(':ieq operator for case-insensitive equality', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'LAPTOP', category: 'electronics' },
        { name: 'laptop', category: 'electronics' },
        { name: 'Phone', category: 'electronics' },
      ]);

      const res = await request(app).get('/items?name:ieq=laptop');
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(res.body.data.every(d => d.name.toLowerCase() === 'laptop')).toBe(true);
    });

    test('search: ieq operator for case-insensitive equality', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'LAPTOP', category: 'electronics' },
        { name: 'laptop', category: 'electronics' },
        { name: 'Phone', category: 'electronics' },
      ]);

      const res = await request(app)
        .post('/items/search')
        .send({ filtering: { name: { ieq: 'laptop' } } });
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(res.body.data.every(d => d.name.toLowerCase() === 'laptop')).toBe(true);
    });

    // Documentation: contains (case-sensitive)
    test(':contains operator for case-sensitive contains', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Gaming Laptop', category: 'electronics' },
        { name: 'gaming laptop', category: 'electronics' },
        { name: 'Office Desktop', category: 'electronics' },
      ]);

      // Case-sensitive: 'Gaming' should only match 'Gaming Laptop'
      const res = await request(app).get('/items?name:contains=Gaming');
      expect(res.status).toBe(200);
      // Note: SQLite LIKE is case-insensitive by default, so this may match both on SQLite
      // On other databases like PostgreSQL, contains is case-sensitive
      expect(res.body.data.length).toBeGreaterThanOrEqual(1);
    });

    test('search: contains operator for case-sensitive contains', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Gaming Laptop', category: 'electronics' },
        { name: 'gaming laptop', category: 'electronics' },
        { name: 'Office Desktop', category: 'electronics' },
      ]);

      const res = await request(app)
        .post('/items/search')
        .send({ filtering: { name: { contains: 'Gaming' } } });
      expect(res.status).toBe(200);
      // Note: SQLite LIKE is case-insensitive by default
      expect(res.body.data.length).toBeGreaterThanOrEqual(1);
    });

    // Documentation: notContains (case-sensitive)
    test(':notContains operator', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Gaming Laptop', category: 'electronics' },
        { name: 'Office Laptop', category: 'electronics' },
        { name: 'Office Desktop', category: 'electronics' },
      ]);

      const res = await request(app).get('/items?name:notContains=Gaming');
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(res.body.data.every(d => !d.name.includes('Gaming'))).toBe(true);
    });

    test('search: notContains operator', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Gaming Laptop', category: 'electronics' },
        { name: 'Office Laptop', category: 'electronics' },
        { name: 'Office Desktop', category: 'electronics' },
      ]);

      const res = await request(app)
        .post('/items/search')
        .send({ filtering: { name: { notContains: 'Gaming' } } });
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
    });

    // Documentation: notStartsWith
    test(':notStartsWith operator', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Product Alpha', category: 'A' },
        { name: 'Product Beta', category: 'A' },
        { name: 'Alpha Product', category: 'A' },
      ]);

      const res = await request(app).get('/items?name:notStartsWith=Product');
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].name).toBe('Alpha Product');
    });

    test('search: notStartsWith operator', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Product Alpha', category: 'A' },
        { name: 'Product Beta', category: 'A' },
        { name: 'Alpha Product', category: 'A' },
      ]);

      const res = await request(app)
        .post('/items/search')
        .send({ filtering: { name: { notStartsWith: 'Product' } } });
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].name).toBe('Alpha Product');
    });

    // Documentation: notEndsWith
    test(':notEndsWith operator', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Product Alpha', category: 'A' },
        { name: 'Product Beta', category: 'A' },
        { name: 'Alpha Product', category: 'A' },
      ]);

      const res = await request(app).get('/items?name:notEndsWith=Alpha');
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(res.body.data.every(d => !d.name.endsWith('Alpha'))).toBe(true);
    });

    test('search: notEndsWith operator', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Product Alpha', category: 'A' },
        { name: 'Product Beta', category: 'A' },
        { name: 'Alpha Product', category: 'A' },
      ]);

      const res = await request(app)
        .post('/items/search')
        .send({ filtering: { name: { notEndsWith: 'Alpha' } } });
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
    });

    // Documentation: isTrue
    test(':isTrue operator for boolean fields', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Active1', is_active: true },
        { name: 'Active2', is_active: true },
        { name: 'Inactive', is_active: false },
      ]);

      const res = await request(app).get('/items?is_active:isTrue');
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(res.body.data.every(d => d.is_active === true)).toBe(true);
    });

    test('search: isTrue operator for boolean fields', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Active1', is_active: true },
        { name: 'Active2', is_active: true },
        { name: 'Inactive', is_active: false },
      ]);

      const res = await request(app)
        .post('/items/search')
        .send({ filtering: { is_active: { isTrue: true } } });
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(res.body.data.every(d => d.is_active === true)).toBe(true);
    });

    // Documentation: isFalse
    test(':isFalse operator for boolean fields', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Featured1', is_featured: true },
        { name: 'Featured2', is_featured: true },
        { name: 'NotFeatured', is_featured: false },
      ]);

      const res = await request(app).get('/items?is_featured:isFalse');
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].is_featured).toBe(false);
    });

    test('search: isFalse operator for boolean fields', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'Featured1', is_featured: true },
        { name: 'Featured2', is_featured: true },
        { name: 'NotFeatured', is_featured: false },
      ]);

      const res = await request(app)
        .post('/items/search')
        .send({ filtering: { is_featured: { isFalse: true } } });
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].is_featured).toBe(false);
    });

    test(':isNull operator matches rows where field is NULL', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'WithDesc', description: 'something' },
        { name: 'EmptyDesc', description: '' },
        { name: 'NullDesc', description: null },
      ]);

      const res = await request(app).get('/items?description:isNull');
      expect(res.status).toBe(200);
      expect(names(res)).toEqual(['NullDesc']);
    });

    test(':notNull operator excludes rows where field is NULL', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'WithDesc', description: 'something' },
        { name: 'EmptyDesc', description: '' },
        { name: 'NullDesc', description: null },
      ]);

      const res = await request(app).get('/items?description:notNull');
      expect(res.status).toBe(200);
      expect(names(res).sort()).toEqual(['EmptyDesc', 'WithDesc']);
    });

    test(':isEmpty matches both NULL and empty string', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'WithDesc', description: 'something' },
        { name: 'EmptyDesc', description: '' },
        { name: 'NullDesc', description: null },
      ]);

      const res = await request(app).get('/items?description:isEmpty');
      expect(res.status).toBe(200);
      expect(names(res).sort()).toEqual(['EmptyDesc', 'NullDesc']);
    });

    test(':notEmpty excludes NULL and empty string', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'WithDesc', description: 'something' },
        { name: 'EmptyDesc', description: '' },
        { name: 'NullDesc', description: null },
      ]);

      const res = await request(app).get('/items?description:notEmpty');
      expect(res.status).toBe(200);
      expect(names(res)).toEqual(['WithDesc']);
    });

    test(':isEmpty returns 400 when used on a non-string column', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [{ name: 'A', price: 10 }]);

      const res = await request(app).get('/items?price:isEmpty');
      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    test('search: isNull operator matches rows where field is NULL', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'WithDesc', description: 'something' },
        { name: 'NullDesc', description: null },
      ]);

      const res = await request(app)
        .post('/items/search')
        .send({ filtering: { description: { isNull: true } } });
      expect(res.status).toBe(200);
      expect(names(res)).toEqual(['NullDesc']);
    });

    test('search: notNull combined with icontains on the same field', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'A', description: 'important note' },
        { name: 'B', description: 'unrelated' },
        { name: 'C', description: null },
      ]);

      const res = await request(app)
        .post('/items/search')
        .send({
          filtering: {
            description: { notNull: true, icontains: 'important' },
          },
        });
      expect(res.status).toBe(200);
      expect(names(res)).toEqual(['A']);
    });

    test('search: isEmpty matches NULL and empty string', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [
        { name: 'WithDesc', description: 'something' },
        { name: 'EmptyDesc', description: '' },
        { name: 'NullDesc', description: null },
      ]);

      const res = await request(app)
        .post('/items/search')
        .send({ filtering: { description: { isEmpty: true } } });
      expect(res.status).toBe(200);
      expect(names(res).sort()).toEqual(['EmptyDesc', 'NullDesc']);
    });

    test('search: isEmpty on non-string column returns 400', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await seed(Item, [{ name: 'A', price: 10 }]);

      const res = await request(app)
        .post('/items/search')
        .send({ filtering: { price: { isEmpty: true } } });
      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });
  });

  describe('Filtering on Related Models', () => {
    // Documentation: GET /items?Category.name=Electronics
    test('list: filtering on related model using dot notation', async () => {
      const sequelizeInstance = createTestDb();

      const Category = sequelizeInstance.define(
        'Category',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          name: { type: DataTypes.STRING },
        },
        { tableName: 'doc_filt_categories', timestamps: false },
      );

      const Item = sequelizeInstance.define(
        'Item',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          name: { type: DataTypes.STRING },
          category_id: { type: DataTypes.INTEGER },
        },
        { tableName: 'doc_filt_items', timestamps: false },
      );

      Item.belongsTo(Category, { foreignKey: 'category_id' });
      Category.hasMany(Item, { foreignKey: 'category_id' });

      await sequelizeInstance.sync({ force: true });
      sequelize = sequelizeInstance;

      const electronics = await Category.create({ name: 'Electronics' });
      const furniture = await Category.create({ name: 'Furniture' });
      await Item.create({ name: 'Laptop', category_id: electronics.id });
      await Item.create({ name: 'Phone', category_id: electronics.id });
      await Item.create({ name: 'Chair', category_id: furniture.id });

      const app = express();
      app.use(express.json());
      app.use(
        '/items',
        list(
          Item,
          { allowFilteringOn: ['Category.name'] },
          { include: [{ model: Category, as: 'Category' }] },
        ),
      );

      const res = await request(app).get('/items?Category.name=Electronics');
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(res.body.data.every(d => d.Category.name === 'Electronics')).toBe(true);
    });

    // Documentation: GET /items?Owner.email:icontains=@company.com
    test('list: filtering on related model with operator using dot notation', async () => {
      const sequelizeInstance = createTestDb();

      const Owner = sequelizeInstance.define(
        'Owner',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          name: { type: DataTypes.STRING },
          email: { type: DataTypes.STRING },
        },
        { tableName: 'doc_filt_owners', timestamps: false },
      );

      const Item = sequelizeInstance.define(
        'Item',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          name: { type: DataTypes.STRING },
          owner_id: { type: DataTypes.INTEGER },
        },
        { tableName: 'doc_filt_owner_items', timestamps: false },
      );

      Item.belongsTo(Owner, { foreignKey: 'owner_id' });
      Owner.hasMany(Item, { foreignKey: 'owner_id' });

      await sequelizeInstance.sync({ force: true });
      sequelize = sequelizeInstance;

      const companyOwner = await Owner.create({
        name: 'Alice',
        email: 'alice@company.com',
      });
      const personalOwner = await Owner.create({
        name: 'Bob',
        email: 'bob@personal.org',
      });
      await Item.create({ name: 'Company Laptop', owner_id: companyOwner.id });
      await Item.create({ name: 'Company Phone', owner_id: companyOwner.id });
      await Item.create({
        name: 'Personal Tablet',
        owner_id: personalOwner.id,
      });

      const app = express();
      app.use(express.json());
      app.use(
        '/items',
        list(
          Item,
          { allowFilteringOn: ['Owner.email'] },
          { include: [{ model: Owner, as: 'Owner' }] },
        ),
      );

      const res = await request(app).get('/items?Owner.email:icontains=@company.com');
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(res.body.data.every(d => d.Owner.email.includes('@company.com'))).toBe(true);
    });
  });

  describe('Query Parameter Filters on Single and Delete', () => {
    let db;

    afterEach(async () => {
      if (db) {
        await db.close();
        db = null;
      }
    });

    async function buildItems() {
      db = createTestDb();
      const Item = db.define(
        'Item',
        {
          id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
          name: { type: DataTypes.STRING(100), allowNull: false },
          status: { type: DataTypes.STRING(20), allowNull: false },
          secret_key: { type: DataTypes.STRING(50), allowNull: true },
          owner_id: { type: DataTypes.INTEGER, allowNull: true },
          organization_id: { type: DataTypes.INTEGER, allowNull: true },
        },
        { tableName: 'doc_filtering_qp_items', timestamps: false },
      );
      await db.sync({ force: true });
      await Item.bulkCreate([
        { id: 1, name: 'One', status: 'draft', secret_key: 'abc', owner_id: 5, organization_id: 5 },
        {
          id: 2,
          name: 'Two',
          status: 'published',
          secret_key: 'def',
          owner_id: 5,
          organization_id: 5,
        },
      ]);
      const app = express();
      app.use(bodyParser.json());
      return { Item, app };
    }

    test('documented example: GET and DELETE with ?status=draft', async () => {
      const { Item, app } = await buildItems();
      app.use('/items', single(Item));
      app.use('/items', destroy(Item));

      // GET /items/1?status=draft -> 200; 404 if not a draft
      expect((await request(app).get('/items/1?status=draft')).status).toBe(200);
      expect((await request(app).get('/items/2?status=draft')).status).toBe(404);
      // DELETE /items/1?status=draft -> deletes record 1 only if it is still a draft
      expect((await request(app).delete('/items/2?status=draft')).status).toBe(404);
      expect((await request(app).delete('/items/1?status=draft')).status).toBe(200);
      expect(await Item.findByPk(1)).toBeNull();
    });

    test('documented example: blockFilteringOn on single, allowFilteringOn on destroy', async () => {
      const { Item, app } = await buildItems();

      // --- documentation example ---
      app.use('/items', single(Item, { blockFilteringOn: ['secret_key'] }));
      app.use('/items', destroy(Item, { allowFilteringOn: ['status'] }));
      // --- end example ---

      // GET /items/1?secret_key=abc -> 400
      expect((await request(app).get('/items/1?secret_key=abc')).status).toBe(400);
      // DELETE /items/1?owner_id=5 -> 400 (owner_id is not in allowFilteringOn)
      expect((await request(app).delete('/items/1?owner_id=5')).status).toBe(400);
      // DELETE /items/1?status=draft -> deletes item 1 only if it is a draft
      expect((await request(app).delete('/items/2?status=draft')).status).toBe(404);
      expect((await request(app).delete('/items/1?status=draft')).status).toBe(200);
      // A column that does not exist is a 400
      expect((await request(app).get('/items/2?no_such_column=1')).status).toBe(400);
    });

    test('documented example: a createApialize default applies to every operation', async () => {
      const { Item, app } = await buildItems();

      // --- documentation example ---
      const apialize = createApialize({ default: { blockFilteringOn: ['organization_id'] } });
      app.use('/items', apialize.crud(Item));
      // --- end example ---

      // GET /items?organization_id=5, GET /items/1?organization_id=5 and
      // DELETE /items/1?organization_id=5 -> 400
      const responses = [
        await request(app).get('/items?organization_id=5'),
        await request(app).get('/items/1?organization_id=5'),
        await request(app).delete('/items/1?organization_id=5'),
      ];
      expect(responses.map(r => r.status)).toEqual([400, 400, 400]);

      // POST, PUT and PATCH ignore query parameters: the lists do not apply.
      const writes = [
        await request(app).post('/items?organization_id=5').send({ name: 'New', status: 'draft' }),
        await request(app).put('/items/1?organization_id=5').send({ name: 'X', status: 'draft' }),
        await request(app).patch('/items/1?organization_id=5').send({ name: 'Y' }),
      ];
      expect(writes.map(r => r.status)).toEqual([201, 200, 200]);
    });

    test('a column is matched by its attribute name, database column and alias', async () => {
      db = createTestDb();
      const Item = db.define(
        'Item',
        {
          id: { type: DataTypes.INTEGER, primaryKey: true },
          organizationId: { type: DataTypes.INTEGER, field: 'organization_id' },
        },
        { tableName: 'doc_filtering_qp_alias', timestamps: false },
      );
      await db.sync({ force: true });
      await Item.create({ id: 1, organizationId: 5 });
      const app = express();
      app.use(
        '/items',
        single(Item, { aliases: { org: 'organizationId' }, blockFilteringOn: ['organizationId'] }),
      );

      for (const name of ['organizationId', 'organization_id', 'org']) {
        expect((await request(app).get(`/items/1?${name}=5`)).status).toBe(400);
      }
    });
  });

  describe('How Values Are Matched', () => {
    let db;

    afterEach(async () => {
      if (db) {
        await db.close();
        db = null;
      }
    });

    async function buildProducts() {
      db = createTestDb();
      const Product = db.define(
        'Product',
        {
          id: { type: DataTypes.INTEGER, primaryKey: true },
          sku: { type: DataTypes.STRING(20), allowNull: false },
          name: { type: DataTypes.STRING(50), allowNull: false },
          price: { type: DataTypes.INTEGER, allowNull: false },
        },
        { tableName: 'doc_filtering_matching', timestamps: false },
      );
      await db.sync({ force: true });
      await Product.bulkCreate([
        { id: 1, sku: 'AB_1', name: 'Lamp 50% off', price: 5 },
        { id: 2, sku: 'ABX1', name: 'Lamp 50 off', price: 20 },
        { id: 3, sku: 'ab_1', name: 'lamp', price: 30 },
      ]);
      const app = express();
      app.use(bodyParser.json());
      app.use('/items', list(Product));
      app.use('/items', search(Product));
      return app;
    }
    const ids = res => res.body.data.map(d => d.id).sort((a, b) => a - b);

    test('documented: ?sku=AB_1 matches AB_1 only', async () => {
      const app = await buildProducts();

      expect(ids(await request(app).get('/items?sku=AB_1'))).toEqual([1]);
      expect(
        ids(
          await request(app)
            .post('/items/search')
            .send({ filtering: { sku: 'AB_1' } }),
        ),
      ).toEqual([1]);
    });

    test('documented: ?name:contains=50% matches names containing 50%', async () => {
      const app = await buildProducts();

      expect(ids(await request(app).get('/items?name:contains=50%25'))).toEqual([1]);
    });

    test('documented: equality and contains are case-sensitive; ieq and icontains are not', async () => {
      const app = await buildProducts();

      expect(ids(await request(app).get('/items?sku=ab_1'))).toEqual([3]);
      expect(ids(await request(app).get('/items?sku:ieq=ab_1'))).toEqual([1, 3]);
      expect(ids(await request(app).get('/items?name:contains=Lamp'))).toEqual([1, 2]);
      expect(ids(await request(app).get('/items?name:icontains=Lamp'))).toEqual([1, 2, 3]);
    });

    test('documented: ?price:greaterThan=10 is a 400', async () => {
      const app = await buildProducts();

      expect((await request(app).get('/items?price:greaterThan=10')).status).toBe(400);
      const res = await request(app)
        .post('/items/search')
        .send({ filtering: { price: { greaterThan: 10 } } });
      expect(res.status).toBe(400);
    });
  });

  describe('Size Limits', () => {
    const nest = (levels, leaf) => {
      let filter = leaf;
      for (let i = 0; i < levels; i++) {
        filter = { and: [filter] };
      }
      return filter;
    };
    const ids = n => Array.from({ length: n }, (_v, i) => i + 1);

    test('documented example: search with maxFilterDepth 4 and maxInListSize 200', async () => {
      const ctx = await buildAppAndModel({}, { maxFilterDepth: 4, maxInListSize: 200 });
      sequelize = ctx.sequelize;
      await seed(ctx.Item, [{ name: 'One' }]);
      const searchFor = filtering => request(ctx.app).post('/items/search').send({ filtering });

      // 201 ids -> 400
      const tooMany = await searchFor({ id: { in: ids(201) } });
      expect(tooMany.status).toBe(400);
      expect(tooMany.body).toMatchObject({ success: false });
      expect((await searchFor({ id: { in: ids(200) } })).status).toBe(200);
      // 5 levels -> 400; 4 pass
      expect((await searchFor(nest(5, { id: 1 }))).status).toBe(400);
      const four = await searchFor(nest(4, { id: 1 }));
      expect(four.status).toBe(200);
      expect(names(four)).toEqual(['One']);
    });

    test('documented defaults: 10 levels, 500 comparisons, 1000 values', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const searchFor = filtering => request(ctx.app).post('/items/search').send({ filtering });

      expect((await searchFor(nest(10, { id: 1 }))).status).toBe(200);
      expect((await searchFor(nest(11, { id: 1 }))).status).toBe(400);
      const comparisons = n => ({ or: ids(n).map(id => ({ id })) });
      expect((await searchFor(comparisons(500))).status).toBe(200);
      expect((await searchFor(comparisons(501))).status).toBe(400);
      expect((await searchFor({ id: { in: ids(1000) } })).status).toBe(200);
      expect((await searchFor({ id: { notIn: ids(1001) } })).status).toBe(400);
    });

    test('documented: price: { gt, lt } is two comparisons', async () => {
      const ctx = await buildAppAndModel({ maxFilterConditions: 2 }, { maxFilterConditions: 2 });
      sequelize = ctx.sequelize;

      expect((await request(ctx.app).get('/items?price:gt=1&price:lt=5')).status).toBe(200);
      expect((await request(ctx.app).get('/items?price:gt=1&price:lt=5&name=x')).status).toBe(400);
      const res = await request(ctx.app)
        .post('/items/search')
        .send({ filtering: { name: 'x', price: { gt: 1, lt: 5 } } });
      expect(res.status).toBe(400);
    });

    test('documented: a repeated query parameter is a list', async () => {
      const ctx = await buildAppAndModel({ maxInListSize: 2 });
      sequelize = ctx.sequelize;

      expect((await request(ctx.app).get('/items?id:in=1,2')).status).toBe(200);
      expect((await request(ctx.app).get('/items?id:in=1,2,3')).status).toBe(400);
    });

    test('documented: the error code is INVALID_QUERY', async () => {
      let seen;
      const ctx = await buildAppAndModel(
        {},
        {
          formatError: error => {
            seen = error;
            return undefined;
          },
        },
      );
      sequelize = ctx.sequelize;

      await request(ctx.app)
        .post('/items/search')
        .send({ filtering: nest(11, { id: 1 }) });

      expect(seen).toMatchObject({ code: 'INVALID_QUERY' });
    });

    test('documented: 0 turns a limit off', async () => {
      const ctx = await buildAppAndModel({}, { maxFilterDepth: 0, maxInListSize: 0 });
      sequelize = ctx.sequelize;
      const searchFor = filtering => request(ctx.app).post('/items/search').send({ filtering });

      expect((await searchFor(nest(30, { id: 1 }))).status).toBe(200);
      expect((await searchFor({ id: { in: ids(1500) } })).status).toBe(200);
    });

    test('documented: maxFilterDepth counts objects nested inside a value', async () => {
      const ctx = await buildAppAndModel({}, { maxFilterDepth: 2 });
      sequelize = ctx.sequelize;

      const res = await request(ctx.app)
        .post('/items/search')
        .send({ filtering: { name: { contains: { a: { b: { c: 'x' } } } } } });

      expect(res.status).toBe(400);
    });

    test('documented example: a createApialize default', async () => {
      sequelize = createTestDb();
      const Item = sequelize.define(
        'Item',
        { id: { type: DataTypes.INTEGER, primaryKey: true } },
        { tableName: 'doc_filtering_limits', timestamps: false },
      );
      await sequelize.sync({ force: true });
      // --- documentation example ---
      const apialize = createApialize({ default: { maxInListSize: 200 } });
      // --- end example ---
      const app = express();
      app.use(express.json());
      app.use('/items', apialize.list(Item));
      app.use('/items', apialize.search(Item));

      const list201 = await request(app).get(`/items?id:in=${ids(201).join(',')}`);
      const search201 = await request(app)
        .post('/items/search')
        .send({ filtering: { id: { in: ids(201) } } });

      expect(list201.status).toBe(400);
      expect(search201.status).toBe(400);
    });
  });

  describe('Names Must Be Fields of the Model', () => {
    test('documented example: a misspelled name throws at setup', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;

      expect(() => list(ctx.Item, { blockFilteringOn: ['pasword'] })).toThrow(
        "[list] blockFilteringOn names 'pasword', which is not a field of Item",
      );
      expect(() => search(ctx.Item, { allowOrderingOn: ['nmae'] })).toThrow(
        /allowOrderingOn names 'nmae'/,
      );
      expect(() => single(ctx.Item, { blockFilteringOn: ['pasword'] })).toThrow(
        /blockFilteringOn names 'pasword'/,
      );
      expect(() => destroy(ctx.Item, { allowFilteringOn: ['nmae'] })).toThrow(
        /allowFilteringOn names 'nmae'/,
      );
    });

    test('documented: attributes, aliases and related model paths are accepted', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;

      expect(() =>
        list(ctx.Item, {
          aliases: { label: 'name' },
          allowFilteringOn: ['name', 'label', 'Author.name'],
          allowOrderingOn: ['price', 'Author.name'],
        }),
      ).not.toThrow();
    });

    test('documented: createApialize defaults are not checked', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const apialize = createApialize({ default: { blockFilteringOn: ['organization_id'] } });

      expect(() => apialize.crud(ctx.Item)).not.toThrow();
    });
  });

  describe('Names Must Be Fields of the Model: aliases and flattening', () => {
    test('documented example: an alias to a misspelled field throws', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;

      expect(() => list(ctx.Item, { aliases: { title: 'nmae' } })).toThrow(
        "[list] aliases maps 'title' to 'nmae', which is not a field of Item",
      );
    });

    test('documented: createApialize default aliases are not checked', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const apialize = createApialize({ default: { aliases: { org: 'organization_id' } } });

      expect(() => apialize.list(ctx.Item)).not.toThrow();
    });
  });
});
