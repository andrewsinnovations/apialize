const express = require('express');
const request = require('supertest');
const Sequelize = require('sequelize');
const { list, search, single } = require('../../src/index');

describe('Relation ID Mapping - Reverse Filter (UUID to external_id)', () => {
  let sequelize;
  let Team;
  let Category;
  let app;
  let createdCategory;
  let createdTeam;

  beforeAll(async () => {
    sequelize = new Sequelize('sqlite::memory:', {
      logging: false,
    });

    Category = sequelize.define(
      'Category',
      {
        id: {
          type: Sequelize.INTEGER,
          primaryKey: true,
          autoIncrement: true,
        },
        external_id: {
          type: Sequelize.UUID,
          unique: true,
          defaultValue: Sequelize.UUIDV4,
        },
        name: { type: Sequelize.STRING },
      },
      {
        timestamps: false,
      }
    );

    Team = sequelize.define(
      'Team',
      {
        id: {
          type: Sequelize.INTEGER,
          primaryKey: true,
          autoIncrement: true,
        },
        external_id: {
          type: Sequelize.UUID,
          unique: true,
          defaultValue: Sequelize.UUIDV4,
        },
        name: { type: Sequelize.STRING },
        category_id: {
          type: Sequelize.INTEGER,
          allowNull: true,
        },
      },
      {
        timestamps: false,
      }
    );

    Team.belongsTo(Category, { foreignKey: 'category_id', as: 'Category' });

    await sequelize.sync({ force: true });

    // Create test data
    createdCategory = await Category.create({ name: 'Test Category' });
    createdTeam = await Team.create({
      name: 'Team 1',
      category_id: createdCategory.id,
    });

    app = express();
    app.use(express.json());

    const relationMapping = [{ model: Category, id_field: 'external_id' }];

    const router = express.Router();

    router.use(
      list(Team, {
        relation_id_mapping: relationMapping,
      })
    );

    router.use(
      search(Team, {
        relation_id_mapping: relationMapping,
      })
    );

    router.use(
      single(Team, {
        relation_id_mapping: relationMapping,
      })
    );

    app.use('/teams', router);
  });

  afterAll(async () => {
    await sequelize.close();
  });

  describe('List endpoint with reverse FK mapping', () => {
    it('should filter by category_id using UUID in query params', async () => {
      const response = await request(app)
        .get('/teams')
        .query({
          category_id: createdCategory.external_id,
        })
        .expect(200);

      expect(response.body.data).toBeDefined();
      expect(response.body.data.length).toBe(1);
      expect(response.body.data[0].name).toBe('Team 1');
      expect(response.body.data[0].category_id).toBe(
        createdCategory.external_id
      );
    });
  });
});
