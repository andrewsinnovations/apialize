const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const {
  _list,
  _search,
  _single,
  create,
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

  async function _seedData(Person) {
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

  describe('Create Operation', () => {
    it('should accept aliased field names in request body', async () => {
      const { Person, app } = await buildAppAndModels();

      const aliases = {
        name: 'person_name',
        age: 'person_age',
        email: 'person_email',
      };

      app.use('/persons', create(Person, { aliases }));

      const response = await request(app).post('/persons').send({
        name: 'Alice Cooper',
        age: 28,
        email: 'alice@example.com',
      });

      expect(response.status).toBe(201);
      expect(response.body.success).toBe(true);
      expect(response.body.id).toBeDefined();

      const created = await Person.findByPk(response.body.id);
      expect(created.person_name).toBe('Alice Cooper');
      expect(created.person_age).toBe(28);
      expect(created.person_email).toBe('alice@example.com');
    });

    it('should accept bulk create with aliased field names', async () => {
      const { Person, app } = await buildAppAndModels();

      const aliases = {
        name: 'person_name',
        age: 'person_age',
      };

      app.use('/persons', create(Person, { aliases, allow_bulk_create: true }));

      const response = await request(app)
        .post('/persons')
        .send([
          { name: 'Alice Cooper', age: 28 },
          { name: 'Charlie Brown', age: 32 },
        ]);

      expect(response.status).toBe(201);
      expect(response.body.success).toBe(true);
      expect(response.body.ids).toHaveLength(2);

      const count = await Person.count();
      expect(count).toBe(2);
    });

    it('should work with allowed_fields using aliased names', async () => {
      const { Person, app } = await buildAppAndModels();

      const aliases = {
        name: 'person_name',
        age: 'person_age',
        email: 'person_email',
      };

      app.use(
        '/persons',
        create(Person, {
          aliases,
          allowed_fields: ['name', 'age'], // Use external alias names
        })
      );

      const response1 = await request(app).post('/persons').send({
        name: 'Alice Cooper',
        age: 28,
      });
      expect(response1.status).toBe(201);

      const response2 = await request(app).post('/persons').send({
        name: 'Bob Dylan',
        email: 'bob@example.com',
      });
      expect(response2.status).toBe(400);
    });

    it('should work with blocked_fields using aliased names', async () => {
      const { Person, app } = await buildAppAndModels();

      const aliases = {
        email: 'person_email',
      };

      app.use(
        '/persons',
        create(Person, {
          aliases,
          blocked_fields: ['email'], // Use external alias name
        })
      );

      const response = await request(app).post('/persons').send({
        person_name: 'Test User',
        email: 'test@example.com',
      });

      expect(response.status).toBe(400);
    });
  });
});
