const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const {
  _list,
  _search,
  _single,
  _create,
  update,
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

  describe('Update Operation', () => {
    it('should accept aliased field names in request body', async () => {
      const { Person, app } = await buildAppAndModels();
      await seedData(Person);

      const aliases = {
        name: 'person_name',
        age: 'person_age',
      };

      app.use('/persons', update(Person, { aliases }));

      const response = await request(app).put('/persons/1').send({
        name: 'John Updated',
        age: 31,
      });

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);

      const updated = await Person.findByPk(1);
      expect(updated.person_name).toBe('John Updated');
      expect(updated.person_age).toBe(31);
    });
  });
});
