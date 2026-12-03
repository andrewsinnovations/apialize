/**
 * @fileoverview Checks a written value against its column's Sequelize data
 * type, and converts the forms clients commonly send into the column's type.
 *
 * Sequelize does not check data types itself (unless `typeValidation` is
 * enabled on the connection), and databases differ widely: SQLite stores
 * nearly anything, MySQL in non-strict mode converts silently, and Postgres
 * rejects at query time with a 500. Checking here gives every database the same
 * 400 response that names the field.
 *
 * Conversions:
 * - Numeric strings (`"5"`, `"2.5"`) are accepted for numeric columns and
 *   converted to numbers. DECIMAL keeps them as strings, which are exact, and
 *   BIGINT keeps strings beyond `Number.MAX_SAFE_INTEGER`.
 * - Numbers are accepted for string columns and converted to strings.
 * - `"true"` / `"false"` / `"1"` / `"0"` and `1` / `0` are accepted for BOOLEAN.
 *
 * Types not listed below (JSON, BLOB, ARRAY, GEOMETRY, VIRTUAL and others) are
 * left to Sequelize and the database.
 */

/** Signed and unsigned ranges of the integer types. */
const INTEGER_RANGES = {
  TINYINT: { min: -128n, max: 127n, unsignedMax: 255n },
  SMALLINT: { min: -32768n, max: 32767n, unsignedMax: 65535n },
  MEDIUMINT: { min: -8388608n, max: 8388607n, unsignedMax: 16777215n },
  INTEGER: { min: -2147483648n, max: 2147483647n, unsignedMax: 4294967295n },
  BIGINT: {
    min: -9223372036854775808n,
    max: 9223372036854775807n,
    unsignedMax: 18446744073709551615n,
  },
};

const FLOAT_TYPES = new Set(['FLOAT', 'DOUBLE PRECISION', 'DOUBLE', 'REAL', 'NUMBER']);
const LENGTH_LIMITED_STRING_TYPES = new Set(['STRING', 'CHAR']);
const STRING_TYPES = new Set(['STRING', 'CHAR', 'TEXT', 'CITEXT']);

const INTEGER_STRING = /^-?\d+$/;
const NUMERIC_STRING = /^-?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;
const UUID_STRING = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const ISO_DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_STRING = /^(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/;

/**
 * The Sequelize type key of an attribute, e.g. `'INTEGER'` or `'DOUBLE PRECISION'`.
 * @param {Object} attribute - A model attribute definition
 * @returns {String|null} The key, or null when it cannot be read
 */
function typeKey(attribute) {
  const type = attribute && attribute.type;
  if (!type) {
    return null;
  }
  return type.key || (type.constructor && type.constructor.key) || null;
}

/**
 * Whether year, month and day form a real calendar date (no Feb 30).
 * @param {String} year - Four-digit year
 * @param {String} month - Two-digit month
 * @param {String} day - Two-digit day
 * @returns {Boolean} True for a real date
 */
function isCalendarDate(year, month, day) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/**
 * Whether hours, minutes and optional seconds are within range.
 * @param {String} hours - Two-digit hours
 * @param {String} minutes - Two-digit minutes
 * @param {String} [seconds] - Two-digit seconds
 * @returns {Boolean} True for a valid time of day
 */
function isTimeOfDay(hours, minutes, seconds) {
  return (
    Number(hours) <= 23 && Number(minutes) <= 59 && (seconds === undefined || Number(seconds) <= 59)
  );
}

/**
 * Checks an integer-family value, converting integer strings.
 * @param {String} key - The integer type key
 * @param {Object} type - The Sequelize type instance (for `unsigned`)
 * @param {*} value - The value written
 * @returns {Object} `{ value }` or `{ error }`
 */
function checkInteger(key, type, value) {
  const mustBeInteger = { error: 'must be an integer' };
  let asBigInt;

  if (typeof value === 'number') {
    if (!Number.isInteger(value)) {
      return mustBeInteger;
    }
    asBigInt = BigInt(value);
  } else if (typeof value === 'string' && INTEGER_STRING.test(value)) {
    asBigInt = BigInt(value);
  } else {
    return mustBeInteger;
  }

  const range = INTEGER_RANGES[key];
  const unsigned = Boolean(type && type.options && type.options.unsigned);
  const min = unsigned ? 0n : range.min;
  const max = unsigned ? range.unsignedMax : range.max;
  if (asBigInt < min || asBigInt > max) {
    return { error: `must be an integer from ${min} to ${max}` };
  }

  if (typeof value === 'string') {
    const asNumber = Number(value);
    // A BIGINT beyond the safe range stays a string so no digits are lost.
    return { value: Number.isSafeInteger(asNumber) ? asNumber : value };
  }
  return { value };
}

/**
 * Checks a floating-point value, converting numeric strings.
 * @param {*} value - The value written
 * @returns {Object} `{ value }` or `{ error }`
 */
function checkFloat(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return { value };
  }
  if (typeof value === 'string' && NUMERIC_STRING.test(value)) {
    const asNumber = Number(value);
    if (Number.isFinite(asNumber)) {
      return { value: asNumber };
    }
  }
  return { error: 'must be a number' };
}

/**
 * Checks a DECIMAL value. Numeric strings are kept as strings, which the
 * database stores exactly; converting them could lose digits.
 * @param {*} value - The value written
 * @returns {Object} `{ value }` or `{ error }`
 */
function checkDecimal(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return { value };
  }
  if (typeof value === 'string' && NUMERIC_STRING.test(value)) {
    return { value };
  }
  return { error: 'must be a number' };
}

