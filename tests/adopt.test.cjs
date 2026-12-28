const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { adopt, sweep, MARK, STAGE } = require('../electron/adopt.cjs');
const { Store } = require('../electron/store.cjs');

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'archive-adopt-'));
/** Every file under a folder with what is in it, to tell whether anything changed. */
function listing(dir, under = '') {
  return fs
    .readdirSync(path.join(dir, under), { withFileTypes: true })
    .flatMap((entry) => {
      const name = path.join(under, entry.name);
      return entry.isDirectory()
        ? listing(dir, name)
        : [`${name.split(path.sep).join('/')}=${fs.readFileSync(path.join(dir, name), 'hex')}`];
    })
    .sort();
}
/** A data folder as an earlier version leaves it: real records, and what Electron keeps there. */
function earlier(root, name = 'before') {
  const dir = path.join(root, name);
  fs.mkdirSync(path.join(dir, 'spaces'), { recursive: true });
  const store = new Store(path.join(dir, 'focusdesk.sqlite'), { seed: false });
  const project = store.addProject({ name: '수학', color: '#aabbcc' });
  store.addTask({ projectId: project.id, title: '미적분 3단원' });
  store.close();
  new Store(path.join(dir, 'spaces', 'second.sqlite'), { seed: false }).close();
  const put = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  };
  put('spaces.json', JSON.stringify({ current: 'main', spaces: [] }));
  put('google-token.bin', 'encrypted sign-in');
  put('google-client.json', '{"clientId":"x"}');
  // The key the sign-in is encrypted with, the interface's own storage and its settings.
  put('Local State', '{"os_crypt":{"encrypted_key":"k"}}');
  put('Local Storage/leveldb/000003.log', 'archive:draft:1');
  put('Preferences', '{}');
  // Not taken: a downloaded update, a running app's marks, what Chromium rebuilds.
  put('update/v9.9.9/big.bin', 'x'.repeat(1000));
  put('lockfile', '');
  put('SingletonLock', '');
  put('Cache/Cache_Data/data_0', 'cache');
  put('Code Cache/js/index', 'cache');
  put('GPUCache/data_1', 'cache');
  put('DawnGraphiteCache/data_2', 'cache');
  put('Crashpad/settings.dat', 'crash');
  return dir;
}

test('records kept under an earlier name are copied to the new one, and the old folder is left as it was', () => {
  const root = temp(),
    old = earlier(root),
    before = listing(old);
  // The single-instance lock has made the new folder already.
  fs.mkdirSync(path.join(root, 'after'));
  fs.writeFileSync(path.join(root, 'after', 'lockfile'), 'mine');
  const at = new Date('2027-01-02T03:04:05Z');
  assert.equal(adopt({ root, to: 'after', from: ['before'], now: () => at }), old);
  const fresh = path.join(root, 'after');
  assert.deepEqual(fs.readdirSync(fresh).sort(), [
    'Local State',
    'Local Storage',
    'Preferences',
    MARK,
    'focusdesk.sqlite',
    'google-client.json',
    'google-token.bin',
    'lockfile',
    'spaces',
    'spaces.json',
  ]);
  assert.equal(fs.readFileSync(path.join(fresh, 'lockfile'), 'utf8'), 'mine');
  assert.equal(fs.readFileSync(path.join(fresh, 'google-token.bin'), 'utf8'), 'encrypted sign-in');
  assert.deepEqual(fs.readdirSync(path.join(fresh, 'spaces')), ['second.sqlite']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(fresh, MARK), 'utf8')), {
    from: 'before',
    at: '2027-01-02T03:04:05.000Z',
  });
  // The copy opens as the records they are.
  const store = new Store(path.join(fresh, 'focusdesk.sqlite'), { seed: false });
  assert.deepEqual(
    store.tasks().map((task) => task.title),
    ['미적분 3단원'],
  );
  store.close();
  // Nothing of the earlier folder was moved, changed or removed.
  assert.deepEqual(listing(old), before);
});

