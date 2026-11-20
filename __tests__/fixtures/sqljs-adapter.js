const fs = require('fs');
const initSqlJs = require('sql.js');

function createSqlite3Shim(sqlJsOptions = {}) {
  let SQLPromise = null;

  class Database {
    constructor(filename, mode, callback) {
      if (typeof mode === 'function') {
        callback = mode;
      }
      this.filename = filename || ':memory:';

      const init = () => {
        if (!SQLPromise) SQLPromise = initSqlJs(sqlJsOptions);
        return SQLPromise;
      };

      // Each :memory: database gets its own isolated instance.
      // The shared-singleton pattern breaks test isolation when different
      // Sequelize instances define conflicting schemas on the same tables.
      const isFileDb = filename && filename !== ':memory:' && fs.existsSync(filename);

      init()
        .then(sqlModule => {
          if (isFileDb) {
            const buffer = fs.readFileSync(filename);
            this._db = new sqlModule.Database(buffer);
          } else {
            // New isolated database per connection
            this._db = new sqlModule.Database();
          }
          if (callback) callback(null);
        })
        .catch(err => {
          if (callback) callback(err);
        });
    }

    _getDb() {
      return this._db;
    }

    serialize(fn) {
      // sqlite3's serialize wraps fn in a synchronous transaction block.
      // For async callbacks (Sequelize bulk operations), we need to respect their flow.
      if (!fn) return;
      try {
        const result = fn.call(this);
        if (result && typeof result.catch === 'function') {
          result.catch(() => {});
        }
      } catch (err) {
        // Errors are handled by the callback's error path
      }
    }

    // Create a Statement-like context for Sequelize bulk insert handling.
    // Sequelize checks `metaData.constructor.name === "Statement"` to decide
    // whether to generate auto-increment IDs for bulk inserts.
    _createMeta(lastID, changes) {
      const meta = Object.create(null);
      meta.lastID = lastID;
      meta.changes = changes;
      // Fake the constructor name so Sequelize treats it like an sqlite3 Statement
      Object.defineProperty(meta, 'constructor', {
        value: function Statement() {},
        writable: false,
        configurable: false,
        enumerable: false,
      });
      return meta;
    }

    run(sql, params, callback) {
      if (typeof params === 'function') {
        callback = params;
        params = [];
      }
      const db = this._getDb();
      try {
        db.run(sql, params || []);
        const res = db.exec('SELECT last_insert_rowid() AS lastID, changes() AS changes');
        let lastID = 0;
        let changes = 0;
        if (res.length > 0 && res[0].values.length > 0) {
          lastID = Number(res[0].values[0][0]) || 0;
          changes = Number(res[0].values[0][1]) || 0;
        }
        const ctx = this._createMeta(lastID, changes);
        if (callback) callback.call(ctx, null);
      } catch (err) {
        if (callback) callback(err);
      }
      return this;
    }

    all(sql, params, callback) {
      if (typeof params === 'function') {
        callback = params;
        params = [];
      }
      const db = this._getDb();
      try {
        const stmt = db.prepare(sql);
        if (params && params.length > 0) stmt.bind(params);
        const rows = [];
        while (stmt.step()) {
          rows.push(stmt.getAsObject());
        }
        stmt.free();
        if (callback) callback(null, rows);
      } catch (err) {
        if (callback) callback(err);
      }
      return this;
    }

    get(sql, params, callback) {
      if (typeof params === 'function') {
        callback = params;
        params = [];
      }
      const db = this._getDb();
      try {
        const rows = [];
        const stmt = db.prepare(sql);
        if (params && params.length > 0) stmt.bind(params);
        while (stmt.step()) {
          rows.push(stmt.getAsObject());
        }
        stmt.free();
        if (callback) callback(null, rows[0] || null);
      } catch (err) {
        if (callback) callback(err);
      }
      return this;
    }

    exec(sql, callback) {
      const db = this._getDb();
      try {
        db.exec(sql);
        if (callback) callback(null);
      } catch (err) {
        if (callback) callback(err);
      }
      return this;
    }

    close(callback) {
      try {
        if (this.filename && this.filename !== ':memory:' && this._db) {
          const data = this._db.export();
          fs.writeFileSync(this.filename, Buffer.from(data));
        }
        if (callback) callback(null);
      } catch (err) {
        if (callback) callback(err);
      }
    }
  }

  return {
    OPEN_READONLY: 1,
    OPEN_READWRITE: 2,
    OPEN_CREATE: 4,
    Database,
    verbose() {
      return this;
    },
  };
}

module.exports = createSqlite3Shim;
