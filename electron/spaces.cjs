'use strict';
// Spaces: separate sets of records inside one app, like folders in a library. Each space is a
// database file of its own. The first one stays where the app's only database used to be, so a
// version from before spaces still opens it; the others sit in the `spaces` folder beside it.
// spaces.json lists them and says which one is open.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { Store, SCHEMA_VERSION } = require('./store.cjs');
const { writeZip } = require('./zip.cjs');
const { unzip, entries } = require('./unzip.cjs');
const brand = require('./brand.cjs');

const INDEX = 'spaces.json',
  FIRST = 'focusdesk.sqlite',
  FOLDER = 'spaces',
  FORMAT = 'archive-space',
  FIRST_NAME = '내 워크스페이스',
  // What 0.17.0 called the first one; a first one still carrying that name takes the new one.
  OLD_FIRST_NAME = '기본 공간',
  MAX_SPACES = 50,
  MAX_BACKUP = 1024 ** 3;
// Kept with the preferences, but a space's own: its goal, the colour it is marked in, and the
// Apple lists its projects are tied to. Every other preference is the app's and goes along from
// space to space.
const OWN_PREFERENCES = [
  'goalName',
  'goalDate',
  'goalEndDate',
  'pointColor',
  'appleEnabled',
  'reminderListId',
  'eventCalendarId',
  'reminderLinks',
];
// Settings that stay with a space. Anything else in the settings table (where the windows were
// left, saved make-ups, whether the first-run guide was finished…) belongs to the app.
const ownSetting = (key) =>
  [
    'preferences',
    'activeTimer',
    'reminderProjectId',
    'space',
    'sampleNotesCleared:v1',
    'projectColours:v2',
  ].includes(key) || key.startsWith('due:');
const NOTHING = {
  projects: 0,
  tasks: 0,
  sessions: 0,
  seconds: 0,
  firstAt: null,
  lastAt: null,
  goalName: '',
  goalDate: '',
  goalEndDate: '',
  empty: true,
};

function spaceName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 40 || /[\x00-\x1f\x7f]/.test(name))
    throw new Error('워크스페이스 이름을 1–40자로 입력해 주세요.');
  return name;
}
/** What a space holds, in a few numbers: shown where spaces are listed. */
function summarize(store) {
  const row = (sql, ...values) => store.db.prepare(sql).get(...values);
  const records = row(
      'SELECT COUNT(*) AS count, COALESCE(SUM(seconds),0) AS seconds, MIN(startedAt) AS firstAt, MAX(endedAt) AS lastAt FROM sessions',
    ),
    preferences = store.getSetting('preferences', {});
  return {
    projects: row(
      'SELECT COUNT(*) AS count FROM projects WHERE archived=0 AND id<>?',
      store.getSetting('reminderProjectId') || '',
    ).count,
    tasks: row('SELECT COUNT(*) AS count FROM tasks WHERE archived=0').count,
    sessions: records.count,
    seconds: records.seconds,
    firstAt: records.firstAt ?? null,
    lastAt: records.lastAt ?? null,
    goalName: preferences.goalName || '',
    goalDate: preferences.goalDate || '',
    goalEndDate: preferences.goalEndDate || '',
    // Nothing in it at all, archived or not: such a space can go without a backup.
    empty: !row(
      'SELECT (SELECT COUNT(*) FROM projects)+(SELECT COUNT(*) FROM tasks)+(SELECT COUNT(*) FROM sessions) AS count',
    ).count,
  };
}
/** Copies the app's settings from the space being left into the one being entered. */
function carry(from, to) {
  const rows = from.db
    .prepare('SELECT key,value FROM settings')
    .all()
    .filter((item) => !ownSetting(item.key));
  const preferences = { ...from.getSetting('preferences', {}) },
    own = to.getSetting('preferences', {});
  for (const key of OWN_PREFERENCES) {
    delete preferences[key];
    if (own[key] !== undefined) preferences[key] = own[key];
  }
  const put = to.db.prepare(
    'INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
  );
  to.db.exec('BEGIN');
  try {
    for (const item of rows) put.run(item.key, item.value);
    to.setSetting('preferences', preferences);
    to.db.exec('COMMIT');
  } catch (error) {
    to.db.exec('ROLLBACK');
    throw error;
  }
}
const quoted = (file) => `'${file.replace(/'/g, "''")}'`;
/** The first one's name as it is said now, where it still has the name 0.17.0 gave it. */
const stock = (name, file) => (file === FIRST && name === OLD_FIRST_NAME ? FIRST_NAME : name);