test('nothing is taken when there is nothing earlier, or records are here already', () => {
  const root = temp();
  // No earlier folder at all, an empty one, and one without records.
  assert.equal(adopt({ root, to: 'after', from: ['before'] }), null);
  assert.equal(fs.existsSync(path.join(root, 'after')), false);
  fs.mkdirSync(path.join(root, 'before', 'Cache'), { recursive: true });
  assert.equal(adopt({ root, to: 'after', from: ['before'] }), null);
  assert.equal(adopt({ root, to: 'after', from: [] }), null);
  // The first earlier folder that has records is the one taken; one named like this one is not.
  const old = earlier(root, 'older');
  fs.mkdirSync(path.join(root, 'here'));
  fs.writeFileSync(path.join(root, 'here', 'focusdesk.sqlite'), 'records made under this name');
  assert.equal(adopt({ root, to: 'here', from: ['here', 'before', 'older'] }), null);
  assert.equal(
    fs.readFileSync(path.join(root, 'here', 'focusdesk.sqlite'), 'utf8'),
    'records made under this name',
  );
  assert.equal(fs.existsSync(path.join(root, 'here', MARK)), false);
  assert.equal(adopt({ root, to: 'after', from: ['after', 'before', 'older'] }), old);
  // Once taken, never again: not when started again, and not after the records were cleared.
  fs.writeFileSync(path.join(old, 'google-token.bin'), 'a newer sign-in');
  assert.equal(adopt({ root, to: 'after', from: ['older'] }), null);
  for (const name of ['focusdesk.sqlite', 'spaces.json']) fs.rmSync(path.join(root, 'after', name));
  assert.equal(adopt({ root, to: 'after', from: ['older'] }), null);
  assert.equal(fs.existsSync(path.join(root, 'after', 'focusdesk.sqlite')), false);
});

test('a copy that was cut short is done again from the start', (t) => {
  const root = temp(),
    old = earlier(root),
    fresh = path.join(root, 'after');
  // It fails as the records themselves are about to go in: everything else is in place by then.
  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (path.basename(to) === 'focusdesk.sqlite') throw new Error('disk full');
    return rename(from, to);
  });
  assert.throws(() => adopt({ root, to: 'after', from: ['before'] }), /disk full/);
  t.mock.restoreAll();
  assert.equal(fs.existsSync(path.join(fresh, STAGE)), true);
  assert.equal(fs.existsSync(path.join(fresh, MARK)), false);
  assert.equal(fs.existsSync(path.join(fresh, 'focusdesk.sqlite')), false);
  // What had arrived is not trusted: the earlier folder may have been written to since.
  fs.writeFileSync(path.join(fresh, 'google-token.bin'), 'half a file');
  fs.writeFileSync(path.join(old, 'google-token.bin'), 'a newer sign-in');
  assert.equal(adopt({ root, to: 'after', from: ['before'] }), old);
  assert.equal(fs.readFileSync(path.join(fresh, 'google-token.bin'), 'utf8'), 'a newer sign-in');
  assert.equal(fs.existsSync(path.join(fresh, STAGE)), false);
  assert.equal(fs.existsSync(path.join(fresh, MARK)), true);
  const store = new Store(path.join(fresh, 'focusdesk.sqlite'), { seed: false });
  assert.equal(store.tasks().length, 1);
  store.close();
});

test('the update an earlier name had downloaded is cleared once its records are taken', async () => {
  const root = temp(),
    old = earlier(root),
    gone = async () => {
      for (let i = 0; i < 100 && fs.existsSync(path.join(old, 'update')); i++)
        await new Promise((resolve) => setTimeout(resolve, 20));
      return !fs.existsSync(path.join(old, 'update'));
    };
  // Before anything was taken along, nothing of the earlier folder is touched.
  sweep({ root, to: 'after', from: ['before'] });
  adopt({ root, to: 'after', from: ['before'] });
  // A download still waiting to be applied there belongs to a copy of the app that is in use.
  fs.writeFileSync(path.join(old, 'update', 'ready.json'), '{}');
  sweep({ root, to: 'after', from: ['before'] });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(fs.existsSync(path.join(old, 'update', 'v9.9.9', 'big.bin')), true);
  // Only a folder this app lists as its own earlier one is cleared.
  fs.rmSync(path.join(old, 'update', 'ready.json'));
  sweep({ root, to: 'after', from: ['other'] });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(fs.existsSync(path.join(old, 'update')), true);
  sweep({ root, to: 'after', from: ['before'] });
  assert.ok(await gone());
  // The records there stay.
  assert.equal(fs.existsSync(path.join(old, 'focusdesk.sqlite')), true);
  // Nothing to clear, nothing taken, no folder at all: it never throws.
  sweep({ root, to: 'after', from: ['before'] });
  sweep({ root, to: 'nowhere', from: ['before'] });
  sweep({ root: path.join(root, 'missing'), to: 'after', from: ['before'] });
});
