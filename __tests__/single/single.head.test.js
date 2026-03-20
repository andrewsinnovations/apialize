const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { single, create } = require('../../src');

async function build({ singleOptions = {}, modelOptions = {} } = {}) {
  const sequelize = new Sequelize('sqlite::memory:', { logging: false });
  const User = sequelize.define(
    'User',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      external_id: {
        type: DataTypes.STRING(64),
        allowNull: false,
        unique: true,
      },
      name: { type: DataTypes.STRING(100), allowNull: false },
    },
    { tableName: 'head_users', timestamps: false }
  );

  await sequelize.sync({ force: true });

  const app = express();
  app.use(bodyParser.json());
  app.use('/users', create(User));
  app.use('/users', single(User, singleOptions, modelOptions));

  return { sequelize, User, app };
}

describe('single HEAD endpoint', () => {
  let sequelize;

  afterEach(async () => {
    if (sequelize) {
      await sequelize.close();
      sequelize = null;
    }
  });

  test('HEAD returns 200 for existing record', async () => {
    const { sequelize: s, app } = await build();
    sequelize = s;

    const created = await request(app)
      .post('/users')
      .send({ external_id: 'h1', name: 'Alice' });

    const res = await request(app).head(`/users/${created.body.id}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({});
  });

  test('HEAD returns 404 for non-existing record', async () => {
    const { sequelize: s, app } = await build();
    sequelize = s;

    const res = await request(app).head('/users/999');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({});
  });

  test('HEAD works with custom id_mapping', async () => {
    const { sequelize: s, app } = await build({
      singleOptions: { id_mapping: 'external_id' },
    });
    sequelize = s;

    await request(app)
      .post('/users')
      .send({ external_id: 'ext-123', name: 'Bob' });

    const found = await request(app).head('/users/ext-123');
    expect(found.status).toBe(200);

    const missing = await request(app).head('/users/ext-999');
    expect(missing.status).toBe(404);
  });

  test('HEAD respects modelOptions.where', async () => {
    const sequelizeInst = new Sequelize('sqlite::memory:', { logging: false });
    const Item = sequelizeInst.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING(100), allowNull: false },
        active: { type: DataTypes.BOOLEAN, defaultValue: true },
      },
      { tableName: 'head_items', timestamps: false }
    );
    await sequelizeInst.sync({ force: true });
    sequelize = sequelizeInst;

    const app = express();
    app.use(bodyParser.json());
    app.use('/items', create(Item));
    app.use(
      '/items',
      single(Item, {}, { where: { active: true } })
    );

    const created = await request(app)
      .post('/items')
      .send({ name: 'Widget', active: true });

    // Directly deactivate in DB
    await Item.update({ active: false }, { where: { id: created.body.id } });

    const res = await request(app).head(`/items/${created.body.id}`);
    expect(res.status).toBe(404);
  });

  test('HEAD respects middleware that adds where conditions', async () => {
    const scopeMiddleware = (req, _res, next) => {
      req.apialize.apply_where({ name: 'Alice' });
      next();
    };

    const { sequelize: s, app } = await build({
      singleOptions: { middleware: [scopeMiddleware] },
    });
    sequelize = s;

    const alice = await request(app)
      .post('/users')
      .send({ external_id: 'mw1', name: 'Alice' });
    const bob = await request(app)
      .post('/users')
      .send({ external_id: 'mw2', name: 'Bob' });

    const aliceHead = await request(app).head(`/users/${alice.body.id}`);
    expect(aliceHead.status).toBe(200);

    const bobHead = await request(app).head(`/users/${bob.body.id}`);
    expect(bobHead.status).toBe(404);
  });

  test('HEAD is always registered alongside GET', async () => {
    const { sequelize: s, app } = await build();
    sequelize = s;

    const created = await request(app)
      .post('/users')
      .send({ external_id: 'default-head', name: 'Default' });

    const res = await request(app).head(`/users/${created.body.id}`);
    expect(res.status).toBe(200);
    // Verify no body is returned
    expect(res.text).toBeFalsy();
  });

  test('HEAD with custom param_name', async () => {
    const { sequelize: s, app } = await build({
      singleOptions: { param_name: 'userId' },
    });
    sequelize = s;

    const created = await request(app)
      .post('/users')
      .send({ external_id: 'pn1', name: 'ParamName' });

    const res = await request(app).head(`/users/${created.body.id}`);
    expect(res.status).toBe(200);

    const miss = await request(app).head('/users/999');
    expect(miss.status).toBe(404);
  });

  test('HEAD runs pre hooks that add where conditions', async () => {
    const { sequelize: s, app } = await build({
      singleOptions: {
        pre: async (context) => {
          context.req.apialize.apply_where({ name: 'Alice' });
        },
      },
    });
    sequelize = s;

    const alice = await request(app)
      .post('/users')
      .send({ external_id: 'pre1', name: 'Alice' });
    const bob = await request(app)
      .post('/users')
      .send({ external_id: 'pre2', name: 'Bob' });

    const aliceHead = await request(app).head(`/users/${alice.body.id}`);
    expect(aliceHead.status).toBe(200);

    const bobHead = await request(app).head(`/users/${bob.body.id}`);
    expect(bobHead.status).toBe(404);
  });

  test('HEAD runs pre hooks that cancel the operation', async () => {
    const { sequelize: s, app } = await build({
      singleOptions: {
        pre: async (context) => {
          context.cancel_operation(403);
        },
      },
    });
    sequelize = s;

    const created = await request(app)
      .post('/users')
      .send({ external_id: 'cancel1', name: 'Cancelled' });

    const res = await request(app).head(`/users/${created.body.id}`);
    expect(res.status).toBe(403);
  });

  test('HEAD runs post hooks', async () => {
    let postHookRan = false;
    let payloadInPostHook = null;

    const { sequelize: s, app } = await build({
      singleOptions: {
        post: async (context) => {
          postHookRan = true;
          payloadInPostHook = context.payload;
        },
      },
    });
    sequelize = s;

    const created = await request(app)
      .post('/users')
      .send({ external_id: 'post1', name: 'PostHook' });

    await request(app).head(`/users/${created.body.id}`);
    expect(postHookRan).toBe(true);
    expect(payloadInPostHook).toEqual({ exists: true });
  });
});
