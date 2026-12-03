/**
 * Documentation Examples Test: dataTypeValidation.md
 *
 * Validates every rule in documentation/dataTypeValidation.md: what each column
 * type accepts and rejects, what is converted (checked both in the value handed
 * to Sequelize and in what is stored), the details section, where the checks
 * apply, and the formatError example.
 */

const express = require('express');
const request = require('supertest');
const { DataTypes } = require('sequelize');
const { createTestDb } = require('../fixtures/sqljsTestHelper');
const { createApialize, create, update, patch, single } = require('../../src');

describe('Documentation Examples: dataTypeValidation.md', () => {
  let sequelize;
  let Record;
  let written;

  beforeEach(async () => {
    sequelize = createTestDb();
    Record = sequelize.define(
      'Record',
      {
        id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
        int_col: DataTypes.INTEGER,
        big_col: DataTypes.BIGINT,
        small_col: DataTypes.SMALLINT,
        medium_col: DataTypes.MEDIUMINT,
        tiny_col: DataTypes.TINYINT,
        unsigned_col: DataTypes.INTEGER.UNSIGNED,
        float_col: DataTypes.FLOAT,
        double_col: DataTypes.DOUBLE,
        real_col: DataTypes.REAL,
        decimal_col: DataTypes.DECIMAL(10, 2),
        bool_col: DataTypes.BOOLEAN,
        string_col: DataTypes.STRING,
        short_col: DataTypes.STRING(5),
        char_col: DataTypes.CHAR(3),
        text_col: DataTypes.TEXT,
        citext_col: DataTypes.CITEXT,
        date_col: DataTypes.DATE,
        dateonly_col: DataTypes.DATEONLY,
        time_col: DataTypes.TIME,
        uuid_col: DataTypes.UUID,
        enum_col: DataTypes.ENUM('1', 'draft', 'live'),
        json_col: DataTypes.JSON,
        required_col: { type: DataTypes.STRING, allowNull: true },
      },
      {
        tableName: 'doc_type_records',
        timestamps: false,
        hooks: {
          beforeCreate: instance => {
            written = instance.get({ plain: true });
          },
        },
      },
    );
    await sequelize.sync({ force: true });
    written = undefined;
  });

  afterEach(async () => {
    await sequelize.close();
  });

  function appWith(operation) {
    const app = express();
    app.use(express.json());
    app.use('/records', operation);
    return app;
  }

  async function post(body, options) {
    const app = appWith(create(Record, Object.assign({ error: () => {} }, options)));
    return request(app).post('/records').send(body);
  }

  async function expectAccepted(field, value, expectedWritten) {
    const res = await post({ [field]: value });
    expect(res.status).toBe(201);
    expect(written[field]).toEqual(expectedWritten);
    return res;
  }

  async function expectRejected(field, value, message) {
    const before = await Record.count();
    const res = await post({ [field]: value });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      success: false,
      error: `Validation error: Field '${field}' ${message}`,
    });
    expect(await Record.count()).toBe(before);
  }

  describe('Introduction', () => {
    test('a mismatch is a 400 that names the field', async () => {
      await expectRejected('int_col', 'abc', 'must be an integer');
    });

    test('"5" is saved as 5 in an integer column, 5 as "5" in a string column', async () => {
      const res = await post({ int_col: '5', string_col: 5 });
      expect(res.status).toBe(201);
      const row = await Record.findByPk(res.body.id, { raw: true });
      expect(row.int_col).toBe(5);
      expect(row.string_col).toBe('5');
    });
  });

  describe('Rules by Type', () => {
    test.each(['int_col', 'big_col', 'small_col', 'medium_col', 'tiny_col'])(
      '%s: whole numbers and whole-number strings',
      async field => {
        await expectAccepted(field, 5, 5);
        await expectAccepted(field, '5', 5);
        await expectAccepted(field, '-5', -5);
        await expectRejected(field, 2.5, 'must be an integer');
        await expectRejected(field, '2.5', 'must be an integer');
        await expectRejected(field, true, 'must be an integer');
      },
    );

    test.each(['float_col', 'double_col', 'real_col'])(
      '%s: finite numbers and numeric strings, converted',
      async field => {
        await expectAccepted(field, 2.5, 2.5);
        await expectAccepted(field, '2.5', 2.5);
        await expectRejected(field, 'abc', 'must be a number');
        await expectRejected(field, false, 'must be a number');
      },
    );

    test('DECIMAL: numbers and numeric strings, strings kept', async () => {
      await expectAccepted('decimal_col', 12.34, 12.34);
      await expectAccepted('decimal_col', '12.34', '12.34');
      await expectRejected('decimal_col', 'abc', 'must be a number');
    });

    test('BOOLEAN: true/false/1/0 and their strings', async () => {
      for (const value of [true, 1, '1', 'true']) {
        await expectAccepted('bool_col', value, true);
      }
      for (const value of [false, 0, '0', 'false']) {
        await expectAccepted('bool_col', value, false);
      }
      await expectRejected('bool_col', 'yes', 'must be a boolean');
      await expectRejected('bool_col', 2, 'must be a boolean');
    });

    test('STRING, CHAR, TEXT: strings and finite numbers; numbers converted', async () => {
      for (const field of ['string_col', 'char_col', 'text_col', 'citext_col']) {
        await expectAccepted(field, 'abc', 'abc');
        await expectAccepted(field, 5, '5');
        await expectRejected(field, { a: 1 }, 'must be a string');
        await expectRejected(field, true, 'must be a string');
      }
    });

    test('STRING / CHAR are limited to their length', async () => {
      await expectAccepted('short_col', 'abcde', 'abcde');
      await expectRejected('short_col', 'abcdef', 'must be at most 5 characters');
      await expectRejected('char_col', 'abcd', 'must be at most 3 characters');
    });

    test('an emoji counts as one character', async () => {
      await expectAccepted('short_col', '😀😀😀😀😀', '😀😀😀😀😀');
      await expectRejected('short_col', '😀😀😀😀😀😀', 'must be at most 5 characters');
    });

    test('DATE: ISO 8601 dates, date-times and millisecond timestamps', async () => {
      for (const value of [
        '2026-12-02',
        '2026-12-02T10:00:00Z',
        '2026-12-02 10:00:00+01:00',
        1796205600000,
      ]) {
        const res = await post({ date_col: value });
        expect(res.status).toBe(201);
      }
      await expectRejected('date_col', 'not-a-date', 'must be a valid ISO 8601 date');
    });

    test('DATEONLY: YYYY-MM-DD only', async () => {
      await expectAccepted('dateonly_col', '2026-12-02', '2026-12-02');
      await expectRejected(
        'dateonly_col',
        '2026-12-02T10:00:00Z',
        'must be a valid date (YYYY-MM-DD)',
      );
      await expectRejected('dateonly_col', 5, 'must be a valid date (YYYY-MM-DD)');
    });

    test('TIME: HH:MM or HH:MM:SS', async () => {
      await expectAccepted('time_col', '10:30', '10:30');
      await expectAccepted('time_col', '10:30:15', '10:30:15');
      await expectRejected('time_col', '25:00', 'must be a valid time (HH:MM:SS)');
      await expectRejected('time_col', 'noon', 'must be a valid time (HH:MM:SS)');
    });

    test('UUID: UUID strings, any version', async () => {
      await expectAccepted(
        'uuid_col',
        '3f2504e0-4f89-11d3-9a0c-0305e82c3301',
        '3f2504e0-4f89-11d3-9a0c-0305e82c3301',
      );
      await expectAccepted(
        'uuid_col',
        '0190a7d4-3b2c-7c3e-8f00-1234567890ab',
        '0190a7d4-3b2c-7c3e-8f00-1234567890ab',
      );
      await expectRejected('uuid_col', 'not-a-uuid', 'must be a valid UUID');
    });

    test('ENUM: declared values; a number whose string form is declared', async () => {
      await expectAccepted('enum_col', 'draft', 'draft');
      await expectAccepted('enum_col', 1, '1');
      await expectRejected('enum_col', 'archived', 'must be one of: 1, draft, live');
    });

    test('other types are left to Sequelize and the database', async () => {
      await expectAccepted('json_col', { any: ['shape'] }, { any: ['shape'] });
    });

    test('null is never rejected by the type checks', async () => {
      const res = await post({ int_col: null, bool_col: null, uuid_col: null, string_col: 'a' });
      expect(res.status).toBe(201);
    });
  });

  describe('Details', () => {
    test('integer ranges follow the type', async () => {
      await expectAccepted('int_col', 2147483647, 2147483647);
      await expectRejected(
        'int_col',
        2147483648,
        'must be an integer from -2147483648 to 2147483647',
      );
      await expectAccepted('small_col', -32768, -32768);
      await expectRejected('small_col', 32768, 'must be an integer from -32768 to 32767');
      await expectRejected('tiny_col', 128, 'must be an integer from -128 to 127');
      await expectRejected('medium_col', 8388608, 'must be an integer from -8388608 to 8388607');
      await expectRejected(
        'big_col',
        '9223372036854775808',
        'must be an integer from -9223372036854775808 to 9223372036854775807',
      );
    });

    test('UNSIGNED types run from 0 to the unsigned maximum', async () => {
      await expectAccepted('unsigned_col', 4294967295, 4294967295);
      await expectRejected('unsigned_col', -1, 'must be an integer from 0 to 4294967295');
    });

    test('BIGINT strings beyond MAX_SAFE_INTEGER are kept as strings', async () => {
      await expectAccepted('big_col', '9007199254740993', '9007199254740993');
      await expectAccepted('big_col', '9007199254740991', 9007199254740991);
    });

    test('numeric strings may have -, a decimal point and an exponent', async () => {
      await expectAccepted('float_col', '-1.5e3', -1500);
      await expectAccepted('float_col', '.5', 0.5);
    });

    test.each([' 5', '5 ', '+5', '1,000', 'NaN', 'Infinity', ''])(
      'numeric string %p is rejected',
      async value => {
        await expectRejected('float_col', value, 'must be a number');
      },
    );

    test('a plain STRING allows 255 characters; TEXT has no limit', async () => {
      await expectAccepted('string_col', 'a'.repeat(255), 'a'.repeat(255));
      await expectRejected('string_col', 'a'.repeat(256), 'must be at most 255 characters');
      for (const field of ['text_col', 'citext_col']) {
        const res = await post({ [field]: 'a'.repeat(10000) });
        expect(res.status).toBe(201);
      }
    });

    test('dates must be real calendar dates in ISO 8601 form', async () => {
      await expectRejected('date_col', '2026-02-30', 'must be a valid ISO 8601 date');
      await expectRejected('date_col', 'Dec 2, 2026', 'must be a valid ISO 8601 date');
      await expectRejected('dateonly_col', '2026-02-30', 'must be a valid date (YYYY-MM-DD)');
      await expectAccepted('dateonly_col', '2028-02-29', '2028-02-29');
    });
  });

  describe('Where It Applies', () => {
    test('bulk create checks and converts every item', async () => {
      const app = appWith(create(Record, { allowBulkCreate: true, error: () => {} }));
      const ok = await request(app)
        .post('/records')
        .send([{ int_col: '1' }, { int_col: '2' }])
        .expect(201);
      const rows = await Record.findAll({ where: { id: ok.body.ids }, raw: true });
      expect(rows.map(r => r.int_col).sort()).toEqual([1, 2]);

      const bad = await request(app)
        .post('/records')
        .send([{ int_col: '3' }, { int_col: 'x' }])
        .expect(400);
      expect(bad.body.error).toBe("Validation error: Field 'int_col' must be an integer");
      expect(await Record.count()).toBe(2);
    });

    test('update checks and converts', async () => {
      const record = await Record.create({ int_col: 1 });
      const app = appWith(update(Record, { error: () => {} }));
      await request(app).put(`/records/${record.id}`).send({ int_col: '7' }).expect(200);
      expect((await Record.findByPk(record.id, { raw: true })).int_col).toBe(7);
      await request(app).put(`/records/${record.id}`).send({ int_col: 'x' }).expect(400);
      expect((await Record.findByPk(record.id, { raw: true })).int_col).toBe(7);
    });

    test('patch checks and converts', async () => {
      const record = await Record.create({ int_col: 1, bool_col: false });
      const app = appWith(patch(Record, { error: () => {} }));
      await request(app).patch(`/records/${record.id}`).send({ bool_col: 'true' }).expect(200);
      const row = await Record.findByPk(record.id);
      expect(row.bool_col).toBe(true);
      await request(app).patch(`/records/${record.id}`).send({ bool_col: 'yes' }).expect(400);
    });

    test('related-route writes are checked too', async () => {
      const Parent = sequelize.define('Parent', { name: DataTypes.STRING }, { timestamps: false });
      const Child = sequelize.define(
        'Child',
        { qty: DataTypes.INTEGER, parent_id: DataTypes.INTEGER },
        { timestamps: false },
      );
      Child.belongsTo(Parent, { foreignKey: 'parent_id' });
      Parent.hasMany(Child, { foreignKey: 'parent_id' });
      await sequelize.sync();
      const parent = await Parent.create({ name: 'p' });

      const app = appWith(
        single(Parent, {
          error: () => {},
          related: [
            { model: Child, foreignKey: 'parent_id', path: 'children', operations: ['post'] },
          ],
        }),
      );
      const ok = await request(app)
        .post(`/records/${parent.id}/children`)
        .send({ qty: '4' })
        .expect(201);
      expect((await Child.findByPk(ok.body.id, { raw: true })).qty).toBe(4);
      await request(app).post(`/records/${parent.id}/children`).send({ qty: 'x' }).expect(400);
    });

    test('the check runs on the column after field aliases are applied', async () => {
      const app = appWith(create(Record, { aliases: { quantity: 'int_col' }, error: () => {} }));
      const ok = await request(app).post('/records').send({ quantity: '5' }).expect(201);
      expect((await Record.findByPk(ok.body.id, { raw: true })).int_col).toBe(5);

      const bad = await request(app).post('/records').send({ quantity: 'x' }).expect(400);
      expect(bad.body.error).toBe("Validation error: Field 'int_col' must be an integer");
    });

    test('the check runs after relation ID mapping', async () => {
      const Owner = sequelize.define(
        'Owner',
        { external_id: DataTypes.STRING },
        { timestamps: false, apialize: { apializeId: 'external_id' } },
      );
      const Pet = sequelize.define('Pet', { owner_id: DataTypes.INTEGER }, { timestamps: false });
      Pet.belongsTo(Owner, { as: 'owner', foreignKey: 'owner_id' });
      await sequelize.sync();
      const owner = await Owner.create({ external_id: 'owner-a' });

      const app = appWith(create(Pet, { error: () => {} }));
      const res = await request(app).post('/records').send({ owner_id: 'owner-a' }).expect(201);
      expect((await Pet.findByPk(res.body.id, { raw: true })).owner_id).toBe(owner.id);
    });

    test('it runs after pre hooks: values from setValue are checked and converted', async () => {
      const seenInPre = [];
      const pre = value => context => {
        seenInPre.push(context.req.body.int_col);
        context.setValue('string_col', 7);
        context.setValue('int_col', value);
      };

      const ok = await post({ int_col: '3' }, { pre: pre('5') });
      expect(ok.status).toBe(201);
      const row = await Record.findByPk(ok.body.id, { raw: true });
      expect(row.int_col).toBe(5);
      expect(row.string_col).toBe('7');
      expect(seenInPre[0]).toBe('3');

      const bad = await post({ int_col: '3' }, { pre: pre('bad') });
      expect(bad.status).toBe(400);
      expect(bad.body.error).toBe("Validation error: Field 'int_col' must be an integer");
    });

    test('values set through req.apialize.values are checked and converted', async () => {
      const app = express();
      app.use(express.json());
      app.use((req, res, next) => {
        req.apialize = { values: { int_col: '9', string_col: 9 } };
        next();
      });
      app.use('/records', create(Record, { error: () => {} }));

      const res = await request(app).post('/records').send({ ignored: true }).expect(201);
      const row = await Record.findByPk(res.body.id, { raw: true });
      expect(row.int_col).toBe(9);
      expect(row.string_col).toBe('9');
    });

    test('validate: false skips the checks on update and patch too', async () => {
      const record = await Record.create({ int_col: 1 });
      const updateApp = appWith(update(Record, { validate: false, error: () => {} }));
      await request(updateApp).put(`/records/${record.id}`).send({ int_col: 'abc' }).expect(200);
      const patchApp = appWith(patch(Record, { validate: false, error: () => {} }));
      await request(patchApp).patch(`/records/${record.id}`).send({ int_col: 'abc' }).expect(200);
    });

    test('validate: false skips the checks and conversions', async () => {
      const res = await post({ string_col: 5 }, { validate: false });
      expect(res.status).toBe(201);
      expect(written.string_col).toBe(5);
    });
  });

  describe('Errors', () => {
    test('formatError receives the column and the rejected value', async () => {
      const seen = [];
      const apialize = createApialize({
        formatError: error => {
          seen.push(error);
          if (error.code === 'VALIDATION_FAILED' && error.field) {
            return `Please check the value of ${error.field}.`;
          }
          return undefined;
        },
      });
      const app = appWith(apialize.create(Record));

      const res = await request(app).post('/records').send({ bool_col: 'yes' }).expect(400);
      expect(res.body).toEqual({ success: false, error: 'Please check the value of bool_col.' });
      expect(seen[0]).toMatchObject({
        code: 'VALIDATION_FAILED',
        field: 'bool_col',
        value: 'yes',
      });
    });
  });
});
