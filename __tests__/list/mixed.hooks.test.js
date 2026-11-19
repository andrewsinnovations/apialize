const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes, Op } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const { create, _single, update, list } = require('../../src');

async function build() {
  const sequelize = createTestDb();

  // Create models with relationships for testing include/attributes
  const Category = sequelize.define(
    'Category',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      name: { type: DataTypes.STRING(100), allowNull: false },
      description: { type: DataTypes.STRING(255), allowNull: true },
    },
    { tableName: 'mixed_hooks_categories', timestamps: false }
  );

  const Item = sequelize.define(
    'Item',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      external_id: {
        type: DataTypes.STRING(64),
        allowNull: false,
        unique: true,
      },
      name: { type: DataTypes.STRING(100), allowNull: false },
      desc: { type: DataTypes.STRING(255), allowNull: true },
      category_id: { type: DataTypes.INTEGER, allowNull: true },
      status: {
        type: DataTypes.STRING(20),
        allowNull: false,
        defaultValue: 'active',
      },
      price: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    },
    { tableName: 'mixed_hooks_items', timestamps: false }
  );

  // Set up relationships
  Category.hasMany(Item, { foreignKey: 'category_id', as: 'items' });
  Item.belongsTo(Category, { foreignKey: 'category_id', as: 'category' });

  await sequelize.sync({ force: true });

  const app = express();
  app.use(bodyParser.json());

  // Create operation with array hooks
  app.use(
    '/items',
    create(Item, {
      pre: [
        async (_ctx) => {
          return { createStep: 1 };
        },
        async (_ctx) => {
          return { createStep: 2 };
        },
      ],
      post: async (ctx) => {
        ctx.payload.createHook = 'single-post';
      },
    })
  );

  // Update operation with mixed hooks (single pre, array post)
  app.use(
    '/items',
    update(Item, {
      pre: async (_ctx) => {
        return { updateStep: 1 };
      },
      post: [
        async (ctx) => {
          ctx.payload.updateHook1 = 'mixed-post1';
        },
        async (ctx) => {
          ctx.payload.updateHook2 = 'mixed-post2';
        },
      ],
    })
  );

  return { sequelize, Item, Category, app };
}

describe('mixed hooks: single functions and arrays together', () => {
  let sequelize;

  afterEach(async () => {
    if (sequelize) {
      await sequelize.close();
      sequelize = null;
    }
  });

  test('pre hooks can modify where clause to filter results', async () => {
    const { sequelize: s, Category, Item } = await build();
    sequelize = s;

    // Create test data
    const category1 = await Category.create({
      name: 'Electronics',
      description: 'Electronic items',
    });
    const category2 = await Category.create({
      name: 'Books',
      description: 'Book items',
    });

    await Item.create({
      external_id: 'item1',
      name: 'Laptop',
      category_id: category1.id,
      status: 'active',
      price: 999.99,
    });
    await Item.create({
      external_id: 'item2',
      name: 'Mouse',
      category_id: category1.id,
      status: 'inactive',
      price: 29.99,
    });
    await Item.create({
      external_id: 'item3',
      name: 'Novel',
      category_id: category2.id,
      status: 'active',
      price: 25.99,
    });

    // Create new app with list operation that modifies where clause
    const app = express();
    app.use(bodyParser.json());
    app.use(
      '/items',
      list(Item, {
        pre: [
          async (ctx) => {
            // First pre hook: filter by status
            ctx.apply_where({ status: 'active' });
            return { step: 1 };
          },
          async (ctx) => {
            // Second pre hook: further filter by price > 20
            ctx.apply_where({ price: { [Op.gt]: 20 } });
            return { step: 2, whereModified: true };
          },
        ],
        post: async (ctx) => {
          ctx.payload.meta.whereClauseModified = true;
          ctx.payload.meta.preResult = ctx.preResult;
        },
      })
    );

    const response = await request(app).get('/items');

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.data).toHaveLength(2); // Only laptop and novel (active + price > 20)
    expect(response.body.data.map((item) => item.name).sort()).toEqual([
      'Laptop',
      'Novel',
    ]);
    expect(response.body.meta.whereClauseModified).toBe(true);
    expect(response.body.meta.preResult).toEqual({
      step: 2,
      whereModified: true,
    });
  });
});
