const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const {
  create,
  _update,
  _patch,
  _list,
  _search,
  _single,
} = require('../../src');

describe('auto_relation_id_mapping feature', () => {
  let sequelize;

  afterEach(async () => {
    if (sequelize) {
      await sequelize.close();
      sequelize = null;
    }
  });

  async function buildAppAndModels() {
    sequelize = new Sequelize('sqlite::memory:', { logging: false });

    // Artist model with apialize_id configured
    const Artist = sequelize.define(
      'Artist',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        external_id: {
          type: DataTypes.STRING(50),
          unique: true,
          allowNull: false,
        },
        name: { type: DataTypes.STRING(100), allowNull: false },
      },
      {
        tableName: 'artists',
        timestamps: false,
        apialize: {
          apialize_id: 'external_id',
        },
      }
    );

    // Album model with apialize_id configured
    const Album = sequelize.define(
      'Album',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        external_id: {
          type: DataTypes.STRING(50),
          unique: true,
          allowNull: false,
        },
        title: { type: DataTypes.STRING(100), allowNull: false },
        artist_id: { type: DataTypes.INTEGER, allowNull: false },
      },
      {
        tableName: 'albums',
        timestamps: false,
        apialize: {
          apialize_id: 'external_id',
        },
      }
    );

    // Song model without apialize_id configured
    const Song = sequelize.define(
      'Song',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        external_id: {
          type: DataTypes.STRING(50),
          unique: true,
          allowNull: false,
        },
        title: { type: DataTypes.STRING(100), allowNull: false },
        album_id: { type: DataTypes.INTEGER, allowNull: false },
        artist_id: { type: DataTypes.INTEGER, allowNull: false },
      },
      { tableName: 'songs', timestamps: false }
    );

    // Set up associations
    Album.belongsTo(Artist, { as: 'artist', foreignKey: 'artist_id' });
    Artist.hasMany(Album, { as: 'albums', foreignKey: 'artist_id' });

    Song.belongsTo(Album, { as: 'album', foreignKey: 'album_id' });
    Album.hasMany(Song, { as: 'songs', foreignKey: 'album_id' });

    Song.belongsTo(Artist, { as: 'artist', foreignKey: 'artist_id' });
    Artist.hasMany(Song, { as: 'songs', foreignKey: 'artist_id' });

    await sequelize.sync({ force: true });

    const app = express();
    app.use(bodyParser.json());

    return { sequelize, Artist, Album, Song, app };
  }

  async function seedData(Artist, Album, Song) {
    const [artist1, artist2] = await Artist.bulkCreate(
      [
        { external_id: 'artist-beethoven', name: 'Ludwig van Beethoven' },
        { external_id: 'artist-mozart', name: 'Wolfgang Amadeus Mozart' },
      ],
      { returning: true }
    );

    const [album1, album2, album3] = await Album.bulkCreate(
      [
        {
          external_id: 'album-sym5',
          title: 'Symphony No. 5',
          artist_id: artist1.id,
        },
        {
          external_id: 'album-sym9',
          title: 'Symphony No. 9',
          artist_id: artist1.id,
        },
        {
          external_id: 'album-req',
          title: 'Requiem',
          artist_id: artist2.id,
        },
      ],
      { returning: true }
    );

    await Song.bulkCreate([
      {
        external_id: 'song-sym5-1',
        title: 'Symphony No. 5 - Movement 1',
        album_id: album1.id,
        artist_id: artist1.id,
      },
      {
        external_id: 'song-sym5-2',
        title: 'Symphony No. 5 - Movement 2',
        album_id: album1.id,
        artist_id: artist1.id,
      },
      {
        external_id: 'song-sym9-1',
        title: 'Symphony No. 9 - Ode to Joy',
        album_id: album2.id,
        artist_id: artist1.id,
      },
      {
        external_id: 'song-req-1',
        title: 'Requiem - Kyrie',
        album_id: album3.id,
        artist_id: artist2.id,
      },
    ]);

    return { artist1, artist2, album1, album2, album3 };
  }

  describe('auto generation from belongsTo with apialize_id', () => {
    test('automatically generates relation_id_mapping for create endpoint', async () => {
      const { Artist, Album, Song, app } = await buildAppAndModels();
      const { artist1 } = await seedData(Artist, Album, Song);

      // Configure create WITHOUT explicit relation_id_mapping
      app.use('/albums', create(Album)); // auto_relation_id_mapping defaults to true

      // Create album using artist external_id
      const res = await request(app).post('/albums').send({
        external_id: 'album-new',
        title: 'New Album',
        artist_id: 'artist-beethoven', // Using external_id
      });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);

      // Verify the album was created with correct internal artist_id
      const createdAlbum = await Album.findOne({
        where: { external_id: 'album-new' },
      });
      expect(createdAlbum).toBeTruthy();
      expect(createdAlbum.artist_id).toBe(artist1.id); // Should be internal ID in DB
    });
  });

  describe('BIGINT primary key handling', () => {
    test('lookupInternalId converts string BIGINT IDs to numbers for validation', async () => {
      sequelize = new Sequelize('sqlite::memory:', { logging: false });

      // Model with BIGINT primary key (simulating PostgreSQL behavior)
      const Category = sequelize.define(
        'Category',
        {
          id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
          external_id: {
            type: DataTypes.STRING(50),
            unique: true,
            allowNull: false,
          },
          name: { type: DataTypes.STRING(100), allowNull: false },
        },
        {
          tableName: 'categories',
          timestamps: false,
          apialize: {
            apialize_id: 'external_id',
          },
        }
      );

      // Product model referencing Category
      const Product = sequelize.define(
        'Product',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          external_id: {
            type: DataTypes.STRING(50),
            unique: true,
            allowNull: false,
          },
          name: { type: DataTypes.STRING(100), allowNull: false },
          category_id: { type: DataTypes.INTEGER, allowNull: false },
        },
        {
          tableName: 'products',
          timestamps: false,
          apialize: {
            apialize_id: 'external_id',
          },
        }
      );

      Product.belongsTo(Category, {
        as: 'category',
        foreignKey: 'category_id',
      });
      Category.hasMany(Product, { as: 'products', foreignKey: 'category_id' });

      await sequelize.sync({ force: true });

      // Create a category
      const category = await Category.create({
        external_id: 'cat-electronics',
        name: 'Electronics',
      });

      const app = express();
      app.use(bodyParser.json());

      app.use(
        '/products',
        create(Product, {
          auto_relation_id_mapping: true,
        })
      );

      // Create a product using the external ID for category
      const res = await request(app).post('/products').send({
        external_id: 'prod-laptop',
        name: 'Laptop',
        category_id: 'cat-electronics',
      });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);

      // Verify the product was created with correct internal category_id
      const createdProduct = await Product.findOne({
        where: { external_id: 'prod-laptop' },
      });
      expect(createdProduct).toBeTruthy();
      expect(createdProduct.name).toBe('Laptop');
      expect(createdProduct.category_id).toBe(category.id);
    });

    test('handles string ID conversion in lookupInternalId directly', async () => {
      // This test directly validates the lookupInternalId behavior
      // by checking that the returned ID is a number type
      const { lookupInternalId } = require('../../src/operationUtils');

      sequelize = new Sequelize('sqlite::memory:', { logging: false });

      const TestModel = sequelize.define(
        'TestModel',
        {
          id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
          uuid: {
            type: DataTypes.STRING(50),
            unique: true,
            allowNull: false,
          },
        },
        {
          tableName: 'test_models',
          timestamps: false,
        }
      );

      await sequelize.sync({ force: true });

      const record = await TestModel.create({ uuid: 'test-uuid-123' });

      // Test that lookupInternalId returns a number
      const internalId = await lookupInternalId(
        TestModel,
        'uuid',
        'test-uuid-123'
      );

      expect(internalId).toBe(record.id);
      expect(typeof internalId).toBe('number');
    });

    test('lookupInternalId returns null for non-existent records', async () => {
      const { lookupInternalId } = require('../../src/operationUtils');

      sequelize = new Sequelize('sqlite::memory:', { logging: false });

      const TestModel = sequelize.define(
        'TestModel',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          uuid: {
            type: DataTypes.STRING(50),
            unique: true,
            allowNull: false,
          },
        },
        {
          tableName: 'test_models',
          timestamps: false,
        }
      );

      await sequelize.sync({ force: true });

      const internalId = await lookupInternalId(
        TestModel,
        'uuid',
        'non-existent'
      );

      expect(internalId).toBeNull();
    });
  });
});
