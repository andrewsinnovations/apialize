const express = require('express');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const { single } = require('../../src');

describe('single() with related models using through table options', () => {
  let sequelize;
  let User;
  let Tag;
  let UserTag;
  let app;

  beforeAll(async () => {
    sequelize = createTestDb();

    User = sequelize.define(
      'User',
      {
        id: {
          type: DataTypes.INTEGER,
          primaryKey: true,
          autoIncrement: true,
        },
        name: {
          type: DataTypes.STRING(100),
          allowNull: false,
        },
      },
      { tableName: 'users', timestamps: false },
    );

    Tag = sequelize.define(
      'Tag',
      {
        id: {
          type: DataTypes.INTEGER,
          primaryKey: true,
          autoIncrement: true,
        },
        label: {
          type: DataTypes.STRING(100),
          allowNull: false,
        },
      },
      { tableName: 'tags', timestamps: false },
    );

    UserTag = sequelize.define(
      'UserTag',
      {
        id: {
          type: DataTypes.INTEGER,
          primaryKey: true,
          autoIncrement: true,
        },
        user_id: {
          type: DataTypes.INTEGER,
          allowNull: false,
        },
        tag_id: {
          type: DataTypes.INTEGER,
          allowNull: false,
        },
        role: {
          type: DataTypes.STRING(50),
          allowNull: true,
        },
        status: {
          type: DataTypes.STRING(20),
          allowNull: true,
          defaultValue: 'active',
        },
      },
      { tableName: 'user_tags', timestamps: false },
    );

    // Associations
    User.belongsToMany(Tag, {
      through: UserTag,
      foreignKey: 'user_id',
      otherKey: 'tag_id',
      as: 'Tags',
    });
    Tag.belongsToMany(User, {
      through: UserTag,
      foreignKey: 'tag_id',
      otherKey: 'user_id',
      as: 'Users',
    });

    // Direct associations for the through table
    UserTag.belongsTo(User, { foreignKey: 'user_id' });
    UserTag.belongsTo(Tag, { foreignKey: 'tag_id' });
    User.hasMany(UserTag, { foreignKey: 'user_id' });
    Tag.hasMany(UserTag, { foreignKey: 'tag_id', as: 'Tags' });

    await sequelize.sync({ force: true });
  });

  beforeEach(async () => {
    await UserTag.destroy({ where: {} });
    await Tag.destroy({ where: {} });
    await User.destroy({ where: {} });

    // Seed data
    await User.bulkCreate([
      { id: 1, name: 'Alice' },
      { id: 2, name: 'Bob' },
    ]);

    await Tag.bulkCreate([
      { id: 1, label: 'javascript' },
      { id: 2, label: 'python' },
      { id: 3, label: 'rust' },
    ]);

    await UserTag.bulkCreate([
      { id: 1, user_id: 1, tag_id: 1, role: 'expert', status: 'active' },
      { id: 2, user_id: 1, tag_id: 2, role: 'beginner', status: 'active' },
      { id: 3, user_id: 1, tag_id: 3, role: 'learner', status: 'inactive' },
      { id: 4, user_id: 2, tag_id: 1, role: 'intermediate', status: 'active' },
    ]);
  });

  afterAll(async () => {
    await sequelize.close();
  });

  it('supports through as a plain model (backward compat)', async () => {
    app = express();
    app.use(
      '/users',
      single(User, {
        related: [
          {
            model: Tag,
            through: UserTag,
            foreignKey: 'user_id',
            as: 'Tags',
            operations: ['list'],
          },
        ],
      }),
    );

    const res = await request(app).get('/users/1/tags');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.length).toBe(3);
  });

  it('supports through as object with attributes', async () => {
    app = express();
    app.use(
      '/users',
      single(User, {
        related: [
          {
            model: Tag,
            through: {
              model: UserTag,
              attributes: ['role', 'status'],
            },
            foreignKey: 'user_id',
            as: 'Tags',
            operations: ['list'],
          },
        ],
      }),
    );

    const res = await request(app).get('/users/1/tags');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.length).toBe(3);

    // Verify through table attributes are included in the response
    const firstTag = res.body.data[0];
    expect(firstTag).toHaveProperty('Tags');
    expect(Array.isArray(firstTag.Tags)).toBe(true);
    expect(firstTag.Tags[0]).toHaveProperty('role');
    expect(firstTag.Tags[0]).toHaveProperty('status');
  });

  it('supports through as object with where filter', async () => {
    app = express();
    app.use(
      '/users',
      single(User, {
        related: [
          {
            model: Tag,
            through: {
              model: UserTag,
              where: { status: 'active' },
            },
            foreignKey: 'user_id',
            as: 'Tags',
            operations: ['list'],
          },
        ],
      }),
    );

    const res = await request(app).get('/users/1/tags');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    // User 1 has 3 tags, but only 2 are active
    expect(res.body.data.length).toBe(2);
  });

  it('supports through with both attributes and where', async () => {
    app = express();
    app.use(
      '/users',
      single(User, {
        related: [
          {
            model: Tag,
            through: {
              model: UserTag,
              attributes: ['role'],
              where: { status: 'active' },
            },
            foreignKey: 'user_id',
            as: 'Tags',
            operations: ['list'],
          },
        ],
      }),
    );

    const res = await request(app).get('/users/1/tags');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.length).toBe(2);

    const firstTag = res.body.data[0];
    expect(firstTag).toHaveProperty('Tags');
    expect(Array.isArray(firstTag.Tags)).toBe(true);
    expect(firstTag.Tags[0]).toHaveProperty('role');
    // status should not be included since only 'role' is in attributes
    expect(firstTag.Tags[0]).not.toHaveProperty('status');
  });

  it('returns empty results for non-existent parent with through object', async () => {
    app = express();
    app.use(
      '/users',
      single(User, {
        related: [
          {
            model: Tag,
            through: {
              model: UserTag,
              attributes: ['role'],
              where: { status: 'active' },
            },
            foreignKey: 'user_id',
            as: 'Tags',
            operations: ['list'],
          },
        ],
      }),
    );

    const res = await request(app).get('/users/999/tags');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.length).toBe(0);
  });

  it('scopes results to correct parent with through object', async () => {
    app = express();
    app.use(
      '/users',
      single(User, {
        related: [
          {
            model: Tag,
            through: {
              model: UserTag,
              where: { status: 'active' },
            },
            foreignKey: 'user_id',
            as: 'Tags',
            operations: ['list'],
          },
        ],
      }),
    );

    // User 2 has only 1 active tag
    const res = await request(app).get('/users/2/tags');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.length).toBe(1);
    expect(res.body.data[0].label).toBe('javascript');
  });
});
