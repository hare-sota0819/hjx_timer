const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const brand = require('../electron/brand.cjs');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('the names are ones every system can use', () => {
  const { plain, check, ...names } = brand;
  assert.equal(check(names), names);
  const bad = (change, why) => assert.throws(() => check({ ...names, ...change }), why);
  bad({ name: '' }, /name/);
  bad({ name: 'x'.repeat(41) }, /name/);
  // A program, a data folder or a file's start that is a path, or that Windows cannot keep.
  for (const value of ['', '../up', 'a/b', 'a\\b', 'C:', 'trailing.', 'trailing ', '.hidden'])
    for (const key of ['program', 'data', 'file']) bad({ [key]: value }, new RegExp(key));
  bad({ file: 'two words' }, /file/);
  bad({ repo: 'just-a-name' }, /repo/);
  bad({ repo: 'https://github.com/owner/name' }, /repo/);
  bad({ id: 'has space' }, /id/);
  bad({ bundleId: 'under_score' }, /bundleId/);
  bad({ before: { data: ['fine', '../up'], file: [] } }, /before\.data/);
  bad({ before: { data: [], file: ['two words'] } }, /before\.file/);
  bad({ before: { data: [] } }, /before\.file/);
  bad({ before: {} }, /before/);
  assert.equal(plain('Two Words'), true);
  assert.equal(plain('archive-1.0_x'), true);
  assert.equal(plain(undefined), false);
});

test('a data folder the app had before is never also the one it has now', () => {
  assert.equal(brand.before.data.includes(brand.data), false);
});

// The name is written in one place. These are the files that used to spell it out; a name in
// quotes there again would be one the next rename misses.
test('nothing that names the app spells the name out', () => {
  const spelled = /(['"`])archive(\.exe|\.app)?\1|'archive-v|`archive-v|archive-win32-/;
  for (const file of [
    'electron/main.cjs',
    'electron/updater.cjs',
    'electron/extras.cjs',
    'scripts/package.mjs',
  ])
    assert.doesNotMatch(read(file).replace(/^\s*(\/\/|\*).*$/gm, ''), spelled, file);
  // On screen: as text of its own, or inside a sentence.
  const shown = />\s*archive\s*<|archive (v\{|종료|열기)|archive(는|에서)/;
  for (const file of [
    'src/App.tsx',
    'src/Onboarding.tsx',
    'src/UsageGuide.tsx',
    'src/WebGuide.ts',
    'src/Stats.tsx',
    'src/statistics.ts',
  ])
    assert.doesNotMatch(read(file), shown, file);
});
