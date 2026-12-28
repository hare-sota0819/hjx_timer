const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Spaces } = require('../electron/spaces.cjs');
const brand = require('../electron/brand.cjs');
const { Store, SCHEMA_VERSION } = require('../electron/store.cjs');
const { Timer } = require('../electron/timer.cjs');
const { writeZip } = require('../electron/zip.cjs');
const { unzip, entries } = require('../electron/unzip.cjs');
const { makeZip } = require('./make-zip.cjs');

const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), 'archive-spaces-'));
const session = (taskId, id, start = 1000) => ({
  id,
  taskId,
  mode: 'free',
  targetSeconds: 0,
  startedAt: start,
  endedAt: start + 60000,
  seconds: 60,
  segments: [{ start, end: start + 60000 }],
});
/** A data folder as a version from before spaces left it: one database, in use. */
function install(dir = folder()) {
  const store = new Store(path.join(dir, 'focusdesk.sqlite'));
  store.updateProfile(
    { username: '소타', goalName: '기말고사', goalDate: '2026-12-20' },
    { completeOnboarding: true },
  );
  const project = store.addProject({ name: '공학수학', color: '#aabbcc' }),
    task = store.addTask({ projectId: project.id, title: '오답 정리' });
  store.addSession(session(task.id, 'first'));
  store.updatePreferences({ theme: 'dark', defaultMinutes: 50 });
  store.setSetting('windowBounds', { x: 1, y: 2, width: 3, height: 4 });
  store.saveTemplate(project.id, '한 학기');
  store.close();
  return { dir, project, task };
}
const rows = (file) => {
  const store = new Store(file);
  try {
    return {
      projects: store.projects().map((p) => p.name),
      tasks: store.tasks().map((t) => t.title),
      sessions: store.sessions().map((s) => s.id),
      goal: store.getSetting('preferences').goalName || '',
    };
  } finally {
    store.close();
  }
};

test('an install from before spaces becomes the first space, untouched and in its old place', () => {
  const { dir } = install();
  const before = rows(path.join(dir, 'focusdesk.sqlite'));
  const spaces = new Spaces(dir);
  assert.deepEqual(
    spaces.list().map((space) => [space.id, space.name, space.current]),
    [['main', '내 워크스페이스', true]],
  );
  assert.deepEqual(
    { ...spaces.list()[0], createdAt: 0 },
    {
      id: 'main',
      name: '내 워크스페이스',
      createdAt: 0,
      current: true,
      projects: 1,
      tasks: 1,
      sessions: 1,
      seconds: 60,
      firstAt: 1000,
      lastAt: 61000,
      goalName: '기말고사',
      goalDate: '2026-12-20',
      goalEndDate: '',
      empty: false,
    },
  );
  assert.equal(spaces.store.projects()[0].name, '공학수학');
  spaces.close();
  assert.deepEqual(
    fs.readdirSync(dir).sort(),
    ['focusdesk.sqlite', 'spaces', 'spaces.json'].sort(),
  );
  // What a version from before spaces would read is all still there.
  assert.deepEqual(rows(path.join(dir, 'focusdesk.sqlite')), before);
});

test('the first one still named as 0.17.0 named it takes the name used now; a name someone chose stays', () => {
  const stockName = '기본 공간';
  // As 0.17.0 left it: the list and the file both carry that version's stock name.
  const { dir } = install();
  const index = path.join(dir, 'spaces.json');
  const entry = (id, name, file) => ({ id, name, file, createdAt: 5 });
  const mark = (file, value) => {
    const store = new Store(path.join(dir, file));
    store.setSetting('space', value);
    store.close();
  };
  fs.mkdirSync(path.join(dir, 'spaces'));
  new Store(path.join(dir, 'spaces', 'other.sqlite')).close();
  mark('focusdesk.sqlite', { id: 'main', name: stockName, createdAt: 5 });
  fs.writeFileSync(
    index,
    JSON.stringify({
      version: 1,
      current: 'main',
      stats: [],
      spaces: [
        entry('main', stockName, 'focusdesk.sqlite'),
        entry('other', stockName + ' (2)', 'spaces/other.sqlite'),
      ],
    }),
  );
  let spaces = new Spaces(dir);
  assert.deepEqual(
    spaces.list().map((space) => [space.id, space.name]),
    [
      ['main', '내 워크스페이스'],
      ['other', stockName + ' (2)'],
    ],
  );
  assert.equal(spaces.store.getSetting('space').name, '내 워크스페이스');
  assert.equal(spaces.store.projects()[0].name, '공학수학');
  spaces.close();
  assert.equal(JSON.parse(fs.readFileSync(index, 'utf8')).spaces[0].name, '내 워크스페이스');

  // The list is lost while the file still says the old stock name.
  mark('focusdesk.sqlite', { id: 'main', name: stockName, createdAt: 5 });
  fs.rmSync(index);
  spaces = new Spaces(dir);
  assert.equal(spaces.find('main').name, '내 워크스페이스');
  // A name somebody gave is theirs, whatever it is.
  spaces.rename('main', '1학년 2학기');
  spaces.close();
  spaces = new Spaces(dir);
  assert.equal(spaces.find('main').name, '1학년 2학기');
  spaces.close();
});

