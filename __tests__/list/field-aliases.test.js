const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { Sequelize, DataTypes } = require('sequelize');
const {
  list,
  _search,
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
    sequelize = new Sequelize('sqlite::memory:', { logging: false });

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

  describe('List Operation', () => {
    it('should return data with aliased field names', async () => {
      const { Person, app } = await buildAppAndModels();
      await seedData(Person);

      const aliases = {
        name: 'person_name',
        age: 'person_age',
        email: 'person_email',
      };

      app.use('/persons', list(Person, { aliases }));

      const response = await request(app).get('/persons');

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveLength(3);
      expect(response.body.data[0]).toHaveProperty('name');
      expect(response.body.data[0]).toHaveProperty('age');
      expect(response.body.data[0]).toHaveProperty('email');
      expect(response.body.data[0]).not.toHaveProperty('person_name');
      expect(response.body.data[0]).not.toHaveProperty('person_age');
      expect(response.body.data[0]).not.toHaveProperty('person_email');
    });

    it('should filter by aliased field name', async () => {
      const { Person, app } = await buildAppAndModels();
      await seedData(Person);

      const aliases = {
        name: 'person_name',
        age: 'person_age',
      };

      app.use('/persons', list(Person, { aliases }));

      const response = await request(app).get('/persons?name=John Doe');

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveLength(1);
      expect(response.body.data[0].name).toBe('John Doe');
    });

    it('should filter with operators using aliased field name', async () => {
      const { Person, app } = await buildAppAndModels();
      await seedData(Person);

      const aliases = {
        age: 'person_age',
      };

      app.use('/persons', list(Person, { aliases }));

      const response = await request(app).get('/persons?age:gte=30');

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

      app.use('/persons', list(Person, { aliases }));

      const response = await request(app).get(
        '/persons?api:order_by=age&api:order_dir=DESC'
      );

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveLength(3);
      expect(response.body.data[0].age).toBe(35);
      expect(response.body.data[1].age).toBe(30);
      expect(response.body.data[2].age).toBe(25);
    });

    it('should work with allow_filtering_on using aliased names', async () => {
      const { Person, app } = await buildAppAndModels();
      await seedData(Person);

      const aliases = {
        name: 'person_name',
        age: 'person_age',
      };

      app.use(
        '/persons',
        list(Person, {
          aliases,
          allow_filtering_on: ['name'], // Use external alias name
        })
      );

      const response1 = await request(app).get('/persons?name=John Doe');
      expect(response1.status).toBe(200);
      expect(response1.body.data).toHaveLength(1);

      const response2 = await request(app).get('/persons?age=30');
      expect(response2.status).toBe(400);
    });

    it('should work with blockFilteringOn using aliased names', async () => {
      const { Person, app } = await buildAppAndModels();
      await seedData(Person);

      const aliases = {
        email: 'person_email',
      };

      app.use(
        '/persons',
        list(Person, {
          aliases,
          block_filtering_on: ['email'], // Use external alias name
        })
      );

      const response = await request(app).get(
        '/persons?email=john@example.com'
      );
      expect(response.status).toBe(400);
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
        list(Person, {
          aliases,
          allow_ordering_on: ['name'], // Use external alias name
        })
      );

      const response1 = await request(app).get('/persons?api:order_by=name');
      expect(response1.status).toBe(200);

      const response2 = await request(app).get('/persons?api:order_by=age');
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
        list(Person, {
          aliases,
          block_ordering_on: ['email'], // Use external alias name
        })
      );

      const response = await request(app).get('/persons?api:order_by=email');
      expect(response.status).toBe(400);
    });

    it('should use default_order_by with aliased field name', async () => {
      const { Person, app } = await buildAppAndModels();
      await seedData(Person);

      const aliases = {
        age: 'person_age',
      };

      app.use('/persons', list(Person, { aliases, default_order_by: 'age' }));

      const response = await request(app).get('/persons');

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveLength(3);
      // Should be ordered by age ASC (default direction)
      expect(response.body.data[0].age).toBe(25);
      expect(response.body.data[1].age).toBe(30);
      expect(response.body.data[2].age).toBe(35);
    });

    it('should use default_order_by with aliased id field', async () => {
      const { Person, app } = await buildAppAndModels();
      await seedData(Person);

      const aliases = {
        personId: 'id',
      };

      app.use(
        '/persons',
        list(Person, {
          aliases,
          id_mapping: 'id',
          default_order_by: 'personId',
        })
      );

      const response = await request(app).get('/persons');

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveLength(3);
      // Should be ordered by id ASC (default direction)
      expect(response.body.data[0].personId).toBe(1);
      expect(response.body.data[1].personId).toBe(2);
      expect(response.body.data[2].personId).toBe(3);
    });
  });

  describe('Integration with Flattening', () => {
    it('should work alongside flattening without interference', async () => {
      sequelize = new Sequelize('sqlite::memory:', { logging: false });

      const Person = sequelize.define(
        'Person',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          person_name: { type: DataTypes.STRING, allowNull: false },
        },
        {
          timestamps: false,
          tableName: 'persons',
        }
      );

      const Address = sequelize.define(
        'Address',
        {
          id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            autoIncrement: true,
          },
          person_id: { type: DataTypes.INTEGER, allowNull: false },
          city: { type: DataTypes.STRING, allowNull: true },
        },
        {
          timestamps: false,
          tableName: 'addresses',
        }
      );

      Person.hasOne(Address, { foreignKey: 'person_id', as: 'Address' });
      Address.belongsTo(Person, { foreignKey: 'person_id', as: 'Person' });

      await sequelize.sync({ force: true });

      const person = await Person.create({ person_name: 'John Doe' });
      await Address.create({ person_id: person.id, city: 'New York' });

      const app = express();
      app.use(bodyParser.json());

      const aliases = {
        name: 'person_name',
      };

      const flattening = {
        model: Address,
        as: 'Address',
        attributes: [['city', 'address_city']],
      };

      app.use(
        '/persons',
        list(Person, {
          aliases,
          flattening,
        })
      );

      const response = await request(app).get('/persons');

      expect(response.status).toBe(200);
      expect(response.body.data).toHaveLength(1);
      expect(response.body.data[0]).toHaveProperty('name', 'John Doe');
      expect(response.body.data[0]).toHaveProperty('address_city', 'New York');
      expect(response.body.data[0]).not.toHaveProperty('person_name');
      expect(response.body.data[0]).not.toHaveProperty('Address');
    });
  });
});
