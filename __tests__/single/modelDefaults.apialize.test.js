const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { single, create, _list, _update, _patch, _destroy, _search } = require('../../src');

describe('Model-based apialize configuration', () => {
  let sequelize;
  let TestModel;
  let app;

  beforeAll(async () => {
    sequelize = createTestDb();

    // Test model with apialize configuration at the model level
    TestModel = sequelize.define(
      'TestModel',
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
        name: {
          type: DataTypes.STRING(100),
          allowNull: false,
        },
        category: {
          type: DataTypes.STRING(50),
          allowNull: true,
        },
      },
      {
        tableName: 'test_models',
        timestamps: false,
        apialize: {
          default: {
            // Applied to all operations by default
            idMapping: 'external_id',
          },
          list: {
            default: {
              // Applied to list operations
              defaultPageSize: 50,
              defaultOrderBy: 'name',
            },
          },
          single: {
            default: {
              // Applied to single operations
              paramName: 'external_id',
            },
          },
          create: {
            default: {
              validate: true,
            },
          },
        },
      },
    );

    await sequelize.sync({ force: true });
  });

  beforeEach(async () => {
    await TestModel.destroy({ where: {} });
    app = express();
    app.use(bodyParser.json());
  });

  describe('default configuration (applied to all operations)', () => {
    test('should use idMapping from model default for single operation', async () => {
      app.use('/items', create(TestModel, { allowedClientKeys: ['external_id'] }));
      app.use('/items', single(TestModel));

      // Create a test record
      const createRes = await request(app)
        .post('/items')
        .send({ name: 'Test Item', external_id: 'ext-123' });

      expect(createRes.status).toBe(201);

      // Fetch the record using external_id (from model config)
      const getRes = await request(app).get('/items/ext-123');
      expect(getRes.status).toBe(200);
      expect(getRes.body).toMatchObject({
        success: true,
        record: { name: 'Test Item', id: 'ext-123' },
      });
      expect(Object.prototype.hasOwnProperty.call(getRes.body.record, 'external_id')).toBe(false);
    });
  });

  describe('operation-specific configuration', () => {
    test('should use paramName from model config for single operation', async () => {
      app.use('/items', create(TestModel, { allowedClientKeys: ['external_id'] }));
      app.use('/items', single(TestModel));

      // Create a test record
      const createRes = await request(app)
        .post('/items')
        .send({ name: 'Test Item', external_id: 'ext-param-test' });

      expect(createRes.status).toBe(201);

      // Single should use paramName: 'external_id' from model config
      const getRes = await request(app).get('/items/ext-param-test');
      expect(getRes.status).toBe(200);
      expect(getRes.body).toMatchObject({
        success: true,
        record: { name: 'Test Item', id: 'ext-param-test' },
      });
    });
  });

  describe('user options override model configuration', () => {
    test('should allow user to override idMapping from model config', async () => {
      // Override model config with explicit idMapping: 'id' for both operations
      app.use('/items', create(TestModel, { idMapping: 'id' }));
      app.use('/items', single(TestModel, { idMapping: 'id', paramName: 'id' }));

      // Create a test record
      const createRes = await request(app)
        .post('/items')
        .send({ name: 'Test Item', external_id: 'ext-override' });

      expect(createRes.status).toBe(201);
      const recordId = createRes.body.id;

      // Fetch using internal id instead of external_id
      const getRes = await request(app).get(`/items/${recordId}`);
      expect(getRes.status).toBe(200);
      expect(getRes.body).toMatchObject({
        success: true,
        record: {
          id: recordId,
          name: 'Test Item',
          external_id: 'ext-override',
        },
      });
    });

    test('should allow user to override paramName from model config', async () => {
      app.use('/items', create(TestModel, { paramName: 'id', idMapping: 'id' }));
      // Override model config with explicit paramName: 'id'
      app.use('/items', single(TestModel, { paramName: 'id', idMapping: 'id' }));

      // Create a test record
      const createRes = await request(app)
        .post('/items')
        .send({ name: 'Test Item', external_id: 'ext-param-override' });

      expect(createRes.status).toBe(201);
      const recordId = createRes.body.id;

      // Single should use paramName: 'id' from user options
      const getRes = await request(app).get(`/items/${recordId}`);
      expect(getRes.status).toBe(200);
      expect(getRes.body).toMatchObject({
        success: true,
        record: {
          id: recordId,
          name: 'Test Item',
          external_id: 'ext-param-override',
        },
      });
    });
  });

  describe('related models with three levels of nesting', () => {
    let Country;
    let State;
    let City;
    let Location;

    beforeAll(async () => {
      // Level 1: Country
      Country = sequelize.define(
        'Country',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          country_code: {
            type: DataTypes.STRING(10),
            unique: true,
            allowNull: false,
          },
          name: {
            type: DataTypes.STRING(100),
            allowNull: false,
          },
        },
        {
          tableName: 'countries',
          timestamps: false,
          apialize: {
            default: {
              idMapping: 'country_code',
            },
          },
        },
      );

      // Level 2: State
      State = sequelize.define(
        'State',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          state_code: {
            type: DataTypes.STRING(10),
            unique: true,
            allowNull: false,
          },
          name: {
            type: DataTypes.STRING(100),
            allowNull: false,
          },
          country_id: {
            type: DataTypes.INTEGER,
            allowNull: false,
          },
        },
        {
          tableName: 'states',
          timestamps: false,
          apialize: {
            default: {
              idMapping: 'state_code',
            },
          },
        },
      );

      // Level 3: City
      City = sequelize.define(
        'City',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          city_code: {
            type: DataTypes.STRING(10),
            unique: true,
            allowNull: false,
          },
          name: {
            type: DataTypes.STRING(100),
            allowNull: false,
          },
          state_id: {
            type: DataTypes.INTEGER,
            allowNull: false,
          },
        },
        {
          tableName: 'cities',
          timestamps: false,
          apialize: {
            default: {
              idMapping: 'city_code',
            },
          },
        },
      );

      // Level 4: Location
      Location = sequelize.define(
        'Location',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          location_code: {
            type: DataTypes.STRING(20),
            unique: true,
            allowNull: false,
          },
          name: {
            type: DataTypes.STRING(100),
            allowNull: false,
          },
          city_id: {
            type: DataTypes.INTEGER,
            allowNull: false,
          },
        },
        {
          tableName: 'locations',
          timestamps: false,
          apialize: {
            default: {
              idMapping: 'location_code',
            },
            single: {
              default: {
                paramName: 'location_code',
              },
            },
          },
        },
      );

      // Define associations
      Country.hasMany(State, { foreignKey: 'country_id', as: 'states' });
      State.belongsTo(Country, { foreignKey: 'country_id', as: 'country' });

      State.hasMany(City, { foreignKey: 'state_id', as: 'cities' });
      City.belongsTo(State, { foreignKey: 'state_id', as: 'state' });

      City.hasMany(Location, { foreignKey: 'city_id', as: 'locations' });
      Location.belongsTo(City, { foreignKey: 'city_id', as: 'city' });

      await sequelize.sync({ force: true });
    });

    beforeEach(async () => {
      await Location.destroy({ where: {}, force: true });
      await City.destroy({ where: {}, force: true });
      await State.destroy({ where: {}, force: true });
      await Country.destroy({ where: {}, force: true });
    });

    test('should apply idMapping to three levels of nested related models', async () => {
      const testApp = express();
      testApp.use(bodyParser.json());

      // Create endpoints - rely on model defaults for idMapping
      testApp.use(
        '/locations',
        single(
          Location,
          {},
          {
            include: [
              {
                model: City,
                as: 'city',
                include: [
                  {
                    model: State,
                    as: 'state',
                    include: [
                      {
                        model: Country,
                        as: 'country',
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ),
      );

      // Create test data hierarchy
      const country = await Country.create({
        country_code: 'US',
        name: 'United States',
      });

      const state = await State.create({
        state_code: 'CA',
        name: 'California',
        country_id: country.id,
      });

      const city = await City.create({
        city_code: 'SF',
        name: 'San Francisco',
        state_id: state.id,
      });

      const _location = await Location.create({
        location_code: 'LOC-001',
        name: 'Downtown Office',
        city_id: city.id,
      });

      // Fetch location with all nested relations
      const getRes = await request(testApp).get('/locations/LOC-001');

      expect(getRes.status).toBe(200);
      expect(getRes.body.success).toBe(true);

      // Check that location uses idMapping
      expect(getRes.body.record.id).toBe('LOC-001');
      expect(getRes.body.record.name).toBe('Downtown Office');
      expect(getRes.body.record).not.toHaveProperty('location_code');

      // Check level 1: City uses idMapping
      expect(getRes.body.record.city).toBeDefined();
      expect(getRes.body.record.city.id).toBe('SF');
      expect(getRes.body.record.city.name).toBe('San Francisco');
      expect(getRes.body.record.city).not.toHaveProperty('city_code');

      // Check level 2: State uses idMapping
      expect(getRes.body.record.city.state).toBeDefined();
      expect(getRes.body.record.city.state.id).toBe('CA');
      expect(getRes.body.record.city.state.name).toBe('California');
      expect(getRes.body.record.city.state).not.toHaveProperty('state_code');

      // Check level 3: Country uses idMapping
      expect(getRes.body.record.city.state.country).toBeDefined();
      expect(getRes.body.record.city.state.country.id).toBe('US');
      expect(getRes.body.record.city.state.country.name).toBe('United States');
      expect(getRes.body.record.city.state.country).not.toHaveProperty('country_code');
    });

    test('should handle missing nested relations gracefully', async () => {
      const testApp = express();
      testApp.use(bodyParser.json());

      testApp.use(
        '/locations',
        single(
          Location,
          {},
          {
            include: [
              {
                model: City,
                as: 'city',
                required: false,
                include: [
                  {
                    model: State,
                    as: 'state',
                    required: false,
                  },
                ],
              },
            ],
          },
        ),
      );

      // Create hierarchy without using actual foreign key - just create records
      const country = await Country.create({
        country_code: 'AU',
        name: 'Australia',
      });

      const state = await State.create({
        state_code: 'NSW',
        name: 'New South Wales',
        country_id: country.id,
      });

      const city = await City.create({
        city_code: 'SYD',
        name: 'Sydney',
        state_id: state.id,
      });

      const _location = await Location.create({
        location_code: 'LOC-002',
        name: 'Sydney Office',
        city_id: city.id,
      });

      const getRes = await request(testApp).get('/locations/LOC-002');

      expect(getRes.status).toBe(200);
      expect(getRes.body.success).toBe(true);
      expect(getRes.body.record.id).toBe('LOC-002');
      expect(getRes.body.record.city.id).toBe('SYD');
      expect(getRes.body.record.city.state.id).toBe('NSW');
    });
  });

  describe('custom apialize context', () => {
    test('should use non-default context when apializeContext is specified', async () => {
      const CustomContextModel = sequelize.define(
        'CustomContextModel',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          external_id: {
            type: DataTypes.STRING(50),
            allowNull: false,
          },
          alt_id: {
            type: DataTypes.STRING(50),
            allowNull: false,
          },
          name: {
            type: DataTypes.STRING(100),
            allowNull: false,
          },
        },
        {
          tableName: 'custom_context_model',
          timestamps: false,
          apialize: {
            default: {
              idMapping: 'external_id',
            },
            single: {
              default: {
                paramName: 'external_id',
              },
              alternate: {
                idMapping: 'alt_id',
                paramName: 'alt_id',
              },
            },
          },
        },
      );

      await CustomContextModel.sync({ force: true });

      const testApp = express();
      testApp.use(bodyParser.json());

      // Create endpoint
      testApp.use('/items', create(CustomContextModel));

      // Single endpoint using default context
      testApp.use('/items', single(CustomContextModel));

      // Single endpoint using alternate context
      testApp.use('/alt-items', single(CustomContextModel, { apializeContext: 'alternate' }));

      // Create a test record
      const _item = await CustomContextModel.create({
        external_id: 'EXT-001',
        alt_id: 'ALT-001',
        name: 'Test Item',
      });

      // Fetch using default context (should use external_id)
      const defaultRes = await request(testApp).get('/items/EXT-001');
      expect(defaultRes.status).toBe(200);
      expect(defaultRes.body.record.id).toBe('EXT-001');
      expect(defaultRes.body.record.name).toBe('Test Item');

      // Fetch using alternate context (should use alt_id)
      const altRes = await request(testApp).get('/alt-items/ALT-001');
      expect(altRes.status).toBe(200);
      expect(altRes.body.record.id).toBe('ALT-001');
      expect(altRes.body.record.name).toBe('Test Item');

      // Verify default context doesn't work with alt_id
      const wrongRes = await request(testApp).get('/items/ALT-001');
      expect(wrongRes.status).toBe(404);
    });
  });

  afterAll(async () => {
    await sequelize.close();
  });
});
