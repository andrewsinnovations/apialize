/**
 * Documentation Examples Test
 *
 * This test file validates that the code examples in documentation/destroy.md
 * work as expected and produce the documented outputs.
 */

const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { create, destroy, single, list } = require('../../src');

// Helper to build app with given destroy options and modelOptions
async function buildAppAndModel({
  destroyOptions = {},
  modelOptions = {},
  defineModel = null,
} = {}) {
  const sequelize = createTestDb();

  const Item =
    defineModel?.(sequelize, DataTypes) ||
    sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        external_id: {
          type: DataTypes.STRING(64),
          allowNull: true,
          unique: true,
        },
        name: { type: DataTypes.STRING(100), allowNull: false },
        category: { type: DataTypes.STRING(50), allowNull: true },
        user_id: { type: DataTypes.INTEGER, allowNull: true },
        parent_id: { type: DataTypes.INTEGER, allowNull: true },
        archived: {
          type: DataTypes.BOOLEAN,
          allowNull: true,
          defaultValue: false,
        },
      },
      { tableName: 'doc_destroy_items', timestamps: false },
    );

  await sequelize.sync({ force: true });

  const app = express();
  app.use(bodyParser.json());
  app.use('/items', create(Item));
  app.use('/items', single(Item));
  app.use('/items', list(Item));
  app.use('/items', destroy(Item, destroyOptions, modelOptions));

  return { sequelize, Item, app };
}

// Helper to create a test item
async function createItem(app, data) {
  const res = await request(app).post('/items').send(data);
  return res.body.id;
}

