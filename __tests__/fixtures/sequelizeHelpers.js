const initSqlJs = require('sql.js');
let sqlJsInitialized = false;

/**
 * Creates a Sequelize instance configured for in-memory SQLite using sql.js (pure JS, no native compilation).
 * Returns the same instance on repeated calls within a test run, so tests that share the singleton get the same connection.
 * Pass { logging: true } to enable SQL logging.
 *
 * @param {Object} [options] - Sequelize options (e.g., { logging: console.log })
 * @returns {import('sequelize').Sequelize} Configured Sequelize instance
 */
function createTestSequelize(options = {}) {
  if (!sqlJsInitialized) {
    initSqlJs({ locateFile: () => 'node_modules/sql.js/dist/sql-wasm.wasm' });
    sqlJsInitialized = true;
  }

  return new (require('sequelize').Sequelize)({
    dialect: 'sqlite',
    storage: ':memory:',
    ...options,
    sqlite: {
      module: require('sql.js'),
    },
  });
}

module.exports = { createTestSequelize };