test('a new space starts empty; the settings go along and the goal and records stay behind', () => {
  const { dir, task } = install();
  const spaces = new Spaces(dir);
  spaces.store.setSetting('activeTimer', { id: 'running', taskId: task.id });
  spaces.store.setSetting('projectColours:v2', { at: 1, before: { moved: '#ac9ae6' } });
  const winter = spaces.add('  겨울방학 ');
  assert.equal(winter.name, '겨울방학');
  assert.equal(winter.empty, true);
  assert.equal(spaces.list().find((space) => space.current).id, 'main');
  spaces.open(winter.id);
  const store = spaces.store;
  assert.deepEqual(
    [store.projects(), store.tasks(), store.sessions(), store.plans()],
    [[], [], [], []],
  );
  const preferences = store.getSetting('preferences');
  assert.equal(preferences.username, '소타');
  assert.equal(preferences.theme, 'dark');
  assert.equal(preferences.defaultMinutes, 50);
  assert.equal(preferences.goalName, undefined);
  assert.equal(preferences.appleEnabled, false);
  assert.equal(store.getSetting('onboarded'), true);
  assert.deepEqual(store.getSetting('windowBounds'), { x: 1, y: 2, width: 3, height: 4 });
  assert.equal(store.templateSummaries()[0].name, '한 학기');
  assert.equal(store.getSetting('activeTimer'), null);
  // A setting changed here is the app's: it is there again in the first space.
  store.updatePreferences({ theme: 'light' });
  store.setSetting('preferences', { ...store.getSetting('preferences'), goalName: '토익' });
  // So is the note of which project colours were moved when 0.21.0 replaced them.
  assert.deepEqual(store.getSetting('projectColours:v2').before, {});
  // The colour it is marked in is its own too, like its goal.
  store.updatePreferences({ pointColor: 'pink' });
  const project = store.addProject({ name: '영어' });
  store.addTask({ projectId: project.id, title: '단어' });
  spaces.open('main');
  assert.equal(spaces.store.getSetting('preferences').theme, 'light');
  assert.equal(spaces.store.getSetting('preferences').goalName, '기말고사');
  assert.equal(spaces.store.getSetting('preferences').pointColor, undefined);
  assert.deepEqual(spaces.store.getSetting('projectColours:v2').before, { moved: '#ac9ae6' });
  spaces.open(winter.id);
  assert.equal(spaces.store.getSetting('preferences').pointColor, 'pink');
  spaces.open('main');
  assert.deepEqual(
    spaces.store.projects().map((p) => p.name),
    ['공학수학'],
  );
  assert.equal(spaces.store.getSetting('activeTimer').id, 'running');
  assert.deepEqual(
    spaces.list().map((space) => [space.name, space.current, space.projects, space.goalName]),
    [
      ['내 워크스페이스', true, 1, '기말고사'],
      ['겨울방학', false, 1, '토익'],
    ],
  );
  spaces.close();
  // Open again: the space that was open, and both lists as they were.
  const again = new Spaces(dir);
  assert.deepEqual(
    again.list().map((space) => [space.name, space.current]),
    [
      ['내 워크스페이스', true],
      ['겨울방학', false],
    ],
  );
  again.open(winter.id);
  again.close();
  const third = new Spaces(dir);
  assert.equal(third.store.projects()[0].name, '영어');
  third.close();
});

