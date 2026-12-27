// node:sqlite's DatabaseSync, as far as the app uses it, on SQLite's own WebAssembly build.
// Whoever loads that build says first how a path becomes an open database (see worker.ts).
let sqlite3 = null,
  openDatabase = null;
/** @param open receives the path and returns a sqlite3.oo1.DB */
function configure(api, open) {
  sqlite3 = api;
  openDatabase = open;
}

// node:sqlite refuses these rather than guessing, and a mistake should fail the same way here.
function checked(values) {
  values.forEach((value, index) => {
    if (
      value !== null &&
      !['number', 'bigint', 'string'].includes(typeof value) &&
      !(value instanceof Uint8Array)
    )
      throw new TypeError(`Provided value cannot be bound to SQLite parameter ${index + 1}.`);
  });
  return values;
}

class StatementSync {
  constructor(db, statement) {
    this.db = db;
    this.statement = statement;
  }
  // The statement is always left reset: one still open would hold its transaction open.
  use(values, work) {
    try {
      checked(values).forEach((value, index) => this.statement.bind(index + 1, value));
      return work(this.statement);
    } finally {
      this.statement.reset(true);
    }
  }
  all(...values) {
    return this.use(values, (statement) => {
      const rows = [];
      while (statement.step()) rows.push(statement.get({}));
      return rows;
    });
  }
  get(...values) {
    return this.use(values, (statement) => (statement.step() ? statement.get({}) : undefined));
  }
  run(...values) {
    return this.use(values, (statement) => {
      while (statement.step());
      return {
        changes: this.db.changes(),
        lastInsertRowid: Number(sqlite3.capi.sqlite3_last_insert_rowid(this.db)),
      };
    });
  }
}

class DatabaseSync {
  constructor(path) {
    if (!openDatabase) throw new Error('SQLite is not loaded yet.');
    this.db = openDatabase(path);
    // The store prepares the same few dozen statements over and over, some every second. Each is
    // kept, since WebAssembly memory is not collected for them.
    this.statements = new Map();
  }
  exec(sql) {
    this.db.exec(sql);
  }
  prepare(sql) {
    let statement = this.statements.get(sql);
    if (!statement) {
      statement = new StatementSync(this.db, this.db.prepare(sql));
      this.statements.set(sql, statement);
    }
    return statement;
  }
  close() {
    for (const { statement } of this.statements.values()) statement.finalize();
    this.statements.clear();
    this.db.close();
  }
}

module.exports = { DatabaseSync, configure };
