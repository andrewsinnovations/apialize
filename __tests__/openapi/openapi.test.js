const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const {
  list,
  single,
  create,
  update,
  patch,
  destroy,
  search,
  action,
  openapi,
} = require('../../src');

function buildModel({ paranoid = false } = {}) {
  const sequelize = createTestDb();
  const Widget = sequelize.define(
    'Widget',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      external_id: { type: DataTypes.UUID, allowNull: false, unique: true },
      name: { type: DataTypes.STRING(80), allowNull: false },
      description: { type: DataTypes.TEXT, allowNull: true },
      qty: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      price: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
      kind: {
        type: DataTypes.ENUM('small', 'medium', 'large'),
        allowNull: false,
      },
      active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    },
    {
      tableName: 'widgets',
      timestamps: true,
      paranoid,
    },
  );
  return { sequelize, Widget };
}

describe('openapi generation', () => {
  test('emits a 3.1 document with paths for every mounted operation', () => {
    const { Widget } = buildModel();
    const spec = openapi({
      info: { title: 'Widgets API', version: '2.0.0' },
      routes: [
        { path: '/widgets', router: list(Widget) },
        { path: '/widgets', router: single(Widget) },
        { path: '/widgets', router: create(Widget) },
        { path: '/widgets', router: update(Widget) },
        { path: '/widgets', router: patch(Widget) },
        { path: '/widgets', router: destroy(Widget) },
        { path: '/widgets', router: search(Widget) },
      ],
    });

    expect(spec.openapi).toBe('3.1.0');
    expect(spec.info).toMatchObject({ title: 'Widgets API', version: '2.0.0' });

    expect(spec.paths['/widgets']).toBeDefined();
    expect(spec.paths['/widgets'].get).toBeDefined();
    expect(spec.paths['/widgets'].post).toBeDefined();
    expect(spec.paths['/widgets/{id}']).toBeDefined();
    expect(spec.paths['/widgets/{id}'].get).toBeDefined();
    expect(spec.paths['/widgets/{id}'].put).toBeDefined();
    expect(spec.paths['/widgets/{id}'].patch).toBeDefined();
    expect(spec.paths['/widgets/{id}'].delete).toBeDefined();
    expect(spec.paths['/widgets/search']).toBeDefined();
    expect(spec.paths['/widgets/search'].post).toBeDefined();
  });

  test('builds a resource schema with sensible Sequelize → JSON Schema types', () => {
    const { Widget } = buildModel();
    const spec = openapi({
      routes: [{ path: '/widgets', router: list(Widget) }],
    });

    const Widget$ = spec.components.schemas.Widget;
    expect(Widget$).toBeDefined();
    expect(Widget$.properties.id.type).toBe('integer');
    expect(Widget$.properties.external_id.format).toBe('uuid');
    expect(Widget$.properties.name.type).toBe('string');
    expect(Widget$.properties.name.maxLength).toBe(80);
    // description is allowNull: true → nullable
    expect(Widget$.properties.description.type).toEqual(['string', 'null']);
    expect(Widget$.properties.qty.default).toBe(0);
    expect(Widget$.properties.price.format).toBe('decimal');
    expect(Widget$.properties.kind.enum).toEqual(['small', 'medium', 'large']);
    expect(Widget$.properties.active.default).toBe(true);
  });

  test('create input schema excludes autoIncrement id and marks NOT NULL fields without defaults as required', () => {
    const { Widget } = buildModel();
    const spec = openapi({
      routes: [{ path: '/widgets', router: create(Widget) }],
    });

    const input = spec.components.schemas.WidgetCreateInput;
    expect(input).toBeDefined();
    expect(input.properties.id).toBeUndefined();
    expect(input.properties.createdAt).toBeUndefined();
    expect(input.properties.updatedAt).toBeUndefined();
    // external_id and name are NOT NULL with no default → required
    expect(input.required).toEqual(expect.arrayContaining(['external_id', 'name', 'kind']));
    // qty has a default and active has a default → not required
    expect(input.required).not.toEqual(expect.arrayContaining(['qty']));
    expect(input.required).not.toEqual(expect.arrayContaining(['active']));
  });

  test('paranoid models advertise api:includeDeleted / api:force ONLY when their opt-in flag is set', () => {
    const { Widget } = buildModel({ paranoid: true });
    const spec = openapi({
      routes: [
        {
          path: '/widgets',
          router: list(Widget, { allowIncludeDeleted: true }),
        },
        {
          path: '/widgets',
          router: single(Widget, { allowIncludeDeleted: true }),
        },
        {
          path: '/widgets',
          router: destroy(Widget, { allowForceDestroy: true }),
        },
      ],
    });

    const listParams = spec.paths['/widgets'].get.parameters.map(p => p.name);
    expect(listParams).toContain('api:includeDeleted');

    const singleParams = spec.paths['/widgets/{id}'].get.parameters.map(p => p.name);
    expect(singleParams).toContain('api:includeDeleted');

    const deleteParams = spec.paths['/widgets/{id}'].delete.parameters.map(p => p.name);
    expect(deleteParams).toContain('api:force');
  });

  test('paranoid models WITHOUT the opt-in flags do NOT advertise the parameters', () => {
    const { Widget } = buildModel({ paranoid: true });
    const spec = openapi({
      routes: [
        { path: '/widgets', router: list(Widget) },
        { path: '/widgets', router: single(Widget) },
        { path: '/widgets', router: destroy(Widget) },
      ],
    });

    const listParams = spec.paths['/widgets'].get.parameters.map(p => p.name);
    expect(listParams).not.toContain('api:includeDeleted');

    const singleParams = spec.paths['/widgets/{id}'].get.parameters.map(p => p.name);
    expect(singleParams).not.toContain('api:includeDeleted');

    const deleteParams = spec.paths['/widgets/{id}'].delete.parameters.map(p => p.name);
    expect(deleteParams).not.toContain('api:force');
  });

  test('non-paranoid models do NOT advertise includeDeleted / force', () => {
    const { Widget } = buildModel({ paranoid: false });
    const spec = openapi({
      routes: [
        {
          path: '/widgets',
          router: list(Widget, { allowIncludeDeleted: true }),
        },
        {
          path: '/widgets',
          router: destroy(Widget, { allowForceDestroy: true }),
        },
      ],
    });

    const listParams = spec.paths['/widgets'].get.parameters.map(p => p.name);
    expect(listParams).not.toContain('api:includeDeleted');

    const deleteParams = spec.paths['/widgets/{id}'].delete.parameters || [];
    expect(deleteParams.map(p => p.name)).not.toContain('api:force');
  });

  test('honors a custom search mount path', () => {
    const { Widget } = buildModel();
    const spec = openapi({
      routes: [{ path: '/widgets', router: search(Widget, { path: '/query' }) }],
    });
    expect(spec.paths['/widgets/query']).toBeDefined();
    expect(spec.paths['/widgets/query'].post).toBeDefined();
  });

  test('idMapping renames the id property in the resource schema', () => {
    const { Widget } = buildModel();
    const spec = openapi({
      routes: [
        {
          path: '/widgets',
          router: single(Widget, { idMapping: 'external_id' }),
        },
      ],
    });

    const Widget$ = spec.components.schemas.Widget;
    expect(Widget$.properties.id).toBeDefined();
    expect(Widget$.properties.id.format).toBe('uuid');
    expect(Widget$.properties.external_id).toBeUndefined();
  });

  test('skips routes whose router has no apialize descriptor', () => {
    const spec = openapi({
      routes: [
        { path: '/widgets', router: { apialize: {} } },
        { path: '/widgets', router: null },
      ],
    });
    expect(Object.keys(spec.paths)).toHaveLength(0);
  });

  test('merges user-supplied components and servers', () => {
    const { Widget } = buildModel();
    const spec = openapi({
      info: { title: 'X', version: '1.0' },
      servers: [{ url: 'https://api.example.com' }],
      components: {
        securitySchemes: {
          bearerAuth: { type: 'http', scheme: 'bearer' },
        },
      },
      routes: [{ path: '/widgets', router: list(Widget) }],
    });

    expect(spec.servers).toEqual([{ url: 'https://api.example.com' }]);
    expect(spec.components.securitySchemes.bearerAuth.scheme).toBe('bearer');
    expect(spec.components.schemas.ApializeError).toBeDefined();
    expect(spec.components.schemas.Widget).toBeDefined();
  });

  test('every operationId is camelCase, including actions', () => {
    const { Widget } = buildModel();
    const handler = async () => ({ ok: true });
    const spec = openapi({
      routes: [
        { path: '/widgets', router: list(Widget) },
        { path: '/widgets', router: single(Widget) },
        { path: '/widgets', router: create(Widget) },
        { path: '/widgets', router: search(Widget) },
        {
          path: '/widgets',
          router: action(Widget, { path: '/:id/pay-now', public: true, handler }),
        },
        { path: '/widgets', router: action(Widget, { path: '/import', public: true, handler }) },
        {
          path: '/widgets',
          router: action(Widget, { path: '/:external_id/archive', public: true, handler }),
        },
      ],
    });

    const ids = [];
    for (const item of Object.values(spec.paths)) {
      for (const operation of Object.values(item)) {
        ids.push(operation.operationId);
      }
    }

    expect(ids).toEqual(
      expect.arrayContaining([
        'listWidget',
        'getWidget',
        'createWidget',
        'searchWidget',
        'actionPostWidgetIdPayNow',
        'actionPostWidgetImport',
        'actionPostWidgetExternalIdArchive',
      ]),
    );
    for (const id of ids) {
      expect(id).toMatch(/^[a-z][A-Za-z0-9]*$/);
    }
  });
});
