/**
 * Documentation Examples Test: README.md
 *
 * Runs the README's Quick Start code exactly as written, then calls every route
 * its comments list. Three requires are substituted so it runs in the test
 * environment without changing the code:
 * - `apialize` loads this repository's source
 * - `sequelize` gives the README's in-memory SQLite database the WASM driver
 *   the other tests use (the native `sqlite3` package is not installed)
 * - `express` apps hand themselves to the test from `app.listen` instead of
 *   opening a port
 */

const fs = require('fs');
const path = require('path');
const realExpress = require('express');
const realSequelize = require('sequelize');
const request = require('supertest');

const sqliteAdapter = require('../fixtures/sqljsAdapter')({
  locateFile: () => 'node_modules/sql.js/dist/sql-wasm.wasm',
});

const README = fs.readFileSync(path.join(__dirname, '../../README.md'), 'utf8');

/** The first javascript code block after the given heading. */
function codeBlockAfter(heading) {
  const section = README.slice(README.indexOf(heading));
  const match = section.match(/```javascript\n([\s\S]*?)```/);
  if (!match) {
    throw new Error(`No javascript code block after '${heading}' in README.md`);
  }
  return match[1];
}

/**
 * Runs `code` as a CommonJS module body with the substitute requires.
 * @returns {Promise<{ app: Object, sequelize: Object }>} Resolves when the code
 *   calls app.listen
 */
function runReadmeCode(code) {
  return new Promise((resolve, reject) => {
    let sequelize;

    class Sequelize extends realSequelize.Sequelize {
      constructor(options) {
        super({ ...options, logging: false, dialectModule: sqliteAdapter });
        sequelize = this;
      }
    }

    function express(...args) {
      const app = realExpress(...args);
      app.listen = () => resolve({ app, sequelize });
      return app;
    }
    Object.assign(express, realExpress);

    const modules = {
      apialize: require('../../src'),
      express,
      sequelize: { ...realSequelize, Sequelize },
    };
    const testRequire = name => {
      if (!(name in modules)) {
        throw new Error(`README code requires '${name}', which the test does not provide`);
      }
      return modules[name];
    };

    try {
      new Function('require', code)(testRequire);
    } catch (error) {
      reject(error);
    }
  });
}

describe('Documentation Examples: README.md', () => {
  describe('Quick Start', () => {
    let app;
    let sequelize;

    beforeAll(async () => {
      ({ app, sequelize } = await runReadmeCode(codeBlockAfter('## Quick Start')));
    });

    afterAll(async () => {
      if (sequelize) {
        await sequelize.close();
      }
    });

    test('every route in the comments works', async () => {
      // POST /users  Create a user
      const ada = await request(app).post('/users').send({ name: 'Ada', email: 'ada@example.com' });
      expect(ada.status).toBe(201);
      await request(app).post('/users').send({ name: 'Grace' });
      await request(app).post('/users').send({ name: 'Alan' });

      // GET /users  List users, with filtering, ordering and paging
      const all = await request(app).get('/users');
      expect(all.status).toBe(200);
      expect(all.body.data.map(u => u.name)).toEqual(['Ada', 'Grace', 'Alan']);

      const filtered = await request(app).get('/users?name=Ada');
      expect(filtered.body.data.map(u => u.name)).toEqual(['Ada']);

      const ordered = await request(app).get('/users?api:orderBy=-name');
      expect(ordered.body.data.map(u => u.name)).toEqual(['Grace', 'Alan', 'Ada']);

      const paged = await request(app).get('/users?api:pageSize=2&api:page=2');
      expect(paged.body.data.map(u => u.name)).toEqual(['Alan']);

      // POST /users/search  Search with a JSON filter
      const searched = await request(app)
        .post('/users/search')
        .send({ filtering: { name: { startsWith: 'A' } } });
      expect(searched.status).toBe(200);
      expect(searched.body.data.map(u => u.name)).toEqual(['Ada', 'Alan']);

      // GET /users/:id  Get one user
      const one = await request(app).get(`/users/${ada.body.id}`);
      expect(one.status).toBe(200);
      expect(one.body.record).toMatchObject({ name: 'Ada', email: 'ada@example.com' });

      // HEAD /users/:id  Check that a user exists
      expect((await request(app).head(`/users/${ada.body.id}`)).status).toBe(200);
      expect((await request(app).head('/users/999')).status).toBe(404);

      // PUT /users/:id  Replace a user
      const replaced = await request(app).put(`/users/${ada.body.id}`).send({ name: 'Ada L.' });
      expect(replaced.status).toBe(200);
      const afterPut = await request(app).get(`/users/${ada.body.id}`);
      expect(afterPut.body.record).toMatchObject({ name: 'Ada L.', email: null });

      // PATCH /users/:id  Change some of a user's fields
      const patched = await request(app)
        .patch(`/users/${ada.body.id}`)
        .send({ email: 'ada@example.org' });
      expect(patched.status).toBe(200);
      const afterPatch = await request(app).get(`/users/${ada.body.id}`);
      expect(afterPatch.body.record).toMatchObject({ name: 'Ada L.', email: 'ada@example.org' });

      // DELETE /users/:id  Delete a user
      const deleted = await request(app).delete(`/users/${ada.body.id}`);
      expect(deleted.status).toBe(200);
      expect((await request(app).get(`/users/${ada.body.id}`)).status).toBe(404);
    });
  });
});
