/**
 * Deprecated snake_case option names
 *
 * camelCase is the canonical spelling of every apialize option. The snake_case
 * spellings are still read, and this file is where they are exercised: each test
 * configures an endpoint with the deprecated name, checks the endpoint behaves as
 * if the camelCase name had been used, and checks the caller was told to migrate.
 *
 * Every test that uses a deprecated name lives in `__tests__/deprecated/`;
 * `usageGuard.test.js` fails if one appears anywhere else.
 */

const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const apialize = require('../../src');
const { setWarningObserver, resetWarnings } = require('../../src/logger');
const { resetDeprecationWarnings } = require('../../src/optionAliases');

const { list, search, single, create, destroy } = apialize;

function captureWarnings() {
  const seen = [];
  resetDeprecationWarnings();
  resetWarnings();
  setWarningObserver(key => seen.push(key));
  return seen;
}

/** Names reported as deprecated while the test ran. */
const warned = seen => seen.map(key => key.replace(/^option:/, ''));

beforeEach(() => captureWarnings());
afterEach(() => setWarningObserver(null));

describe('deprecated list and search options', () => {
  let sequelize;

  afterEach(async () => {
    setWarningObserver(null);
    if (sequelize) {
      await sequelize.close();
      sequelize = null;
    }
  });

  async function mount(options, names) {
    sequelize = createTestDb();
    const Item = sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING(100), allowNull: false },
        category: { type: DataTypes.STRING(50) },
        score: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      },
      { tableName: 'items', timestamps: false },
    );
    await sequelize.sync({ force: true });
    await Item.bulkCreate(
      names || [
        { name: 'Zebra', category: 'a', score: 3 },
        { name: 'Apple', category: 'b', score: 1 },
        { name: 'Mango', category: 'a', score: 2 },
      ],
    );

    const app = express();
    app.use(bodyParser.json());
    app.use('/items', list(Item, options));
    app.use('/items', search(Item, options));

    return { Item, app };
  }

  const cases = [
    {
      name: 'default_page_size',
      options: { default_page_size: 2 },
      probe: async app => {
        const res = await request(app).get('/items');
        expect(res.body.data).toHaveLength(2);
        expect(res.body.meta.paging.size).toBe(2);
      },
    },
    {
      name: 'max_page_size',
      options: { max_page_size: 2 },
      probe: async app => {
        const res = await request(app).get('/items?api:pageSize=50');
        expect(res.body.meta.paging.size).toBe(2);
      },
    },
    {
      name: 'default_order_by + default_order_dir',
      options: { default_order_by: 'score', default_order_dir: 'DESC' },
      names: ['default_order_by', 'default_order_dir'],
      probe: async app => {
        const res = await request(app).get('/items');
        expect(res.body.data.map(item => item.score)).toEqual([3, 2, 1]);
      },
    },
    {
      name: 'meta_show_ordering',
      options: { meta_show_ordering: true },
      probe: async app => {
        const res = await request(app).get('/items');
        expect(res.body.meta.ordering).toBeDefined();
      },
    },
    {
      name: 'meta_show_filters',
      options: { meta_show_filters: true },
      probe: async app => {
        const res = await request(app).get('/items');
        expect(res.body.meta.filtering).toBeDefined();
      },
    },
    {
      name: 'allow_filtering',
      options: { allow_filtering: false },
      probe: async app => {
        const res = await request(app).get('/items?name=Apple');
        expect(res.body.data).toHaveLength(3);
      },
    },
    {
      name: 'allow_filtering_on',
      options: { allow_filtering_on: ['category'] },
      probe: async app => {
        const allowed = await request(app).get('/items?category=a');
        expect(allowed.status).toBe(200);
        const refused = await request(app).get('/items?name=Apple');
        expect(refused.status).toBe(400);
      },
    },
    {
      name: 'block_filtering_on',
      options: { block_filtering_on: ['name'] },
      probe: async app => {
        const refused = await request(app).get('/items?name=Apple');
        expect(refused.status).toBe(400);
        const allowed = await request(app).get('/items?category=a');
        expect(allowed.status).toBe(200);
      },
    },
    {
      name: 'allow_ordering_on',
      options: { allow_ordering_on: ['score'] },
      probe: async app => {
        const refused = await request(app).get('/items?orderBy=name&order_dir=DESC');
        expect(refused.status).toBe(400);
      },
    },
    {
      name: 'block_ordering_on',
      options: { block_ordering_on: ['name'] },
      probe: async app => {
        const refused = await request(app).get('/items?orderBy=name&order_dir=DESC');
        expect(refused.status).toBe(400);
      },
    },
    {
      name: 'disable_subquery',
      options: { disable_subquery: true },
      probe: async app => {
        const res = await request(app).get('/items');
        expect(res.status).toBe(200);
      },
    },
    {
      name: 'serialize_record',
      options: { serialize_record: record => ({ label: record.name }) },
      probe: async app => {
        const res = await request(app).get('/items');
        expect(res.body.data[0]).toEqual({ label: 'Zebra' });
      },
    },
  ];

  for (const testCase of cases) {
    test(`list honours ${testCase.name}`, async () => {
      const seen = captureWarnings();
      const { app } = await mount(testCase.options, testCase.names ? undefined : undefined);

      await testCase.probe(app);

      for (const name of testCase.names || [testCase.name]) {
        expect(warned(seen)).toContain(name);
      }
    });
  }

  test('search honours the same names', async () => {
    const seen = captureWarnings();
    const { app } = await mount({ default_page_size: 2, meta_show_ordering: true });

    const res = await request(app).post('/items/search').send({});

    expect(res.body.data).toHaveLength(2);
    expect(res.body.meta.ordering).toBeDefined();
    expect(warned(seen)).toEqual(
      expect.arrayContaining(['default_page_size', 'meta_show_ordering']),
    );
  });

  test('the camelCase spelling wins when both are supplied', async () => {
    const seen = captureWarnings();
    const { app } = await mount({ default_page_size: 1, defaultPageSize: 2 });

    const res = await request(app).get('/items');

    expect(res.body.data).toHaveLength(2);
    expect(seen).toEqual(['option:default_page_size']);
  });

  test('a camelCase-only endpoint configures nothing and reports nothing', async () => {
    const seen = captureWarnings();
    const { app } = await mount({ defaultPageSize: 2 });

    const res = await request(app).get('/items');

    expect(res.body.data).toHaveLength(2);
    expect(seen).toEqual([]);
  });

  test('the warning names both the deprecated option and its replacement', async () => {
    const reported = [];
    resetDeprecationWarnings();
    resetWarnings();
    setWarningObserver((key, message) => reported.push({ key, message }));

    await mount({ default_page_size: 2 });

    expect(reported).toHaveLength(1);
    expect(reported[0].key).toBe('option:default_page_size');
    expect(reported[0].message).toContain("'default_page_size' option is deprecated");
    expect(reported[0].message).toContain("use 'defaultPageSize' instead");
  });
});