test('names are trimmed, limited and never shared; the open space cannot be removed', async () => {
  const spaces = new Spaces(folder());
  for (const bad of ['', '   ', 'x'.repeat(41), 'a\nb', 7, null])
    assert.throws(() => spaces.add(bad), /1–40자/);
  spaces.add('겨울방학');
  assert.throws(() => spaces.add('겨울방학'), /같은 이름/);
  assert.throws(() => spaces.add(' 내 워크스페이스'), /같은 이름/);
  assert.equal(spaces.rename('main', '1학년 2학기').name, '1학년 2학기');
  assert.equal(spaces.rename('main', '1학년 2학기').name, '1학년 2학기');
  assert.throws(() => spaces.rename('main', '겨울방학'), /같은 이름/);
  assert.throws(() => spaces.rename('nobody', 'x'), /찾을 수 없어요/);
  assert.throws(() => spaces.open('nobody'), /찾을 수 없어요/);
  await assert.rejects(() => spaces.remove('main'), /열려 있는 워크스페이스/);
  assert.equal(spaces.store.getSetting('space').name, '1학년 2학기');
  spaces.close();
});

test('a space is written to one ZIP file and comes back from it as a new space', async () => {
  const { dir, task } = install();
  const spaces = new Spaces(dir);
  spaces.store.setSetting('activeTimer', { id: 'running', taskId: task.id });
  const file = path.join(dir, 'backup.zip');
  const written = spaces.exportTo('main', file, { version: '9.9.9' });
  assert.equal(written.name, '내 워크스페이스');
  assert.deepEqual(
    entries(file).map((entry) => entry.name),
    ['space.json', 'space.sqlite'],
  );
  assert.deepEqual(fs.readdirSync(path.join(dir, 'spaces')), []);
  const out = path.join(dir, 'unzipped');
  await unzip(file, out);
  const manifest = JSON.parse(fs.readFileSync(path.join(out, 'space.json'), 'utf8'));
  assert.equal(manifest.format, 'archive-space');
  assert.equal(manifest.name, '내 워크스페이스');
  assert.equal(manifest.schema, SCHEMA_VERSION);
  assert.equal(manifest.app, '9.9.9');
  assert.equal(manifest.summary.sessions, 1);
  // Exporting does not disturb the space itself, a session being timed included.
  assert.equal(spaces.store.getSetting('activeTimer').id, 'running');
  const back = await spaces.importFrom(file);
  assert.equal(back.name, '내 워크스페이스 (2)');
  assert.equal(back.current, false);
  assert.equal(back.sessions, 1);
  assert.deepEqual(rows(spaces.fileOf(spaces.find(back.id))), {
    projects: ['공학수학'],
    tasks: ['오답 정리'],
    sessions: ['first'],
    goal: '기말고사',
  });
  spaces.open(back.id);
  assert.equal(spaces.store.getSetting('activeTimer'), null);
  assert.equal(spaces.store.getSetting('space').name, '내 워크스페이스 (2)');
  // The other space of the same content may be written too, while it is closed.
  spaces.exportTo('main', path.join(dir, 'closed.zip'));
  assert.equal(entries(path.join(dir, 'closed.zip')).length, 2);
  spaces.close();
});

test('only a file the app wrote is taken in, and nothing is left behind by one that is not', async () => {
  const dir = folder(),
    spaces = new Spaces(dir);
  const file = path.join(dir, 'x.zip');
  const refuse = async (bytes, pattern = /내보낸 워크스페이스 파일이 아니에요/) => {
    fs.writeFileSync(file, bytes);
    await assert.rejects(() => spaces.importFrom(file), pattern);
    assert.deepEqual(fs.readdirSync(path.join(dir, 'spaces')), []);
    assert.equal(spaces.list().length, 1);
  };
  const database = (work = () => {}) => {
    const made = path.join(dir, 'made.sqlite');
    fs.rmSync(made, { force: true });
    const store = new Store(made);
    work(store);
    store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    store.close();
    return fs.readFileSync(made);
  };
  const manifest = (more = {}) =>
    JSON.stringify({ format: 'archive-space', version: 1, name: '가져온 워크스페이스', ...more });
  await refuse('not a zip at all');
  await refuse(makeZip([{ name: 'space.json', data: manifest() }]));
  await refuse(
    makeZip([
      { name: 'space.json', data: manifest() },
      { name: 'space.sqlite', data: database() },
      { name: 'extra.txt', data: 'x' },
    ]),
  );
  await refuse(
    makeZip([
      { name: 'space.json', data: manifest({ format: 'something-else' }) },
      { name: 'space.sqlite', data: database() },
    ]),
  );
  await refuse(
    makeZip([
      { name: 'space.json', data: manifest() },
      { name: 'space.sqlite', data: 'this is not a database' },
    ]),
  );
  await refuse(
    makeZip([
      { name: 'space.json', data: manifest() },
      {
        name: 'space.sqlite',
        data: database((store) => store.db.exec(`PRAGMA user_version=${SCHEMA_VERSION + 1}`)),
      },
    ]),
    new RegExp(`더 새로운 ${brand.name}`),
  );
  // A good one, with a name that cannot be used, still comes in under the stock name.
  fs.writeFileSync(
    file,
    makeZip([
      { name: 'space.json', data: manifest({ name: '' }) },
      {
        name: 'space.sqlite',
        data: database((store) => store.addProject({ name: '다른 PC의 프로젝트' })),
      },
    ]),
  );
  const added = await spaces.importFrom(file);
  assert.equal(added.name, '내 워크스페이스 (2)');
  assert.equal(added.projects, 1);
  spaces.close();
});

