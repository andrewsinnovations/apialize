const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes, Op } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const {
  _list,
  _create,
  _single,
  update,
  _patch,
  _destroy,
  _search,
} = require('../../src');

/**
 * Tests for modelOptions.scopes functionality - update operations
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

  describe('update operation with scopes', () => {
    test('should apply scopes to limit which items can be updated', async () => {
      app.use(
        '/items',
        update(
          Item,
          {},
          {
            scopes: ['activeOnly'],
          }
        )
      );

      // Try to update an inactive item - should return 404
      const inactiveItem = await Item.findOne({
        where: { status: 'inactive' },
      });
      const response1 = await request(app)
        .put(`/items/${inactiveItem.id}`)
        .send({ name: 'Updated Name' });
      expect(response1.status).toBe(404);

      // Try to update an active item - should succeed
      const activeItem = await Item.findOne({ where: { status: 'active' } });
      const response2 = await request(app).put(`/items/${activeItem.id}`).send({
        external_id: activeItem.external_id,
        name: 'Updated Active Item',
        category: activeItem.category,
        status: activeItem.status,
        tenant_id: activeItem.tenant_id,
        price: activeItem.price,
        is_featured: activeItem.is_featured,
      });
      expect(response2.status).toBe(200);
      expect(response2.body.success).toBe(true);
    });

    test('should apply multiple scopes for updates', async () => {
      app.use(
        '/items',
        update(
          Item,
          {},
          {
            scopes: [{ name: 'byTenant', args: [1] }, 'activeOnly'],
          }
        )
      );

      // Try to update an active item from tenant 2 - should return 404
      const tenant2Item = await Item.findOne({
        where: { tenant_id: 2, status: 'active' },
      });
      const response1 = await request(app)
        .put(`/items/${tenant2Item.id}`)
        .send({ name: 'Should Not Update' });
      expect(response1.status).toBe(404);

      // Try to update an active item from tenant 1 - should succeed
      const tenant1Item = await Item.findOne({
        where: { tenant_id: 1, status: 'active' },
      });
      const response2 = await request(app)
        .put(`/items/${tenant1Item.id}`)
        .send({
          external_id: tenant1Item.external_id,
          name: 'Updated Tenant 1 Item',
          category: tenant1Item.category,
          status: tenant1Item.status,
          tenant_id: tenant1Item.tenant_id,
          price: tenant1Item.price,
          is_featured: tenant1Item.is_featured,
        });
      expect(response2.status).toBe(200);
      expect(response2.body.success).toBe(true);
    });
  });
});