describe('deprecated write options', () => {
  let sequelize;

  afterEach(async () => {
    setWarningObserver(null);
    if (sequelize) {
      await sequelize.close();
      sequelize = null;
    }
  });

  async function mountItems(options = {}) {
    sequelize = createTestDb();
    const Item = sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        uuid: { type: DataTypes.STRING(50), unique: true },
        name: { type: DataTypes.STRING(100), allowNull: false },
        internal_note: { type: DataTypes.STRING(100) },
      },
      { tableName: 'write_items', timestamps: false },
    );
    await sequelize.sync({ force: true });

    const app = express();
    app.use(bodyParser.json());
    app.use('/items', create(Item, options));
    app.use('/items', destroy(Item, options));
    app.use('/items', single(Item, options));

    return { Item, app };
  }

  test('id_mapping identifies records by an external column', async () => {
    const seen = captureWarnings();
    const { app } = await mountItems({ id_mapping: 'uuid', allowedClientKeys: ['uuid'] });

    const created = await request(app).post('/items').send({ uuid: 'u-1', name: 'One' });
    expect(created.status).toBe(201);
    expect(created.body.id).toBe('u-1');

    const fetched = await request(app).get('/items/u-1');
    expect(fetched.status).toBe(200);
    expect(fetched.body.record.name).toBe('One');

    expect(warned(seen)).toContain('id_mapping');
  });

  test('allowed_fields limits what a caller may write', async () => {
    const seen = captureWarnings();
    const { app } = await mountItems({ allowed_fields: ['uuid', 'name'] });

    const refused = await request(app)
      .post('/items')
      .send({ uuid: 'u-2', name: 'Two', internal_note: 'secret' });
    expect(refused.status).toBe(400);

    expect(warned(seen)).toContain('allowed_fields');
  });

  test('blocked_fields keeps fields out of a write', async () => {
    const seen = captureWarnings();
    const { app } = await mountItems({ blocked_fields: ['internal_note'] });

    const refused = await request(app)
      .post('/items')
      .send({ name: 'Two', internal_note: 'secret' });
    expect(refused.status).toBe(400);

    expect(warned(seen)).toContain('blocked_fields');
  });

  test('blocked_fields must name fields of the model', async () => {
    captureWarnings();
    await expect(mountItems({ blocked_fields: ['internal_nte'] })).rejects.toThrow(
      "blockedFields names 'internal_nte', which is not a field of Item",
    );
  });

  test('allow_bulk_create opens the collection route to arrays', async () => {
    const seen = captureWarnings();
    const { app } = await mountItems({ allow_bulk_create: true });

    const bulk = await request(app)
      .post('/items')
      .send([{ name: 'A' }, { name: 'B' }]);
    expect(bulk.status).toBe(201);
    expect(bulk.body.ids).toHaveLength(2);

    expect(warned(seen)).toContain('allow_bulk_create');
  });

  test('allow_include_deleted lets a caller ask for soft-deleted rows', async () => {
    const seen = captureWarnings();
    sequelize = createTestDb();
    const Item = sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING(100), allowNull: false },
      },
      { tableName: 'soft_items', timestamps: true, paranoid: true },
    );
    await sequelize.sync({ force: true });

    const app = express();
    app.use(bodyParser.json());
    app.use('/items', create(Item));
    app.use('/items', list(Item, { allow_include_deleted: true }));
    app.use('/items', destroy(Item, { allow_force_destroy: true }));

    const created = await request(app).post('/items').send({ name: 'Gone' });
    await request(app).delete(`/items/${created.body.id}`);

    const visible = await request(app).get('/items?api:includeDeleted=true');
    expect(visible.status).toBe(200);
    expect(visible.body.data).toHaveLength(1);

    expect(warned(seen)).toEqual(expect.arrayContaining(['allow_include_deleted']));
  });

  test('allow_force_destroy hard-deletes a soft-deleted row', async () => {
    const seen = captureWarnings();
    sequelize = createTestDb();
    const Item = sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING(100), allowNull: false },
      },
      { tableName: 'hard_items', timestamps: true, paranoid: true },
    );
    await sequelize.sync({ force: true });

    const app = express();
    app.use(bodyParser.json());
    app.use('/items', create(Item));
    app.use('/items', destroy(Item, { allow_force_destroy: true }));

    const created = await request(app).post('/items').send({ name: 'Gone' });
    const deleted = await request(app).delete(`/items/${created.body.id}?api:force=1`);
    expect(deleted.status).toBe(200);
    expect(await Item.findByPk(created.body.id, { paranoid: false })).toBeNull();

    expect(warned(seen)).toContain('allow_force_destroy');
  });
});

