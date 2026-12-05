/**
 * Keeps deprecated names inside `__tests__/deprecated/`.
 *
 * The compatibility tests in this folder are the only tests that may use a
 * deprecated snake_case name; everywhere else the suite uses the canonical
 * camelCase names, so it keeps exercising what users are told to write. The
 * list of deprecated names comes from the rename tables in `src`, so a name
 * deprecated later is covered without touching this file.
 */

const fs = require('fs');
const path = require('path');
const { OPTION_ALIASES, RELATION_ID_MAPPING_ALIASES } = require('../../src/optionAliases');
const {
  QUERY_PARAM_ALIASES,
  SEARCH_BODY_ALIASES,
  PAGING_ALIASES,
  ORDERING_ALIASES,
  FILTER_OPERATOR_ALIASES,
} = require('../../src/requestAliases');
const { DEPRECATED_HELPER_NAMES } = require('../../src/contextHelpers');

const TESTS_ROOT = path.join(__dirname, '..');
const DEPRECATED_DIR = __dirname;

const DEPRECATED_NAMES = [
  ...Object.keys(OPTION_ALIASES),
  ...Object.keys(RELATION_ID_MAPPING_ALIASES),
  ...Object.keys(QUERY_PARAM_ALIASES).map(name => name.replace(/^api:/, '')),
  ...Object.keys(SEARCH_BODY_ALIASES),
  ...Object.keys(PAGING_ALIASES),
  ...Object.keys(ORDERING_ALIASES),
  ...Object.keys(FILTER_OPERATOR_ALIASES),
  ...Object.keys(DEPRECATED_HELPER_NAMES),
  // Context properties and the factory.
  'count_only',
  'model_options',
  'id_mapping',
  'preResult',
  'create_apialize',
];

const pattern = new RegExp(
  `(?<![A-Za-z0-9_])(${[...new Set(DEPRECATED_NAMES)].join('|')})(?![A-Za-z0-9_])`,
  'g',
);

function testFiles(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (full !== DEPRECATED_DIR) {
        files.push(...testFiles(full));
      }
    } else if (/\.(js|ts)$/.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

test('no test outside __tests__/deprecated uses a deprecated name', () => {
  const offenders = [];
  for (const file of testFiles(TESTS_ROOT)) {
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, index) => {
      for (const match of line.matchAll(pattern)) {
        offenders.push(`${path.relative(TESTS_ROOT, file)}:${index + 1} ${match[1]}`);
      }
    });
  }
  expect(offenders).toEqual([]);
});
