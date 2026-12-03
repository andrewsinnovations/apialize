const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { list, search } = require('../../src');

// List and search filters match what they say:
// - ?field=value is an exact, case-sensitive match; `_` and `%` are literal.
// - :ieq is LOWER(column) = LOWER(value), with `_` and `%` literal.
// - contains / startsWith / endsWith match `_` and `%` literally and are
//   case-sensitive; the `i` forms ignore case.
// - an unknown operator is a 400 instead of being ignored.

describe('list and search filter matching', () => {
  let sequelize;
  let Item;
  let Tag;
  let app;

  beforeAll(async () => {
    sequelize = createTestDb();
    Tag = sequelize.define(
      'Tag',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true },
        name: { type: DataTypes.STRING(50), allowNull: false },
      },
      { tableName: 'fm_tags', timestamps: false },
    );
    Item = sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true },
        name: { type: DataTypes.STRING(50), allowNull: false },
        note: { type: DataTypes.STRING(50), allowNull: true },
        tag_id: { type: DataTypes.INTEGER, allowNull: true },
      },
      { tableName: 'fm_items', timestamps: false },
    );
    Item.belongsTo(Tag, { as: 'tag', foreignKey: 'tag_id' });
    await sequelize.sync({ force: true });
    await Tag.bulkCreate([
      { id: 1, name: 'Sale_A' },
      { id: 2, name: 'SaleXA' },
    ]);
    await Item.bulkCreate([
      { id: 1, name: 'AB_1', note: 'x', tag_id: 1 },
      { id: 2, name: 'ABX1', note: 'y', tag_id: 2 },
      { id: 3, name: 'ab_1', note: null, tag_id: 1 },
      { id: 4, name: '50%off', note: 'x', tag_id: 2 },
      { id: 5, name: '50 off', note: 'z', tag_id: null },
    ]);

    app = express();
    app.use(bodyParser.json());
    app.use('/items', list(Item, {}, { include: [{ model: Tag, as: 'tag' }] }));
    app.use('/items', search(Item, {}, { include: [{ model: Tag, as: 'tag' }] }));
  });

  afterAll(async () => {
    await sequelize.close();
  });

  const listIds = async query => {
    const res = await request(app).get(`/items?${query}&api:orderBy=id`);
    expect(res.status).toBe(200);
    return res.body.data.map(row => row.id);
  };
  const searchIds = async filtering => {
    const res = await request(app)
      .post('/items/search')
      .send({ filtering, ordering: { orderBy: 'id' } });
    expect(res.status).toBe(200);
    return res.body.data.map(row => row.id);
  };

  const cases = [
    ['equality is exact', 'name=AB_1', { name: 'AB_1' }, [1]],
    ['equality is case-sensitive', 'name=ab_1', { name: 'ab_1' }, [3]],
    ['% in an equality is literal', 'name=%25', { name: '%' }, []],
    ['ieq ignores case only', 'name:ieq=ab_1', { name: { ieq: 'ab_1' } }, [1, 3]],
    ['contains: _ is literal', 'name:contains=B_', { name: { contains: 'B_' } }, [1]],
    ['contains is case-sensitive', 'name:contains=b_', { name: { contains: 'b_' } }, [3]],
    ['contains: % is literal', 'name:contains=0%25', { name: { contains: '0%' } }, [4]],
    ['icontains: _ is literal', 'name:icontains=B_', { name: { icontains: 'B_' } }, [1, 3]],
    ['notContains', 'name:notContains=B_', { name: { notContains: 'B_' } }, [2, 3, 4, 5]],
    ['notIcontains', 'name:notIcontains=b_', { name: { notIcontains: 'b_' } }, [2, 4, 5]],
    ['startsWith: _ is literal', 'name:startsWith=AB_', { name: { startsWith: 'AB_' } }, [1]],
    ['notStartsWith', 'name:notStartsWith=AB_', { name: { notStartsWith: 'AB_' } }, [2, 3, 4, 5]],
    ['endsWith: _ is literal', 'name:endsWith=_1', { name: { endsWith: '_1' } }, [1, 3]],
    ['notEndsWith', 'name:notEndsWith=_1', { name: { notEndsWith: '_1' } }, [2, 4, 5]],
    [
      'two text operators on one field',
      'name:startsWith=50&name:endsWith=off',
      { name: { startsWith: '50', endsWith: 'off' } },
      [4, 5],
    ],
    [
      'text operators on two fields',
      'name:contains=0&note:contains=x',
      { name: { contains: '0' }, note: { contains: 'x' } },
      [4],
    ],
    ['an included column: exact equality', 'tag.name=Sale_A', { 'tag.name': 'Sale_A' }, [1, 3]],
    [
      'an included column: ieq and contains are literal',
      'tag.name:ieq=sale_a&tag.name:contains=e_',
      { 'tag.name': { ieq: 'sale_a', contains: 'e_' } },
      [1, 3],
    ],
  ];

  test.each(cases)('list: %s', async (_n, query, _filtering, expected) => {
    expect(await listIds(query)).toEqual(expected);
  });

  test.each(cases)('search: %s', async (_n, _query, filtering, expected) => {
    expect(await searchIds(filtering)).toEqual(expected);
  });

  describe('an unknown operator is a 400', () => {
    test('list', async () => {
      const res = await request(app).get('/items?name:greaterThan=A');

      expect(res.status).toBe(400);
    });

    test('search', async () => {
      const res = await request(app)
        .post('/items/search')
        .send({ filtering: { name: { greaterThan: 'A' } } });

      expect(res.status).toBe(400);
    });

    test('formatError receives INVALID_QUERY with the operator named', async () => {
      let seen;
      const a = express();
      a.use(
        '/items',
        list(Item, {
          formatError: error => {
            seen = error;
            return undefined;
          },
        }),
      );

      await request(a).get('/items?name:bogus=1');

      expect(seen).toMatchObject({ code: 'INVALID_QUERY' });
      expect(seen.reason).toMatch(/Unknown operator 'bogus' on 'name'/);
    });
  });
});
