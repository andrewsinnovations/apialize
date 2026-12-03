/**
 * Tests for documentation examples in singleRelatedModels.md
 * Verifies all code examples work correctly
 */
const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { single, create, _list } = require('../../src');

describe('Documentation: singleRelatedModels.md examples', () => {
  let sequelize;

  afterEach(async () => {
    if (sequelize) {
      await sequelize.close();
      sequelize = null;
    }
  });

  describe('Basic Usage', () => {
    test('creates related endpoints for list and get operations', async () => {
      sequelize = createTestDb();
      const User = sequelize.define(
        'User',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          name: { type: DataTypes.STRING(100), allowNull: false },
        },
        { tableName: 'users', timestamps: false },
      );
      const Post = sequelize.define(
        'Post',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          user_id: { type: DataTypes.INTEGER, allowNull: false },
          title: { type: DataTypes.STRING(100), allowNull: false },
        },
        { tableName: 'posts', timestamps: false },
      );

      User.hasMany(Post, { foreignKey: 'user_id' });
      Post.belongsTo(User, { foreignKey: 'user_id' });

      await sequelize.sync({ force: true });

      const app = express();
      app.use(bodyParser.json());
      app.use('/users', create(User));
      app.use(
        '/users',
        single(User, {
          related: [{ model: Post, operations: ['list', 'get'] }],
        }),
      );
      app.use('/posts', create(Post));

      // Create user and posts
      const userRes = await request(app).post('/users').send({ name: 'John' });
      const userId = userRes.body.id;

      await request(app).post('/posts').send({ user_id: userId, title: 'First Post' });
      await request(app).post('/posts').send({ user_id: userId, title: 'Second Post' });

      // GET /users/:id - single user
      const singleRes = await request(app).get(`/users/${userId}`);
      expect(singleRes.status).toBe(200);

      // GET /users/:id/posts - list user's posts
      const listRes = await request(app).get(`/users/${userId}/posts`);
      expect(listRes.status).toBe(200);
      expect(listRes.body.data).toHaveLength(2);

      // GET /users/:id/posts/:postId - single post
      const postId = listRes.body.data[0].id;
      const getRes = await request(app).get(`/users/${userId}/posts/${postId}`);
      expect(getRes.status).toBe(200);
      expect(getRes.body.record.user_id).toBe(userId);
    });
  });

  describe('Operations Array', () => {
    test('all CRUD operations work when configured', async () => {
      sequelize = createTestDb();
      const User = sequelize.define(
        'User',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          name: { type: DataTypes.STRING(100), allowNull: false },
        },
        { tableName: 'users', timestamps: false },
      );
      const Post = sequelize.define(
        'Post',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          user_id: { type: DataTypes.INTEGER, allowNull: false },
          title: { type: DataTypes.STRING(100), allowNull: false },
          content: { type: DataTypes.TEXT, allowNull: true },
        },
        { tableName: 'posts', timestamps: false },
      );

      User.hasMany(Post, { foreignKey: 'user_id' });
      Post.belongsTo(User, { foreignKey: 'user_id' });

      await sequelize.sync({ force: true });

      const app = express();
      app.use(bodyParser.json());
      app.use('/users', create(User));
      app.use(
        '/users',
        single(User, {
          related: [
            {
              model: Post,
              operations: ['list', 'search', 'get', 'post', 'put', 'patch', 'delete'],
            },
          ],
        }),
      );

      // Create user
      const userRes = await request(app).post('/users').send({ name: 'John' });
      const userId = userRes.body.id;

      // POST - create post (user_id auto-set from parent)
      const createRes = await request(app)
        .post(`/users/${userId}/posts`)
        .send({ title: 'New Post', content: 'Content' });
      expect(createRes.status).toBe(201);
      const postId = createRes.body.id;

      // LIST
      const listRes = await request(app).get(`/users/${userId}/posts`);
      expect(listRes.status).toBe(200);
      expect(listRes.body.data).toHaveLength(1);

      // SEARCH
      const searchRes = await request(app)
        .post(`/users/${userId}/posts/search`)
        .send({ filtering: { title: 'New Post' } });
      expect(searchRes.status).toBe(200);
      expect(searchRes.body.data).toHaveLength(1);

      // GET
      const getRes = await request(app).get(`/users/${userId}/posts/${postId}`);
      expect(getRes.status).toBe(200);
      expect(getRes.body.record.title).toBe('New Post');

      // PUT - full update
      const putRes = await request(app)
        .put(`/users/${userId}/posts/${postId}`)
        .send({ title: 'Updated', content: 'New content' });
      expect(putRes.status).toBe(200);

      // PATCH - partial update
      const patchRes = await request(app)
        .patch(`/users/${userId}/posts/${postId}`)
        .send({ title: 'Patched' });
      expect(patchRes.status).toBe(200);

      // Verify patch
      const verifyRes = await request(app).get(`/users/${userId}/posts/${postId}`);
      expect(verifyRes.body.record.title).toBe('Patched');

      // DELETE
      const deleteRes = await request(app).delete(`/users/${userId}/posts/${postId}`);
      expect(deleteRes.status).toBe(200);

      // Verify deletion
      const afterDeleteRes = await request(app).get(`/users/${userId}/posts`);
      expect(afterDeleteRes.body.data).toHaveLength(0);
    });
  });

  describe('Path Generation', () => {
    test('auto-generates path from model name (snake_case + pluralize)', async () => {
      sequelize = createTestDb();
      const User = sequelize.define(
        'User',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          name: { type: DataTypes.STRING(100), allowNull: false },
        },
        { tableName: 'users', timestamps: false },
      );
      const RelatedThing = sequelize.define(
        'RelatedThing',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          user_id: { type: DataTypes.INTEGER, allowNull: false },
          name: { type: DataTypes.STRING(100), allowNull: false },
        },
        { tableName: 'related_things', timestamps: false },
      );

      User.hasMany(RelatedThing, { foreignKey: 'user_id' });

      await sequelize.sync({ force: true });
      const user = await User.create({ name: 'John' });
      await RelatedThing.create({ user_id: user.id, name: 'Thing 1' });

      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        single(User, {
          related: [{ model: RelatedThing, operations: ['list'] }],
        }),
      );

      // Path should be /related_things (snake_case + pluralized)
      const res = await request(app).get(`/users/${user.id}/related_things`);
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
    });

    test('custom path overrides auto-generated path', async () => {
      sequelize = createTestDb();
      const User = sequelize.define(
        'User',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          name: { type: DataTypes.STRING(100), allowNull: false },
        },
        { tableName: 'users', timestamps: false },
      );
      const Post = sequelize.define(
        'Post',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          user_id: { type: DataTypes.INTEGER, allowNull: false },
          title: { type: DataTypes.STRING(100), allowNull: false },
        },
        { tableName: 'posts', timestamps: false },
      );

      User.hasMany(Post, { foreignKey: 'user_id' });

      await sequelize.sync({ force: true });
      const user = await User.create({ name: 'John' });
      await Post.create({ user_id: user.id, title: 'Post 1' });

      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        single(User, {
          related: [
            {
              model: Post,
              path: 'articles', // Custom path
              operations: ['list', 'get'],
            },
          ],
        }),
      );

      // Custom path /articles should work
      const res = await request(app).get(`/users/${user.id}/articles`);
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
    });
  });

  describe('Foreign Key Configuration', () => {
    test('custom foreignKey is used for filtering', async () => {
      sequelize = createTestDb();
      const User = sequelize.define(
        'User',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          name: { type: DataTypes.STRING(100), allowNull: false },
        },
        { tableName: 'users', timestamps: false },
      );
      const Post = sequelize.define(
        'Post',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          author_id: { type: DataTypes.INTEGER, allowNull: false }, // Custom FK name
          title: { type: DataTypes.STRING(100), allowNull: false },
        },
        { tableName: 'posts', timestamps: false },
      );

      User.hasMany(Post, { foreignKey: 'author_id' });
      Post.belongsTo(User, { foreignKey: 'author_id' });

      await sequelize.sync({ force: true });
      const user = await User.create({ name: 'John' });
      await Post.create({ author_id: user.id, title: 'Post 1' });

      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        single(User, {
          related: [
            {
              model: Post,
              foreignKey: 'author_id',
              operations: ['list', 'get'],
            },
          ],
        }),
      );

      const res = await request(app).get(`/users/${user.id}/posts`);
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
    });
  });

  describe('Per-Operation Configuration', () => {
    test('global options apply to all operations', async () => {
      sequelize = createTestDb();
      const User = sequelize.define(
        'User',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          name: { type: DataTypes.STRING(100), allowNull: false },
        },
        { tableName: 'users', timestamps: false },
      );
      const Post = sequelize.define(
        'Post',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          user_id: { type: DataTypes.INTEGER, allowNull: false },
          title: { type: DataTypes.STRING(100), allowNull: false },
        },
        { tableName: 'posts', timestamps: false },
      );

      User.hasMany(Post, { foreignKey: 'user_id' });

      await sequelize.sync({ force: true });
      const user = await User.create({ name: 'John' });
      // Create 15 posts
      for (let i = 1; i <= 15; i++) {
        await Post.create({ user_id: user.id, title: `Post ${i}` });
      }

      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        single(User, {
          related: [
            {
              model: Post,
              options: {
                defaultPageSize: 5, // Limit to 5 per page
                defaultOrderBy: 'title',
                defaultOrderDir: 'DESC',
              },
              operations: ['list'],
            },
          ],
        }),
      );

      const res = await request(app).get(`/users/${user.id}/posts`);
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(5);
      expect(res.body.meta.paging.size).toBe(5);
      expect(res.body.meta.paging.totalPages).toBe(3);
    });
  });

  describe('Bulk Delete', () => {
    // Builds User/Post and mounts the documented bulk delete, with extra
    // options for the lifecycle tests. User 1 has posts 1-3; user 2 has post 4.
    async function buildBulkDeleteApp({ relatedOptions, deleteOptions = {} } = {}) {
      sequelize = createTestDb();
      const User = sequelize.define(
        'User',
        {
          id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
          name: { type: DataTypes.STRING(100), allowNull: false },
        },
        { tableName: 'users', timestamps: false },
      );
      const Post = sequelize.define(
        'Post',
        {
          id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
          user_id: { type: DataTypes.INTEGER, allowNull: false },
          title: { type: DataTypes.STRING(100), allowNull: false },
          status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'draft' },
        },
        {
          tableName: 'posts',
          timestamps: false,
          scopes: { drafts: { where: { status: 'draft' } } },
        },
      );
      await sequelize.sync({ force: true });
      await User.bulkCreate([
        { id: 1, name: 'Alice' },
        { id: 2, name: 'Bob' },
      ]);
      await Post.bulkCreate([
        { id: 1, user_id: 1, title: 'A', status: 'draft' },
        { id: 2, user_id: 1, title: 'B', status: 'published' },
        { id: 3, user_id: 1, title: 'C', status: 'draft' },
        { id: 4, user_id: 2, title: 'D', status: 'draft' },
      ]);

      const app = express();
      app.use(bodyParser.json());
      const relatedConfig = {
        model: Post,
        perOperation: {
          delete: {
            allowBulkDelete: true,
            ...deleteOptions,
          },
        },
        operations: ['list', 'delete'],
      };
      if (relatedOptions) {
        relatedConfig.options = relatedOptions;
      }
      app.use('/users', single(User, { related: [relatedConfig] }));

      const remaining = async () => (await Post.findAll({ order: [['id', 'ASC']] })).map(p => p.id);
      return { app, Post, remaining };
    }

    test('documented example: dry run, then confirmed delete', async () => {
      sequelize = createTestDb();
      const User = sequelize.define(
        'User',
        {
          id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
          name: { type: DataTypes.STRING(100), allowNull: false },
        },
        { tableName: 'users', timestamps: false },
      );
      const Post = sequelize.define(
        'Post',
        {
          id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
          user_id: { type: DataTypes.INTEGER, allowNull: false },
          title: { type: DataTypes.STRING(100), allowNull: false },
        },
        { tableName: 'posts', timestamps: false },
      );
      await sequelize.sync({ force: true });
      await User.create({ id: 1, name: 'Alice' });
      await User.create({ id: 2, name: 'Bob' });
      await Post.bulkCreate([
        { id: 1, user_id: 1, title: 'A' },
        { id: 2, user_id: 1, title: 'B' },
        { id: 3, user_id: 1, title: 'C' },
        { id: 4, user_id: 2, title: 'Bob keeps this' },
      ]);
      const app = express();
      app.use(bodyParser.json());

      // --- documentation example ---
      app.use(
        '/users',
        single(User, {
          related: [
            {
              model: Post,
              perOperation: {
                delete: {
                  allowBulkDelete: true,
                },
              },
              operations: ['list', 'delete'],
            },
          ],
        }),
      );
      // --- end example ---

      // Without ?confirm=true: Returns { success: true, confirmRequired: true, ids: [1, 2, 3] }
      const dry = await request(app).delete('/users/1/posts');
      expect(dry.status).toBe(200);
      expect(dry.body).toEqual({ success: true, confirmRequired: true, ids: [1, 2, 3] });
      expect(await Post.count()).toBe(4);

      // With ?confirm=true: Deletes all posts and returns { success: true, deleted: 3, ids: [1, 2, 3] }
      const confirmed = await request(app).delete('/users/1/posts?confirm=true');
      expect(confirmed.status).toBe(200);
      expect(confirmed.body).toEqual({ success: true, deleted: 3, ids: [1, 2, 3] });
      expect((await Post.findAll()).map(p => p.id)).toEqual([4]);
    });

    test('authorize applies to the dry run as well as the confirmed delete', async () => {
      const { app, remaining } = await buildBulkDeleteApp({
        relatedOptions: { authorize: () => false },
      });

      const dry = await request(app).delete('/users/1/posts');
      const confirmed = await request(app).delete('/users/1/posts?confirm=true');

      expect(dry.status).toBe(403);
      expect(dry.body.ids).toBeUndefined();
      expect(confirmed.status).toBe(403);
      expect(await remaining()).toEqual([1, 2, 3, 4]);
    });

    test('model scopes apply', async () => {
      const { app, remaining } = await buildBulkDeleteApp({
        relatedOptions: { modelOptions: { scopes: ['drafts'] } },
      });

      const dry = await request(app).delete('/users/1/posts');
      expect(dry.body.ids).toEqual([1, 3]);

      const confirmed = await request(app).delete('/users/1/posts?confirm=true');
      expect(confirmed.body.deleted).toBe(2);
      expect(await remaining()).toEqual([2, 4]);
    });

    test('modelOptions.where applies, and a query parameter can narrow it but never override it', async () => {
      const { app, remaining } = await buildBulkDeleteApp({
        deleteOptions: { modelOptions: { where: { status: 'draft' } } },
      });

      // Narrowing: only the draft titled C
      const narrowed = await request(app).delete('/users/1/posts?title=C');
      expect(narrowed.body.ids).toEqual([3]);

      // Overriding: status=published is ANDed with status=draft, so nothing matches
      const overridden = await request(app).delete('/users/1/posts?confirm=true&status=published');
      expect(overridden.body).toEqual({ success: true, deleted: 0, ids: [] });

      const confirmed = await request(app).delete('/users/1/posts?confirm=true');
      expect(confirmed.body.deleted).toBe(2);
      expect(await remaining()).toEqual([2, 4]);
    });

    test('pre/post hooks run; context.bulk, context.dryRun and context.ids tell the requests apart', async () => {
      const calls = [];
      const { app } = await buildBulkDeleteApp({
        deleteOptions: {
          pre: async context => {
            calls.push({ hook: 'pre', bulk: context.bulk, dryRun: context.dryRun });
          },
          post: async context => {
            calls.push({
              hook: 'post',
              bulk: context.bulk,
              dryRun: context.dryRun,
              ids: context.ids,
            });
          },
        },
      });

      await request(app).delete('/users/1/posts');
      await request(app).delete('/users/1/posts?confirm=true');

      expect(calls).toEqual([
        { hook: 'pre', bulk: true, dryRun: true },
        { hook: 'post', bulk: true, dryRun: true, ids: [1, 2, 3] },
        { hook: 'pre', bulk: true, dryRun: false },
        { hook: 'post', bulk: true, dryRun: false, ids: [1, 2, 3] },
      ]);
    });

    test('the delete runs in a transaction: a failing post hook rolls it back', async () => {
      const { app, remaining } = await buildBulkDeleteApp({
        deleteOptions: {
          post: async () => {
            throw new Error('post hook failed');
          },
        },
      });

      const res = await request(app).delete('/users/1/posts?confirm=true');

      expect(res.status).toBe(500);
      expect(await remaining()).toEqual([1, 2, 3, 4]);
    });

    test('formatError applies', async () => {
      const { app, remaining } = await buildBulkDeleteApp({
        relatedOptions: {
          formatError: error =>
            error.code === 'INTERNAL' ? 'Bulk delete failed, nothing was removed.' : undefined,
        },
        deleteOptions: {
          pre: async () => {
            throw new Error('boom');
          },
        },
      });

      const res = await request(app).delete('/users/1/posts?confirm=true');

      expect(res.status).toBe(500);
      expect(JSON.stringify(res.body)).toContain('Bulk delete failed, nothing was removed.');
      expect(await remaining()).toEqual([1, 2, 3, 4]);
    });
  });

  describe('Nested Related Models', () => {
    test('nested related models create deep endpoints', async () => {
      sequelize = createTestDb();
      const User = sequelize.define(
        'User',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          name: { type: DataTypes.STRING(100), allowNull: false },
        },
        { tableName: 'users', timestamps: false },
      );
      const Post = sequelize.define(
        'Post',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          user_id: { type: DataTypes.INTEGER, allowNull: false },
          title: { type: DataTypes.STRING(100), allowNull: false },
        },
        { tableName: 'posts', timestamps: false },
      );
      const Comment = sequelize.define(
        'Comment',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          post_id: { type: DataTypes.INTEGER, allowNull: false },
          text: { type: DataTypes.TEXT, allowNull: false },
        },
        { tableName: 'comments', timestamps: false },
      );

      User.hasMany(Post, { foreignKey: 'user_id' });
      Post.belongsTo(User, { foreignKey: 'user_id' });
      Post.hasMany(Comment, { foreignKey: 'post_id' });
      Comment.belongsTo(Post, { foreignKey: 'post_id' });

      await sequelize.sync({ force: true });
      const user = await User.create({ name: 'John' });
      const post = await Post.create({ user_id: user.id, title: 'Post 1' });
      await Comment.create({ post_id: post.id, text: 'Comment 1' });
      await Comment.create({ post_id: post.id, text: 'Comment 2' });

      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        single(User, {
          related: [
            {
              model: Post,
              operations: ['list', 'get'],
              related: [
                {
                  model: Comment,
                  operations: ['list', 'get', 'post'],
                },
              ],
            },
          ],
        }),
      );

      // GET /users/:userId/posts
      const postsRes = await request(app).get(`/users/${user.id}/posts`);
      expect(postsRes.status).toBe(200);
      expect(postsRes.body.data).toHaveLength(1);

      // GET /users/:userId/posts/:postId
      const postRes = await request(app).get(`/users/${user.id}/posts/${post.id}`);
      expect(postRes.status).toBe(200);

      // GET /users/:userId/posts/:postId/comments
      const commentsRes = await request(app).get(`/users/${user.id}/posts/${post.id}/comments`);
      expect(commentsRes.status).toBe(200);
      expect(commentsRes.body.data).toHaveLength(2);

      // GET /users/:userId/posts/:postId/comments/:commentId
      const commentId = commentsRes.body.data[0].id;
      const commentRes = await request(app).get(
        `/users/${user.id}/posts/${post.id}/comments/${commentId}`,
      );
      expect(commentRes.status).toBe(200);

      // POST /users/:userId/posts/:postId/comments (post_id auto-set)
      const createCommentRes = await request(app)
        .post(`/users/${user.id}/posts/${post.id}/comments`)
        .send({ text: 'New Comment' });
      expect(createCommentRes.status).toBe(201);

      // Verify new comment was created with correct post_id
      const newComment = await Comment.findByPk(createCommentRes.body.id);
      expect(newComment.post_id).toBe(post.id);
    });
  });

  describe('Parent ID Mapping', () => {
    test('related endpoints work with custom parent idMapping', async () => {
      sequelize = createTestDb();
      const User = sequelize.define(
        'User',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          external_id: {
            type: DataTypes.STRING(64),
            allowNull: false,
            unique: true,
          },
          name: { type: DataTypes.STRING(100), allowNull: false },
        },
        { tableName: 'users', timestamps: false },
      );
      const Post = sequelize.define(
        'Post',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          user_id: { type: DataTypes.INTEGER, allowNull: false },
          title: { type: DataTypes.STRING(100), allowNull: false },
        },
        { tableName: 'posts', timestamps: false },
      );

      User.hasMany(Post, { foreignKey: 'user_id' });

      await sequelize.sync({ force: true });
      const user = await User.create({
        name: 'John',
        external_id: 'uuid-abc-123',
      });
      await Post.create({ user_id: user.id, title: 'Post 1' });

      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        single(User, {
          idMapping: 'external_id', // Use UUID
          related: [
            {
              model: Post,
              operations: ['list', 'get', 'post'],
            },
          ],
        }),
      );

      // Use external_id in URL
      const listRes = await request(app).get('/users/uuid-abc-123/posts');
      expect(listRes.status).toBe(200);
      expect(listRes.body.data).toHaveLength(1);

      // Create post using external_id
      const createRes = await request(app)
        .post('/users/uuid-abc-123/posts')
        .send({ title: 'New Post' });
      expect(createRes.status).toBe(201);

      // Verify post was created with correct internal user_id
      const newPost = await Post.findByPk(createRes.body.id);
      expect(newPost.user_id).toBe(user.id);
    });
  });

  describe('Foreign Key in Create', () => {
    test('foreign key is automatically set from parent ID', async () => {
      sequelize = createTestDb();
      const User = sequelize.define(
        'User',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          name: { type: DataTypes.STRING(100), allowNull: false },
        },
        { tableName: 'users', timestamps: false },
      );
      const Post = sequelize.define(
        'Post',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          user_id: { type: DataTypes.INTEGER, allowNull: false },
          title: { type: DataTypes.STRING(100), allowNull: false },
        },
        { tableName: 'posts', timestamps: false },
      );

      User.hasMany(Post, { foreignKey: 'user_id' });

      await sequelize.sync({ force: true });
      const user = await User.create({ name: 'John' });

      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        single(User, {
          related: [
            {
              model: Post,
              operations: ['post'],
            },
          ],
        }),
      );

      // POST without user_id in body - FK should be auto-set
      const createRes = await request(app)
        .post(`/users/${user.id}/posts`)
        .send({ title: 'My Post' }); // NO user_id in body!
      expect(createRes.status).toBe(201);

      // Verify user_id was set automatically from parent
      const post = await Post.findByPk(createRes.body.id);
      expect(post.user_id).toBe(user.id);
    });
  });

  describe('Related Model ID Mapping', () => {
    test('custom idMapping for related model via options', async () => {
      sequelize = createTestDb();
      const User = sequelize.define(
        'User',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          name: { type: DataTypes.STRING(100), allowNull: false },
        },
        { tableName: 'users', timestamps: false },
      );
      const Post = sequelize.define(
        'Post',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          external_id: {
            type: DataTypes.STRING(64),
            allowNull: false,
            unique: true,
          },
          user_id: { type: DataTypes.INTEGER, allowNull: false },
          title: { type: DataTypes.STRING(100), allowNull: false },
        },
        { tableName: 'posts', timestamps: false },
      );

      User.hasMany(Post, { foreignKey: 'user_id' });

      await sequelize.sync({ force: true });
      const user = await User.create({ name: 'John' });
      await Post.create({
        user_id: user.id,
        external_id: 'post-uuid-123',
        title: 'Post 1',
      });

      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        single(User, {
          related: [
            {
              model: Post,
              // idMapping is set via options, not directly on related config
              options: { idMapping: 'external_id' },
              operations: ['list', 'get'],
            },
          ],
        }),
      );

      // GET post by external_id
      const res = await request(app).get(`/users/${user.id}/posts/post-uuid-123`);
      expect(res.status).toBe(200);
      expect(res.body.record.title).toBe('Post 1');
    });
  });

  describe('Ownership Validation', () => {
    test('returns 404 when child does not belong to parent', async () => {
      sequelize = createTestDb();
      const User = sequelize.define(
        'User',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          name: { type: DataTypes.STRING(100), allowNull: false },
        },
        { tableName: 'users', timestamps: false },
      );
      const Post = sequelize.define(
        'Post',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          user_id: { type: DataTypes.INTEGER, allowNull: false },
          title: { type: DataTypes.STRING(100), allowNull: false },
        },
        { tableName: 'posts', timestamps: false },
      );

      User.hasMany(Post, { foreignKey: 'user_id' });

      await sequelize.sync({ force: true });
      const user1 = await User.create({ name: 'Alice' });
      const user2 = await User.create({ name: 'Bob' });
      const post1 = await Post.create({
        user_id: user1.id,
        title: 'Alice Post',
      });
      const post2 = await Post.create({ user_id: user2.id, title: 'Bob Post' });

      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        single(User, {
          related: [{ model: Post, operations: ['list', 'get'] }],
        }),
      );

      // User 1's post - should work
      const res1 = await request(app).get(`/users/${user1.id}/posts/${post1.id}`);
      expect(res1.status).toBe(200);

      // User 2's post through User 1's endpoint - should 404
      const res2 = await request(app).get(`/users/${user1.id}/posts/${post2.id}`);
      expect(res2.status).toBe(404);
    });
  });

  describe('Multiple Related Models', () => {
    test('multiple related models can be configured', async () => {
      sequelize = createTestDb();
      const User = sequelize.define(
        'User',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          name: { type: DataTypes.STRING(100), allowNull: false },
        },
        { tableName: 'users', timestamps: false },
      );
      const Post = sequelize.define(
        'Post',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          user_id: { type: DataTypes.INTEGER, allowNull: false },
          title: { type: DataTypes.STRING(100), allowNull: false },
        },
        { tableName: 'posts', timestamps: false },
      );
      const Comment = sequelize.define(
        'Comment',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          user_id: { type: DataTypes.INTEGER, allowNull: false },
          text: { type: DataTypes.TEXT, allowNull: false },
        },
        { tableName: 'comments', timestamps: false },
      );
      const Notification = sequelize.define(
        'Notification',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          user_id: { type: DataTypes.INTEGER, allowNull: false },
          message: { type: DataTypes.STRING(255), allowNull: false },
        },
        { tableName: 'notifications', timestamps: false },
      );

      User.hasMany(Post, { foreignKey: 'user_id' });
      User.hasMany(Comment, { foreignKey: 'user_id' });
      User.hasMany(Notification, { foreignKey: 'user_id' });

      await sequelize.sync({ force: true });
      const user = await User.create({ name: 'John' });
      await Post.create({ user_id: user.id, title: 'Post 1' });
      await Comment.create({ user_id: user.id, text: 'Comment 1' });
      await Notification.create({
        user_id: user.id,
        message: 'Notification 1',
      });

      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        single(User, {
          related: [
            { model: Post, operations: ['list', 'get', 'post'] },
            { model: Comment, operations: ['list', 'get'] },
            {
              model: Notification,
              path: 'notifications',
              operations: ['list'],
              options: { defaultPageSize: 20 },
            },
          ],
        }),
      );

      // GET /users/:id/posts
      const postsRes = await request(app).get(`/users/${user.id}/posts`);
      expect(postsRes.status).toBe(200);
      expect(postsRes.body.data).toHaveLength(1);

      // GET /users/:id/comments
      const commentsRes = await request(app).get(`/users/${user.id}/comments`);
      expect(commentsRes.status).toBe(200);
      expect(commentsRes.body.data).toHaveLength(1);

      // GET /users/:id/notifications (custom path)
      const notificationsRes = await request(app).get(`/users/${user.id}/notifications`);
      expect(notificationsRes.status).toBe(200);
      expect(notificationsRes.body.data).toHaveLength(1);
      expect(notificationsRes.body.meta.paging.size).toBe(20);
    });
  });

  describe('Read-Only Related Endpoint', () => {
    test('only specified operations are available', async () => {
      sequelize = createTestDb();
      const User = sequelize.define(
        'User',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          name: { type: DataTypes.STRING(100), allowNull: false },
        },
        { tableName: 'users', timestamps: false },
      );
      const AuditLog = sequelize.define(
        'AuditLog',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          user_id: { type: DataTypes.INTEGER, allowNull: false },
          action: { type: DataTypes.STRING(100), allowNull: false },
        },
        { tableName: 'audit_logs', timestamps: false },
      );

      User.hasMany(AuditLog, { foreignKey: 'user_id' });

      await sequelize.sync({ force: true });
      const user = await User.create({ name: 'John' });
      await AuditLog.create({ user_id: user.id, action: 'login' });

      const app = express();
      app.use(bodyParser.json());
      app.use(
        '/users',
        single(User, {
          related: [
            {
              model: AuditLog,
              path: 'activity',
              operations: ['list'], // Read-only
            },
          ],
        }),
      );

      // LIST should work
      const listRes = await request(app).get(`/users/${user.id}/activity`);
      expect(listRes.status).toBe(200);

      // POST should not exist (404)
      const postRes = await request(app)
        .post(`/users/${user.id}/activity`)
        .send({ action: 'test' });
      expect(postRes.status).toBe(404);

      // DELETE should not exist (404)
      const deleteRes = await request(app).delete(`/users/${user.id}/activity/1`);
      expect(deleteRes.status).toBe(404);
    });
  });

  describe('Bulk Delete: Choosing What to Delete', () => {
    // User 1 has posts 1-9; user 2 has post 10.
    async function buildPostsApp(deleteOptions = { allowBulkDelete: true }) {
      sequelize = createTestDb();
      const User = sequelize.define(
        'User',
        { id: { type: DataTypes.INTEGER, primaryKey: true } },
        { tableName: 'users', timestamps: false },
      );
      const Post = sequelize.define(
        'Post',
        {
          id: { type: DataTypes.INTEGER, primaryKey: true },
          user_id: { type: DataTypes.INTEGER, allowNull: false },
          title: { type: DataTypes.STRING(100), allowNull: false },
          status: { type: DataTypes.STRING(20), allowNull: false },
          views: { type: DataTypes.INTEGER, allowNull: false },
          created_at: { type: DataTypes.DATE, allowNull: false },
        },
        { tableName: 'posts', timestamps: false },
      );
      await sequelize.sync({ force: true });
      await User.bulkCreate([{ id: 1 }, { id: 2 }]);
      const old = new Date('2024-06-01T00:00:00Z');
      const recent = new Date('2025-06-01T00:00:00Z');
      await Post.bulkCreate([
        { id: 1, user_id: 1, title: 'Draft one', status: 'draft', views: 1, created_at: recent },
        { id: 2, user_id: 1, title: 'Draft two', status: 'draft', views: 50, created_at: old },
        { id: 3, user_id: 1, title: 'Live', status: 'published', views: 5, created_at: old },
        {
          id: 4,
          user_id: 1,
          title: 'A TEST post',
          status: 'published',
          views: 90,
          created_at: recent,
        },
        { id: 5, user_id: 1, title: 'Old', status: 'archived', views: 2, created_at: recent },
        { id: 6, user_id: 1, title: 'Other', status: 'published', views: 70, created_at: recent },
        { id: 7, user_id: 1, title: 'Seven', status: 'published', views: 70, created_at: recent },
        { id: 8, user_id: 1, title: 'Eight', status: 'published', views: 70, created_at: recent },
        { id: 9, user_id: 1, title: 'Nine', status: 'published', views: 70, created_at: recent },
        { id: 10, user_id: 2, title: 'Not yours', status: 'draft', views: 1, created_at: old },
      ]);

      const app = express();
      app.use(bodyParser.json());
      // --- documentation example (the options are passed in) ---
      app.use(
        '/users',
        single(User, {
          related: [
            {
              model: Post,
              operations: ['list', 'delete'],
              perOperation: { delete: deleteOptions },
            },
          ],
        }),
      );
      // --- end example ---
      return { Post, app };
    }

    const ids = res => res.body.ids.slice().sort((a, b) => a - b);

    test('documented requests: each selects what its comment says', async () => {
      const { Post, app } = await buildPostsApp();

      // DELETE /users/1/posts?status=draft -> drafts only
      expect(ids(await request(app).delete('/users/1/posts?status=draft'))).toEqual([1, 2]);
      // DELETE /users/1/posts?id:in=4,7,9 -> these three posts
      expect(ids(await request(app).delete('/users/1/posts?id:in=4,7,9'))).toEqual([4, 7, 9]);
      // DELETE /users/1/posts?created_at:lt=2025-01-01&views:lt=10 -> old posts with few views
      expect(
        ids(await request(app).delete('/users/1/posts?created_at:lt=2025-01-01&views:lt=10')),
      ).toEqual([3]);
      // DELETE /users/1/posts?title:icontains=test -> titles containing "test", any case
      expect(ids(await request(app).delete('/users/1/posts?title:icontains=test'))).toEqual([4]);
      // DELETE /users/1/posts?status=draft&status=archived -> a repeated field means "in"
      expect(ids(await request(app).delete('/users/1/posts?status=draft&status=archived'))).toEqual(
        [1, 2, 5],
      );
      // Nothing was deleted by the dry runs.
      expect(await Post.count()).toBe(10);

      // DELETE /users/1/posts?confirm=true&status=draft -> deletes the drafts
      const res = await request(app).delete('/users/1/posts?confirm=true&status=draft');
      expect(res.body).toEqual({ success: true, deleted: 2, ids: [1, 2] });
      expect(await Post.findByPk(10)).not.toBeNull();
    });

    test('documented: stricter than list', async () => {
      const { Post, app } = await buildPostsApp();

      // An exact, case-sensitive match; :ieq for case-insensitive
      expect(ids(await request(app).delete('/users/1/posts?title=draft one'))).toEqual([]);
      expect(ids(await request(app).delete('/users/1/posts?title:ieq=draft one'))).toEqual([1]);
      // _ and % are not wildcards
      expect(ids(await request(app).delete('/users/1/posts?title=Draft_one'))).toEqual([]);
      // Unknown column, unknown operator, wrong type, related path: 400
      for (const q of ['nope=1', 'views:greaterThan=10', 'views:gt=abc', 'Author.name=x']) {
        const res = await request(app).delete(`/users/1/posts?confirm=true&${q}`);
        expect([q, res.status]).toEqual([q, 400]);
      }
      expect(await Post.count()).toBe(10);
    });

    test('documented example: allowFilteringOn', async () => {
      const { Post, app } = await buildPostsApp({
        allowBulkDelete: true,
        allowFilteringOn: ['status', 'created_at'],
      });

      // DELETE /users/1/posts?confirm=true&created_at:lt=2025-01-01 -> deletes user 1's posts from before 2025
      const res = await request(app).delete('/users/1/posts?confirm=true&created_at:lt=2025-01-01');
      expect(res.body.ids.slice().sort((a, b) => a - b)).toEqual([2, 3]);
      expect(await Post.findByPk(10)).not.toBeNull();

      // DELETE /users/1/posts?views:lt=10 -> 400 (views is not in allowFilteringOn)
      expect((await request(app).delete('/users/1/posts?views:lt=10')).status).toBe(400);
    });

    test('documented: the filters are size-limited', async () => {
      const { Post, app } = await buildPostsApp({
        allowBulkDelete: true,
        maxFilterConditions: 2,
        maxInListSize: 2,
      });

      const tooManyIds = await request(app).delete('/users/1/posts?confirm=true&id:in=1,2,3');
      const tooManyConditions = await request(app).delete(
        '/users/1/posts?confirm=true&status=draft&views:lt=10&title=x',
      );
      const ok = await request(app).delete('/users/1/posts?id:in=1,2&status=draft');

      expect(tooManyIds.status).toBe(400);
      expect(tooManyConditions.status).toBe(400);
      expect(ok.status).toBe(200);
      expect(await Post.count()).toBe(10);
    });

    test('documented: the size limits default to 500 comparisons and 1000 values', async () => {
      const { app } = await buildPostsApp();
      const ids = n => Array.from({ length: n }, (_v, i) => i + 1).join(',');

      expect((await request(app).delete(`/users/1/posts?id:in=${ids(1000)}`)).status).toBe(200);
      expect((await request(app).delete(`/users/1/posts?id:in=${ids(1001)}`)).status).toBe(400);
    });

    test('documented: the filters cannot widen the parent filter', async () => {
      const { Post, app } = await buildPostsApp();

      const res = await request(app).delete('/users/1/posts?confirm=true&user_id:in=1,2');

      expect(res.body.deleted).toBe(9);
      expect(await Post.findByPk(10)).not.toBeNull();
    });
  });
});
