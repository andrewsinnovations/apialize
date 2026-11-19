const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes, Op } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const {
  _list,
  _create,
  _single,
  _update,
  _patch,
  _destroy,
  search,
} = require('../../src');

/**
 * Tests for modelOptions.scopes functionality - search operations
 */

describe('modelOptions scopes support', () => {
  let sequelize;
  let Item;
  let app;

  beforeAll(async () => {
    sequelize = createTestDb();

    // Define a model with various scopes for testing
    Item = sequelize.define(
      'Item',
      {
        id: {
          type: DataTypes.INTEGER,
          primaryKey: true,
          autoIncrement: true,
        },
        external_id: {
          type: DataTypes.STRING,
          allowNull: false,
          unique: true,
        },
        name: { type: DataTypes.STRING, allowNull: false },
        category: { type: DataTypes.STRING },
        status: { type: DataTypes.STRING, defaultValue: 'active' },
        tenant_id: { type: DataTypes.INTEGER },
        price: { type: DataTypes.DECIMAL(10, 2) },
        is_featured: { type: DataTypes.BOOLEAN, defaultValue: false },
      },
      {
        tableName: 'modeloptions_scopes_items',
        timestamps: false,
      }
    );

    // Add various scopes for testing
    Item.addScope('byTenant', (tenantId) => ({
      where: { tenant_id: tenantId },
    }));

    Item.addScope('activeOnly', {
      where: { status: 'active' },
    });

    Item.addScope('featured', {
      where: { is_featured: true },
    });

    Item.addScope('electronics', {
      where: { category: 'electronics' },
    });

    Item.addScope('expensive', {
      where: { price: { [Op.gte]: 500 } },
    });

    await sequelize.sync({ force: true });

    // Seed test data
    await Item.bulkCreate([
      {
        external_id: 'laptop1',
        name: 'Gaming Laptop',
        category: 'electronics',
        status: 'active',
        tenant_id: 1,
        price: 1299.99,
        is_featured: true,
      },
      {
        external_id: 'book1',
        name: 'JavaScript Guide',
        category: 'books',
        status: 'active',
        tenant_id: 1,
        price: 29.99,
        is_featured: false,
      },
      {
        external_id: 'phone1',
        name: 'Smartphone',
        category: 'electronics',
        status: 'inactive',
        tenant_id: 2,
        price: 699.99,
        is_featured: true,
      },
      {
        external_id: 'desk1',
        name: 'Office Desk',
        category: 'furniture',
        status: 'active',
        tenant_id: 1,
        price: 299.99,
        is_featured: false,
      },
      {
        external_id: 'tablet1',
        name: 'Tablet Pro',
        category: 'electronics',
        status: 'active',
        tenant_id: 2,
        price: 799.99,
        is_featured: true,
      },
    ]);
  });

  afterAll(async () => {
    if (sequelize) {
      await sequelize.close();
    }
  });

  beforeEach(() => {
    app = express();
    app.use(bodyParser.json());
  });

  describe('search operation with scopes', () => {
    test('should apply scopes to search results', async () => {
      app.use(
        '/items',
        search(
          Item,
          {},
          {
            scopes: ['electronics'],
          }
        )
      );

      const response = await request(app)
        .post('/items/search')
        .send({
          search: {
            name: { like: '%' }, // Search for all items
          },
        });

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveLength(3); // Only electronics items
      expect(
        response.body.data.every((item) => item.category === 'electronics')
      ).toBe(true);
    });

    test('should combine scopes with search filters', async () => {
      app.use(
        '/items',
        search(
          Item,
          {},
          {
            scopes: ['activeOnly', 'featured'],
          }
        )
      );

      const response = await request(app)
        .post('/items/search')
        .send({
          search: {
            category: 'electronics',
          },
        });

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveLength(2); // Active, featured electronics items
      expect(
        response.body.data.every(
          (item) =>
            item.status === 'active' &&
            item.is_featured === true &&
            item.category === 'electronics'
        )
      ).toBe(true);
    });
  });
});
