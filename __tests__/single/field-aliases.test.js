const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const {
  _list,
  _search,
  single,
  _create,
  _update,
  _patch,
} = require('../../src');

describe('Field Aliases', () => {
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
        person_name: { type: DataTypes.STRING, allowNull: false },
        person_age: { type: DataTypes.INTEGER, allowNull: true },
        person_email: { type: DataTypes.STRING, allowNull: true },
        active: { type: DataTypes.BOOLEAN, defaultValue: true },
      },
      {
        timestamps: false,
        tableName: 'persons',
      }
    );

    await sequelize.sync({ force: true });

    const app = express();
    app.use(bodyParser.json());

    return { sequelize, Person, app };
  }

  async function seedData(Person) {
    await Person.create({
      person_name: 'John Doe',
      person_age: 30,
      person_email: 'john@example.com',
      active: true,
    });

    await Person.create({
      person_name: 'Jane Smith',
      person_age: 25,
      person_email: 'jane@example.com',
      active: true,
    });

    await Person.create({
      person_name: 'Bob Johnson',
      person_age: 35,
      person_email: 'bob@example.com',
      active: false,
    });
  }

  describe('Single Operation', () => {
    it('should return data with aliased field names', async () => {
      const { Person, app } = await buildAppAndModels();
      await seedData(Person);

      const aliases = {
        name: 'person_name',
        age: 'person_age',
        email: 'person_email',
      };

      app.use('/persons', single(Person, { aliases }));

      const response = await request(app).get('/persons/1');

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.record).toHaveProperty('name', 'John Doe');
      expect(response.body.record).toHaveProperty('age', 30);
      expect(response.body.record).toHaveProperty('email', 'john@example.com');
      expect(response.body.record).not.toHaveProperty('person_name');
      expect(response.body.record).not.toHaveProperty('person_age');
      expect(response.body.record).not.toHaveProperty('person_email');
    });
  });
});
