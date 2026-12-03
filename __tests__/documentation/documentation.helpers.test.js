/**
 * Documentation Examples Test: contextHelpers.md
 *
 * This test file validates that the code examples in documentation/contextHelpers.md
 * work as expected and produce the documented outputs.
 */

const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { DataTypes, Op } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const {
  list,
  search,
  single,
  create,
  update,
  patch,
  destroy,
  crud,
  createApialize,
} = require('../../src');

describe('Documentation Examples: contextHelpers.md', () => {
  let sequelize;

  afterEach(async () => {
    if (sequelize) {
      await sequelize.close();
      sequelize = null;
    }
  });

  // Helper to build app with Item model
  async function buildItemApp(options = {}) {
    sequelize = createTestDb();

    const Item = sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING(100), allowNull: false },
        category: { type: DataTypes.STRING(50), allowNull: true },
        price: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
        status: { type: DataTypes.STRING(20), defaultValue: 'active' },
        tenant_id: { type: DataTypes.INTEGER, allowNull: true },
        owner_id: { type: DataTypes.INTEGER, allowNull: true },
        created_by: { type: DataTypes.INTEGER, allowNull: true },
        updated_by: { type: DataTypes.INTEGER, allowNull: true },
        approved: { type: DataTypes.BOOLEAN, defaultValue: false },
        priority: { type: DataTypes.INTEGER, defaultValue: 1 },
        deleted_at: { type: DataTypes.DATE, allowNull: true },
      },
      { tableName: 'doc_helpers_items', timestamps: false },
    );

    // Add scopes for testing
    if (options.addScopes !== false) {
      Item.addScope('byTenant', tenantId => ({
        where: { tenant_id: tenantId },
      }));

      Item.addScope('activeOnly', {
        where: { status: 'active' },
      });

      Item.addScope('expensive', {
        where: { price: { [Op.gte]: 1000 } },
      });
    }

    await sequelize.sync({ force: true });

    const app = express();
    app.use(bodyParser.json());

    return { Item, app };
  }

  // Helper to build app with User and related models
  async function buildUserWithRelationsApp() {
    sequelize = createTestDb();

    const User = sequelize.define(
      'User',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING(100), allowNull: false },
        role: { type: DataTypes.STRING(20), defaultValue: 'user' },
        permissions: { type: DataTypes.STRING(200), allowNull: true },
        is_admin: { type: DataTypes.BOOLEAN, defaultValue: false },
      },
      { tableName: 'doc_helpers_users', timestamps: false },
    );

    const UserProfile = sequelize.define(
      'UserProfile',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        user_id: { type: DataTypes.INTEGER, allowNull: false },
        theme: { type: DataTypes.STRING(50), defaultValue: 'default' },
      },
      { tableName: 'doc_helpers_profiles', timestamps: false },
    );

    const AuditLog = sequelize.define(
      'AuditLog',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        action: { type: DataTypes.STRING(50), allowNull: false },
        record_id: { type: DataTypes.INTEGER, allowNull: true },
      },
      { tableName: 'doc_helpers_audit', timestamps: false },
    );

    User.hasOne(UserProfile, { foreignKey: 'user_id', as: 'profile' });
    UserProfile.belongsTo(User, { foreignKey: 'user_id' });

    await sequelize.sync({ force: true });

    const app = express();
    app.use(bodyParser.json());

    return { User, UserProfile, AuditLog, app };
  }

  // Helper to build app with Item belonging to a Category (for include examples)
  async function buildItemWithCategoryApp() {
    sequelize = createTestDb();

    const Category = sequelize.define(
      'Category',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING(50), allowNull: false },
      },
      { tableName: 'doc_helpers_categories', timestamps: false },
    );

    const Item = sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING(100), allowNull: false },
        tenant_id: { type: DataTypes.INTEGER, allowNull: true },
        category_id: { type: DataTypes.INTEGER, allowNull: true },
      },
      { tableName: 'doc_helpers_cat_items', timestamps: false },
    );

    Item.belongsTo(Category, { foreignKey: 'category_id', as: 'category' });
    Category.hasMany(Item, { foreignKey: 'category_id', as: 'items' });

    await sequelize.sync({ force: true });

    const app = express();
    app.use(bodyParser.json());

    return { Item, Category, app };
  }

  // Helper to build app with Song/Artist/Album relations (for include examples)
  async function buildMusicApp() {
    sequelize = createTestDb();

    const Artist = sequelize.define(
      'Artist',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: DataTypes.STRING(100), allowNull: false },
      },
      { tableName: 'doc_helpers_artists', timestamps: false },
    );

    const Album = sequelize.define(
      'Album',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        title: { type: DataTypes.STRING(100), allowNull: false },
      },
      { tableName: 'doc_helpers_albums', timestamps: false },
    );

    const Song = sequelize.define(
      'Song',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        title: { type: DataTypes.STRING(100), allowNull: false },
        artist_id: { type: DataTypes.INTEGER, allowNull: true },
        album_id: { type: DataTypes.INTEGER, allowNull: true },
      },
      { tableName: 'doc_helpers_songs', timestamps: false },
    );

    Song.belongsTo(Artist, { foreignKey: 'artist_id', as: 'artist' });
    Song.belongsTo(Album, { foreignKey: 'album_id', as: 'album' });

    await sequelize.sync({ force: true });

    const app = express();
    app.use(bodyParser.json());

    return { Song, Artist, Album, app };
  }

  async function seedItems(Item, items = null) {
    const defaultItems = [
      {
        name: 'Laptop',
        category: 'electronics',
        price: 1200,
        status: 'active',
        tenant_id: 1,
      },
      {
        name: 'Phone',
        category: 'electronics',
        price: 800,
        status: 'active',
        tenant_id: 1,
      },
      {
        name: 'Book',
        category: 'books',
        price: 25,
        status: 'inactive',
        tenant_id: 1,
      },
      {
        name: 'Tablet',
        category: 'electronics',
        price: 500,
        status: 'active',
        tenant_id: 2,
      },
      {
        name: 'Desk',
        category: 'furniture',
        price: 300,
        status: 'active',
        tenant_id: 1,
      },
    ];
    await Item.bulkCreate(items || defaultItems);
  }

  describe('Query Helpers', () => {
    describe('applyWhere', () => {
      test('simple equality filter', async () => {
        const { Item, app } = await buildItemApp();
        await seedItems(Item);

        app.use(
          '/items',
          list(Item, {
            pre: async context => {
              context.applyWhere({ status: 'active' });
            },
          }),
        );

        const res = await request(app).get('/items');
        expect(res.status).toBe(200);
        expect(res.body.data.every(item => item.status === 'active')).toBe(true);
        expect(res.body.data).toHaveLength(4);
      });

      test('multiple conditions in single call', async () => {
        const { Item, app } = await buildItemApp();
        await seedItems(Item);

        app.use(
          '/items',
          list(Item, {
            pre: async context => {
              context.applyWhere({ tenant_id: 1, category: 'electronics' });
            },
          }),
        );

        const res = await request(app).get('/items');
        expect(res.status).toBe(200);
        expect(res.body.data).toHaveLength(2);
        expect(
          res.body.data.every(item => item.tenant_id === 1 && item.category === 'electronics'),
        ).toBe(true);
      });

      test('Sequelize operators', async () => {
        const { Item, app } = await buildItemApp();
        await seedItems(Item);

        app.use(
          '/items',
          list(Item, {
            pre: async context => {
              context.applyWhere({ price: { [Op.gte]: 100 } });
            },
          }),
        );

        const res = await request(app).get('/items');
        expect(res.status).toBe(200);
        expect(res.body.data.every(item => parseFloat(item.price) >= 100)).toBe(true);
      });

      test('documented example: equality, multiple conditions and operators together', async () => {
        const { Item, app } = await buildItemApp();
        await seedItems(Item);

        // --- documentation example ---
        app.use(
          '/items',
          list(Item, {
            pre: async context => {
              // Simple equality
              context.applyWhere({ status: 'active' });

              // Multiple conditions
              context.applyWhere({ tenant_id: 1, category: 'electronics' });

              // Sequelize operators
              const { Op } = require('sequelize');
              context.applyWhere({ price: { [Op.gte]: 100 } });
            },
          }),
        );
        // --- end example ---

        const res = await request(app).get('/items');
        expect(res.status).toBe(200);
        expect(res.body.data.map(item => item.name).sort()).toEqual(['Laptop', 'Phone']);
      });

      test('merging behavior - multiple calls merge conditions', async () => {
        const { Item, app } = await buildItemApp();
        await seedItems(Item);

        app.use(
          '/items',
          list(Item, {
            pre: async context => {
              context.applyWhere({ tenant_id: 1 });
              context.applyWhere({ status: 'active' });
              // Result: WHERE tenant_id = 1 AND status = 'active'
            },
          }),
        );

        const res = await request(app).get('/items');
        expect(res.status).toBe(200);
        expect(res.body.data).toHaveLength(3); // Laptop, Phone, Desk
        expect(res.body.data.every(item => item.tenant_id === 1 && item.status === 'active')).toBe(
          true,
        );
      });

      test('documented example: every call narrows', async () => {
        const { Item, app } = await buildItemApp();
        await seedItems(Item);

        app.use(
          '/items',
          list(Item, {
            // --- documentation example ---
            pre: async context => {
              context.applyWhere({ tenant_id: 1 });
              context.applyWhere({ status: 'active' });
              // Result: WHERE tenant_id = 1 AND status = 'active'

              context.applyWhere({ status: 'inactive' });
              // Result: WHERE tenant_id = 1 AND status = 'active' AND status = 'inactive' (no rows)
            },
            // --- end example ---
          }),
        );

        const res = await request(app).get('/items');
        expect(res.status).toBe(200);
        expect(res.body.data).toEqual([]);
      });

      test('documented example: changing a condition with removeWhere + applyWhere', async () => {
        const { Item, app } = await buildItemApp();
        await seedItems(Item);
        const asUser = isAdmin => (req, res, next) => {
          req.user = { isAdmin };
          next();
        };

        const build = isAdmin => {
          const a = express();
          a.use(asUser(isAdmin));
          a.use(
            '/items',
            list(Item, {
              // --- documentation example ---
              pre: async context => {
                context.applyWhere({ status: 'active' }, { mode: 'fallback' });

                if (context.req.user.isAdmin) {
                  context.removeWhere('status');
                  context.applyWhere({ status: 'archived' });
                  // Result: WHERE status = 'archived'
                }
              },
              // --- end example ---
            }),
          );
          return a;
        };
        await Item.create({ name: 'Old', status: 'archived', tenant_id: 1 });
        void app;

        const admin = await request(build(true)).get('/items');
        expect(admin.body.data.map(item => item.name)).toEqual(['Old']);
        const user = await request(build(false)).get('/items');
        expect(user.body.data.every(item => item.status === 'active')).toBe(true);
        expect(user.body.data.length).toBeGreaterThan(0);
      });

      test("'replace' is not a mode: the error points to removeWhere", async () => {
        const { Item, app } = await buildItemApp();
        await seedItems(Item);
        let caught;
        app.use(
          '/items',
          list(Item, {
            pre: async context => {
              try {
                context.applyWhere({ status: 'active' }, { mode: 'replace' });
              } catch (err) {
                caught = err;
                throw err;
              }
            },
          }),
        );

        const res = await request(app).get('/items');
        expect(res.status).toBe(500);
        expect(caught.message).toMatch(/there is no 'replace' mode/);
        expect(caught.message).toMatch(/removeWhere/);
      });
    });

    describe('applyMultipleWhere', () => {
      test('options apply to every condition', async () => {
        const { Item, app } = await buildItemApp();
        await seedItems(Item);

        app.use(
          '/items',
          list(Item, {
            pre: async context => {
              context.applyWhere({ status: 'inactive' }, { mode: 'fallback' });
              context.applyMultipleWhere([{ status: 'active' }, { tenant_id: 1 }], {
                mode: 'fallback',
              });
            },
          }),
        );

        const res = await request(app).get('/items');
        expect(res.status).toBe(200);
        // status stays 'inactive' (fallback), tenant_id = 1 is added
        expect(res.body.data.map(item => item.name)).toEqual(['Book']);
      });

      test('applies multiple conditions from array', async () => {
        const { Item, app } = await buildItemApp();
        await seedItems(Item);

        app.use(
          '/items',
          list(Item, {
            pre: async context => {
              context.applyMultipleWhere([
                { tenant_id: 1 },
                { status: 'active' },
                { price: { [Op.gte]: 50 } },
              ]);
            },
          }),
        );

        const res = await request(app).get('/items');
        expect(res.status).toBe(200);
        expect(res.body.data).toHaveLength(3); // Laptop, Phone, Desk
        expect(
          res.body.data.every(
            item =>
              item.tenant_id === 1 && item.status === 'active' && parseFloat(item.price) >= 50,
          ),
        ).toBe(true);
      });
    });

    describe('applyWhere modes', () => {
      // Runs a pre hook and returns the response and anything it threw.
      async function runPre(pre) {
        const { Item, app } = await buildItemApp();
        await seedItems(Item);
        let caught;
        app.use(
          '/items',
          list(Item, {
            pre: async context => {
              try {
                pre(context);
              } catch (err) {
                caught = err;
                throw err;
              }
            },
          }),
        );
        const res = await request(app).get('/items');
        return { res, caught };
      }

      test('an unknown mode throws', async () => {
        const { res, caught } = await runPre(context =>
          context.applyWhere({ status: 'active' }, { mode: 'force' }),
        );
        expect(res.status).toBe(500);
        expect(caught.message).toMatch(/unknown mode 'force'/);
      });

      test('an unknown option throws', async () => {
        const { res, caught } = await runPre(context =>
          context.applyWhere({ status: 'active' }, { onlyIfNotSet: true }),
        );
        expect(res.status).toBe(500);
        expect(caught.message).toMatch(/unknown option 'onlyIfNotSet'/);
      });

      describe('query parameters are already in the WHERE clause', () => {
        // On single and delete, ?status=archived is copied into
        // the WHERE clause before hooks run: with 'fallback' the client's value
        // wins, with 'and' (the default) the server's condition stays in force.
        const operations = [
          [
            'single',
            (Item, middleware) => single(Item, { middleware }),
            r => r.get('/items/2?status=archived'),
          ],
          [
            'delete',
            (Item, middleware) => destroy(Item, { middleware }),
            r => r.delete('/items/2?status=archived'),
          ],
        ];

        async function run(build, send, mode) {
          const { Item, app } = await buildItemApp();
          await seedItems(Item, [
            { name: 'Active', status: 'active' },
            { name: 'Archived', status: 'archived' },
          ]);
          const defaultStatus = (req, res, next) => {
            req.apialize.applyWhere({ status: 'active' }, mode ? { mode } : undefined);
            next();
          };
          app.use('/items', build(Item, [defaultStatus]));
          return send(request(app));
        }

        test.each(operations)(
          "%s: with 'fallback' the client's value wins",
          async (_name, build, send) => {
            const res = await run(build, send, 'fallback');
            expect(res.status).toBe(200);
          },
        );

        test.each(operations)(
          "%s: with the default ('and') the server's condition applies",
          async (_name, build, send) => {
            const res = await run(build, send, undefined);
            expect(res.status).toBe(404);
          },
        );

        test.each(operations)(
          "%s: with 'and' the server's condition applies",
          async (_name, build, send) => {
            const res = await run(build, send, 'and');
            expect(res.status).toBe(404);
          },
        );
      });

      describe("'and' for tenant and ownership filters", () => {
        async function buildDocumentApp() {
          sequelize = createTestDb();
          const Document = sequelize.define(
            'Document',
            {
              id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
              title: { type: DataTypes.STRING(100), allowNull: false },
              organization_id: { type: DataTypes.INTEGER, allowNull: false },
            },
            { tableName: 'doc_helpers_documents', timestamps: false },
          );
          await sequelize.sync({ force: true });
          await Document.bulkCreate([
            { id: 1, title: 'Ours', organization_id: 10 },
            { id: 42, title: 'Theirs', organization_id: 99 },
          ]);
          const app = express();
          app.use(bodyParser.json());
          // The signed-in user belongs to organization 10.
          app.use((req, res, next) => {
            req.user = { orgIds: [10] };
            next();
          });
          return { Document, app };
        }

        test('documented example: tenant scope middleware on crud', async () => {
          const { Document, app } = await buildDocumentApp();

          // --- documentation example ---
          const tenantScope = (req, res, next) => {
            req.apialize.applyWhere({ organization_id: { [Op.in]: req.user.orgIds } });
            next();
          };

          app.use('/documents', crud(Document, { middleware: [tenantScope] }));
          // --- end example ---

          // DELETE /documents/42?organization_id=99 returns 404 when 42 belongs to another organization
          const res = await request(app).delete('/documents/42?organization_id=99');
          expect(res.status).toBe(404);
          expect(await Document.findByPk(42)).not.toBeNull();

          const listed = await request(app).get('/documents');
          expect(listed.body.data.map(d => d.id)).toEqual([1]);

          const own = await request(app).delete('/documents/1');
          expect(own.status).toBe(200);
        });

        test('documented example: blockFilteringOn turns a client override into a 400', async () => {
          const { Document, app } = await buildDocumentApp();
          const tenantScope = (req, res, next) => {
            req.apialize.applyWhere({ organization_id: { [Op.in]: req.user.orgIds } });
            next();
          };

          // --- documentation example ---
          const apialize = createApialize({ default: { blockFilteringOn: ['organization_id'] } });

          app.use('/documents', apialize.crud(Document, { middleware: [tenantScope] }));
          // GET /documents/42?organization_id=99 returns 400
          // --- end example ---

          expect((await request(app).get('/documents/42?organization_id=99')).status).toBe(400);
          expect((await request(app).get('/documents?organization_id=99')).status).toBe(400);
          expect((await request(app).delete('/documents/1?organization_id=10')).status).toBe(400);
          expect((await request(app).get('/documents/42')).status).toBe(404);
          expect((await request(app).get('/documents/1')).status).toBe(200);
        });

        test('a client query parameter, a later applyWhere in any mode, or removeWhere cannot widen it', async () => {
          const { Document, app } = await buildDocumentApp();
          app.use(
            '/documents',
            single(Document, {
              middleware: [
                (req, res, next) => {
                  req.apialize.applyWhere(
                    { organization_id: { [Op.in]: req.user.orgIds } },
                    { mode: 'and' },
                  );
                  next();
                },
              ],
              pre: async context => {
                context.applyWhere({ organization_id: 99 });
                context.applyWhere({ organization_id: 99 }, { mode: 'fallback' });
                context.applyWhere({ organization_id: 99 }, { mode: 'and' });
                context.removeWhere('organization_id');
              },
            }),
          );

          const res = await request(app).get('/documents/42?organization_id=99');

          expect(res.status).toBe(404);
        });

        test('replaceWhere, which replaces the whole WHERE clause, removes it', async () => {
          const { Document, app } = await buildDocumentApp();
          app.use(
            '/documents',
            list(Document, {
              middleware: [
                (req, res, next) => {
                  req.apialize.applyWhere(
                    { organization_id: { [Op.in]: req.user.orgIds } },
                    { mode: 'and' },
                  );
                  next();
                },
              ],
              pre: async context => {
                context.replaceWhere({});
              },
            }),
          );

          const res = await request(app).get('/documents');

          expect(res.body.data.map(d => d.id).sort((a, b) => a - b)).toEqual([1, 42]);
        });
      });

      test("documented example: 'fallback' for defaults", async () => {
        const { Item, app } = await buildItemApp();
        await seedItems(Item, [
          { name: 'Active', status: 'active' },
          { name: 'Archived', status: 'archived' },
        ]);

        app.use(
          '/items',
          single(Item, {
            // --- documentation example ---
            pre: async context => {
              context.applyWhere({ status: 'active' }, { mode: 'fallback' });
              // GET /items/1                  -> WHERE status = 'active' AND id = 1
              // GET /items/1?status=archived  -> WHERE status = 'archived' AND id = 1 (the client's value wins)
            },
            // --- end example ---
          }),
        );

        // GET /items/1 -> WHERE status = 'active' AND id = 1
        expect((await request(app).get('/items/1')).status).toBe(200);
        // GET /items/1?status=archived -> WHERE status = 'archived' AND id = 1 (no match)
        expect((await request(app).get('/items/1?status=archived')).status).toBe(404);
        // The archived record is hidden by the default ...
        expect((await request(app).get('/items/2')).status).toBe(404);
        // ... and the client's value wins over it.
        expect((await request(app).get('/items/2?status=archived')).status).toBe(200);
      });
    });

    describe('removeWhere', () => {
      test('removes single key from where clause', async () => {
        const { Item, app } = await buildItemApp();
        await seedItems(Item);

        app.use(
          '/items',
          list(Item, {
            pre: async context => {
              context.applyWhere(
                {
                  tenant_id: 1,
                  status: 'active',
                  category: 'electronics',
                },
                { mode: 'fallback' },
              );
              context.removeWhere('category');
            },
          }),
        );

        const res = await request(app).get('/items');
        expect(res.status).toBe(200);
        // Category filter removed, so all active tenant_id=1 items
        expect(res.body.data).toHaveLength(3);
      });

      test('removes multiple keys from where clause', async () => {
        const { Item, app } = await buildItemApp();
        await seedItems(Item);

        app.use(
          '/items',
          list(Item, {
            pre: async context => {
              context.applyWhere(
                {
                  tenant_id: 1,
                  status: 'active',
                  category: 'electronics',
                },
                { mode: 'fallback' },
              );
              context.removeWhere(['tenant_id', 'status']);
            },
          }),
        );

        const res = await request(app).get('/items');
        expect(res.status).toBe(200);
        // Only category filter remains
        expect(res.body.data.every(item => item.category === 'electronics')).toBe(true);
      });

      test('documented example: removing keys one at a time, then all', async () => {
        const { Item, app } = await buildItemApp();
        await seedItems(Item);
        const seen = [];

        app.use(
          '/items',
          list(Item, {
            // --- documentation example ---
            pre: async context => {
              context.applyWhere(
                {
                  tenant_id: 1,
                  status: 'active',
                  category: 'electronics',
                },
                { mode: 'fallback' },
              );

              // Remove single key
              context.removeWhere('category');
              // Result: WHERE tenant_id = 1 AND status = 'active'
              seen.push({ ...context.apialize.options.where });

              // Remove multiple keys
              context.removeWhere(['tenant_id', 'status']);
              // Result: WHERE (empty)
              seen.push({ ...context.apialize.options.where });
            },
            // --- end example ---
          }),
        );

        const res = await request(app).get('/items');
        expect(res.status).toBe(200);
        expect(seen).toEqual([{ tenant_id: 1, status: 'active' }, {}]);
        expect(res.body.data).toHaveLength(5);
      });

      test("does not remove a condition added with the default 'and' mode", async () => {
        const { Item, app } = await buildItemApp();
        await seedItems(Item);

        app.use(
          '/items',
          list(Item, {
            pre: async context => {
              context.applyWhere({ category: 'electronics' });
              context.removeWhere('category');
            },
          }),
        );

        const res = await request(app).get('/items');
        expect(res.body.data.every(item => item.category === 'electronics')).toBe(true);
      });
    });

    describe('replaceWhere', () => {
      test('completely replaces where clause', async () => {
        const { Item, app } = await buildItemApp();
        await seedItems(Item);

        app.use(
          '/items',
          list(Item, {
            pre: async context => {
              context.applyWhere({ tenant_id: 1, status: 'active' });
              context.replaceWhere({ category: 'books' });
            },
          }),
        );

        const res = await request(app).get('/items');
        expect(res.status).toBe(200);
        // Previous conditions removed, only category='books'
        expect(res.body.data).toHaveLength(1);
        expect(res.body.data[0].category).toBe('books');
      });

      test('clears all conditions with empty object', async () => {
        const { Item, app } = await buildItemApp();
        await seedItems(Item);

        app.use(
          '/items',
          list(Item, {
            pre: async context => {
              context.applyWhere({ tenant_id: 1, status: 'active' });
              context.replaceWhere({});
            },
          }),
        );

        const res = await request(app).get('/items');
        expect(res.status).toBe(200);
        // No filters, all items returned
        expect(res.body.data).toHaveLength(5);
      });
    });

    describe('applyInclude', () => {
      test('appends a single include', async () => {
        const { Song, Artist, app } = await buildMusicApp();
        const artist = await Artist.create({ name: 'Beethoven' });
        await Song.create({ title: 'Symphony No. 5', artist_id: artist.id });

        app.use(
          '/songs',
          list(Song, {
            pre: async context => {
              context.applyInclude({ model: Artist, as: 'artist' });
            },
          }),
        );

        const res = await request(app).get('/songs');
        expect(res.status).toBe(200);
        expect(res.body.data).toHaveLength(1);
        expect(res.body.data[0].artist).toBeDefined();
        expect(res.body.data[0].artist.name).toBe('Beethoven');
      });

      test('appends multiple includes across calls (existing preserved)', async () => {
        const { Song, Artist, Album, app } = await buildMusicApp();
        const artist = await Artist.create({ name: 'Beethoven' });
        const album = await Album.create({ title: 'Symphonies' });
        await Song.create({
          title: 'Symphony No. 5',
          artist_id: artist.id,
          album_id: album.id,
        });

        app.use(
          '/songs',
          list(Song, {
            pre: async context => {
              context.applyInclude({ model: Artist, as: 'artist' });
              context.applyInclude({ model: Album, as: 'album' });
            },
          }),
        );

        const res = await request(app).get('/songs');
        expect(res.status).toBe(200);
        expect(res.body.data[0].artist.name).toBe('Beethoven');
        expect(res.body.data[0].album.title).toBe('Symphonies');
      });

      test('applies several includes at once via an array', async () => {
        const { Song, Artist, Album, app } = await buildMusicApp();
        const artist = await Artist.create({ name: 'Beethoven' });
        const album = await Album.create({ title: 'Symphonies' });
        await Song.create({
          title: 'Symphony No. 5',
          artist_id: artist.id,
          album_id: album.id,
        });

        app.use(
          '/songs',
          list(Song, {
            pre: async context => {
              context.applyInclude([
                { model: Artist, as: 'artist' },
                { model: Album, as: 'album' },
              ]);
            },
          }),
        );

        const res = await request(app).get('/songs');
        expect(res.status).toBe(200);
        expect(res.body.data[0].artist.name).toBe('Beethoven');
        expect(res.body.data[0].album.title).toBe('Symphonies');
      });
    });

    describe('applyOptions', () => {
      test('merges where/include and overwrites attributes in one call', async () => {
        const { Item, Category, app } = await buildItemWithCategoryApp();
        const electronics = await Category.create({ name: 'electronics' });
        await Item.bulkCreate([
          { name: 'Phone', tenant_id: 1, category_id: electronics.id },
          { name: 'Apple', tenant_id: 1, category_id: electronics.id },
          { name: 'Tablet', tenant_id: 2, category_id: electronics.id },
        ]);

        app.use(
          '/items',
          list(Item, {
            pre: async context => {
              context.applyOptions({
                where: { tenant_id: 1 }, // merged with existing where
                include: [{ model: Category, as: 'category' }], // merged with existing includes
                attributes: ['id', 'name', 'tenant_id', 'category_id'], // overwrites
              });
            },
          }),
        );

        const res = await request(app).get('/items');
        expect(res.status).toBe(200);
        // tenant_id=1 only
        expect(res.body.data).toHaveLength(2);
        expect(res.body.data.every(i => i.tenant_id === 1)).toBe(true);
        // include applied
        expect(res.body.data.every(i => i.category.name === 'electronics')).toBe(true);
      });

      test('where is merged with conditions applied earlier', async () => {
        const { Item, Category, app } = await buildItemWithCategoryApp();
        const electronics = await Category.create({ name: 'electronics' });
        await Item.bulkCreate([
          { name: 'Phone', tenant_id: 1, category_id: electronics.id },
          { name: 'Tablet', tenant_id: 2, category_id: electronics.id },
        ]);

        app.use(
          '/items',
          list(Item, {
            pre: async context => {
              context.applyWhere({ tenant_id: 1 });
              // applyOptions merges rather than clobbering the existing where
              context.applyOptions({ where: { name: 'Phone' } });
            },
          }),
        );

        const res = await request(app).get('/items');
        expect(res.status).toBe(200);
        expect(res.body.data).toHaveLength(1);
        expect(res.body.data[0].name).toBe('Phone');
        expect(res.body.data[0].tenant_id).toBe(1);
      });

      test('pre-hook ordering overrides the user-supplied orderBy query param', async () => {
        const { Item, app } = await buildItemWithCategoryApp();
        await Item.bulkCreate([{ name: 'Apple' }, { name: 'Banana' }, { name: 'Cherry' }]);

        app.use(
          '/items',
          list(Item, {
            pre: async context => {
              // Pre hook is the most specific layer: this wins over the
              // user's ?api:orderBy=name&api:orderDir=asc.
              context.applyOptions({ order: [['name', 'DESC']] });
            },
          }),
        );

        // User explicitly asks for ascending order...
        const res = await request(app).get('/items?api:orderBy=name&api:orderDir=asc');
        expect(res.status).toBe(200);
        // ...but the pre hook's DESC override takes precedence.
        expect(res.body.data.map(i => i.name)).toEqual(['Cherry', 'Banana', 'Apple']);
      });

      test('pre-hook paging overrides the user-supplied page size', async () => {
        const { Item, app } = await buildItemWithCategoryApp();
        await Item.bulkCreate([
          { name: 'A' },
          { name: 'B' },
          { name: 'C' },
          { name: 'D' },
          { name: 'E' },
        ]);

        app.use(
          '/items',
          list(Item, {
            pre: async context => {
              // Pre hook caps the page size regardless of what the client requests.
              context.applyOptions({ limit: 2, offset: 0 });
            },
          }),
        );

        // User asks for 4 per page...
        const res = await request(app).get('/items?api:pageSize=4');
        expect(res.status).toBe(200);
        // ...but the pre hook's limit of 2 wins.
        expect(res.body.data).toHaveLength(2);
      });
    });
  });

  describe('Scope Helpers', () => {
    describe('applyScope', () => {
      test('applies simple scope without arguments', async () => {
        const { Item, app } = await buildItemApp();
        await seedItems(Item);

        app.use(
          '/items',
          list(Item, {
            pre: async context => {
              context.applyScope('activeOnly');
            },
          }),
        );

        const res = await request(app).get('/items');
        expect(res.status).toBe(200);
        expect(res.body.data.every(item => item.status === 'active')).toBe(true);
      });

      test('applies parameterized scope', async () => {
        const { Item, app } = await buildItemApp();
        await seedItems(Item);

        // Simulate user middleware
        app.use((req, res, next) => {
          req.user = { tenantId: 1 };
          next();
        });

        app.use(
          '/items',
          list(Item, {
            pre: async context => {
              context.applyScope('byTenant', context.req.user.tenantId);
            },
          }),
        );

        const res = await request(app).get('/items');
        expect(res.status).toBe(200);
        expect(res.body.data.every(item => item.tenant_id === 1)).toBe(true);
      });

      test('applies multiple scopes', async () => {
        const { Item, app } = await buildItemApp();
        await seedItems(Item);

        app.use((req, res, next) => {
          req.user = { tenantId: 1 };
          next();
        });

        app.use(
          '/items',
          list(Item, {
            pre: async context => {
              context.applyScope('activeOnly');
              context.applyScope('byTenant', context.req.user.tenantId);
            },
          }),
        );

        const res = await request(app).get('/items');
        expect(res.status).toBe(200);
        expect(res.body.data.every(item => item.status === 'active' && item.tenant_id === 1)).toBe(
          true,
        );
      });
    });

    describe('applyScopes', () => {
      test('applies multiple scopes with mixed syntax', async () => {
        const { Item, app } = await buildItemApp();
        await seedItems(Item);

        app.use((req, res, next) => {
          req.user = { tenantId: 1 };
          next();
        });

        app.use(
          '/items',
          list(Item, {
            pre: async context => {
              context.applyScopes([
                // String scope
                'activeOnly',

                // Parameterized scope with object syntax
                { name: 'byTenant', args: [context.req.user.tenantId] },

                // Another string scope
                'expensive',
              ]);
            },
          }),
        );

        const res = await request(app).get('/items');
        expect(res.status).toBe(200);
        // Only Laptop matches: active, tenant_id=1, price >= 1000
        expect(res.body.data).toHaveLength(1);
        expect(res.body.data[0].name).toBe('Laptop');
        expect(
          res.body.data.every(
            item =>
              item.status === 'active' && item.tenant_id === 1 && parseFloat(item.price) >= 1000,
          ),
        ).toBe(true);
      });
    });
  });

  describe('Body Helpers', () => {
    describe('setValue', () => {
      test('auto-populate fields', async () => {
        const { Item, app } = await buildItemApp();

        app.use((req, res, next) => {
          req.user = { id: 42, tenantId: 1 };
          next();
        });

        app.use(
          '/items',
          create(Item, {
            pre: async context => {
              context.setValue('created_by', context.req.user.id);
              context.setValue('status', 'pending');
              context.setValue('tenant_id', context.req.user.tenantId);
            },
          }),
        );

        const res = await request(app).post('/items').send({ name: 'New Item', price: 100 });

        expect(res.status).toBe(201);
        const item = await Item.findByPk(res.body.id);
        expect(item.created_by).toBe(42);
        expect(item.status).toBe('pending');
        expect(item.tenant_id).toBe(1);
      });

      test('overriding user input', async () => {
        const { Item, app } = await buildItemApp();

        app.use(
          '/items',
          create(Item, {
            pre: async context => {
              context.setValue('status', 'pending');
              context.setValue('approved', false);
            },
          }),
        );

        const res = await request(app).post('/items').send({
          name: 'New Item',
          status: 'approved', // User tries to set approved
          approved: true, // User tries to set approved
        });

        expect(res.status).toBe(201);
        const item = await Item.findByPk(res.body.id);
        expect(item.status).toBe('pending'); // Forced to pending
        expect(item.approved).toBe(false); // Forced to false
      });
    });

    describe('setMultipleValues', () => {
      test('with object syntax', async () => {
        const { Item, app } = await buildItemApp();

        app.use((req, res, next) => {
          req.user = { id: 42, tenantId: 1 };
          next();
        });

        app.use(
          '/items',
          create(Item, {
            pre: async context => {
              context.setMultipleValues({
                tenant_id: context.req.user.tenantId,
                created_by: context.req.user.id,
                status: 'active',
                priority: 1,
              });
            },
          }),
        );

        const res = await request(app).post('/items').send({ name: 'New Item', price: 100 });

        expect(res.status).toBe(201);
        const item = await Item.findByPk(res.body.id);
        expect(item.tenant_id).toBe(1);
        expect(item.created_by).toBe(42);
        expect(item.status).toBe('active');
        expect(item.priority).toBe(1);
      });

      test('with array syntax', async () => {
        const { Item, app } = await buildItemApp();

        app.use((req, res, next) => {
          req.user = { id: 42, tenantId: 1 };
          next();
        });

        app.use(
          '/items',
          create(Item, {
            pre: async context => {
              const defaults = [
                ['tenant_id', context.req.user.tenantId],
                ['created_by', context.req.user.id],
                ['status', 'active'],
              ];
              context.setMultipleValues(defaults);
            },
          }),
        );

        const res = await request(app).post('/items').send({ name: 'New Item', price: 100 });

        expect(res.status).toBe(201);
        const item = await Item.findByPk(res.body.id);
        expect(item.tenant_id).toBe(1);
        expect(item.created_by).toBe(42);
        expect(item.status).toBe('active');
      });
    });

    describe('removeValue', () => {
      test('remove single sensitive field', async () => {
        const { Item, app } = await buildItemApp();

        app.use(
          '/items',
          create(Item, {
            pre: async context => {
              context.removeValue('tenant_id');
            },
          }),
        );

        const res = await request(app).post('/items').send({
          name: 'New Item',
          tenant_id: 999, // User tries to set tenant_id
        });

        expect(res.status).toBe(201);
        const item = await Item.findByPk(res.body.id);
        expect(item.tenant_id).toBeNull();
      });

      test('remove multiple fields', async () => {
        const { Item, app } = await buildItemApp();

        app.use(
          '/items',
          create(Item, {
            pre: async context => {
              context.removeValue(['tenant_id', 'created_by', 'approved']);
            },
          }),
        );

        const res = await request(app).post('/items').send({
          name: 'New Item',
          tenant_id: 999,
          created_by: 999,
          approved: true,
        });

        expect(res.status).toBe(201);
        const item = await Item.findByPk(res.body.id);
        expect(item.tenant_id).toBeNull();
        expect(item.created_by).toBeNull();
        expect(item.approved).toBe(false); // default
      });

      test('use case - sanitizing user input', async () => {
        const { User, app } = await buildUserWithRelationsApp();

        app.use(
          '/users',
          create(User, {
            pre: async context => {
              context.removeValue(['role', 'permissions', 'is_admin']);
            },
          }),
        );

        const res = await request(app).post('/users').send({
          name: 'New User',
          role: 'admin', // Should be removed
          permissions: 'all', // Should be removed
          is_admin: true, // Should be removed
        });

        expect(res.status).toBe(201);
        const user = await User.findByPk(res.body.id);
        expect(user.role).toBe('user'); // default
        expect(user.permissions).toBeNull();
        expect(user.is_admin).toBe(false); // default
      });
    });

    describe('replaceBody', () => {
      test('construct body from scratch', async () => {
        const { Item, app } = await buildItemApp();

        app.use((req, res, next) => {
          req.user = { id: 42, tenantId: 1 };
          next();
        });

        app.use(
          '/items',
          create(Item, {
            pre: async context => {
              context.replaceBody({
                name: context.req.body.name, // Only keep name from user
                tenant_id: context.req.user.tenantId,
                created_by: context.req.user.id,
                status: 'pending',
              });
            },
          }),
        );

        const res = await request(app).post('/items').send({
          name: 'New Item',
          price: 999999, // Should be ignored
          status: 'approved', // Should be ignored
        });

        expect(res.status).toBe(201);
        const item = await Item.findByPk(res.body.id);
        expect(item.name).toBe('New Item');
        expect(item.price).toBeNull(); // Not in replaced body
        expect(item.status).toBe('pending');
        expect(item.tenant_id).toBe(1);
      });

      test('use case - whitelist approach', async () => {
        const { Item, app } = await buildItemApp();

        app.use((req, res, next) => {
          req.user = { tenantId: 1 };
          next();
        });

        app.use(
          '/items',
          create(Item, {
            pre: async context => {
              const userInput = context.req.body;
              // Only allow specific fields
              context.replaceBody({
                name: userInput.name,
                category: userInput.category,
                price: userInput.price,
              });
              // Then add system fields
              context.setValue('tenant_id', context.req.user.tenantId);
            },
          }),
        );

        const res = await request(app).post('/items').send({
          name: 'New Item',
          category: 'electronics',
          price: 100,
          status: 'approved', // Not whitelisted
          approved: true, // Not whitelisted
        });

        expect(res.status).toBe(201);
        const item = await Item.findByPk(res.body.id);
        expect(item.name).toBe('New Item');
        expect(item.category).toBe('electronics');
        expect(item.price).toBe(100);
        expect(item.tenant_id).toBe(1);
        expect(item.status).toBe('active'); // default
        expect(item.approved).toBe(false); // default
      });
    });
  });

  describe('Operation Control', () => {
    describe('cancelOperation', () => {
      test('validates input and returns error', async () => {
        const { Item, app } = await buildItemApp();

        app.use(
          '/items',
          create(Item, {
            pre: async context => {
              if (context.req.body.price < 0) {
                context.cancelOperation(400, {
                  success: false,
                  error: 'Price cannot be negative',
                });
                return;
              }
            },
          }),
        );

        const res = await request(app).post('/items').send({ name: 'Bad Item', price: -10 });

        expect(res.status).toBe(400);
        expect(res.body.success).toBe(false);
        expect(res.body.error).toBe('Price cannot be negative');

        // Verify item was not created
        const count = await Item.count();
        expect(count).toBe(0);
      });

      test('checks business rules', async () => {
        const { Item, app } = await buildItemApp();
        // Create 3 items in 'electronics' category
        await Item.bulkCreate([
          { name: 'Item 1', category: 'electronics' },
          { name: 'Item 2', category: 'electronics' },
          { name: 'Item 3', category: 'electronics' },
        ]);

        app.use(
          '/items',
          create(Item, {
            pre: async context => {
              const count = await Item.count({
                where: { category: context.req.body.category },
              });
              if (count >= 3) {
                context.cancelOperation(422, {
                  success: false,
                  error: 'Category limit reached',
                });
                return;
              }
            },
          }),
        );

        const res = await request(app)
          .post('/items')
          .send({ name: 'New Electronics', category: 'electronics' });

        expect(res.status).toBe(422);
        expect(res.body.error).toBe('Category limit reached');
      });

      test('transaction rollback in post hook', async () => {
        const { Item, app } = await buildItemApp();

        app.use(
          '/items',
          create(Item, {
            post: async context => {
              // Simulate payment failure after item creation
              context.cancelOperation(402, {
                success: false,
                error: 'Payment failed',
              });
              return;
            },
          }),
        );

        const res = await request(app).post('/items').send({ name: 'Order Item', price: 100 });

        expect(res.status).toBe(402);
        expect(res.body.error).toBe('Payment failed');

        // Item should be rolled back
        const count = await Item.count();
        expect(count).toBe(0);
      });

      test('default status code is 400', async () => {
        const { Item, app } = await buildItemApp();

        app.use(
          '/items',
          create(Item, {
            pre: async context => {
              context.cancelOperation(undefined, {
                success: false,
                error: 'Validation error',
              });
              return;
            },
          }),
        );

        const res = await request(app).post('/items').send({ name: 'Item' });

        expect(res.status).toBe(400);
      });
    });
  });

  describe('Additional Properties', () => {
    describe('models', () => {
      test('access other models via context.models', async () => {
        const { User, UserProfile, AuditLog, app } = await buildUserWithRelationsApp();

        app.use(
          '/users',
          create(User, {
            post: async context => {
              await context.models.UserProfile.create(
                {
                  user_id: context.created.id,
                  theme: 'default',
                },
                { transaction: context.transaction },
              );

              await context.models.AuditLog.create(
                {
                  action: 'user_created',
                  record_id: context.created.id,
                },
                { transaction: context.transaction },
              );
            },
          }),
        );

        const res = await request(app).post('/users').send({ name: 'New User' });

        expect(res.status).toBe(201);

        const profile = await UserProfile.findOne({
          where: { user_id: res.body.id },
        });
        expect(profile).not.toBeNull();
        expect(profile.theme).toBe('default');

        const log = await AuditLog.findOne({
          where: { record_id: res.body.id },
        });
        expect(log).not.toBeNull();
        expect(log.action).toBe('user_created');
      });
    });
  });

  describe('Helper Availability by Operation', () => {
    test('body helpers work in update operation', async () => {
      const { Item, app } = await buildItemApp();
      const item = await Item.create({ name: 'Original', status: 'active' });

      app.use((req, res, next) => {
        req.user = { id: 99 };
        next();
      });

      app.use(
        '/items',
        update(Item, {
          pre: async context => {
            context.setValue('updated_by', context.req.user.id);
          },
        }),
      );

      const res = await request(app).put(`/items/${item.id}`).send({ name: 'Updated' });

      expect(res.status).toBe(200);
      await item.reload();
      expect(item.updated_by).toBe(99);
    });

    test('body helpers work in patch operation', async () => {
      const { Item, app } = await buildItemApp();
      const item = await Item.create({ name: 'Original', status: 'active' });

      app.use((req, res, next) => {
        req.user = { id: 88 };
        next();
      });

      app.use(
        '/items',
        patch(Item, {
          pre: async context => {
            context.setValue('updated_by', context.req.user.id);
          },
        }),
      );

      const res = await request(app).patch(`/items/${item.id}`).send({ name: 'Patched' });

      expect(res.status).toBe(200);
      await item.reload();
      expect(item.updated_by).toBe(88);
    });

    test('query helpers work in single operation', async () => {
      const { Item, app } = await buildItemApp();
      await Item.create({ name: 'Item 1', tenant_id: 1 });
      await Item.create({ name: 'Item 2', tenant_id: 2 });

      app.use((req, res, next) => {
        req.user = { tenantId: 2 };
        next();
      });

      app.use(
        '/items',
        single(Item, {
          pre: async context => {
            context.applyWhere({ tenant_id: context.req.user.tenantId });
          },
        }),
      );

      // Try to access item 1 (tenant_id=1), should get 404
      const res1 = await request(app).get('/items/1');
      expect(res1.status).toBe(404);

      // Access item 2 (tenant_id=2), should work
      const res2 = await request(app).get('/items/2');
      expect(res2.status).toBe(200);
      expect(res2.body.record.name).toBe('Item 2');
    });

    test('query helpers work in destroy operation', async () => {
      const { Item, app } = await buildItemApp();
      const item1 = await Item.create({ name: 'Item 1', tenant_id: 1 });
      const item2 = await Item.create({ name: 'Item 2', tenant_id: 2 });

      app.use((req, res, next) => {
        req.user = { tenantId: 1 };
        next();
      });

      app.use(
        '/items',
        destroy(Item, {
          pre: async context => {
            context.applyWhere({ tenant_id: context.req.user.tenantId });
          },
        }),
      );

      // Try to delete item 2 (tenant_id=2), should get 404
      const res1 = await request(app).delete(`/items/${item2.id}`);
      expect(res1.status).toBe(404);

      // Delete item 1 (tenant_id=1), should work
      const res2 = await request(app).delete(`/items/${item1.id}`);
      expect(res2.status).toBe(200);
    });

    test('cancelOperation works in search operation', async () => {
      const { Item, app } = await buildItemApp();
      await seedItems(Item);

      app.use(
        '/items',
        search(Item, {
          pre: async context => {
            context.cancelOperation(403, {
              success: false,
              error: 'Search disabled',
            });
            return;
          },
        }),
      );

      const res = await request(app).post('/items/search').send({});

      expect(res.status).toBe(403);
      expect(res.body.error).toBe('Search disabled');
    });
  });

  describe('Common Patterns', () => {
    describe('Multi-Tenant Filtering', () => {
      test('enforces tenant isolation', async () => {
        const { Item, app } = await buildItemApp();
        await seedItems(Item);

        app.use((req, res, next) => {
          req.user = { tenantId: 1 };
          next();
        });

        app.use(
          '/items',
          list(Item, {
            pre: async context => {
              context.applyWhere({ tenant_id: context.req.user.tenantId });
            },
          }),
        );

        const res = await request(app).get('/items');
        expect(res.status).toBe(200);
        expect(res.body.data.every(item => item.tenant_id === 1)).toBe(true);
      });
    });

    describe('Audit Trail', () => {
      test('creates audit fields on create', async () => {
        const { Item, app } = await buildItemApp();

        app.use((req, res, next) => {
          req.user = { id: 42 };
          next();
        });

        app.use(
          '/items',
          create(Item, {
            pre: async context => {
              context.setMultipleValues({
                created_by: context.req.user.id,
              });
            },
          }),
        );

        const res = await request(app).post('/items').send({ name: 'Audited Item' });

        expect(res.status).toBe(201);
        const item = await Item.findByPk(res.body.id);
        expect(item.created_by).toBe(42);
      });

      test('updates audit fields on patch', async () => {
        const { Item, app } = await buildItemApp();
        const item = await Item.create({ name: 'Original', created_by: 1 });

        app.use((req, res, next) => {
          req.user = { id: 99 };
          next();
        });

        app.use(
          '/items',
          patch(Item, {
            pre: async context => {
              context.setMultipleValues({
                updated_by: context.req.user.id,
              });
            },
          }),
        );

        const res = await request(app).patch(`/items/${item.id}`).send({ name: 'Updated' });

        expect(res.status).toBe(200);
        await item.reload();
        expect(item.updated_by).toBe(99);
      });
    });

    describe('Soft Delete Filtering', () => {
      test('defaults to showing only non-deleted items', async () => {
        const { Item, app } = await buildItemApp();
        await Item.create({ name: 'Active Item', deleted_at: null });
        await Item.create({ name: 'Deleted Item', deleted_at: new Date() });

        app.use(
          '/items',
          list(Item, {
            pre: async context => {
              context.applyWhere({ deleted_at: null }, { mode: 'fallback' });
            },
          }),
        );

        const res = await request(app).get('/items');
        expect(res.status).toBe(200);
        expect(res.body.data).toHaveLength(1);
        expect(res.body.data[0].name).toBe('Active Item');
      });
    });

    describe('Input Sanitization', () => {
      test('removes fields and forces values', async () => {
        const { Item, app } = await buildItemApp();

        app.use(
          '/items',
          create(Item, {
            pre: async context => {
              context.removeValue(['tenant_id', 'created_by']);
              context.setValue('status', 'pending');
            },
          }),
        );

        const res = await request(app).post('/items').send({
          name: 'Sanitized Item',
          tenant_id: 999, // Should be removed
          created_by: 999, // Should be removed
          status: 'approved', // Should be overwritten
        });

        expect(res.status).toBe(201);
        const item = await Item.findByPk(res.body.id);
        expect(item.tenant_id).toBeNull();
        expect(item.created_by).toBeNull();
        expect(item.status).toBe('pending');
      });
    });

    describe('Conditional Logic Based on User Role', () => {
      test('admins see everything', async () => {
        const { Item, app } = await buildItemApp();
        await Item.create({ name: 'Item 1', owner_id: 1 });
        await Item.create({ name: 'Item 2', owner_id: 2 });
        await Item.create({ name: 'Item 3', owner_id: 3 });

        app.use((req, res, next) => {
          req.user = { id: 1, role: 'admin' };
          next();
        });

        app.use(
          '/items',
          list(Item, {
            pre: async context => {
              if (context.req.user.role === 'admin') {
                return; // Admins see everything
              }
              context.applyWhere({ owner_id: context.req.user.id });
            },
          }),
        );

        const res = await request(app).get('/items');
        expect(res.status).toBe(200);
        expect(res.body.data).toHaveLength(3);
      });

      test('regular users only see their own items', async () => {
        const { Item, app } = await buildItemApp();
        await Item.create({ name: 'Item 1', owner_id: 1 });
        await Item.create({ name: 'Item 2', owner_id: 2 });
        await Item.create({ name: 'Item 3', owner_id: 1 });

        app.use((req, res, next) => {
          req.user = { id: 1, role: 'user' };
          next();
        });

        app.use(
          '/items',
          list(Item, {
            pre: async context => {
              if (context.req.user.role === 'admin') {
                return;
              }
              context.applyWhere({ owner_id: context.req.user.id });
            },
          }),
        );

        const res = await request(app).get('/items');
        expect(res.status).toBe(200);
        expect(res.body.data).toHaveLength(2);
        expect(res.body.data.every(item => item.owner_id === 1)).toBe(true);
      });
    });
  });
});