test('removing a space takes its file away and leaves the others alone', async () => {
  const { dir } = install();
  const spaces = new Spaces(dir);
  const winter = spaces.add('겨울방학'),
    summer = spaces.add('여름방학');
  spaces.open(winter.id);
  spaces.setStats(['main', winter.id]);
  const discarded = [];
  await spaces.remove('main', async (file) => {
    discarded.push(path.basename(file));
    fs.rmSync(file);
  });
  assert.deepEqual(discarded, ['focusdesk.sqlite']);
  assert.equal(fs.existsSync(path.join(dir, 'focusdesk.sqlite')), false);
  assert.deepEqual(spaces.stats(), [winter.id]);
  // A way of discarding that fails still ends with the file gone.
  await spaces.remove(summer.id, async () => {
    throw new Error('no recycle bin here');
  });
  // (The open space's write-ahead files sit beside its database while it is open.)
  assert.deepEqual(
    fs.readdirSync(path.join(dir, 'spaces')).filter((name) => name.endsWith('.sqlite')),
    [`${winter.id}.sqlite`],
  );
  assert.deepEqual(
    spaces.list().map((space) => space.name),
    ['겨울방학'],
  );
  spaces.close();
  const again = new Spaces(dir);
  assert.deepEqual(
    again.list().map((space) => [space.name, space.current]),
    [['겨울방학', true]],
  );
  again.close();
});

test('statistics count the open space unless others are chosen, and start over in another space', () => {
  const { dir } = install();
  const spaces = new Spaces(dir);
  const winter = spaces.add('겨울방학');
  assert.deepEqual(spaces.stats(), ['main']);
  assert.deepEqual(spaces.records(spaces.stats()), []);
  assert.deepEqual(spaces.setStats([winter.id, 'main']), [winter.id, 'main']);
  const [other] = spaces.records(spaces.stats());
  assert.deepEqual(
    [other.id, other.name, other.projects, other.tasks, other.sessions],
    [winter.id, '겨울방학', [], [], []],
  );
  for (const bad of [null, ['nobody'], ['main', 'main'], 'main'])
    assert.throws(() => spaces.setStats(bad), /통계에 넣을 워크스페이스/);
  assert.deepEqual(spaces.setStats([]), ['main']);
  spaces.setStats([winter.id]);
  spaces.open(winter.id);
  assert.deepEqual(spaces.stats(), [winter.id]);
  const [first] = spaces.records(['main', winter.id]);
  assert.deepEqual(
    [first.name, first.projects[0].name, first.sessions[0].id],
    ['내 워크스페이스', '공학수학', 'first'],
  );
  spaces.close();
});