class Spaces {
  /** @param {string} dir the app's data folder */
  constructor(dir, { now = Date.now } = {}) {
    this.dir = dir;
    this.now = now;
    fs.mkdirSync(path.join(dir, FOLDER), { recursive: true });
    this.sweep();
    this.index = this.read();
    this.active = new Store(this.fileOf(this.current()));
    this.sign(this.active, this.current());
    this.save();
    // The rest of the app holds on to this one object; it always stands for the space that is open.
    const self = this;
    this.store = new Proxy(
      {},
      {
        get(_target, key) {
          const value = self.active[key];
          return typeof value === 'function' ? value.bind(self.active) : value;
        },
        set(_target, key, value) {
          self.active[key] = value;
          return true;
        },
        has: (_target, key) => key in self.active,
      },
    );
  }
  fileOf(entry) {
    return path.join(this.dir, ...entry.file.split('/'));
  }
  find(id) {
    return this.index.spaces.find((entry) => entry.id === id);
  }
  current() {
    return this.find(this.index.current);
  }
  /** Half-made files of an export or import that was cut short. */
  sweep() {
    const folder = path.join(this.dir, FOLDER);
    for (const name of fs.readdirSync(folder))
      if (name.startsWith('.export-') || name.startsWith('.import-'))
        fs.rmSync(path.join(folder, name), { recursive: true, force: true });
  }
  /** What a database file says about itself, for one that is not in the list. */
  inspect(file) {
    const store = new Store(file);
    try {
      const facts = summarize(store);
      return { identity: store.getSetting('space'), used: !facts.empty };
    } finally {
      store.close();
    }
  }
  read() {
    const file = path.join(this.dir, INDEX);
    let index = { version: 1, current: '', stats: [], spaces: [] };
    if (fs.existsSync(file)) {
      try {
        const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (!saved || !Array.isArray(saved.spaces)) throw new Error('spaces');
        const seen = new Set();
        for (const entry of saved.spaces) {
          if (
            !entry ||
            typeof entry.id !== 'string' ||
            !entry.id ||
            entry.id.length > 100 ||
            seen.has(entry.id) ||
            typeof entry.name !== 'string' ||
            typeof entry.file !== 'string' ||
            !(entry.file === FIRST || /^spaces\/[\w-]{1,100}\.sqlite$/.test(entry.file))
          )
            continue;
          seen.add(entry.id);
          index.spaces.push({
            id: entry.id,
            name: stock(entry.name.trim().slice(0, 40), entry.file) || FIRST_NAME,
            file: entry.file,
            createdAt: Number.isFinite(entry.createdAt) ? entry.createdAt : this.now(),
            summary: { ...NOTHING, ...(entry.summary || {}) },
          });
        }
        index.current = typeof saved.current === 'string' ? saved.current : '';
        index.stats = Array.isArray(saved.stats) ? saved.stats.filter((id) => seen.has(id)) : [];
      } catch {
        // A list that cannot be read is set aside, not thrown away; it is made again from the files.
        fs.renameSync(file, `${file}.${this.now()}.unreadable`);
        index = { version: 1, current: '', stats: [], spaces: [] };
      }
    }
    // A space whose file is gone is gone; a fresh install's first space has no file yet.
    index.spaces = index.spaces.filter((entry) => fs.existsSync(this.fileOf(entry)));
    // Database files nobody lists: the one from before spaces, a list that was lost, or a version
    // from before spaces that ran in between and made the first file again.
    const listed = new Set(index.spaces.map((entry) => entry.file)),
      taken = new Set(index.spaces.map((entry) => entry.id));
    const strays = [
      FIRST,
      ...fs
        .readdirSync(path.join(this.dir, FOLDER))
        .filter((name) => /^[\w-]{1,100}\.sqlite$/.test(name))
        .map((name) => `${FOLDER}/${name}`),
    ].filter((name) => !listed.has(name) && fs.existsSync(path.join(this.dir, ...name.split('/'))));
    for (const name of strays) {
      let facts;
      try {
        facts = this.inspect(path.join(this.dir, ...name.split('/')));
      } catch {
        continue;
      }
      // An empty first file beside other spaces is only a leftover.
      if (!facts.used && !facts.identity && index.spaces.length) continue;
      const wanted =
        typeof facts.identity?.id === 'string' && facts.identity.id.length <= 100
          ? facts.identity.id
          : name === FIRST
            ? 'main'
            : path.basename(name, '.sqlite');
      const id = taken.has(wanted) || !wanted ? randomUUID() : wanted;
      taken.add(id);
      let title = FIRST_NAME;
      try {
        title = spaceName(stock(facts.identity?.name, name) || FIRST_NAME);
      } catch {
        /* the stock name will do */
      }
      index.spaces.push({
        id,
        name: this.unused(title, index.spaces),
        file: name,
        createdAt: Number.isFinite(facts.identity?.createdAt)
          ? facts.identity.createdAt
          : this.now(),
        summary: { ...NOTHING },
      });
    }
    if (!index.spaces.length)
      index.spaces.push({
        id: 'main',
        name: FIRST_NAME,
        file: FIRST,
        createdAt: this.now(),
        summary: { ...NOTHING },
      });
    if (!index.spaces.some((entry) => entry.id === index.current))
      index.current = index.spaces[0].id;
    return index;
  }
  save() {
    const file = path.join(this.dir, INDEX),
      temporary = `${file}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporary, JSON.stringify(this.index, null, 2), { mode: 0o600 });
      fs.renameSync(temporary, file);
    } finally {
      if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    }
  }
  /** Writes the space's name into its own file, so the list can be made again from the files. */
  sign(store, entry) {
    const old = store.getSetting('space');
    if (old?.id !== entry.id || old?.name !== entry.name || old?.createdAt !== entry.createdAt)
      store.setSetting('space', { id: entry.id, name: entry.name, createdAt: entry.createdAt });
  }
  /** `name`, or `name (2)`… when another space already has it. */
  unused(name, spaces = this.index.spaces, except = '') {
    const has = (value) =>
      spaces.some(
        (entry) => entry.id !== except && entry.name.toLowerCase() === value.toLowerCase(),
      );
    if (!has(name)) return name;
    for (let n = 2; ; n++) {
      const tail = ` (${n})`,
        next = name.slice(0, 40 - tail.length) + tail;
      if (!has(next)) return next;
    }
  }
  free(name, except = '') {
    if (this.unused(name, this.index.spaces, except) !== name)
      throw new Error('같은 이름의 워크스페이스가 이미 있어요.');
    return name;
  }
  describe(entry) {
    const current = entry.id === this.index.current;
    return {
      id: entry.id,
      name: entry.name,
      createdAt: entry.createdAt,
      current,
      ...(current ? summarize(this.active) : { ...NOTHING, ...entry.summary }),
    };
  }
  list() {
    return this.index.spaces.map((entry) => this.describe(entry));
  }
  /** A new, empty space. It is not opened. */
  add(value) {
    if (this.index.spaces.length >= MAX_SPACES)
      throw new Error(`워크스페이스는 ${MAX_SPACES}개까지 만들 수 있어요.`);
    const id = randomUUID(),
      entry = {
        id,
        name: this.free(spaceName(value)),
        file: `${FOLDER}/${id}.sqlite`,
        createdAt: this.now(),
        summary: { ...NOTHING },
      };
    const store = new Store(this.fileOf(entry));
    try {
      this.sign(store, entry);
    } finally {
      store.close();
    }
    this.index.spaces.push(entry);
    this.save();
    return this.describe(entry);
  }
  /** Opens another space. The app's settings go along; the one that was open is closed. */
  open(id) {
    const entry = this.find(id);
    if (!entry) throw new Error('워크스페이스를 찾을 수 없어요.');
    if (id === this.index.current) return this.describe(entry);
    // Opened and made ready first: if that fails, the space in use stays as it is.
    const next = new Store(this.fileOf(entry));
    try {
      carry(this.active, next);
      this.sign(next, entry);
    } catch (error) {
      next.close();
      throw error;
    }
    const old = this.active;
    this.current().summary = summarize(old);
    this.active = next;
    old.close();
    this.index.current = id;
    // Statistics start from the space that is open.
    this.index.stats = [];
    this.save();
    return this.describe(entry);
  }
  rename(id, value) {
    const entry = this.find(id);
    if (!entry) throw new Error('워크스페이스를 찾을 수 없어요.');
    entry.name = this.free(spaceName(value), id);
    this.within(entry, (store) => this.sign(store, entry));
    this.save();
    return this.describe(entry);
  }
  /** Runs `work` on a space's store: the open one as it is, another one opened for the moment. */
  within(entry, work) {
    if (entry.id === this.index.current) return work(this.active);
    const store = new Store(this.fileOf(entry));
    try {
      return work(store);
    } finally {
      store.close();
    }
  }
  /**
   * Writes a space as one ZIP file: space.sqlite, a whole copy of its database, and space.json,
   * which says what it is. A session being timed is not part of it.
   */
  exportTo(id, file, { version = '' } = {}) {
    const entry = this.find(id);
    if (!entry) throw new Error('워크스페이스를 찾을 수 없어요.');
    const copy = path.join(this.dir, FOLDER, `.export-${randomUUID()}.sqlite`),
      temporary = `${file}.${randomUUID()}.tmp`;
    try {
      const facts = this.within(entry, (store) => {
        // A complete copy in one file, whatever is still waiting in the write-ahead log.
        store.db.exec(`VACUUM INTO ${quoted(copy)}`);
        return summarize(store);
      });
      const db = new DatabaseSync(copy);
      try {
        db.exec("DELETE FROM settings WHERE key='activeTimer'");
      } finally {
        db.close();
      }
      const manifest = {
        format: FORMAT,
        version: 1,
        schema: SCHEMA_VERSION,
        app: version,
        id: entry.id,
        name: entry.name,
        createdAt: entry.createdAt,
        exportedAt: this.now(),
        summary: facts,
      };
      writeZip(temporary, [
        { name: 'space.json', data: Buffer.from(JSON.stringify(manifest, null, 2)) },
        { name: 'space.sqlite', data: fs.readFileSync(copy) },
      ]);
      fs.renameSync(temporary, file);
      return { name: entry.name, bytes: fs.statSync(file).size };
    } finally {
      for (const leftover of [copy, temporary]) fs.rmSync(leftover, { force: true });
    }
  }
  /** Adds the space in a ZIP file made by exportTo as a new space. It is not opened. */
  async importFrom(file) {
    // Whatever is wrong with the file, the user hears the same thing, unless there is more to say.
    const told = (message) => Object.assign(new Error(message), { told: true });
    const fail = () => {
      throw told(`${brand.name}에서 내보낸 워크스페이스 파일이 아니에요.`);
    };
    if (this.index.spaces.length >= MAX_SPACES)
      throw new Error(`워크스페이스는 ${MAX_SPACES}개까지 만들 수 있어요.`);
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > MAX_BACKUP) fail();
    let list;
    try {
      list = entries(file);
    } catch {
      fail();
    }
    const sizes = new Map(list.map((entry) => [entry.name, entry.uncompressed]));
    if (
      list.length !== 2 ||
      !(sizes.get('space.json') <= 1024 * 1024) ||
      !(sizes.get('space.sqlite') <= 4 * MAX_BACKUP)
    )
      fail();
    const id = randomUUID(),
      folder = path.join(this.dir, FOLDER, `.import-${id}`),
      entry = { id, name: '', file: `${FOLDER}/${id}.sqlite`, createdAt: this.now() };
    try {
      await unzip(file, folder);
      let manifest;
      try {
        manifest = JSON.parse(fs.readFileSync(path.join(folder, 'space.json'), 'utf8'));
      } catch {
        fail();
      }
      if (manifest?.format !== FORMAT || manifest.version !== 1) fail();
      const copy = path.join(folder, 'space.sqlite');
      let db;
      try {
        db = new DatabaseSync(copy);
        const tables = db
          .prepare("SELECT name FROM sqlite_master WHERE type='table'")
          .all()
          .map((item) => item.name);
        if (
          db.prepare('PRAGMA quick_check').get().quick_check !== 'ok' ||
          !['projects', 'tasks', 'sessions', 'settings'].every((name) => tables.includes(name))
        )
          fail();
        if (db.prepare('PRAGMA user_version').get().user_version > SCHEMA_VERSION)
          throw told(
            `더 새로운 ${brand.name}에서 내보낸 워크스페이스예요. 앱을 업데이트한 뒤 가져와 주세요.`,
          );
      } catch (error) {
        if (error.told) throw error;
        fail();
      } finally {
        db?.close();
      }
      let title = FIRST_NAME;
      try {
        title = spaceName(manifest.name);
      } catch {
        /* the stock name will do */
      }
      entry.name = this.unused(title);
      if (Number.isFinite(manifest.createdAt) && manifest.createdAt > 0)
        entry.createdAt = manifest.createdAt;
      fs.renameSync(copy, this.fileOf(entry));
      try {
        // Opening it as a store brings an older make-up up to date.
        const store = new Store(this.fileOf(entry));
        try {
          store.setSetting('activeTimer', null);
          this.sign(store, entry);
          entry.summary = summarize(store);
        } finally {
          store.close();
        }
      } catch {
        for (const tail of ['', '-wal', '-shm'])
          fs.rmSync(this.fileOf(entry) + tail, { force: true });
        fail();
      }
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
    this.index.spaces.push(entry);
    this.save();
    return this.describe(entry);
  }
  /**
   * Removes a space that is not open. `discard` takes its database file away (the system's
   * recycle bin in the app); the file is simply deleted when it is left out or fails.
   */
  async remove(id, discard) {
    const entry = this.find(id);
    if (!entry) throw new Error('워크스페이스를 찾을 수 없어요.');
    if (id === this.index.current)
      throw new Error(
        '열려 있는 워크스페이스는 지울 수 없어요. 다른 워크스페이스로 바꾼 뒤 지워 주세요.',
      );
    const file = this.fileOf(entry);
    try {
      await discard?.(file);
    } catch {
      /* deleted below instead */
    }
    for (const tail of ['', '-wal', '-shm']) fs.rmSync(file + tail, { force: true });
    this.index.spaces = this.index.spaces.filter((item) => item.id !== id);
    this.index.stats = this.index.stats.filter((item) => item !== id);
    this.save();
  }
  /** The spaces statistics count: the open one unless others were chosen. */
  stats() {
    const chosen = this.index.stats.filter((id) => this.find(id));
    return chosen.length ? chosen : [this.index.current];
  }
  setStats(ids) {
    if (
      !Array.isArray(ids) ||
      ids.length > MAX_SPACES ||
      new Set(ids).size !== ids.length ||
      ids.some((id) => !this.find(id))
    )
      throw new Error('통계에 넣을 워크스페이스를 확인해 주세요.');
    // Only the open space is the same as no choice: it then follows whichever space is open.
    this.index.stats = ids.length === 1 && ids[0] === this.index.current ? [] : ids;
    this.save();
    return this.stats();
  }
  /** The records of the chosen spaces other than the open one, for statistics over several. */
  records(ids) {
    return ids
      .filter((id) => id !== this.index.current && this.find(id))
      .map((id) => {
        const entry = this.find(id);
        return this.within(entry, (store) => ({
          id,
          name: entry.name,
          projects: store.projects(),
          tasks: store.tasks(),
          sessions: store.sessions(),
        }));
      });
  }
  close() {
    this.current().summary = summarize(this.active);
    this.save();
    this.active.close();
  }
}

module.exports = { Spaces, spaceName, OWN_PREFERENCES };
