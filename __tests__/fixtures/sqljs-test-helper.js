const { Sequelize, DataTypes } = require('sequelize');

const sqliteAdapter = require('./sqljs-adapter')({
  locateFile: () => 'node_modules/sql.js/dist/sql-wasm.wasm',
});

/**
 * Creates a Sequelize instance configured for in-memory SQLite using sql.js.
 * No native compilation required — pure WASM-based SQLite.
 *
 * @param {Object} [options] - Options forwarded to Sequelize ({ logging: ... })
 * @returns {import('sequelize').Sequelize}
 */
function createTestDb(options = {}) {
  return new Sequelize({
    dialect: 'sqlite',
    storage: ':memory:',
    logging: false,
    dialectModule: sqliteAdapter,
    ...options,
  });
}

module.exports = { createTestDb };
