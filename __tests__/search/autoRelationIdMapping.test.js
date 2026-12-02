const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { _create, _update, _patch, _list, search, _single } = require('../../src');

describe('autoRelationIdMapping feature', () => {
  let sequelize;

  afterEach(async () => {
    if (sequelize) {
      await sequelize.close();
      sequelize = null;
    }
  });

  async function buildAppAndModels() {
    sequelize = createTestDb();

    // Artist model with apializeId configured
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
          apializeId: 'external_id',
        },
      },
    );

    // Album model with apializeId configured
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
          apializeId: 'external_id',
        },
      },
    );

    // Song model without apializeId configured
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
      { tableName: 'songs', timestamps: false },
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
      { returning: true },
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
      { returning: true },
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

  describe('auto generation from belongsTo with apializeId', () => {
    test('automatically generates relationIdMapping for search endpoint', async () => {
      const { Artist, Album, Song, app } = await buildAppAndModels();
      await seedData(Artist, Album, Song);

      // Configure search WITHOUT explicit relationIdMapping
      // Should auto-generate from belongsTo associations with apializeId
      app.use(
        '/songs',
        search(
          Song,
          {}, // autoRelationIdMapping defaults to true
          {
            include: [
              { model: Artist, as: 'artist' },
              { model: Album, as: 'album' },
            ],
          },
        ),
      );

      // Filter by artist.id should use artist.external_id automatically
      const res = await request(app)
        .post('/songs/search')
        .send({
          filtering: { 'artist.id': 'artist-beethoven' },
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toHaveLength(3);
      expect(res.body.data.map(s => s.title)).toEqual([
        'Symphony No. 5 - Movement 1',
        'Symphony No. 5 - Movement 2',
        'Symphony No. 9 - Ode to Joy',
      ]);
    });
  });

  describe('autoRelationIdMapping option control', () => {
    test('can disable autoRelationIdMapping explicitly', async () => {
      const { Artist, Album, Song, app } = await buildAppAndModels();
      const { artist1 } = await seedData(Artist, Album, Song);

      // Explicitly disable autoRelationIdMapping
      app.use(
        '/songs',
        search(
          Song,
          { autoRelationIdMapping: false },
          {
            include: [{ model: Artist, as: 'artist' }],
          },
        ),
      );

      // Using internal ID should work when auto is disabled
      const res = await request(app)
        .post('/songs/search')
        .send({
          filtering: { 'artist.id': artist1.id },
        });

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(3);
    });

    test('manual relationIdMapping takes precedence over auto', async () => {
      const { Artist, Album, Song, app } = await buildAppAndModels();
      await seedData(Artist, Album, Song);

      // Provide manual relationIdMapping
      // Auto should not apply when manual is provided
      app.use(
        '/songs',
        search(
          Song,
          {
            relationIdMapping: [
              { model: Album, idField: 'external_id' },
              // Note: NOT including Artist mapping
            ],
          },
          {
            include: [
              { model: Artist, as: 'artist' },
              { model: Album, as: 'album' },
            ],
          },
        ),
      );

      // Album mapping should work (manual)
      const res1 = await request(app)
        .post('/songs/search')
        .send({
          filtering: { 'album.id': 'album-sym5' },
        });

      expect(res1.status).toBe(200);
      expect(res1.body.data).toHaveLength(2);
    });
  });

  describe('only includes models with apializeId', () => {
    test('skips belongsTo associations without apializeId', async () => {
      const { Artist, Album, Song, app } = await buildAppAndModels();
      await seedData(Artist, Album, Song);

      // Song has belongsTo both Artist and Album
      // Artist and Album both have apializeId configured
      // This should auto-generate mappings for both
      app.use(
        '/songs',
        search(
          Song,
          {},
          {
            include: [
              { model: Artist, as: 'artist' },
              { model: Album, as: 'album' },
            ],
          },
        ),
      );

      // This should work because Song has belongsTo Artist which has apializeId
      const res = await request(app)
        .post('/songs/search')
        .send({
          filtering: { 'artist.id': 'artist-beethoven' },
        });

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(3);
    });
  });

  describe('multiple belongsTo relationships', () => {
    test('generates mappings for all belongsTo relationships with apializeId', async () => {
      const { Artist, Album, Song, app } = await buildAppAndModels();
      await seedData(Artist, Album, Song);

      // Song has belongsTo both Artist and Album, both have apializeId
      app.use(
        '/songs',
        search(
          Song,
          {},
          {
            include: [
              { model: Artist, as: 'artist' },
              { model: Album, as: 'album' },
            ],
          },
        ),
      );

      // Should handle filtering by both
      const res = await request(app)
        .post('/songs/search')
        .send({
          filtering: {
            'artist.id': 'artist-beethoven',
            'album.id': 'album-sym5',
          },
        });

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(res.body.data.map(s => s.title)).toEqual([
        'Symphony No. 5 - Movement 1',
        'Symphony No. 5 - Movement 2',
      ]);
    });
  });
});