/**
 * Checks a BOOLEAN value, converting `"true"`, `"false"`, `"1"`, `"0"`, `1`, `0`.
 * @param {*} value - The value written
 * @returns {Object} `{ value }` or `{ error }`
 */
function checkBoolean(value) {
  if (typeof value === 'boolean') {
    return { value };
  }
  if (value === 1 || value === '1' || value === 'true') {
    return { value: true };
  }
  if (value === 0 || value === '0' || value === 'false') {
    return { value: false };
  }
  return { error: 'must be a boolean' };
}

/**
 * Checks a string-family value, converting numbers, and the declared length of
 * STRING / CHAR columns.
 * @param {String} key - The string type key
 * @param {Object} type - The Sequelize type instance (for its length)
 * @param {*} value - The value written
 * @returns {Object} `{ value }` or `{ error }`
 */
/**
 * Counts the characters (code points) in `text`, stopping once the count
 * passes `limit`, so an oversized string is not walked to the end.
 * @param {String} text - The string to count
 * @param {Number} limit - The largest count that matters
 * @returns {Number} The count, or `limit + 1` when it is over
 */
function characterCount(text, limit) {
  if (text.length <= limit) {
    return text.length;
  }
  let count = 0;
  for (const _char of text) {
    count++;
    if (count > limit) {
      break;
    }
  }
  return count;
}

function checkString(key, type, value) {
  let text;
  if (typeof value === 'string') {
    text = value;
  } else if (typeof value === 'number' && Number.isFinite(value)) {
    text = String(value);
  } else {
    return { error: 'must be a string' };
  }

  if (LENGTH_LIMITED_STRING_TYPES.has(key)) {
    const maxLength = type && type._length;
    // Counted in characters (code points), as databases count them, not
    // UTF-16 units: an emoji is one character, not two.
    if (typeof maxLength === 'number' && characterCount(text, maxLength) > maxLength) {
      return { error: `must be at most ${maxLength} characters` };
    }
  }
  return { value: text };
}

/**
 * Checks a DATE value: an ISO 8601 date or date-time string, or a timestamp in
 * milliseconds.
 * @param {*} value - The value written
 * @returns {Object} `{ value }` or `{ error }`
 */
function checkDate(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return { value };
  }
  if (typeof value === 'string') {
    const match = ISO_DATE.exec(value);
    if (
      match &&
      isCalendarDate(match[1], match[2], match[3]) &&
      (match[4] === undefined || isTimeOfDay(match[4], match[5], match[6]))
    ) {
      return { value };
    }
  }
  return { error: 'must be a valid ISO 8601 date' };
}

/**
 * Checks a DATEONLY value: an ISO 8601 date (`YYYY-MM-DD`).
 * @param {*} value - The value written
 * @returns {Object} `{ value }` or `{ error }`
 */
function checkDateOnly(value) {
  if (typeof value === 'string') {
    const match = ISO_DATE_ONLY.exec(value);
    if (match && isCalendarDate(match[1], match[2], match[3])) {
      return { value };
    }
  }
  return { error: 'must be a valid date (YYYY-MM-DD)' };
}

/**
 * Checks a TIME value: `HH:MM` or `HH:MM:SS`, optionally with fractions.
 * @param {*} value - The value written
 * @returns {Object} `{ value }` or `{ error }`
 */
function checkTime(value) {
  if (typeof value === 'string') {
    const match = TIME_STRING.exec(value);
    if (match && isTimeOfDay(match[1], match[2], match[3])) {
      return { value };
    }
  }
  return { error: 'must be a valid time (HH:MM:SS)' };
}

/**
 * Checks a UUID value.
 * @param {*} value - The value written
 * @returns {Object} `{ value }` or `{ error }`
 */
function checkUuid(value) {
  if (typeof value === 'string' && UUID_STRING.test(value)) {
    return { value };
  }
  return { error: 'must be a valid UUID' };
}

/**
 * Checks an ENUM value against the allowed values, converting a number whose
 * string form is one of them.
 * @param {Object} attribute - The attribute definition
 * @param {*} value - The value written
 * @returns {Object} `{ value }` or `{ error }`
 */
function checkEnum(attribute, value) {
  const allowed = (attribute.type && attribute.type.values) || attribute.values || [];
  const candidate = typeof value === 'number' ? String(value) : value;
  if (typeof candidate === 'string' && allowed.indexOf(candidate) !== -1) {
    return { value: candidate };
  }
  return { error: `must be one of: ${allowed.join(', ')}` };
}

/**
 * Checks a value against its column type and returns the value to store.
 * @param {Object} attribute - The model attribute definition
 * @param {*} value - The value written (never null or undefined)
 * @returns {Object} `{ value }` to store, or `{ error }` describing the problem
 *   (completing "Field 'x' ..."); `{ value }` unchanged for unchecked types
 */
function checkValue(attribute, value) {
  const key = typeKey(attribute);
  const type = attribute.type;

  if (Object.prototype.hasOwnProperty.call(INTEGER_RANGES, key)) {
    return checkInteger(key, type, value);
  }
  if (FLOAT_TYPES.has(key)) {
    return checkFloat(value);
  }
  if (key === 'DECIMAL') {
    return checkDecimal(value);
  }
  if (key === 'BOOLEAN') {
    return checkBoolean(value);
  }
  if (STRING_TYPES.has(key)) {
    return checkString(key, type, value);
  }
  if (key === 'DATE') {
    return checkDate(value);
  }
  if (key === 'DATEONLY') {
    return checkDateOnly(value);
  }
  if (key === 'TIME') {
    return checkTime(value);
  }
  if (key === 'UUID') {
    return checkUuid(value);
  }
  if (key === 'ENUM') {
    return checkEnum(attribute, value);
  }
  return { value };
}

module.exports = { checkValue };
