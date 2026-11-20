const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const { list, _create } = require('../../src');

describe('context.models - availability across operations', () => {
  let sequelize;

  afterEach(async () => {
    if (sequelize) {
      await sequelize.close();
      sequelize = null;
    }
  });

  async function buildAppAndModels() {
    sequelize = createTestDb();

    const User = sequelize.define(
      'User',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING },
      },
      { timestamps: false, tableName: 'users' },
    );

    const Post = sequelize.define(
      'Post',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        title: { type: DataTypes.STRING },
        user_id: { type: DataTypes.INTEGER },
      },
      { timestamps: false, tableName: 'posts' },
    );

    User.hasMany(Post, { foreignKey: 'user_id', as: 'posts' });
    Post.belongsTo(User, { foreignKey: 'user_id', as: 'user' });

    await sequelize.sync({ force: true });

    const app = express();
    app.use(bodyParser.json());

    return { User, Post, app };
  }

  test('context.models is available in list pre hook', async () => {
    const { User, Post, app } = await buildAppAndModels();

    let capturedModels = null;

    app.use(
      '/users',
      list(User, {
        pre: async context => {
          capturedModels = context.models;
          return context;
        },
      }),
    );

    await User.create({ name: 'Charlie' });

    const res = await request(app).get('/users');

    expect(res.status).toBe(200);
    expect(capturedModels).toBeDefined();
    expect(capturedModels.User).toBe(User);
    expect(capturedModels.Post).toBe(Post);
  });
});