describe('deprecated single, related and action options', () => {
  let sequelize;

  afterEach(async () => {
    setWarningObserver(null);
    if (sequelize) {
      await sequelize.close();
      sequelize = null;
    }
  });

  async function mountParents(parentOptions) {
    sequelize = createTestDb();
    const Parent = sequelize.define(
      'Parent',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        key: { type: DataTypes.STRING(50), unique: true, allowNull: false },
      },
      { tableName: 'compat_parents', timestamps: false },
    );
    const Child = sequelize.define(
      'Child',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        child_key: { type: DataTypes.STRING(50), unique: true, allowNull: false },
        parent_id: { type: DataTypes.INTEGER, allowNull: false },
      },
      { tableName: 'compat_children', timestamps: false },
    );
    Parent.hasMany(Child, { as: 'children', foreignKey: 'parent_id' });
    Child.belongsTo(Parent, { as: 'parent', foreignKey: 'parent_id' });
    await sequelize.sync({ force: true });

    const parent = await Parent.create({ key: 'p1' });
    await Child.create({ child_key: 'c1', parent_id: parent.id });

    const app = express();
    app.use(bodyParser.json());
    app.use('/parents', single(Parent, parentOptions({ Parent, Child, parent })));

    return { Parent, Child, parent, app };
  }

  test('param_name renames the record parameter', async () => {
    const seen = captureWarnings();
    const { app } = await mountParents(() => ({
      param_name: 'slug',
      id_mapping: 'key',
    }));

    const res = await request(app).get('/parents/p1');
    expect(res.status).toBe(200);

    expect(warned(seen)).toEqual(expect.arrayContaining(['param_name']));
  });

  test('member_routes mounts custom endpoints on a record', async () => {
    const seen = captureWarnings();
    const { app } = await mountParents(() => ({
      member_routes: [
        {
          path: '/summary',
          method: 'get',
          handler: (req, res, context) => ({ key: context.record.key }),
        },
      ],
    }));

    const res = await request(app).get('/parents/1/summary');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ key: 'p1' });

    expect(warned(seen)).toContain('member_routes');
  });

  test('related per-operation blocks keep the deprecated names', async () => {
    const seen = captureWarnings();
    const { app } = await mountParents(({ Child }) => ({
      related: [
        {
          model: Child,
          as: 'children',
          path: 'children',
          operations: ['list', 'get'],
          perOperation: {
            list: { default_page_size: 1, id_mapping: 'child_key' },
          },
        },
      ],
    }));
    const listRes = await request(app).get('/parents/1/children');
    expect(listRes.status).toBe(200);
    expect(listRes.body.data).toHaveLength(1);

    expect(warned(seen)).toEqual(expect.arrayContaining(['default_page_size', 'id_mapping']));
  });

  test('allow_bulk_delete enables the related bulk delete route', async () => {
    const seen = captureWarnings();
    const { app, Child } = await mountParents(({ Child }) => ({
      related: [
        {
          model: Child,
          as: 'children',
          path: 'children',
          operations: ['list', 'delete'],
          perOperation: {
            delete: { allow_bulk_delete: true },
          },
        },
      ],
    }));

    const dry = await request(app).delete('/parents/1/children');
    expect(dry.status).toBe(200);
    expect(dry.body.confirmRequired).toBe(true);

    const confirmed = await request(app).delete('/parents/1/children?confirm=true');
    expect(confirmed.status).toBe(200);
    expect(await Child.count()).toBe(0);

    expect(warned(seen)).toContain('allow_bulk_delete');
  });

  test('status_field names the column an action transitions', async () => {
    const seen = captureWarnings();
    sequelize = createTestDb();
    const Doc = sequelize.define(
      'Doc',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        state: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'draft' },
      },
      { tableName: 'compat_docs', timestamps: false },
    );
    await sequelize.sync({ force: true });
    const doc = await Doc.create({ state: 'draft' });

    const app = express();
    app.use(bodyParser.json());
    app.use(
      '/docs',
      single(Doc, {
        actions: [
          {
            path: 'publish',
            method: 'post',
            public: true,
            from: 'draft',
            to: 'published',
            status_field: 'state',
            handler: ctx => ({ success: true, state: ctx.record.state }),
          },
        ],
      }),
    );

    const res = await request(app).post(`/docs/${doc.id}/publish`);
    expect(res.status).toBe(200);
    await doc.reload();
    expect(doc.state).toBe('published');

    expect(warned(seen)).toContain('status_field');
  });
});

