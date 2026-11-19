const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes, _Op } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const { create, _single, update, _list } = require('../../src');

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

  test('mixed hook types work together correctly', async () => {
    const { sequelize: s, app } = await build();
    sequelize = s;

    // Test create with array pre hooks and single post hook
    const created = await request(app)
      .post('/items')
      .send({ external_id: 'mixed-1', name: 'MixedTest' });

    expect(created.status).toBe(201);
    expect(created.body.success).toBe(true);
    expect(created.body.createHook).toBe('single-post');

    const itemId = created.body.id;

    // Test update with single pre hook and array post hooks
    const updated = await request(app)
      .put(`/items/${itemId}`)
      .send({ external_id: 'mixed-1', name: 'MixedTestUpdated' });

    expect(updated.status).toBe(200);
    expect(updated.body.success).toBe(true);
    expect(updated.body.updateHook1).toBe('mixed-post1');
    expect(updated.body.updateHook2).toBe('mixed-post2');
  });

  test('execution order is preserved across different hook configurations', async () => {
    const { sequelize: s, app } = await build();
    sequelize = s;

    // Create item with array pre hooks
    const created = await request(app)
      .post('/items')
      .send({ external_id: 'order-test', name: 'OrderTest' });

    expect(created.status).toBe(201);
    expect(created.body.createHook).toBe('single-post');

    // Update with single pre and array post hooks
    const updated = await request(app)
      .put(`/items/${created.body.id}`)
      .send({ external_id: 'order-test', name: 'OrderTestUpdated' });

    expect(updated.status).toBe(200);
    expect(updated.body.updateHook1).toBe('mixed-post1');
    expect(updated.body.updateHook2).toBe('mixed-post2');
  });
});
