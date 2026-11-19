const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljs-test-helper');
const {
  _list,
  search,
  _single,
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

  describe('Search Operation', () => {
    it('should return data with aliased field names', async () => {
      const { Person, app } = await buildAppAndModels();
      await seedData(Person);

      const aliases = {
        name: 'person_name',
        age: 'person_age',
      };

      app.use('/persons', search(Person, { aliases, path: '/' }));

      const response = await request(app)
        .post('/persons')
        .send({
          filtering: {},
          paging: { page: 1, size: 10 },
        });

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveLength(3);
      expect(response.body.data[0]).toHaveProperty('name');
      expect(response.body.data[0]).toHaveProperty('age');
      expect(response.body.data[0]).not.toHaveProperty('person_name');
      expect(response.body.data[0]).not.toHaveProperty('person_age');
    });

    it('should filter by aliased field name', async () => {
      const { Person, app } = await buildAppAndModels();
      await seedData(Person);

      const aliases = {
        name: 'person_name',
      };

      app.use('/persons', search(Person, { aliases, path: '/' }));

      const response = await request(app)
        .post('/persons')
        .send({
          filtering: { name: 'Jane Smith' },
          paging: { page: 1, size: 10 },
        });

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveLength(1);
      expect(response.body.data[0].name).toBe('Jane Smith');
    });

    it('should filter with operators using aliased field name', async () => {
      const { Person, app } = await buildAppAndModels();
      await seedData(Person);

      const aliases = {
        age: 'person_age',
      };

      app.use('/persons', search(Person, { aliases, path: '/' }));

      const response = await request(app)
        .post('/persons')
        .send({
          filtering: { age: { gte: 30 } },
          paging: { page: 1, size: 10 },
        });

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveLength(2);
      expect(response.body.data.every((p) => p.age >= 30)).toBe(true);
    });

    it('should order by aliased field name', async () => {
      const { Person, app } = await buildAppAndModels();
      await seedData(Person);

      const aliases = {
        age: 'person_age',
      };

      app.use('/persons', search(Person, { aliases, path: '/' }));

      const response = await request(app)
        .post('/persons')
        .send({
          filtering: {},
          ordering: [{ order_by: 'age', direction: 'DESC' }],
          paging: { page: 1, size: 10 },
        });

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveLength(3);
      expect(response.body.data[0].age).toBe(35);
      expect(response.body.data[1].age).toBe(30);
      expect(response.body.data[2].age).toBe(25);
    });

    it('should use default_order_by with aliased field name', async () => {
      const { Person, app } = await buildAppAndModels();
      await seedData(Person);

      const aliases = {
        age: 'person_age',
      };

      app.use(
        '/persons',
        search(Person, { aliases, default_order_by: 'age', path: '/' })
      );

      const response = await request(app)
        .post('/persons')
        .send({
          filtering: {},
          paging: { page: 1, size: 10 },
        });

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveLength(3);
      // Should be ordered by age ASC (default direction)
      expect(response.body.data[0].age).toBe(25);
      expect(response.body.data[1].age).toBe(30);
      expect(response.body.data[2].age).toBe(35);
    });

    it('should work with allow_ordering_on using aliased names', async () => {
      const { Person, app } = await buildAppAndModels();
      await seedData(Person);

      const aliases = {
        name: 'person_name',
        age: 'person_age',
      };

      app.use(
        '/persons',
        search(Person, {
          aliases,
          allow_ordering_on: ['name'], // Use external alias name
          path: '/',
        })
      );

      const response1 = await request(app)
        .post('/persons')
        .send({
          filtering: {},
          ordering: [{ order_by: 'name', direction: 'ASC' }],
          paging: { page: 1, size: 10 },
        });
      expect(response1.status).toBe(200);

      const response2 = await request(app)
        .post('/persons')
        .send({
          filtering: {},
          ordering: [{ order_by: 'age', direction: 'ASC' }],
          paging: { page: 1, size: 10 },
        });
      expect(response2.status).toBe(400);
    });

    it('should work with block_ordering_on using aliased names', async () => {
      const { Person, app } = await buildAppAndModels();
      await seedData(Person);

      const aliases = {
        email: 'person_email',
      };

      app.use(
        '/persons',
        search(Person, {
          aliases,
          block_ordering_on: ['email'], // Use external alias name
          path: '/',
        })
      );

      const response = await request(app)
        .post('/persons')
        .send({
          filtering: {},
          ordering: [{ order_by: 'email', direction: 'ASC' }],
          paging: { page: 1, size: 10 },
        });
      expect(response.status).toBe(400);
    });
  });
});