test('the list is made again from the files when it is lost or cannot be read', () => {
  const { dir } = install();
  let spaces = new Spaces(dir);
  spaces.rename('main', '1학년 2학기');
  const winter = spaces.add('겨울방학');
  spaces.open(winter.id);
  spaces.store.addProject({ name: '영어' });
  spaces.close();
  fs.rmSync(path.join(dir, 'spaces.json'));
  spaces = new Spaces(dir);
  assert.deepEqual(
    spaces.list().map((space) => [space.id, space.name]),
    [
      ['main', '1학년 2학기'],
      [winter.id, '겨울방학'],
    ],
  );
  spaces.close();
  fs.writeFileSync(path.join(dir, 'spaces.json'), '{ not json');
  spaces = new Spaces(dir);
  assert.equal(spaces.list().length, 2);
  assert.equal(fs.readdirSync(dir).filter((name) => name.endsWith('.unreadable')).length, 1);
  spaces.close();
  // A listed space whose file is gone is dropped; entries that point outside the folder are too.
  const index = JSON.parse(fs.readFileSync(path.join(dir, 'spaces.json'), 'utf8'));
  index.spaces.push({ id: 'out', name: '밖', file: '../elsewhere.sqlite', createdAt: 1 });
  index.spaces.push({
    id: 'gone',
    name: '없는 워크스페이스',
    file: 'spaces/gone.sqlite',
    createdAt: 1,
  });
  index.current = 'gone';
  fs.writeFileSync(path.join(dir, 'spaces.json'), JSON.stringify(index));
  spaces = new Spaces(dir);
  assert.deepEqual(
    spaces.list().map((space) => [space.name, space.current]),
    [
      ['1학년 2학기', true],
      ['겨울방학', false],
    ],
  );
  spaces.close();
});

test('a first file made again by an older version is taken in only when it holds something', async () => {
  const { dir } = install();
  let spaces = new Spaces(dir);
  const winter = spaces.add('겨울방학');
  spaces.open(winter.id);
  await spaces.remove('main');
  spaces.close();
  // An older version starts, finds no database and makes an empty one.
  new Store(path.join(dir, 'focusdesk.sqlite')).close();
  spaces = new Spaces(dir);
  assert.deepEqual(
    spaces.list().map((space) => space.name),
    ['겨울방학'],
  );
  spaces.close();
  // Used for a while, it is a space of its own.
  const old = new Store(path.join(dir, 'focusdesk.sqlite'));
  old.addProject({ name: '예전 버전에서 만든 것' });
  old.close();
  spaces = new Spaces(dir);
  assert.deepEqual(
    spaces.list().map((space) => [space.name, space.current, space.projects]),
    [
      ['겨울방학', true, 0],
      ['내 워크스페이스', false, 0],
    ],
  );
  spaces.open(spaces.list()[1].id);
  assert.equal(spaces.store.projects()[0].name, '예전 버전에서 만든 것');
  spaces.close();
});

test('the timer takes up the session of the space that is opened', () => {
  const { dir, task } = install();
  const spaces = new Spaces(dir);
  let now = 5000000;
  const timer = new Timer(spaces.store, { now: () => now });
  timer.start(task.id, 'free');
  now += 90000;
  const saved = timer.stop();
  assert.equal(saved.seconds, 90);
  timer.start(task.id, 'free');
  now += 30000;
  timer.tick();
  const winter = spaces.add('겨울방학');
  spaces.open(winter.id);
  timer.load();
  assert.equal(timer.state, null);
  assert.equal(timer.snapshot(), null);
  // Back in the first space the session is there, paused where it was last heard of.
  spaces.open('main');
  timer.load();
  assert.equal(timer.state.status, 'paused');
  assert.equal(timer.state.recovered, true);
  assert.equal(Math.round(timer.elapsed()), 30);
  assert.equal(spaces.store.sessions().length, 2);
  spaces.close();
});

test('the ZIP writer makes files the reader and its own entries agree on', async () => {
  const dir = folder(),
    file = path.join(dir, 'made.zip');
  const big = Buffer.alloc(300000, 'archive ');
  writeZip(file, [
    { name: '한글 이름.txt', data: Buffer.from('밤식빵') },
    { name: 'big.bin', data: big },
    { name: 'empty', data: Buffer.alloc(0) },
  ]);
  assert.deepEqual(
    entries(file).map((entry) => [entry.name, entry.method, entry.uncompressed]),
    [
      ['한글 이름.txt', 8, 9],
      ['big.bin', 8, 300000],
      ['empty', 8, 0],
    ],
  );
  await unzip(file, path.join(dir, 'out'));
  assert.equal(fs.readFileSync(path.join(dir, 'out', '한글 이름.txt'), 'utf8'), '밤식빵');
  assert.ok(fs.readFileSync(path.join(dir, 'out', 'big.bin')).equals(big));
  assert.equal(fs.statSync(path.join(dir, 'out', 'empty')).size, 0);
});