describe('deprecated factory, model and context names', () => {
  let sequelize;

  afterEach(async () => {
    setWarningObserver(null);
    if (sequelize) {
      await sequelize.close();
      sequelize = null;
    }
  });

  test('create_apialize still builds an instance', async () => {
    const seen = captureWarnings();
    sequelize = createTestDb();
    const Item = sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING(50), allowNull: false },
      },
      { tableName: 'factory_items', timestamps: false },
    );
    await sequelize.sync({ force: true });
    await Item.create({ name: 'One' });

    const instance = apialize.create_apialize({ default: { default_page_size: 1 } });

    const app = express();
    app.use(bodyParser.json());
    app.use('/items', instance.list(Item));

    const res = await request(app).get('/items');
    expect(res.body.data).toHaveLength(1);

    expect(seen).toContain('function:create_apialize');
    expect(warned(seen)).toContain('default_page_size');
  });

  test('apialize_context selects a context block of the model configuration', async () => {
    const seen = captureWarnings();
    sequelize = createTestDb();
    const Item = sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING(50), allowNull: false },
      },
      {
        tableName: 'context_items',
        timestamps: false,
        apialize: {
          list: {
            default: { default_page_size: 50 },
            admin: { default_page_size: 1 },
          },
        },
      },
    );
    await sequelize.sync({ force: true });
    await Item.bulkCreate([{ name: 'One' }, { name: 'Two' }]);

    const app = express();
    app.use(bodyParser.json());
    app.use('/items', list(Item, { apialize_context: 'admin' }));

    const res = await request(app).get('/items');
    expect(res.body.data).toHaveLength(1);

    expect(warned(seen)).toContain('apialize_context');
  });

  test('model_options on a model config still applies its scopes', async () => {
    const seen = captureWarnings();
    sequelize = createTestDb();
    const Item = sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING(50), allowNull: false },
        status: { type: DataTypes.STRING(20), allowNull: false },
      },
      {
        tableName: 'scoped_items',
        timestamps: false,
        scopes: { active: { where: { status: 'active' } } },
        apialize: { default: { model_options: { scopes: ['active'] } } },
      },
    );
    await sequelize.sync({ force: true });
    await Item.bulkCreate([
      { name: 'Live', status: 'active' },
      { name: 'Hidden', status: 'archived' },
    ]);

    const app = express();
    app.use(bodyParser.json());
    app.use('/items', list(Item));

    const res = await request(app).get('/items');
    expect(res.body.data.map(item => item.name)).toEqual(['Live']);

    expect(warned(seen)).toContain('model_options');
  });

  test('the snake_case context helpers are still attached', async () => {
    const seen = captureWarnings();
    sequelize = createTestDb();
    const Item = sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING(50), allowNull: false },
      },
      { tableName: 'helper_items', timestamps: false },
    );
    await sequelize.sync({ force: true });
    await Item.bulkCreate([{ name: 'One' }, { name: 'Two' }]);

    let shape;
    const app = express();
    app.use(bodyParser.json());
    app.use(
      '/items',
      list(Item, {
        pre: context => {
          context.apply_where({ name: 'One' });
          context.set_value('draft', true);
          context.set_multiple_values({ other: 1 });
          context.remove_value('other');
          context.cancel_operation(422, { success: false, message: 'stopped' });
        },
        post: context => {
          shape = context.payload;
        },
      }),
    );

    const res = await request(app).get('/items');
    expect(res.status).toBe(422);
    expect(res.body.message).toBe('stopped');
    expect(shape).toBeUndefined();

    // Reading a deprecated helper name reports it, like a deprecated option does.
    expect(seen).toEqual(
      expect.arrayContaining([
        'helper:apply_where',
        'helper:set_value',
        'helper:set_multiple_values',
        'helper:remove_value',
        'helper:cancel_operation',
      ]),
    );
  });
});

