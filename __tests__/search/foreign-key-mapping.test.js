const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const { search, _list } = require('../../src');

describe('Foreign Key Mapping with relation_id_mapping', () => {
  let sequelize;

  afterEach(async () => {
    if (sequelize) {
      await sequelize.close();
      sequelize = null;
    }
  });

  describe('basic foreign key mapping', () => {
    let Artist;
    let Album;
    let Song;

    beforeEach(async () => {
      sequelize = createTestDb();

      // Artist model with both id and external_id
      Artist = sequelize.define(
        'Artist',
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
        },
        { tableName: 'artists', timestamps: false },
      );

      // Album model with both id and external_id
      Album = sequelize.define(
        'Album',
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
          title: { type: DataTypes.STRING(100), allowNull: false },
          artist_id: { type: DataTypes.INTEGER, allowNull: false },
        },
        { tableName: 'albums', timestamps: false },
      );

      // Song model with both id and external_id
      Song = sequelize.define(
        'Song',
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
      Song.belongsTo(Artist, { as: 'artist', foreignKey: 'artist_id' });
      Album.hasMany(Song, { as: 'songs', foreignKey: 'album_id' });
      Artist.hasMany(Song, { as: 'songs', foreignKey: 'artist_id' });

      await sequelize.sync({ force: true });

      // Seed test data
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
          { external_id: 'album-req', title: 'Requiem', artist_id: artist2.id },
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
    });

    describe('search endpoint foreign key mapping', () => {
      test('should replace artist_id and album_id with external IDs in search response', async () => {
        const app = express();
        app.use(bodyParser.json());

        app.use(
          '/songs',
          search(Song, {
            relation_id_mapping: [
              { model: Artist, id_field: 'external_id' },
              { model: Album, id_field: 'external_id' },
            ],
          }),
        );

        const response = await request(app).post('/songs/search').send({
          filtering: {}, // Get all songs
        });

        expect(response.status).toBe(200);
        expect(response.body.success).toBe(true);
        expect(response.body.data).toHaveLength(4);

        // Check foreign key mapping
        const song = response.body.data[0];
        expect(song.artist_id).toMatch(/^artist-/);
        expect(song.album_id).toMatch(/^album-/);
      });

      test('should work with filtering and FK mapping together', async () => {
        const app = express();
        app.use(bodyParser.json());

        app.use(
          '/songs',
          search(Song, {
            relation_id_mapping: [
              { model: Artist, id_field: 'external_id' },
              { model: Album, id_field: 'external_id' },
            ],
          }),
        );

        // Filter by title to get specific song
        const response = await request(app)
          .post('/songs/search')
          .send({
            filtering: {
              title: { contains: 'Symphony No. 5' },
            },
          });

        expect(response.status).toBe(200);
        expect(response.body.success).toBe(true);
        expect(response.body.data).toHaveLength(2); // Two movements

        // All returned songs should have FK mapping applied
        for (const song of response.body.data) {
          expect(song.artist_id).toBe('artist-beethoven');
          expect(song.album_id).toBe('album-sym5');
        }
      });
    });
  });

  describe('enhanced foreign key mapping with Sequelize associations', () => {
    test('should work with search endpoint as well', async () => {
      sequelize = createTestDb();

      const Artist = sequelize.define(
        'Artist',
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
        },
        { tableName: 'artists', timestamps: false },
      );

      const Song = sequelize.define(
        'Song',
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
          title: { type: DataTypes.STRING(100), allowNull: false },
          lead_vocalist_id: { type: DataTypes.INTEGER, allowNull: false },
        },
        { tableName: 'songs', timestamps: false },
      );

      // Association with custom foreign key
      Song.belongsTo(Artist, {
        as: 'leadVocalist',
        foreignKey: 'lead_vocalist_id',
      });

      await sequelize.sync({ force: true });

      const artist = await Artist.create({
        external_id: 'vocalist-lennon',
        name: 'John Lennon',
      });

      const _song = await Song.create({
        external_id: 'song-imagine',
        title: 'Imagine',
        lead_vocalist_id: artist.id,
      });

      const app = express();
      app.use(bodyParser.json());

      app.use(
        '/songs',
        search(Song, {
          id_mapping: 'external_id',
          relation_id_mapping: [{ model: Artist, id_field: 'external_id' }],
        }),
      );

      const response = await request(app)
        .post('/songs/search')
        .send({
          filtering: { title: 'Imagine' },
        });

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveLength(1);

      const songData = response.body.data[0];

      // Association-based foreign key should be mapped
      expect(songData.lead_vocalist_id).toBe('vocalist-lennon');
      expect(songData.lead_vocalist_id).not.toBe(artist.id);

      // Root id mapping should work
      expect(songData.id).toBe('song-imagine');
    });
  });
});