describe('Documentation Examples: destroy.md', () => {
  let sequelize;

  afterEach(async () => {
    if (sequelize) {
      await sequelize.close();
      sequelize = null;
    }
  });

  describe('Basic Usage', () => {
    // Documentation: "This creates a DELETE /items/:id endpoint"
    test('destroy(Item) creates a DELETE /items/:id endpoint', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const id = await createItem(app, { name: 'Test Item', category: 'test' });

      const res = await request(app).delete(`/items/${id}`);
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    });
  });

  describe('Default Usage (No Configuration)', () => {
    // Documentation example response structure
    test('returns success and id for deleted record', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const id = await createItem(app, { name: 'Test Item', category: 'test' });

      const res = await request(app).delete(`/items/${id}`);
      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('success', true);
      expect(res.body).toHaveProperty('id', String(id));
    });

    // Documentation: Default idMapping is 'id'
    test('defaults to id field for lookup', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const id = await createItem(app, { name: 'Product', category: 'test' });

      const res = await request(app).delete(`/items/${id}`);
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.id).toBe(String(id));
    });

    // Verify record is actually deleted
    test('record is actually removed from database', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      const id = await createItem(app, { name: 'To Delete', category: 'test' });

      // Verify it exists
      const beforeCount = await Item.count();
      expect(beforeCount).toBe(1);

      // Delete it
      await request(app).delete(`/items/${id}`);

      // Verify it's gone
      const afterCount = await Item.count();
      expect(afterCount).toBe(0);
    });
  });

  describe('Configuration Options: ID Mapping', () => {
    // Documentation: idMapping: 'external_id' deletes by external id
    test('idMapping allows deletion by custom field', async () => {
      const ctx = await buildAppAndModel({
        destroyOptions: { idMapping: 'external_id' },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      await createItem(app, {
        external_id: 'uuid-abc-123',
        name: 'Product',
        category: 'test',
      });

      const res = await request(app).delete('/items/uuid-abc-123');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        id: 'uuid-abc-123',
      });
    });

    // Verify record is gone after deletion by custom id
    test('record is removed when deleted by custom idMapping', async () => {
      const ctx = await buildAppAndModel({
        destroyOptions: { idMapping: 'external_id' },
      });
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      await createItem(app, {
        external_id: 'to-delete-uuid',
        name: 'Product',
        category: 'test',
      });

      await request(app).delete('/items/to-delete-uuid');

      const remaining = await Item.findAll();
      expect(remaining).toHaveLength(0);
    });
  });

  describe('Configuration Options: Middleware', () => {
    // Documentation: Middleware can scope deletions
    test('middleware can scope deletions to specific records', async () => {
      const scopeToUser = (req, res, next) => {
        req.apialize.applyWhere({ user_id: 42 });
        next();
      };

      const ctx = await buildAppAndModel({
        destroyOptions: { middleware: [scopeToUser] },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      // Create items for different users
      const userItem = await createItem(app, {
        name: 'User Item',
        category: 'test',
        user_id: 42,
      });
      const otherItem = await createItem(app, {
        name: 'Other Item',
        category: 'test',
        user_id: 99,
      });

      // Can delete own item
      const ownRes = await request(app).delete(`/items/${userItem}`);
      expect(ownRes.status).toBe(200);

      // Cannot delete other user's item (returns 404)
      const otherRes = await request(app).delete(`/items/${otherItem}`);
      expect(otherRes.status).toBe(404);
    });

    // Documentation: Parent scoping via middleware
    test('middleware can enforce parent scoping', async () => {
      const scopeToParent = (req, res, next) => {
        req.apialize.applyWhere({ parent_id: 50 });
        next();
      };

      const ctx = await buildAppAndModel({
        destroyOptions: { middleware: [scopeToParent] },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const matchingItem = await createItem(app, {
        name: 'Matching',
        category: 'test',
        parent_id: 50,
      });
      const nonMatchingItem = await createItem(app, {
        name: 'Non-matching',
        category: 'test',
        parent_id: 999,
      });

      // Can delete item with matching parent_id
      const matchRes = await request(app).delete(`/items/${matchingItem}`);
      expect(matchRes.status).toBe(200);

      // Cannot delete item with different parent_id
      const nonMatchRes = await request(app).delete(`/items/${nonMatchingItem}`);
      expect(nonMatchRes.status).toBe(404);
    });
  });

  describe('Configuration Options: Hooks', () => {
    // Documentation: pre hook runs before deletion with transaction
    test('pre hook runs before record deletion with transaction', async () => {
      let preHookCalled = false;
      let contextId = null;
      let transactionAvailable = false;

      const ctx = await buildAppAndModel({
        destroyOptions: {
          pre: async context => {
            preHookCalled = true;
            contextId = context.id;
            transactionAvailable = !!context.transaction;
            return { deletedId: context.id };
          },
        },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const id = await createItem(app, { name: 'Product', category: 'test' });

      const res = await request(app).delete(`/items/${id}`);
      expect(res.status).toBe(200);
      expect(preHookCalled).toBe(true);
      expect(contextId).toBe(String(id));
      expect(transactionAvailable).toBe(true);
    });

    // Documentation: post hook runs after deletion
    test('post hook runs after record deletion and can modify payload', async () => {
      const ctx = await buildAppAndModel({
        destroyOptions: {
          post: async context => {
            context.payload.deletedAt = '2025-01-01T00:00:00.000Z';
            context.payload.recordId = context.id;
          },
        },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const id = await createItem(app, { name: 'Product', category: 'test' });

      const res = await request(app).delete(`/items/${id}`);
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.deletedAt).toBe('2025-01-01T00:00:00.000Z');
      expect(res.body.recordId).toBe(String(id));
    });

    // Documentation: post hook can access lastPreResult
    test('post hook can access lastPreResult from pre hook', async () => {
      const ctx = await buildAppAndModel({
        destroyOptions: {
          pre: async context => {
            return { deletedId: context.id, timestamp: Date.now() };
          },
          post: async context => {
            context.payload.preData = context.lastPreResult;
          },
        },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const id = await createItem(app, { name: 'Product', category: 'test' });

      const res = await request(app).delete(`/items/${id}`);
      expect(res.status).toBe(200);
      expect(res.body.preData).toBeDefined();
      expect(res.body.preData.deletedId).toBe(String(id));
      expect(typeof res.body.preData.timestamp).toBe('number');
    });

    // Documentation: Multiple hooks execute in order
    test('multiple pre/post hooks execute in order', async () => {
      const executionOrder = [];

      const ctx = await buildAppAndModel({
        destroyOptions: {
          pre: [
            async _ctx => {
              executionOrder.push('pre1');
              return { step: 1 };
            },
            async _ctx => {
              executionOrder.push('pre2');
              return { step: 2 };
            },
          ],
          post: [
            async ctx => {
              executionOrder.push('post1');
              ctx.payload.auditLogged = true;
            },
            async ctx => {
              executionOrder.push('post2');
              ctx.payload.notificationSent = true;
            },
          ],
        },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const id = await createItem(app, { name: 'Product', category: 'test' });

      const res = await request(app).delete(`/items/${id}`);
      expect(res.status).toBe(200);
      expect(executionOrder).toEqual(['pre1', 'pre2', 'post1', 'post2']);
      expect(res.body.auditLogged).toBe(true);
      expect(res.body.notificationSent).toBe(true);
    });

    // Documentation: Pre hook has access to context.where
    test('pre hook has access to context.id and context.where', async () => {
      let capturedId = null;
      let capturedWhere = null;

      const ctx = await buildAppAndModel({
        destroyOptions: {
          pre: async context => {
            capturedId = context.id;
            capturedWhere = context.where;
          },
        },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const id = await createItem(app, { name: 'Product', category: 'test' });

      await request(app).delete(`/items/${id}`);

      expect(capturedId).toBe(String(id));
      expect(capturedWhere).toBeDefined();
      expect(capturedWhere.id).toBe(String(id));
    });

    // Documentation: the `pre` example under Hooks, as written
    test('documented pre example logs the id, where and transaction and passes data on', async () => {
      const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
      let lastPreResult;
      try {
        const ctx = await buildAppAndModel({
          destroyOptions: {
            pre: async context => {
              console.log('About to delete record:', context.id);
              console.log('Where clause:', context.where);
              console.log('Transaction:', context.transaction);
              return { deletedId: context.id };
            },
            post: async context => {
              lastPreResult = context.lastPreResult;
            },
          },
        });
        sequelize = ctx.sequelize;
        const { app } = ctx;

        const id = await createItem(app, { name: 'Product', category: 'test' });
        const res = await request(app).delete(`/items/${id}`);

        expect(res.status).toBe(200);
        expect(logSpy).toHaveBeenCalledWith('About to delete record:', String(id));
        expect(logSpy).toHaveBeenCalledWith(
          'Where clause:',
          expect.objectContaining({ id: String(id) }),
        );
        expect(logSpy).toHaveBeenCalledWith('Transaction:', expect.anything());
        expect(lastPreResult).toEqual({ deletedId: String(id) });
      } finally {
        logSpy.mockRestore();
      }
    });

    // Documentation: "context.where is read-only (any change to it throws)"
    test('changing context.where in a pre hook throws and deletes nothing', async () => {
      let caught;
      const ctx = await buildAppAndModel({
        destroyOptions: {
          pre: async context => {
            try {
              context.where.category = 'other';
            } catch (err) {
              caught = err;
              throw err;
            }
          },
        },
      });
      sequelize = ctx.sequelize;
      const { app, Item } = ctx;

      const id = await createItem(app, { name: 'Product', category: 'test' });
      const res = await request(app).delete(`/items/${id}`);

      expect(res.status).toBe(500);
      expect(caught.message).toMatch(/context\.where is read-only/);
      expect(await Item.findByPk(id)).not.toBeNull();
    });

    // Documentation: "use context.applyWhere() to narrow the delete"
    test('context.applyWhere() in a pre hook narrows the delete', async () => {
      const ctx = await buildAppAndModel({
        destroyOptions: {
          pre: async context => {
            context.applyWhere({ category: 'keep-me-only' });
          },
        },
      });
      sequelize = ctx.sequelize;
      const { app, Item } = ctx;

      const id = await createItem(app, { name: 'Product', category: 'test' });
      const res = await request(app).delete(`/items/${id}`);

      expect(res.status).toBe(404);
      expect(await Item.findByPk(id)).not.toBeNull();
    });
  });

  describe('Request Format', () => {
    // Documentation: Delete by ID
    test('DELETE /items/:id deletes record by ID', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const id = await createItem(app, { name: 'Product', category: 'test' });

      const res = await request(app).delete(`/items/${id}`);
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    });

    // Documentation: Delete with Query Parameter Conditions
    test('documented example: DELETE /items/1?status=draft deletes only a draft', async () => {
      const ctx = await buildAppAndModel({
        defineModel: (db, types) =>
          db.define(
            'Item',
            {
              id: { type: types.INTEGER, primaryKey: true, autoIncrement: true },
              name: { type: types.STRING(100), allowNull: false },
              status: { type: types.STRING(20), allowNull: false },
            },
            { tableName: 'doc_destroy_status_items', timestamps: false },
          ),
      });
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;
      await Item.bulkCreate([
        { id: 1, name: 'Published', status: 'published' },
        { id: 2, name: 'Draft', status: 'draft' },
      ]);

      const notDraft = await request(app).delete('/items/1?status=draft');
      expect(notDraft.status).toBe(404);
      expect(await Item.findByPk(1)).not.toBeNull();

      const draft = await request(app).delete('/items/2?status=draft');
      expect(draft.status).toBe(200);
      expect(await Item.findByPk(2)).toBeNull();
    });

    test('allowFilteringOn / blockFilteringOn: an unknown or disallowed column is a 400', async () => {
      const ctx = await buildAppAndModel({ destroyOptions: { allowFilteringOn: ['category'] } });
      sequelize = ctx.sequelize;
      const { app } = ctx;
      const id = await createItem(app, { name: 'Product', category: 'test', user_id: 42 });

      expect((await request(app).delete(`/items/${id}?user_id=42`)).status).toBe(400);
      expect((await request(app).delete(`/items/${id}?no_such_column=1`)).status).toBe(400);
      expect((await request(app).delete(`/items/${id}?category=test`)).status).toBe(200);
    });

    test('query parameters add additional where conditions', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const id = await createItem(app, {
        name: 'Product',
        category: 'test',
        user_id: 42,
      });

      // Wrong user_id returns 404
      const wrongUser = await request(app).delete(`/items/${id}?user_id=999`);
      expect(wrongUser.status).toBe(404);

      // Correct user_id succeeds
      const correctUser = await request(app).delete(`/items/${id}?user_id=42`);
      expect(correctUser.status).toBe(200);
    });
  });

  describe('Response Format', () => {
    // Documentation: Successful deletion response
    test('successful deletion returns { success: true, id: "..." }', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const id = await createItem(app, { name: 'Product', category: 'test' });

      const res = await request(app).delete(`/items/${id}`);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        success: true,
        id: String(id),
      });
    });

    // Documentation: Custom idMapping response
    test('custom idMapping response uses mapped field value', async () => {
      const ctx = await buildAppAndModel({
        destroyOptions: { idMapping: 'external_id' },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      await createItem(app, {
        external_id: 'uuid-xyz-789',
        name: 'Product',
        category: 'test',
      });

      const res = await request(app).delete('/items/uuid-xyz-789');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        id: 'uuid-xyz-789',
      });
    });

    // Documentation: With post hook modifications
    test('post hook can add properties to response', async () => {
      const ctx = await buildAppAndModel({
        destroyOptions: {
          post: async context => {
            context.payload.deletedAt = '2025-01-01T00:00:00.000Z';
          },
        },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const id = await createItem(app, { name: 'Product', category: 'test' });

      const res = await request(app).delete(`/items/${id}`);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        success: true,
        id: String(id),
        deletedAt: '2025-01-01T00:00:00.000Z',
      });
    });
  });

  describe('Error Handling', () => {
    // Documentation: Record not found returns 404
    test('record not found returns 404', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const res = await request(app).delete('/items/99999');
      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
    });

    // Documentation: Custom idMapping with non-existent record
    test('non-existent record with custom idMapping returns 404', async () => {
      const ctx = await buildAppAndModel({
        destroyOptions: { idMapping: 'external_id' },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const res = await request(app).delete('/items/does-not-exist');
      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
    });

    // Documentation: Ownership scoping failure returns 404
    test('ownership scoping failure returns 404', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const id = await createItem(app, {
        name: 'Product',
        category: 'test',
        user_id: 42,
      });

      // Try to delete with wrong user_id
      const res = await request(app).delete(`/items/${id}?user_id=999`);
      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
    });

    // Documentation: Already deleted record returns 404
    test('already deleted record returns 404 on second delete', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const id = await createItem(app, { name: 'Product', category: 'test' });

      // First delete succeeds
      const first = await request(app).delete(`/items/${id}`);
      expect(first.status).toBe(200);

      // Second delete returns 404
      const second = await request(app).delete(`/items/${id}`);
      expect(second.status).toBe(404);
    });
  });

  describe('Examples from Documentation', () => {
    // Documentation: Basic Delete example
    test('Basic Delete example', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const id = await createItem(app, { name: 'Product', category: 'test' });

      const res = await request(app).delete(`/items/${id}`);
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.id).toBe(String(id));
    });

    // Documentation: Custom ID Mapping with UUID example
    test('Custom ID Mapping with UUID example', async () => {
      const ctx = await buildAppAndModel({
        destroyOptions: { idMapping: 'external_id' },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      await createItem(app, {
        external_id: 'uuid-abc-123',
        name: 'Product',
        category: 'test',
      });

      const res = await request(app).delete('/items/uuid-abc-123');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        id: 'uuid-abc-123',
      });
    });

    // Documentation: With Authentication Scoping example
    test('With Authentication Scoping example', async () => {
      const scopeToUser = (req, res, next) => {
        // Simulating req.user.id = 42
        req.apialize.applyWhere({ user_id: 42 });
        next();
      };

      const ctx = await buildAppAndModel({
        destroyOptions: { middleware: [scopeToUser] },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      // Create item for user 42
      const ownId = await createItem(app, {
        name: 'Own Item',
        category: 'test',
        user_id: 42,
      });

      // Create item for another user
      const otherId = await createItem(app, {
        name: 'Other Item',
        category: 'test',
        user_id: 99,
      });

      // Can delete own item
      const ownRes = await request(app).delete(`/items/${ownId}`);
      expect(ownRes.status).toBe(200);

      // Cannot delete other user's item
      const otherRes = await request(app).delete(`/items/${otherId}`);
      expect(otherRes.status).toBe(404);
    });

    // Documentation: With Pre/Post Hooks example
    test('With Pre/Post Hooks example', async () => {
      let loggedMessage = null;

      const ctx = await buildAppAndModel({
        destroyOptions: {
          pre: async context => {
            loggedMessage = `Deleting record: ${context.id}`;
            return { deletedId: context.id };
          },
          post: async context => {
            context.payload.deletedAt = new Date().toISOString();
          },
        },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const id = await createItem(app, { name: 'Product', category: 'test' });

      const res = await request(app).delete(`/items/${id}`);
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.deletedAt).toBeDefined();
      expect(loggedMessage).toBe(`Deleting record: ${id}`);
    });

    // Documentation: With Multiple Hooks example
    test('With Multiple Hooks example', async () => {
      const ctx = await buildAppAndModel({
        destroyOptions: {
          pre: [
            async _ctx => {
              return { step: 1 };
            },
            async _ctx => {
              return { step: 2 };
            },
          ],
          post: [
            async ctx => {
              ctx.payload.auditLogged = true;
            },
            async ctx => {
              ctx.payload.notificationSent = true;
            },
          ],
        },
      });
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const id = await createItem(app, { name: 'Product', category: 'test' });

      const res = await request(app).delete(`/items/${id}`);
      expect(res.status).toBe(200);
      expect(res.body.auditLogged).toBe(true);
      expect(res.body.notificationSent).toBe(true);
    });
  });

  describe('Integration: Verify deletion through list/single', () => {
    // Verify deleted record is not retrievable via single
    test('deleted record returns 404 via single', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const id = await createItem(app, { name: 'Product', category: 'test' });

      // Verify it exists
      const beforeSingle = await request(app).get(`/items/${id}`);
      expect(beforeSingle.status).toBe(200);

      // Delete it
      await request(app).delete(`/items/${id}`);

      // Verify it's gone
      const afterSingle = await request(app).get(`/items/${id}`);
      expect(afterSingle.status).toBe(404);
    });

    // Verify deleted record is not in list
    test('deleted record is not returned in list', async () => {
      const ctx = await buildAppAndModel();
      sequelize = ctx.sequelize;
      const { app } = ctx;

      const id1 = await createItem(app, { name: 'Item 1', category: 'test' });
      const _id2 = await createItem(app, { name: 'Item 2', category: 'test' });

      // Verify both exist in list
      const beforeList = await request(app).get('/items');
      expect(beforeList.body.data).toHaveLength(2);

      // Delete one
      await request(app).delete(`/items/${id1}`);

      // Verify only one remains
      const afterList = await request(app).get('/items');
      expect(afterList.body.data).toHaveLength(1);
      expect(afterList.body.data[0].name).toBe('Item 2');
    });
  });

  describe('Soft Delete with Paranoid Mode', () => {
    // Documentation: Paranoid mode marks records as deleted
    test('paranoid model sets deleted_at instead of removing', async () => {
      const ctx = await buildAppAndModel({
        defineModel: (sequelize, DataTypes) =>
          sequelize.define(
            'Item',
            {
              id: {
                type: DataTypes.INTEGER,
                primaryKey: true,
                autoIncrement: true,
              },
              name: { type: DataTypes.STRING(100), allowNull: false },
              category: { type: DataTypes.STRING(50), allowNull: true },
            },
            {
              tableName: 'doc_destroy_items',
              timestamps: true,
              paranoid: true, // Enables soft delete
            },
          ),
      });
      sequelize = ctx.sequelize;
      const { Item, app } = ctx;

      const id = await createItem(app, {
        name: 'Soft Delete Item',
        category: 'test',
      });

      // Delete it
      const res = await request(app).delete(`/items/${id}`);
      expect(res.status).toBe(200);

      // Verify it's "deleted" (has deletedAt)
      const softDeleted = await Item.findByPk(id, { paranoid: false });
      expect(softDeleted).not.toBeNull();
      expect(softDeleted.deletedAt).not.toBeNull();

      // Verify it's not returned in normal queries
      const notFound = await Item.findByPk(id);
      expect(notFound).toBeNull();
    });
  });
});
