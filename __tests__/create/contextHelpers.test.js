const request = require('supertest');
const express = require('express');
const bodyParser = require('body-parser');
const { Sequelize, DataTypes, _Op } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const { _list, create } = require('../../src');

describe('req.apialize Helper Functions', () => {
  let sequelize;
  let Item;
  let app;

  beforeAll(async () => {
    sequelize = createTestDb();

    // Define a simple model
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
      },
      {
        tableName: 'context_helper_items',
        timestamps: false,
      }
    );

    // Add a scope for testing
    Item.addScope('byTenant', (tenantId) => ({
      where: { tenant_id: tenantId },
    }));

    Item.addScope('activeOnly', {
      where: { status: 'active' },
    });

    await sequelize.sync({ force: true });

    // Seed test data
    await Item.bulkCreate([
      {
        external_id: 'item1',
        name: 'Laptop',
        category: 'electronics',
        status: 'active',
        tenant_id: 1,
        price: 999.99,
      },
      {
        external_id: 'item2',
        name: 'Book',
        category: 'books',
        status: 'inactive',
        tenant_id: 1,
        price: 15.99,
      },
      {
        external_id: 'item3',
        name: 'Phone',
        category: 'electronics',
        status: 'active',
        tenant_id: 2,
        price: 699.99,
      },
      {
        external_id: 'item4',
        name: 'Desk',
        category: 'furniture',
        status: 'active',
        tenant_id: 1,
        price: 299.99,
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

  test('helper functions should work in create operations', async () => {
    app.use(
      '/items',
      create(Item, {
        pre: async (context) => {
          // Auto-inject tenant ID for creates using helper
          if (!context.req.apialize.values) {
            context.req.apialize.values = {};
          }
          context.req.apialize.values.tenant_id = 1;
          context.req.apialize.values.status = 'active';

          return { autoFieldsInjected: true };
        },
      })
    );

    const response = await request(app).post('/items').send({
      external_id: 'test-create',
      name: 'Test Item',
      category: 'test',
    });

    expect(response.status).toBe(201);
    expect(response.body.success).toBe(true);

    // Verify the item was created with auto-injected fields
    const created = await Item.findOne({
      where: { external_id: 'test-create' },
    });
    expect(created.tenant_id).toBe(1);
    expect(created.status).toBe('active');
  });
});
