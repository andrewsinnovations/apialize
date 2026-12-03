const { DataTypes } = require('sequelize');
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

// Allow and block lists are checked against the model when the route is set
// up: a name that is not a field of the model throws, so a misspelled entry in
// a block list cannot silently block nothing. Lists set as createApialize
// defaults are shared by every model and are not checked.

describe('allow and block lists name fields of the model', () => {
  let sequelize;
  let Item;
  let Tag;

  beforeAll(() => {
    sequelize = createTestDb();
    Tag = sequelize.define(
      'Tag',
      { id: { type: DataTypes.INTEGER, primaryKey: true }, label: DataTypes.STRING },
      { tableName: 'flv_tags', timestamps: false },
    );
    Item = sequelize.define(
      'Item',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true },
        name: DataTypes.STRING,
        password: DataTypes.STRING,
        createdBy: { type: DataTypes.INTEGER, field: 'created_by' },
        tag_id: DataTypes.INTEGER,
      },
      { tableName: 'flv_items', timestamps: false },
    );
    Item.belongsTo(Tag, { as: 'tag', foreignKey: 'tag_id' });
  });

  afterAll(async () => {
    await sequelize.close();
  });

  describe('an unknown name throws at setup', () => {
    test.each([
      ['create', 'blockedFields', () => create(Item, { blockedFields: ['pasword'] })],
      ['create', 'allowedFields', () => create(Item, { allowedFields: ['name', 'nmae'] })],
      ['update', 'blockedFields', () => update(Item, { blockedFields: ['pasword'] })],
      ['patch', 'blockedFields', () => patch(Item, { blockedFields: ['pasword'] })],
      ['list', 'allowFilteringOn', () => list(Item, { allowFilteringOn: ['nmae'] })],
      ['list', 'blockFilteringOn', () => list(Item, { blockFilteringOn: ['pasword'] })],
      ['search', 'allowOrderingOn', () => search(Item, { allowOrderingOn: ['nmae'] })],
      ['search', 'blockOrderingOn', () => search(Item, { blockOrderingOn: ['pasword'] })],
      ['single', 'blockFilteringOn', () => single(Item, { blockFilteringOn: ['pasword'] })],
      ['destroy', 'blockFilteringOn', () => destroy(Item, { blockFilteringOn: ['pasword'] })],
    ])('%s: %s', (operation, option, build) => {
      expect(build).toThrow(`[${operation}] ${option} names`);
    });

    test('the message names each unknown field and the model', () => {
      expect(() => create(Item, { blockedFields: ['pasword', 'name', 'secert'] })).toThrow(
        "[create] blockedFields names 'pasword', 'secert', which are not fields of Item",
      );
    });

    test('a list in the model apialize config is checked', () => {
      const Configured = sequelize.define(
        'Configured',
        { id: { type: DataTypes.INTEGER, primaryKey: true }, name: DataTypes.STRING },
        { tableName: 'flv_configured', timestamps: false },
      );
      Configured.options.apialize = { create: { default: { blockedFields: ['pasword'] } } };

      expect(() => create(Configured)).toThrow(/blockedFields names 'pasword'/);
      expect(() => crud(Configured)).toThrow(/blockedFields names 'pasword'/);
    });

    test('a related route list is checked against the related model', () => {
      const build = () =>
        single(Tag, {
          related: [
            {
              model: Item,
              operations: ['delete'],
              perOperation: { delete: { allowBulkDelete: true, blockFilteringOn: ['pasword'] } },
            },
          ],
        });

      expect(build).toThrow(/blockFilteringOn names 'pasword', which is not a field of Item/);
    });
  });

  describe('known names', () => {
    test('an attribute, its database column and an alias are accepted', () => {
      expect(() =>
        create(Item, {
          aliases: { title: 'name' },
          blockedFields: ['password', 'created_by', 'createdBy', 'title'],
        }),
      ).not.toThrow();
    });

    test('filtering and ordering lists may name a related model path', () => {
      expect(() =>
        list(
          Item,
          {
            allowFilteringOn: ['name', 'tag.label', '$tag.label$'],
            allowOrderingOn: ['tag.label'],
          },
          { include: [{ model: Tag, as: 'tag' }] },
        ),
      ).not.toThrow();
    });

    test('filtering and ordering lists may name a flattened field by its exposed name', () => {
      expect(() =>
        list(
          Item,
          {
            flattening: { model: Tag, as: 'tag', attributes: [['label', 'tag_label']] },
            allowFilteringOn: ['tag_label'],
            allowOrderingOn: ['tag_label'],
          },
          { include: [{ model: Tag, as: 'tag' }] },
        ),
      ).not.toThrow();
    });

    test('a renamed flattened field is not known by its original name', () => {
      // Clients filter by tag_label; blocking label would block nothing.
      expect(() =>
        list(Item, {
          flattening: { model: Tag, as: 'tag', attributes: [['label', 'tag_label']] },
          blockFilteringOn: ['label'],
        }),
      ).toThrow("[list] blockFilteringOn names 'label', which is not a field of Item");
    });

    test('write lists may not name a related model path', () => {
      expect(() => create(Item, { blockedFields: ['tag.label'] })).toThrow(/blockedFields names/);
    });

    test('an empty list is accepted', () => {
      expect(() => list(Item, { allowFilteringOn: [] })).not.toThrow();
    });
  });

  describe('aliases', () => {
    test('an alias must map to a field of the model', () => {
      expect(() => list(Item, { aliases: { title: 'nmae' } })).toThrow(
        "[list] aliases maps 'title' to 'nmae', which is not a field of Item",
      );
    });

    test('an alias may map to an attribute, a column, a flattened field or a path', () => {
      expect(() =>
        list(
          Item,
          {
            flattening: { model: Tag, as: 'tag', attributes: [['label', 'tag_label']] },
            aliases: {
              title: 'name',
              creator: 'created_by',
              tagLabel: 'tag_label',
              tagName: 'tag.label',
            },
          },
          { include: [{ model: Tag, as: 'tag' }] },
        ),
      ).not.toThrow();
    });

    test('an alias on a write operation is checked', () => {
      expect(() => create(Item, { aliases: { title: 'nmae' } })).toThrow(/aliases maps 'title'/);
    });
  });

  describe('flattening', () => {
    test('a flattened attribute must be a field of the flattened model', () => {
      expect(() =>
        list(Item, { flattening: { model: Tag, as: 'tag', attributes: ['lable'] } }),
      ).toThrow("[list] flattening names 'lable', which is not a field of Tag");
    });

    test('a renamed attribute is checked by its original name', () => {
      expect(() =>
        list(Item, { flattening: { model: Tag, as: 'tag', attributes: [['lable', 'tag_label']] } }),
      ).toThrow(/flattening names 'lable'/);
    });
  });

  describe('createApialize defaults', () => {
    test('a default list may name fields a model does not have', () => {
      const apialize = createApialize({
        default: { blockFilteringOn: ['organization_id'], blockedFields: ['organization_id'] },
      });

      expect(() => apialize.crud(Item)).not.toThrow();
    });

    test('default aliases may map to fields a model does not have', () => {
      const apialize = createApialize({ default: { aliases: { org: 'organization_id' } } });

      expect(() => apialize.list(Item)).not.toThrow();
    });

    test('a call-site list replacing the default is checked', () => {
      const apialize = createApialize({ default: { blockedFields: ['organization_id'] } });

      expect(() => apialize.create(Item, { blockedFields: ['pasword'] })).toThrow(
        /blockedFields names 'pasword'/,
      );
    });
  });

  test('a records function has no model to check against', () => {
    const fetchItems = () => [];

    expect(() => list(fetchItems, { allowFilteringOn: ['anything'] })).not.toThrow();
  });
});
