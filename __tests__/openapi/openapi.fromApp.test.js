const express = require('express');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const {
  list,
  single,
  create,
  update,
  patch,
  destroy,
  search,
  crud,
  openapi,
  mount,
} = require('../../src');

function buildModels() {
  const sequelize = createTestDb();
  const Widget = sequelize.define(
    'Widget',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      name: { type: DataTypes.STRING(80), allowNull: false },
    },
    { tableName: 'widgets' }
  );
  const Gadget = sequelize.define(
    'Gadget',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      label: { type: DataTypes.STRING(80), allowNull: false },
    },
    { tableName: 'gadgets', timestamps: true, paranoid: true }
  );
  return { sequelize, Widget, Gadget };
}

describe('openapi.mount + openapi.fromApp auto-discovery', () => {
  test('mount() is a drop-in for app.use() that records the router', () => {
    const { Widget } = buildModels();
    const app = express();
    mount(app, '/widgets', list(Widget));
    mount(app, '/widgets', single(Widget));
    mount(app, '/widgets', create(Widget));
    mount(app, '/widgets', update(Widget));
    mount(app, '/widgets', patch(Widget));
    mount(app, '/widgets', destroy(Widget));
    mount(app, '/widgets', search(Widget));

    const spec = openapi.fromApp(app, {
      info: { title: 'Widget API', version: '1.0.0' },
    });

    expect(spec.openapi).toBe('3.1.0');
    expect(spec.info).toMatchObject({ title: 'Widget API', version: '1.0.0' });

    expect(spec.paths['/widgets']).toBeDefined();
    expect(spec.paths['/widgets'].get).toBeDefined();
    expect(spec.paths['/widgets'].post).toBeDefined();
    expect(spec.paths['/widgets/{id}']).toBeDefined();
    expect(spec.paths['/widgets/{id}'].get).toBeDefined();
    expect(spec.paths['/widgets/{id}'].put).toBeDefined();
    expect(spec.paths['/widgets/{id}'].patch).toBeDefined();
    expect(spec.paths['/widgets/{id}'].delete).toBeDefined();
    expect(spec.paths['/widgets/search']).toBeDefined();
  });

  test('top-level export `mount` and `openapi.mount` are the same function', () => {
    expect(mount).toBe(openapi.mount);
  });

  test('the mounted routers still serve requests normally', async () => {
    const { Widget, sequelize } = buildModels();
    try {
      await sequelize.sync({ force: true });
      const app = express();
      app.use(express.json());
      mount(app, '/widgets', create(Widget));
      mount(app, '/widgets', list(Widget));

      const request = require('supertest');
      const created = await request(app).post('/widgets').send({ name: 'A' });
      expect(created.status).toBe(201);
      const listed = await request(app).get('/widgets');
      expect(listed.status).toBe(200);
      expect(listed.body.data.map((r) => r.name)).toEqual(['A']);
    } finally {
      await sequelize.close();
    }
  });

  test('discovers multiple models under different mount paths', () => {
    const { Widget, Gadget } = buildModels();
    const app = express();
    mount(app, '/widgets', list(Widget));
    mount(app, '/widgets', single(Widget));
    mount(app, '/gadgets', list(Gadget));
    mount(app, '/gadgets', single(Gadget));

    const spec = openapi.fromApp(app);

    expect(Object.keys(spec.paths).sort()).toEqual(
      ['/gadgets', '/gadgets/{id}', '/widgets', '/widgets/{id}'].sort()
    );
    expect(spec.components.schemas.Widget).toBeDefined();
    expect(spec.components.schemas.Gadget).toBeDefined();
  });

  test('recurses into nested sub-routers that also use mount()', () => {
    const { Widget } = buildModels();
    const app = express();
    const apiRouter = express.Router();
    mount(apiRouter, '/widgets', list(Widget));
    mount(apiRouter, '/widgets', single(Widget));
    mount(app, '/api/v1', apiRouter);

    const spec = openapi.fromApp(app);

    expect(spec.paths['/api/v1/widgets']).toBeDefined();
    expect(spec.paths['/api/v1/widgets'].get).toBeDefined();
    expect(spec.paths['/api/v1/widgets/{id}']).toBeDefined();
    expect(spec.paths['/api/v1/widgets/{id}'].get).toBeDefined();
  });

  test('returns an empty paths map when no apialize routers were mounted', () => {
    const app = express();
    app.get('/plain', (req, res) => res.json({ ok: true }));

    const spec = openapi.fromApp(app);

    expect(spec.paths).toEqual({});
    expect(spec.components.schemas.ApializeError).toBeDefined();
  });

  test('returns an empty paths map for a brand-new app with no routes', () => {
    const app = express();
    const spec = openapi.fromApp(app);
    expect(spec.paths).toEqual({});
  });

  test('honors a custom search mount path from auto-discovery', () => {
    const { Widget } = buildModels();
    const app = express();
    mount(app, '/widgets', search(Widget, { path: '/query' }));

    const spec = openapi.fromApp(app);

    expect(spec.paths['/widgets/query']).toBeDefined();
    expect(spec.paths['/widgets/query'].post).toBeDefined();
  });

  test('paranoid models advertise api:include_deleted / api:force only when the opt-in flags are set', () => {
    const { Gadget } = buildModels();
    const app = express();
    mount(app, '/gadgets', list(Gadget, { allow_include_deleted: true }));
    mount(app, '/gadgets', destroy(Gadget, { allow_force_destroy: true }));

    const spec = openapi.fromApp(app);

    const listParams = spec.paths['/gadgets'].get.parameters.map((p) => p.name);
    expect(listParams).toContain('api:include_deleted');

    const deleteParams = spec.paths['/gadgets/{id}'].delete.parameters.map(
      (p) => p.name
    );
    expect(deleteParams).toContain('api:force');
  });

  test('paranoid models without opt-in flags do NOT advertise include_deleted / force in fromApp', () => {
    const { Gadget } = buildModels();
    const app = express();
    mount(app, '/gadgets', list(Gadget));
    mount(app, '/gadgets', destroy(Gadget));

    const spec = openapi.fromApp(app);

    const listParams = spec.paths['/gadgets'].get.parameters.map((p) => p.name);
    expect(listParams).not.toContain('api:include_deleted');

    const deleteParams = spec.paths['/gadgets/{id}'].delete.parameters.map(
      (p) => p.name
    );
    expect(deleteParams).not.toContain('api:force');
  });

  test('merges manually-provided routes with auto-discovered ones', () => {
    const { Widget, Gadget } = buildModels();
    const app = express();
    mount(app, '/widgets', list(Widget));

    // Pretend Gadget is mounted somewhere outside this app.
    const extra = list(Gadget);

    const spec = openapi.fromApp(app, {
      routes: [{ path: '/external/gadgets', router: extra }],
    });

    expect(spec.paths['/widgets']).toBeDefined();
    expect(spec.paths['/external/gadgets']).toBeDefined();
  });

  test('discovers routes mounted via crud()', () => {
    const { Widget } = buildModels();
    const app = express();
    mount(app, '/widgets', crud(Widget));

    const spec = openapi.fromApp(app);

    expect(spec.paths['/widgets']).toBeDefined();
    expect(spec.paths['/widgets'].get).toBeDefined();
    expect(spec.paths['/widgets'].post).toBeDefined();
    expect(spec.paths['/widgets/{id}']).toBeDefined();
    expect(spec.paths['/widgets/{id}'].get).toBeDefined();
    expect(spec.paths['/widgets/{id}'].put).toBeDefined();
    expect(spec.paths['/widgets/{id}'].patch).toBeDefined();
    expect(spec.paths['/widgets/{id}'].delete).toBeDefined();
    expect(spec.paths['/widgets/search']).toBeDefined();
  });

  test('routers mounted via plain app.use() are NOT auto-discovered', () => {
    // Documenting the trade-off: opt-in via mount() is required.
    const { Widget } = buildModels();
    const app = express();
    app.use('/widgets', list(Widget));

    const spec = openapi.fromApp(app);
    expect(spec.paths).toEqual({});
  });
});
