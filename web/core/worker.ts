// The app's main process on the web: SQLite, the store and the timer, away from the page's thread
// (OPFS files can only be used directly from a worker).
import './node/buffer';
import sqlite3InitModule, { type Database, type Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import wasmUrl from '@sqlite.org/sqlite-wasm/sqlite3.wasm?url';
import { configure } from './node/sqlite.cjs';
import { createHost, type Host } from './host.cjs';
import { openKept, type Kept } from './kept';
import type { Reply, Request, Storage } from './messages';

const DB_PATH = '/archive.sqlite';
const LOCKED = '다른 탭에서 archive가 열려 있어요. 그 탭을 닫고 새로고침해 주세요.';
const send = (reply: Reply) => postMessage(reply);
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

class Locked extends Error {}
/** Held until this worker is gone, so that only one tab ever has the database open. */
async function lock() {
  if (!navigator.locks) return;
  const take = () =>
    new Promise<boolean>((resolve, reject) => {
      navigator.locks
        .request('archive-database', { ifAvailable: true }, (held) => {
          resolve(!!held);
          return held ? new Promise(() => {}) : undefined;
        })
        .catch(reject);
    });
  // On a reload the page before this one may need a moment to let go.
  for (let tries = 0; tries < 10; tries++) {
    if (await take()) return;
    await pause(200);
  }
  throw new Locked(LOCKED);
}

type Opened = {
  storage: Storage;
  open: (path: string) => Database;
  /** Writes the database out, where the database does not do so itself. */
  save?: () => Promise<void>;
};
async function openOpfs(sqlite3: Sqlite3Static): Promise<Opened> {
  const options = {
    name: 'archive-pool',
    // Without this a second try only repeats the first one's answer.
    forceReinitIfPreviouslyFailed: true,
  };
  const pool = await sqlite3.installOpfsSAHPoolVfs(options);
  return { storage: 'opfs', open: (path) => new pool.OpfsSAHPoolDb(path) };
}
async function openInMemory(sqlite3: Sqlite3Static, kept: Kept | null): Promise<Opened> {
  const { capi, wasm, oo1 } = sqlite3;
  const bytes = await kept?.get<Uint8Array>('database');
  let db: Database;
  const open = () => {
    db = new oo1.DB(':memory:', 'c');
    if (bytes) {
      const pointer = wasm.allocFromTypedArray(bytes);
      db.checkRc(
        capi.sqlite3_deserialize(
          db.pointer!,
          'main',
          pointer,
          bytes.byteLength,
          bytes.byteLength,
          capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_RESIZEABLE,
        ),
      );
    }
    return db;
  };
  return {
    storage: kept ? 'indexeddb' : 'memory',
    open,
    save: kept ? () => kept.set('database', capi.sqlite3_js_db_export(db)) : undefined,
  };
}
async function openStorage(sqlite3: Sqlite3Static): Promise<Opened> {
  const kept = await openKept().catch(() => null);
  const before = await kept?.get<Storage>('storage');
  // A browser stays with the storage it began with. Falling back from OPFS just because it failed
  // once would show an empty workspace in place of the real one.
  if (before === 'indexeddb') return openInMemory(sqlite3, kept);
  for (let tries = 0; ; tries++)
    try {
      const opened = await openOpfs(sqlite3);
      if (!before) await kept?.set('storage', 'opfs');
      return opened;
    } catch (error) {
      if (before !== 'opfs') {
        console.warn('OPFS is not available; keeping the workspace in IndexedDB.', error);
        const opened = await openInMemory(sqlite3, kept);
        await kept?.set('storage', opened.storage);
        return opened;
      }
      if (tries === 5) {
        console.error(error);
        throw new Error('저장된 기록을 열지 못했어요. 잠시 뒤 새로고침해 주세요.');
      }
      await pause(300);
    }
}

/** Saves soon after a change, one write at a time; the last change always gets written. */
function saver(write: () => Promise<void>, failed: () => void) {
  let due: ReturnType<typeof setTimeout> | undefined,
    dueAt = Infinity,
    writing = Promise.resolve();
  const flush = () => {
    clearTimeout(due);
    dueAt = Infinity;
    writing = writing.then(write).catch((error) => {
      console.error(error);
      failed();
    });
  };
  return {
    flush,
    within(ms: number) {
      const when = Date.now() + ms;
      if (when >= dueAt) return;
      clearTimeout(due);
      dueAt = when;
      due = setTimeout(flush, ms);
    },
  };
}

let host: Host, saving: ReturnType<typeof saver> | undefined;
function tick() {
  host.tick();
  // While a session runs the only news is its heartbeat, which can wait: on the way back in the
  // clock, not the heartbeat, says how long it ran.
  saving?.within(30000);
}
async function start(wanted: string) {
  await lock();
  // Its other OPFS file systems need headers a plain static host does not send.
  Object.assign(globalThis, {
    sqlite3ApiConfig: { disable: { vfs: { opfs: true, 'opfs-vfs': true, 'opfs-wl': true } } },
  });
  const load = sqlite3InitModule as (options: object) => Promise<Sqlite3Static>;
  const sqlite3 = await load({ locateFile: () => new URL(wasmUrl, import.meta.url).href });
  const opened = await openStorage(sqlite3);
  configure(sqlite3, opened.open);
  const notice = (value: string) => send({ type: 'event', kind: 'notice', value });
  let warned = false;
  if (opened.save)
    saving = saver(opened.save, () => {
      if (!warned) notice('기록을 저장하지 못했어요. 브라우저의 저장 공간을 확인해 주세요.');
      warned = true;
    });
  // A made-up workspace to look at (?seed=demo); it only ever fills a database nobody has used.
  const seed = wanted ? (await import('./demo-seed.cjs')).SEEDS[wanted] : undefined;
  host = createHost({
    dbPath: DB_PATH,
    keepRunning: true,
    version: __APP_VERSION__,
    seed,
    emit(kind, value) {
      send({ type: 'event', kind, value });
      // A session finished or a break ended by itself.
      if (kind !== 'state') saving?.within(200);
    },
  });
  saving?.flush();
  setInterval(tick, 1000);
  send({ type: 'ready', storage: opened.storage });
  if (opened.storage === 'memory')
    notice('이 브라우저에는 기록이 저장되지 않아요. 탭을 닫으면 사라져요.');
}

let ready: Promise<void>;
addEventListener('message', async ({ data }: MessageEvent<Request>) => {
  if (data.type === 'start') {
    ready = start(data.seed);
    ready.catch((error: Error) => {
      if (!(error instanceof Locked)) console.error(error);
      send({
        type: 'failed',
        reason: error instanceof Locked ? 'locked' : 'error',
        message: error.message,
      });
    });
    return;
  }
  // The page answers for a start that failed: see 'failed' in bridge.ts.
  const started = await ready.then(
    () => true,
    () => false,
  );
  if (!started) return;
  if (data.type === 'visible') tick();
  else if (data.type === 'hidden') saving?.flush();
  else
    try {
      const result = await host.command(data.name, data.payload);
      if (data.name !== 'snapshot') saving?.within(200);
      send({ type: 'result', id: data.id, result });
    } catch (error) {
      send({ type: 'error', id: data.id, message: (error as Error).message });
    }
});
