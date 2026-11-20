const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes, _Op } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const { search } = require('../../src');

describe('Response Flattening - Full Include Options Support', () => {
  let sequelize;

  afterEach(async () => {
    if (sequelize) {
      await sequelize.close();
      sequelize = null;
    }
  });

  async function buildAppAndModels() {
    sequelize = createTestDb();

    const Person = sequelize.define(
      'Person',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        external_id: { type: DataTypes.UUID, allowNull: true },
        login: { type: DataTypes.STRING, allowNull: false },
        active: { type: DataTypes.BOOLEAN, defaultValue: true },
      },
      {
        timestamps: false,
        tableName: 'persons',
      },
    );

    const PersonNames = sequelize.define(
      'PersonNames',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        person_id: { type: DataTypes.INTEGER, allowNull: false },
        first_name: { type: DataTypes.STRING, allowNull: true },
        last_name: { type: DataTypes.STRING, allowNull: true },
        age: { type: DataTypes.INTEGER, allowNull: true },
        is_preferred: { type: DataTypes.BOOLEAN, defaultValue: false },
        is_active: { type: DataTypes.BOOLEAN, defaultValue: true },
      },
      {
        timestamps: false,
        tableName: 'person_names',
      },
    );

    const Address = sequelize.define(
      'Address',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        person_name_id: { type: DataTypes.INTEGER, allowNull: false },
        street: { type: DataTypes.STRING, allowNull: true },
        city: { type: DataTypes.STRING, allowNull: true },
      },
      {
        timestamps: false,
        tableName: 'addresses',
      },
    );

    // Associations
    Person.hasMany(PersonNames, { foreignKey: 'person_id', as: 'Names' });
    PersonNames.belongsTo(Person, { foreignKey: 'person_id', as: 'Person' });
    PersonNames.hasMany(Address, {
      foreignKey: 'person_name_id',
      as: 'Addresses',
    });
    Address.belongsTo(PersonNames, {
      foreignKey: 'person_name_id',
      as: 'PersonName',
    });

    await sequelize.sync({ force: true });

    const app = express();
    app.use(bodyParser.json());

    return { sequelize, Person, PersonNames, Address, app };
  }

  async function seedData(Person, PersonNames, Address) {
    const person1 = await Person.create({
      external_id: 'person-123',
      login: 'john.doe@example.com',
      active: true,
    });

    const person2 = await Person.create({
      external_id: 'person-456',
      login: 'jane.smith@example.com',
      active: true,
    });

    const person3 = await Person.create({
      external_id: 'person-789',
      login: 'bob.johnson@example.com',
      active: false,
    });

    const name1 = await PersonNames.create({
      person_id: person1.id,
      first_name: 'John',
      last_name: 'Doe',
      age: 30,
      is_preferred: true,
      is_active: true,
    });

    const name2 = await PersonNames.create({
      person_id: person2.id,
      first_name: 'Jane',
      last_name: 'Smith',
      age: 25,
      is_preferred: false,
      is_active: true,
    });

    const name3 = await PersonNames.create({
      person_id: person3.id,
      first_name: 'Bob',
      last_name: 'Johnson',
      age: 35,
      is_preferred: true,
      is_active: false,
    });

    await Address.create({
      person_name_id: name1.id,
      street: '123 Main St',
      city: 'New York',
    });

    await Address.create({
      person_name_id: name2.id,
      street: '456 Oak Ave',
      city: 'Los Angeles',
    });

    return { person1, person2, person3, name1, name2, name3 };
  }

  describe('Complex Scenarios', () => {
    test('works with search endpoint and all options', async () => {
      const ctx = await buildAppAndModels();
      const { Person, PersonNames, app } = ctx;
      await seedData(Person, PersonNames, ctx.Address);

      app.use(
        '/persons/search',
        search(Person, {
          path: '/',
          flattening: {
            model: PersonNames,
            as: 'Names',
            attributes: ['first_name', 'last_name', 'age'], // Use simple names first
            required: true,
          },
        }),
      );

      const res = await request(app)
        .post('/persons/search')
        .send({
          filtering: {
            age: { gte: 25 },
          },
          ordering: [{ orderby: 'last_name', direction: 'ASC' }],
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toBeDefined();
      expect(res.body.data.length).toBeGreaterThan(0);

      // Verify flattening worked
      const firstPerson = res.body.data[0];
      expect(firstPerson.last_name).toBeDefined();
      expect(firstPerson.first_name).toBeDefined();
      expect(firstPerson.age).toBeDefined();
      expect(firstPerson.Names).toBeUndefined(); // Should be flattened out
    });
  });
});
