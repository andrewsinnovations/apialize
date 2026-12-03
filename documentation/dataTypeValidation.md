# Data Type Validation

Create, update and patch check every value written against its column's
Sequelize data type before anything is saved. A value that does not fit is
rejected with a `400` that names the field:

```json
{ "success": false, "error": "Validation error: Field 'quantity' must be an integer" }
```

Values in the forms clients commonly send are accepted and converted to the
column's type: `"5"` is saved as the number `5` in an integer column, and `5` is
saved as the string `"5"` in a string column.

Sequelize does not check data types on its own, and databases differ: SQLite
stores nearly anything, MySQL in non-strict mode converts silently, and Postgres
rejects the query with a `500`. Checking in apialize gives every database the
same `400`.

## Rules by Type

| Column type                                             | Accepted                                                         | Converted                                        |
| ------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------ |
| `INTEGER`, `BIGINT`, `SMALLINT`, `MEDIUMINT`, `TINYINT` | Whole numbers and whole-number strings within the type's range   | `"5"` → `5`                                      |
| `FLOAT`, `DOUBLE`, `REAL`                               | Finite numbers and numeric strings                               | `"2.5"` → `2.5`                                  |
| `DECIMAL`                                               | Finite numbers and numeric strings                               | None: strings are kept, so no digits are lost    |
| `BOOLEAN`                                               | `true`, `false`, `1`, `0`, `"true"`, `"false"`, `"1"`, `"0"`     | `"true"` / `"1"` / `1` → `true`, and the reverse |
| `STRING`, `CHAR`, `TEXT`, `CITEXT`                      | Strings and finite numbers; `STRING` / `CHAR` up to their length | `5` → `"5"`                                      |
| `DATE`                                                  | ISO 8601 dates and date-times, and timestamps in milliseconds    | None                                             |
| `DATEONLY`                                              | ISO 8601 dates (`YYYY-MM-DD`)                                    | None                                             |
| `TIME`                                                  | `HH:MM` or `HH:MM:SS`                                            | None                                             |
| `UUID`                                                  | UUID strings, any version                                        | None                                             |
| `ENUM`                                                  | One of the declared values                                       | A number whose string form is a declared value   |

Other types (`JSON`, `BLOB`, `ARRAY`, `GEOMETRY` and so on) are left to
Sequelize and the database. `null` is never rejected here: whether a column may
be `null` is checked by Sequelize's `allowNull`.

### Details

- **Integer ranges** follow the type: `INTEGER` is -2147483648 to 2147483647,
  `SMALLINT` -32768 to 32767, `TINYINT` -128 to 127, `MEDIUMINT` -8388608 to
  8388607, and `BIGINT` the signed 64-bit range. `UNSIGNED` types run from 0 to
  the unsigned maximum. Out-of-range values are rejected, for example
  `Field 'quantity' must be an integer from -32768 to 32767`.
- **`BIGINT` strings** beyond `Number.MAX_SAFE_INTEGER` (9007199254740991) are
  kept as strings, so no digits are lost on the way to the database.
- **Numeric strings** may have a leading `-`, a decimal point and an exponent
  (`"-1.5e3"`). Whitespace, `+`, thousands separators and `"NaN"` /
  `"Infinity"` are rejected.
- **String length** is the declared length: `STRING(50)` allows 50 characters,
  and a plain `STRING` allows 255, the database default it is created with.
  Characters are counted as the database counts them, so an emoji is one
  character.
  `TEXT` and `CITEXT` have no length limit here.
- **Dates** must be real calendar dates in ISO 8601 form, such as `2026-12-02`,
  `2026-12-02T10:00:00Z` or `2026-12-02 10:00:00+01:00`. `2026-02-30` and
  free-form text such as `Dec 2, 2026` are rejected.

## Where It Applies

- Create (including bulk create), update and patch, including related-route
  writes, which use them.
- It runs after field aliases and relation ID mapping have been applied, so it
  checks the database column the value is written to, and the error names that
  column.
- It runs after `pre` hooks, just before the record is saved, so values a
  `pre` hook sets with `context.setValue()` (or middleware sets through
  `req.apialize.values`) are checked and converted too. A `pre` hook can still
  read the original, unconverted values from `context.req.body`.
- With `validate: false` the operation skips validation altogether, including
  these checks and conversions.

## Errors

A mismatch is a `VALIDATION_FAILED` error. With
[`formatError`](errorResponses.md) you receive the column as `error.field` and
the rejected value as `error.value`:

```javascript
createApialize({
  formatError: error => {
    if (error.code === 'VALIDATION_FAILED' && error.field) {
      return `Please check the value of ${error.field}.`;
    }
    return undefined;
  },
});
```
