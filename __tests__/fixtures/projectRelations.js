/**
 * Shared models for the `relationNotFound` documentation examples in
 * create.md, update.md and patch.md: a Project that belongs to a ProjectType
 * and an owning User, both exposed through an `external_id` (`apializeId`), so
 * the foreign keys are resolved from external ids automatically.
 */

const express = require('express');
const { DataTypes } = require('sequelize');
const { createTestDb } = require('./sqljsTestHelper');

/**
 * Builds the database, models, seed data and an Express app with JSON parsing.
 * @returns {Promise<Object>} `{ sequelize, Project, ProjectType, User, app, project }`
 */
async function buildProjectRelations() {
  const sequelize = createTestDb();

  const ProjectType = sequelize.define(
    'ProjectType',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      external_id: { type: DataTypes.STRING(50), unique: true, allowNull: false },
      name: { type: DataTypes.STRING(100), allowNull: false },
    },
    { tableName: 'doc_project_types', timestamps: false, apialize: { apializeId: 'external_id' } },
  );

  const User = sequelize.define(
    'User',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      external_id: { type: DataTypes.STRING(50), unique: true, allowNull: false },
      name: { type: DataTypes.STRING(100), allowNull: false },
    },
    { tableName: 'doc_project_users', timestamps: false, apialize: { apializeId: 'external_id' } },
  );

  const Project = sequelize.define(
    'Project',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      name: { type: DataTypes.STRING(100), allowNull: false },
      project_type_id: { type: DataTypes.INTEGER, allowNull: false },
      owner_id: { type: DataTypes.INTEGER, allowNull: false },
    },
    { tableName: 'doc_projects', timestamps: false },
  );

  Project.belongsTo(ProjectType, { as: 'projectType', foreignKey: 'project_type_id' });
  Project.belongsTo(User, { as: 'owner', foreignKey: 'owner_id' });

  await sequelize.sync({ force: true });

  const type = await ProjectType.create({ external_id: 'type-web', name: 'Web' });
  const owner = await User.create({ external_id: 'user-ada', name: 'Ada' });
  const project = await Project.create({
    name: 'Website',
    project_type_id: type.id,
    owner_id: owner.id,
  });

  const app = express();
  app.use(express.json());

  return { sequelize, Project, ProjectType, User, app, project };
}

module.exports = { buildProjectRelations };
