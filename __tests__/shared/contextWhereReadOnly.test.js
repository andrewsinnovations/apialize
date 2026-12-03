const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { DataTypes, Op } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { destroy, list, create, single, search, update, patch, action } = require('../../src');

// context.where is read-only. The query is built from req.apialize.options.where,
// so an assignment to context.where would be silently ignored: a tenant filter
// written that way would protect nothing. Assigning it throws instead.

describe('context.where is read-only', () => {
  let sequelize;
  let Doc;
  let User;

  beforeAll(async () => {
    sequelize = createTestDb();
    User = sequelize.define(
      'User',
      { id: { type: DataTypes.INTEGER, primaryKey: true } },
      { tableName: 'cwr_users', timestamps: false },
    );
    Doc = sequelize.define(
      'Doc',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        org: { type: DataTypes.INTEGER, allowNull: false },
        user_id: { type: DataTypes.INTEGER },
      },
      { tableName: 'cwr_docs', timestamps: false },
    );
    await sequelize.sync({ force: true });
  });

  beforeEach(async () => {
    await Doc.destroy({ where: {} });
    await User.destroy({ where: {} });
    await User.create({ id: 1 });
    await Doc.bulkCreate([
      { id: 1, org: 10, user_id: 1 },
      { id: 2, org: 20, user_id: 1 },
    ]);
  });

  afterAll(async () => {
    await sequelize.close();
  });

  const remainingIds = async () => (await Doc.findAll({ order: [['id', 'ASC']] })).map(d => d.id);

  const assignWhere = ctx => {
    ctx.where = { org: { [Op.in]: [10] } };
  };

  const buildApp = mount => {
    const app = express();
    app.use(bodyParser.json());
    mount(app);
    return app;
  };

  test('assigning context.where in a destroy pre hook fails and deletes nothing', async () => {
    const app = buildApp(a => a.use('/docs', destroy(Doc, { pre: assignWhere })));

    const res = await request(app).delete('/docs/2');

    expect(res.status).toBe(500);
    expect(await remainingIds()).toEqual([1, 2]);
  });

  test('the error explains what to use instead', async () => {
    let caught;
    const app = buildApp(a =>
      a.use(
        '/docs',
        destroy(Doc, {
          pre: ctx => {
            try {
              ctx.where = {};
            } catch (err) {
              caught = err;
              throw err;
            }
          },
        }),
      ),
    );

    await request(app).delete('/docs/2');

    expect(caught).toBeInstanceOf(Error);
    expect(caught.message).toMatch(/context\.where is read-only/);
    expect(caught.message).toMatch(/applyWhere/);
  });

  test('assigning context.where in a bulk delete pre hook fails and deletes nothing', async () => {
    const app = buildApp(a =>
      a.use(
        '/users',
        single(User, {
          related: [
            {
              model: Doc,
              operations: ['delete'],
              perOperation: { delete: { allowBulkDelete: true, pre: assignWhere } },
            },
          ],
        }),
      ),
    );

    const res = await request(app).delete('/users/1/docs?confirm=true');

    expect(res.status).toBe(500);
    expect(await remainingIds()).toEqual([1, 2]);
  });

  test('context.where can still be read, and applyWhere still scopes the delete', async () => {
    let seenWhere;
    const app = buildApp(a =>
      a.use(
        '/docs',
        destroy(Doc, {
          pre: ctx => {
            ctx.applyWhere({ org: { [Op.in]: [10] } });
            seenWhere = ctx.where;
          },
        }),
      ),
    );

    const blocked = await request(app).delete('/docs/2');
    expect(blocked.status).toBe(404);
    expect(seenWhere).toMatchObject({ id: '2' });

    const allowed = await request(app).delete('/docs/1');
    expect(allowed.status).toBe(200);
    expect(await remainingIds()).toEqual([2]);
  });

  test('context.where is enumerable so spreading the context keeps it', async () => {
    let spread;
    const app = buildApp(a =>
      a.use(
        '/docs',
        destroy(Doc, {
          pre: ctx => {
            spread = { ...ctx };
          },
        }),
      ),
    );

    await request(app).delete('/docs/1');

    expect(spread.where).toMatchObject({ id: '1' });
  });
  describe('read-only all the way down', () => {
    const runDestroyWithPre = async (pre, url = '/docs/2') => {
      let caught;
      const app = buildApp(a =>
        a.use(
          '/docs',
          destroy(Doc, {
            pre: async ctx => {
              try {
                await pre(ctx);
              } catch (err) {
                caught = err;
                throw err;
              }
            },
          }),
        ),
      );
      const res = await request(app).delete(url);
      return { res, caught };
    };

    test('setting a key in context.where throws and deletes nothing', async () => {
      const { res, caught } = await runDestroyWithPre(ctx => {
        ctx.where.org = 10;
      });

      expect(res.status).toBe(500);
      expect(caught.message).toMatch(/context\.where is read-only/);
      expect(await remainingIds()).toEqual([1, 2]);
    });

    test('setting a symbol (Op) key throws', async () => {
      const { res, caught } = await runDestroyWithPre(ctx => {
        ctx.where[Op.and] = [{ org: 10 }];
      });

      expect(res.status).toBe(500);
      expect(caught.message).toMatch(/context\.where is read-only/);
      expect(await remainingIds()).toEqual([1, 2]);
    });

    test('deleting a key throws', async () => {
      const { res, caught } = await runDestroyWithPre(ctx => {
        delete ctx.where.id;
      });

      expect(res.status).toBe(500);
      expect(caught.message).toMatch(/context\.where is read-only/);
      expect(await remainingIds()).toEqual([1, 2]);
    });

    test('Object.assign and Object.defineProperty on it throw', async () => {
      const a = await runDestroyWithPre(ctx => {
        Object.assign(ctx.where, { org: 10 });
      });
      const b = await runDestroyWithPre(ctx => {
        Object.defineProperty(ctx.where, 'org', { value: 10, enumerable: true });
      });

      expect(a.res.status).toBe(500);
      expect(b.res.status).toBe(500);
      expect(a.caught.message).toMatch(/context\.where is read-only/);
      expect(b.caught.message).toMatch(/context\.where is read-only/);
      expect(await remainingIds()).toEqual([1, 2]);
    });

    test('nested objects and arrays are read-only too', async () => {
      const runScoped = async pre => {
        let caught;
        const app = buildApp(a =>
          a.use(
            '/docs',
            destroy(
              Doc,
              {
                pre: ctx => {
                  try {
                    pre(ctx);
                  } catch (err) {
                    caught = err;
                    throw err;
                  }
                },
              },
              { where: { org: { [Op.in]: [10, 20] } } },
            ),
          ),
        );
        const res = await request(app).delete('/docs/2');
        return { res, caught };
      };

      const push = await runScoped(ctx => ctx.where[Op.and].push({ org: 10 }));
      const nestedSet = await runScoped(ctx => {
        ctx.where[Op.and][1].org = 10;
      });
      const deepSet = await runScoped(ctx => {
        ctx.where[Op.and][0].org[Op.in][0] = 99;
      });

      for (const { res, caught } of [push, nestedSet, deepSet]) {
        expect(res.status).toBe(500);
        expect(caught.message).toMatch(/context\.where is read-only/);
      }
      expect(await remainingIds()).toEqual([1, 2]);
    });

    test('bulk delete pre hooks get a read-only where too', async () => {
      let caught;
      const app = buildApp(a =>
        a.use(
          '/users',
          single(User, {
            related: [
              {
                model: Doc,
                operations: ['delete'],
                perOperation: {
                  delete: {
                    allowBulkDelete: true,
                    pre: ctx => {
                      try {
                        ctx.where.org = 10;
                      } catch (err) {
                        caught = err;
                        throw err;
                      }
                    },
                  },
                },
              },
            ],
          }),
        ),
      );

      const res = await request(app).delete('/users/1/docs?confirm=true');

      expect(res.status).toBe(500);
      expect(caught.message).toMatch(/context\.where is read-only/);
      expect(await remainingIds()).toEqual([1, 2]);
    });

    test('a change in a post hook throws and rolls the delete back', async () => {
      const app = buildApp(a =>
        a.use(
          '/docs',
          destroy(Doc, {
            post: ctx => {
              ctx.where.org = 10;
            },
          }),
        ),
      );

      const res = await request(app).delete('/docs/2');

      expect(res.status).toBe(500);
      expect(await remainingIds()).toEqual([1, 2]);
    });

    test('reading, copying and querying with context.where still work', async () => {
      let observed;
      const app = buildApp(a =>
        a.use(
          '/docs',
          destroy(
            Doc,
            {
              pre: async ctx => {
                const copy = { ...ctx.where };
                copy.extra = true; // a copy is an ordinary, writable object
                observed = {
                  same: ctx.where === ctx.where,
                  json: JSON.parse(JSON.stringify(ctx.where)),
                  andIsArray: Array.isArray(ctx.where[Op.and]),
                  andLength: ctx.where[Op.and].length,
                  matching: await Doc.count({
                    where: ctx.where,
                    transaction: ctx.transaction,
                  }),
                  copyExtra: copy.extra,
                };
              },
            },
            { where: { org: 20 } },
          ),
        ),
      );

      const res = await request(app).delete('/docs/2');

      expect(res.status).toBe(200);
      expect(observed).toEqual({
        same: true,
        json: {},
        andIsArray: true,
        andLength: 2,
        matching: 1,
        copyExtra: true,
      });
      expect(await remainingIds()).toEqual([1]);
    });
  });
  describe('on every operation', () => {
    // Each operation, its request, and how to mount it with a pre hook.
    const OPERATIONS = [
      ['list', pre => a => a.use('/docs', list(Doc, { pre })), r => r.get('/docs')],
      [
        'search',
        pre => a => a.use('/docs', search(Doc, { pre })),
        r => r.post('/docs/search').send({}),
      ],
      ['single', pre => a => a.use('/docs', single(Doc, { pre })), r => r.get('/docs/1')],
      [
        'create',
        pre => a => a.use('/docs', create(Doc, { pre })),
        r => r.post('/docs').send({ org: 30 }),
      ],
      [
        'update',
        pre => a => a.use('/docs', update(Doc, { pre })),
        r => r.put('/docs/1').send({ org: 30 }),
      ],
      [
        'patch',
        pre => a => a.use('/docs', patch(Doc, { pre })),
        r => r.patch('/docs/1').send({ org: 30 }),
      ],
      ['destroy', pre => a => a.use('/docs', destroy(Doc, { pre })), r => r.delete('/docs/1')],
      [
        'action',
        pre => a =>
          a.use(
            '/docs',
            action(Doc, {
              path: '/touch',
              public: true,
              method: 'post',
              pre,
              handler: async ctx => {
                await ctx.model.update({ org: 30 }, { where: {}, transaction: ctx.transaction });
                return { success: true };
              },
            }),
          ),
        r => r.post('/docs/touch'),
      ],
    ];

    const snapshot = async () =>
      (await Doc.findAll({ order: [['id', 'ASC']] })).map(d => [d.id, d.org]);

    const runWithPre = async (mountWithPre, send, change) => {
      let caught;
      const app = buildApp(
        mountWithPre(ctx => {
          try {
            change(ctx);
          } catch (err) {
            caught = err;
            throw err;
          }
        }),
      );
      const res = await send(request(app));
      return { res, caught };
    };

    test.each(OPERATIONS)(
      '%s: assigning context.where throws the read-only error',
      async (_name, mount, send) => {
        const before = await snapshot();

        const { res, caught } = await runWithPre(mount, send, ctx => {
          ctx.where = { org: 10 };
        });

        expect(res.status).toBe(500);
        expect(caught).toBeInstanceOf(Error);
        expect(caught.message).toMatch(/context\.where is read-only/);
        expect(await snapshot()).toEqual(before);
      },
    );

    test.each(OPERATIONS)(
      '%s: setting a key in context.where throws and changes nothing',
      async (name, mount, send) => {
        const before = await snapshot();

        const { res, caught } = await runWithPre(mount, send, ctx => {
          ctx.where.org = 10;
        });

        expect(res.status).toBe(500);
        expect(caught).toBeInstanceOf(Error);
        if (name === 'destroy') {
          expect(caught.message).toMatch(/context\.where is read-only/);
        } else {
          // Only delete sets context.where; elsewhere it is undefined.
          expect(caught).toBeInstanceOf(TypeError);
        }
        expect(await snapshot()).toEqual(before);
      },
    );

    test.each(OPERATIONS)(
      '%s: without a change, the operation succeeds',
      async (_name, mount, send) => {
        const { res } = await runWithPre(mount, send, ctx => {
          void ctx.where;
        });

        expect(res.status).toBeLessThan(300);
      },
    );
  });
});