describe('deprecated relation id mapping names', () => {
  let sequelize;

  afterEach(async () => {
    setWarningObserver(null);
    if (sequelize) {
      await sequelize.close();
      sequelize = null;
    }
  });

  /** Artist + Album, where `artist_id` holds an internal id and the caller sends external ones. */
  async function mountAlbums({ artistApialize = {}, optionsFor }) {
    sequelize = createTestDb();
    const Artist = sequelize.define(
      'Artist',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        external_id: { type: DataTypes.STRING(50), unique: true, allowNull: false },
        name: { type: DataTypes.STRING(100), allowNull: false },
      },
      { tableName: 'map_artists', timestamps: false, apialize: artistApialize },
    );
    const Album = sequelize.define(
      'Album',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        title: { type: DataTypes.STRING(100), allowNull: false },
        artist_id: { type: DataTypes.INTEGER, allowNull: false },
      },
      { tableName: 'map_albums', timestamps: false },
    );
    Artist.hasMany(Album, { foreignKey: 'artist_id', as: 'albums' });
    Album.belongsTo(Artist, { foreignKey: 'artist_id', as: 'artist' });
    await sequelize.sync({ force: true });
    const artist = await Artist.create({ external_id: 'artist-1', name: 'Mozart' });

    const app = express();
    app.use(bodyParser.json());
    app.use('/albums', create(Album, optionsFor({ Artist })));

    return { Album, artist, app };
  }

  const postAlbum = app =>
    request(app).post('/albums').send({ title: 'Eine kleine', artist_id: 'artist-1' });

  test('relation_id_mapping entries still accept id_field', async () => {
    const seen = captureWarnings();
    const { Album, artist, app } = await mountAlbums({
      optionsFor: ({ Artist }) => ({
        relation_id_mapping: [{ model: Artist, id_field: 'external_id' }],
      }),
    });

    const created = await postAlbum(app);
    expect(created.status).toBe(201);

    const stored = await Album.findByPk(created.body.id);
    expect(stored.artist_id).toBe(artist.id);
    expect(warned(seen)).toEqual(expect.arrayContaining(['relation_id_mapping', 'id_field']));
  });

  test('relation_id_mapping entries still accept pk_field', async () => {
    const seen = captureWarnings();
    const { Album, artist, app } = await mountAlbums({
      optionsFor: ({ Artist }) => ({
        relation_id_mapping: [{ model: Artist, id_field: 'external_id', pk_field: 'id' }],
      }),
    });

    const created = await postAlbum(app);
    expect(created.status).toBe(201);

    const stored = await Album.findByPk(created.body.id);
    expect(stored.artist_id).toBe(artist.id);
    expect(warned(seen)).toEqual(expect.arrayContaining(['pk_field']));
  });

  test('auto_relation_id_mapping pairs with the apialize_id of a model', async () => {
    const seen = captureWarnings();
    const { Album, artist, app } = await mountAlbums({
      artistApialize: { apialize_id: 'external_id' },
      optionsFor: () => ({ auto_relation_id_mapping: true }),
    });

    const created = await postAlbum(app);
    expect(created.status).toBe(201);

    const stored = await Album.findByPk(created.body.id);
    expect(stored.artist_id).toBe(artist.id);
    expect(warned(seen)).toEqual(
      expect.arrayContaining(['auto_relation_id_mapping', 'apialize_id']),
    );
  });
});

