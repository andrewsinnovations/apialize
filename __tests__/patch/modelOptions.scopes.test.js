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
  patch,
  _destroy,
  _search,
} = require('../../src');

/**
 * Tests for modelOptions.scopes functionality - patch operations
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

  describe('patch operation with scopes', () => {
    test('should apply scopes to limit which items can be patched', async () => {
      app.use(
        '/items',
        patch(
          Item,
          {},
          {
            scopes: ['featured'],
          }
        )
      );

      // Try to patch a non-featured item - should return 404
      const nonFeaturedItem = await Item.findOne({
        where: { is_featured: false },
      });
      const response1 = await request(app)
        .patch(`/items/${nonFeaturedItem.id}`)
        .send({ name: 'Should Not Patch' });
      expect(response1.status).toBe(404);

      // Try to patch a featured item - should succeed
      const featuredItem = await Item.findOne({ where: { is_featured: true } });
      const response2 = await request(app)
        .patch(`/items/${featuredItem.id}`)
        .send({ name: 'Patched Featured Item' });
      expect(response2.status).toBe(200);
      expect(response2.body.success).toBe(true);
    });
  });
});
