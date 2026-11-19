const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes, Op } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const {
  list,
  _create,
  _single,
  _update,
  _patch,
  _destroy,
  _search,
} = require('../../src');

/**
 * Tests for modelOptions.scopes functionality - list operations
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

  describe('list operation with scopes', () => {
    test('should apply single scope from modelOptions', async () => {
      app.use(
        '/items',
        list(
          Item,
          {},
          {
            scopes: ['activeOnly'],
          }
        )
      );

      const response = await request(app).get('/items');
      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveLength(4); // Only active items
      expect(response.body.data.every((item) => item.status === 'active')).toBe(
        true
      );
    });

    test('should apply multiple scopes from modelOptions', async () => {
      app.use(
        '/items',
        list(
          Item,
          {},
          {
            scopes: ['activeOnly', 'electronics'],
          }
        )
      );

      const response = await request(app).get('/items');
      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveLength(2); // Active electronics items (laptop1, tablet1)
      expect(
        response.body.data.every(
          (item) => item.status === 'active' && item.category === 'electronics'
        )
      ).toBe(true);
    });

    test('should apply parameterized scopes from modelOptions', async () => {
      app.use(
        '/items',
        list(
          Item,
          {},
          {
            scopes: [{ name: 'byTenant', args: [1] }, 'activeOnly'],
          }
        )
      );

      const response = await request(app).get('/items');
      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveLength(3); // Active items in tenant 1
      expect(
        response.body.data.every(
          (item) => item.status === 'active' && item.tenant_id === 1
        )
      ).toBe(true);
    });

    test('should handle empty scopes array gracefully', async () => {
      app.use(
        '/items',
        list(
          Item,
          {},
          {
            scopes: [],
          }
        )
      );

      const response = await request(app).get('/items');
      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveLength(5); // All items
    });

    test('should combine scopes with regular modelOptions', async () => {
      app.use(
        '/items',
        list(
          Item,
          {},
          {
            scopes: ['activeOnly'],
            attributes: ['id', 'name', 'status'],
          }
        )
      );

      const response = await request(app).get('/items');
      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveLength(4); // Only active items
      expect(response.body.data.every((item) => item.status === 'active')).toBe(
        true
      );
      // Should only have the specified attributes
      expect(Object.keys(response.body.data[0])).toEqual(
        expect.arrayContaining(['id', 'name', 'status'])
      );
      expect(response.body.data[0]).not.toHaveProperty('category');
    });
  });

  describe('error handling', () => {
    test('should throw error for invalid scope names', async () => {
      app.use(
        '/items',
        list(
          Item,
          {},
          {
            scopes: ['nonExistentScope'],
          }
        )
      );

      const response = await request(app).get('/items');
      // Should return 500 error since invalid scope will throw
      expect(response.status).toBe(500);
    });

    test('should handle non-array scopes gracefully', async () => {
      app.use(
        '/items',
        list(
          Item,
          {},
          {
            scopes: 'activeOnly', // Should be an array
          }
        )
      );

      const response = await request(app).get('/items');
      expect(response.status).toBe(200);
      // Should return all items since scopes is not an array (at least 5, maybe more from previous tests)
      expect(response.body.data.length).toBeGreaterThanOrEqual(5);
    });

    test('should work when scopes is undefined', async () => {
      app.use(
        '/items',
        list(
          Item,
          {},
          {
            // No scopes property
            attributes: ['id', 'name'],
          }
        )
      );

      const response = await request(app).get('/items');
      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data.length).toBeGreaterThanOrEqual(5); // All items (at least 5)
    });
  });

  describe('interaction with pre/post hooks', () => {
    test('should apply scopes before pre hooks run', async () => {
      let preHookItemCount = 0;

      app.use(
        '/items',
        list(
          Item,
          {
            pre: async (context) => {
              // Count items available in pre hook - should already be scoped
              const result = await context.model.findAndCountAll(
                context.options
              );
              preHookItemCount = result.count;
              return { preHookRan: true };
            },
          },
          {
            scopes: ['activeOnly'],
          }
        )
      );

      const response = await request(app).get('/items');
      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      // Should be active items (at least 4, maybe more from previous tests)
      expect(response.body.data.length).toBeGreaterThanOrEqual(4);
      expect(response.body.data.every((item) => item.status === 'active')).toBe(
        true
      );
      expect(preHookItemCount).toBe(response.body.data.length); // Pre hook should see the same scoped count
    });

    test('should allow pre hooks to modify scoped query further', async () => {
      app.use(
        '/items',
        list(
          Item,
          {
            pre: async (context) => {
              // Add additional filtering on top of scopes
              context.apply_where({ tenant_id: 1 });
              return { preHookFiltered: true };
            },
          },
          {
            scopes: ['activeOnly'],
          }
        )
      );

      const response = await request(app).get('/items');
      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveLength(3); // Active items in tenant 1
      expect(
        response.body.data.every(
          (item) => item.status === 'active' && item.tenant_id === 1
        )
      ).toBe(true);
    });
  });
});
