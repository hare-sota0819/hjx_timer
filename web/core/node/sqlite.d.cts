import type { Database, Sqlite3Static } from '@sqlite.org/sqlite-wasm';
export function configure(api: Sqlite3Static, open: (path: string) => Database): void;
