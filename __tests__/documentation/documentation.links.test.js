/**
 * Documentation links
 *
 * Every relative link in README.md, CHANGELOG.md and documentation/ points to a
 * file that exists and, when it names one, to a heading in that file. Headings
 * are turned into anchors the way GitHub does: lower-cased, punctuation
 * removed, spaces as hyphens, and a repeated heading numbered (-1, -2, ...).
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '../..');
const DOCS = path.join(ROOT, 'documentation');
const FILES = ['README.md', 'CHANGELOG.md'].concat(
  fs
    .readdirSync(DOCS)
    .filter(name => name.endsWith('.md'))
    .map(name => path.join('documentation', name)),
);

// Code blocks are left out: a `](` inside code is not a link.
const withoutCode = text => text.replace(/```[\s\S]*?```/g, '');

const slug = heading =>
  heading
    .trim()
    .toLowerCase()
    .replace(/[^\w\- ]/g, '')
    .replace(/ /g, '-');

function anchorsOf(file) {
  const anchors = new Set();
  const seen = {};
  const text = withoutCode(fs.readFileSync(path.join(ROOT, file), 'utf8'));
  for (const match of text.matchAll(/^#+ (.*)$/gm)) {
    const base = slug(match[1]);
    seen[base] = seen[base] === undefined ? 0 : seen[base] + 1;
    anchors.add(seen[base] === 0 ? base : `${base}-${seen[base]}`);
  }
  return anchors;
}

describe('Documentation links', () => {
  test.each(FILES)('%s: every relative link resolves', file => {
    const text = withoutCode(fs.readFileSync(path.join(ROOT, file), 'utf8'));
    const broken = [];
    for (const match of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      const link = match[1];
      if (/^(https?|mailto):/.test(link)) {
        continue;
      }
      const [target, anchor] = link.split('#');
      const targetFile = target ? path.normalize(path.join(path.dirname(file), target)) : file;
      if (!fs.existsSync(path.join(ROOT, targetFile))) {
        broken.push(`${link} (no such file)`);
      } else if (
        anchor &&
        targetFile.endsWith('.md') &&
        !anchorsOf(targetFile).has(anchor.toLowerCase())
      ) {
        broken.push(`${link} (no such heading)`);
      }
    }
    expect(broken).toEqual([]);
  });
});