describe('deprecated model-level paging and ordering knobs', () => {
  let sequelize;
  let Item;

  afterEach(async () => {
    setWarningObserver(null);
    if (sequelize) {
      await sequelize.close();
      sequelize = null;
    }
  });

  test('page_size, orderby and orderdir on Model.apialize still configure a list', async () => {
    const seen = captureWarnings();
    sequelize = createTestDb();
    Item = sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING },
      },
      { tableName: 'knob_items', timestamps: false },
    );
    // The paging/ordering knobs live on the static `Model.apialize`, as documented.
    Item.apialize = { page_size: 2, orderby: 'name', orderdir: 'DESC' };
    await sequelize.sync({ force: true });
    await Item.bulkCreate([{ name: 'n01' }, { name: 'n02' }, { name: 'n03' }]);

    const app = express();
    app.use(bodyParser.json());
    app.use('/items', list(Item));

    const res = await request(app).get('/items');

    expect(res.body.meta.paging.size).toBe(2);
    expect(res.body.data.map(item => item.name)).toEqual(['n03', 'n02']);
    expect(warned(seen)).toEqual(expect.arrayContaining(['page_size', 'orderby', 'orderdir']));
  });

  test('allow_ordering: false keeps the sort away from a caller', async () => {
    const seen = captureWarnings();
    sequelize = createTestDb();
    const Item = sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING(50) },
      },
      { tableName: 'unsorted_items', timestamps: false },
    );
    await sequelize.sync({ force: true });
    await Item.bulkCreate([{ name: 'Zebra' }, { name: 'Apple' }]);

    const app = express();
    app.use(bodyParser.json());
    app.use('/items', list(Item, { allow_ordering: false }));

    const res = await request(app).get('/items?api:orderBy=name');

    expect(res.status).toBe(200);
    expect(res.body.data.map(item => item.name)).toEqual(['Zebra', 'Apple']);
    expect(warned(seen)).toContain('allow_ordering');
  });
});
