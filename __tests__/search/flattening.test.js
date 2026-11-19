const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const { search } = require('../../src');

describe('Response Flattening', () => {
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
      }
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
      },
      {
        timestamps: false,
        tableName: 'person_names',
      }
    );

    // Associations
    Person.hasMany(PersonNames, { foreignKey: 'person_id', as: 'Names' });
    PersonNames.belongsTo(Person, { foreignKey: 'person_id', as: 'Person' });

    // Scope with include
    Person.addScope('withNames', {
      include: [
        {
          model: PersonNames,
          as: 'Names',
          required: true,
        },
      ],
    });

    await sequelize.sync({ force: true });

    const app = express();
    app.use(bodyParser.json());

    return { sequelize, Person, PersonNames, app };
  }

  async function seedData(Person, PersonNames) {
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

    await PersonNames.create({
      person_id: person1.id,
      first_name: 'John',
      last_name: 'Doe',
      age: 30,
      is_preferred: true,
    });

    await PersonNames.create({
      person_id: person2.id,
      first_name: 'Jane',
      last_name: 'Smith',
      age: 25,
      is_preferred: false,
    });

    await PersonNames.create({
      person_id: person3.id,
      first_name: 'Bob',
      last_name: 'Johnson',
      age: 35,
      is_preferred: true,
    });

    return { person1, person2, person3 };
  }

  describe('Search API with Flattening', () => {
    test('supports flattening in search endpoint', async () => {
      const ctx = await buildAppAndModels();
      const { Person, PersonNames, app } = ctx;
      await seedData(Person, PersonNames);

      app.use(
        '/persons/search',
        search(
          Person,
          {
            path: '/',
            flattening: {
              model: PersonNames,
              as: 'Names',
              attributes: ['first_name', ['last_name', 'surname']],
            },
          },
          {
            include: [{ model: PersonNames, as: 'Names', required: true }],
          }
        )
      );

      const res = await request(app)
        .post('/persons/search')
        .send({
          filtering: {
            first_name: { icontains: 'jo' },
          },
          ordering: [{ orderby: 'surname', direction: 'ASC' }],
        });

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].surname).toBe('Doe'); // John Doe
    });

    test('search filters by aliased flattened fields', async () => {
      const ctx = await buildAppAndModels();
      const { Person, PersonNames, app } = ctx;
      await seedData(Person, PersonNames);

      app.use(
        '/persons/search',
        search(
          Person,
          {
            path: '/',
            flattening: {
              model: PersonNames,
              as: 'Names',
              attributes: [['age', 'person_age']],
            },
          },
          {
            include: [{ model: PersonNames, as: 'Names', required: true }],
          }
        )
      );

      const res = await request(app)
        .post('/persons/search')
        .send({
          filtering: {
            person_age: { gte: 30 },
          },
        });

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2); // John (30) and Bob (35)
      expect(res.body.data.every((person) => person.person_age >= 30)).toBe(
        true
      );
    });

    test('search supports comprehensive filtering operations on flattened fields', async () => {
      const ctx = await buildAppAndModels();
      const { Person, PersonNames, app } = ctx;
      await seedData(Person, PersonNames);

      app.use(
        '/persons/search',
        search(
          Person,
          {
            path: '/',
            flattening: {
              model: PersonNames,
              as: 'Names',
              attributes: ['first_name', 'last_name', 'age', 'is_preferred'],
            },
          },
          {
            include: [{ model: PersonNames, as: 'Names', required: true }],
          }
        )
      );

      // Test set operations in search
      const setRes = await request(app)
        .post('/persons/search')
        .send({
          filtering: {
            age: { in: [25, 30] },
            is_preferred: { is_true: true },
          },
        });

      expect(setRes.status).toBe(200);
      expect(setRes.body.data).toHaveLength(1); // Only John (30, preferred)
      expect(setRes.body.data[0].first_name).toBe('John');

      // Test string operations in search
      const stringRes = await request(app)
        .post('/persons/search')
        .send({
          filtering: {
            first_name: { starts_with: 'J' },
            last_name: { not_contains: 'Smith' },
          },
        });

      expect(stringRes.status).toBe(200);
      expect(stringRes.body.data).toHaveLength(1); // Only John (Jane has Smith)
      expect(stringRes.body.data[0].first_name).toBe('John');

      // Test complex combination in search
      const complexRes = await request(app)
        .post('/persons/search')
        .send({
          filtering: {
            age: { gte: 25, lt: 35 },
            first_name: { not_in: ['Bob'] },
            is_preferred: { is_true: true }, // Match preferred names
          },
        });

      expect(complexRes.status).toBe(200);
      expect(complexRes.body.data).toHaveLength(1); // Only John matches (Jane isn't preferred)
      expect(complexRes.body.data[0].first_name).toBe('John');
    });
  });
});
