import fs from 'node:fs';
import path from 'node:path';

/**
 * Resolves database and backup directories with safe defaults for local & Docker runs.
 */
export function resolveDbPaths() {
  const dataDir = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), 'data'));
  const backupDir = path.resolve(process.env.BACKUP_DIR || path.join(process.cwd(), 'backups'));
  const dbPath = process.env.DB_PATH
    ? path.resolve(process.env.DB_PATH)
    : path.join(dataDir, 'miqati.sqlite');

  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  fs.mkdirSync(backupDir, { recursive: true });

  return { dataDir, backupDir, dbPath };
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} tableName
 * @returns {boolean}
 */
export function tableExists(db, tableName) {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(tableName);
  return Boolean(row);
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} tableName
 * @param {string} columnName
 * @returns {boolean}
 */
export function tableHasColumn(db, tableName, columnName) {
  const cols = db.prepare(`PRAGMA table_info(${tableName})`).all();
  return cols.some((c) => c.name === columnName);
}

/**
 * Ordered, idempotent SQLite schema migrations.
 * Re-running on an existing database upgrades legacy layouts or restored backups cleanly.
 * @type {{ version: number; name: string; up: (db: import('node:sqlite').DatabaseSync) => void }[]}
 */
export const MIGRATIONS = [
  {
    version: 1,
    name: 'initial_multi_tenant_schema',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS local_users (
          username TEXT PRIMARY KEY,
          display_name TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'user',
          is_active INTEGER NOT NULL DEFAULT 1,
          updated_at TEXT NOT NULL
        );
      `);

      const tenantDefs = [
        {
          name: 'user_settings',
          ddl: `CREATE TABLE user_settings (
            user_id TEXT NOT NULL,
            id TEXT NOT NULL,
            latitude REAL NOT NULL,
            longitude REAL NOT NULL,
            city_name TEXT NOT NULL,
            calculation_method TEXT NOT NULL,
            madhab TEXT NOT NULL,
            before_minutes INTEGER NOT NULL,
            after_minutes INTEGER NOT NULL,
            nudge_enabled INTEGER NOT NULL,
            nudge_minutes INTEGER NOT NULL,
            notifications_enabled INTEGER NOT NULL,
            currency TEXT NOT NULL,
            dark_mode INTEGER NOT NULL,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (user_id, id)
          )`,
          cols: 'id, latitude, longitude, city_name, calculation_method, madhab, before_minutes, after_minutes, nudge_enabled, nudge_minutes, notifications_enabled, currency, dark_mode, updated_at',
        },
        {
          name: 'prayer_logs',
          ddl: `CREATE TABLE prayer_logs (
            user_id TEXT NOT NULL,
            id TEXT NOT NULL,
            date TEXT NOT NULL,
            prayer_name TEXT NOT NULL,
            completed INTEGER NOT NULL DEFAULT 0,
            completed_at TEXT,
            scheduled_time TEXT NOT NULL,
            on_time INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL,
            deleted INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (user_id, id)
          )`,
          cols: 'id, date, prayer_name, completed, completed_at, scheduled_time, on_time, updated_at, deleted',
        },
        {
          name: 'wishlist_items',
          ddl: `CREATE TABLE wishlist_items (
            user_id TEXT NOT NULL,
            id TEXT NOT NULL,
            name TEXT NOT NULL,
            category TEXT NOT NULL,
            target_price REAL NOT NULL,
            priority TEXT NOT NULL,
            target_date TEXT,
            notes TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL,
            purchased_at TEXT,
            updated_at TEXT NOT NULL,
            deleted INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (user_id, id)
          )`,
          cols: 'id, name, category, target_price, priority, target_date, notes, status, purchased_at, updated_at, deleted',
        },
        {
          name: 'income_sources',
          ddl: `CREATE TABLE income_sources (
            user_id TEXT NOT NULL,
            id TEXT NOT NULL,
            title TEXT NOT NULL,
            source_type TEXT NOT NULL,
            amount REAL NOT NULL,
            expected_date TEXT NOT NULL,
            is_received INTEGER NOT NULL DEFAULT 0,
            notes TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL,
            deleted INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (user_id, id)
          )`,
          cols: 'id, title, source_type, amount, expected_date, is_received, notes, updated_at, deleted',
        },
        {
          name: 'funding_allocations',
          ddl: `CREATE TABLE funding_allocations (
            user_id TEXT NOT NULL,
            id TEXT NOT NULL,
            wishlist_item_id TEXT NOT NULL,
            income_source_id TEXT NOT NULL,
            allocated_amount REAL NOT NULL,
            installment_date TEXT NOT NULL,
            is_collected INTEGER NOT NULL DEFAULT 0,
            note TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL,
            deleted INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (user_id, id)
          )`,
          cols: 'id, wishlist_item_id, income_source_id, allocated_amount, installment_date, is_collected, note, updated_at, deleted',
        },
        {
          name: 'recurring_bills',
          ddl: `CREATE TABLE recurring_bills (
            user_id TEXT NOT NULL,
            id TEXT NOT NULL,
            title TEXT NOT NULL,
            category TEXT NOT NULL,
            amount REAL NOT NULL,
            due_day INTEGER NOT NULL,
            remind_days_before INTEGER NOT NULL DEFAULT 3,
            is_active INTEGER NOT NULL DEFAULT 1,
            last_paid_month TEXT,
            notes TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL,
            deleted INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (user_id, id)
          )`,
          cols: 'id, title, category, amount, due_day, remind_days_before, is_active, last_paid_month, notes, updated_at, deleted',
        },
        {
          name: 'restock_items',
          ddl: `CREATE TABLE restock_items (
            user_id TEXT NOT NULL,
            id TEXT NOT NULL,
            name TEXT NOT NULL,
            category TEXT NOT NULL,
            quantity_label TEXT NOT NULL DEFAULT '',
            estimated_price REAL NOT NULL DEFAULT 0,
            is_consumable INTEGER NOT NULL DEFAULT 1,
            stock_status TEXT NOT NULL DEFAULT 'low',
            in_cart INTEGER NOT NULL DEFAULT 0,
            notes TEXT NOT NULL DEFAULT '',
            created_by TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL,
            deleted INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (user_id, id)
          )`,
          cols: 'id, name, category, quantity_label, estimated_price, is_consumable, stock_status, in_cart, notes, updated_at, deleted',
        },
      ];

      for (const def of tenantDefs) {
        if (!tableExists(db, def.name)) {
          db.exec(def.ddl);
        } else if (!tableHasColumn(db, def.name, 'user_id')) {
          db.exec(`ALTER TABLE ${def.name} RENAME TO ${def.name}_legacy`);
          db.exec(def.ddl);
          db.exec(
            `INSERT INTO ${def.name} (user_id, ${def.cols}) SELECT '__legacy__', ${def.cols} FROM ${def.name}_legacy`
          );
          db.exec(`DROP TABLE ${def.name}_legacy`);
        }
      }
    },
  },
  {
    version: 2,
    name: 'local_users_is_active',
    up(db) {
      if (tableExists(db, 'local_users') && !tableHasColumn(db, 'local_users', 'is_active')) {
        db.exec('ALTER TABLE local_users ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1');
      }
    },
  },
  {
    version: 3,
    name: 'restock_sharing_and_attribution',
    up(db) {
      if (tableExists(db, 'restock_items') && !tableHasColumn(db, 'restock_items', 'created_by')) {
        db.exec("ALTER TABLE restock_items ADD COLUMN created_by TEXT NOT NULL DEFAULT ''");
      }

      db.exec(`
        CREATE TABLE IF NOT EXISTS restock_shares (
          id TEXT PRIMARY KEY,
          owner_username TEXT NOT NULL,
          target_username TEXT NOT NULL,
          permission TEXT NOT NULL DEFAULT 'read',
          status TEXT NOT NULL DEFAULT 'pending',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          UNIQUE(owner_username, target_username)
        );
      `);
    },
  },
  {
    version: 4,
    name: 'tenant_and_share_indexes',
    up(db) {
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_restock_shares_target ON restock_shares(target_username, status);
        CREATE INDEX IF NOT EXISTS idx_restock_shares_owner ON restock_shares(owner_username);
        CREATE INDEX IF NOT EXISTS idx_restock_items_user ON restock_items(user_id, deleted);
        CREATE INDEX IF NOT EXISTS idx_prayer_logs_user_date ON prayer_logs(user_id, date);
        CREATE INDEX IF NOT EXISTS idx_wishlist_items_user ON wishlist_items(user_id, deleted);
        CREATE INDEX IF NOT EXISTS idx_recurring_bills_user ON recurring_bills(user_id, deleted);
      `);
    },
  },
];

export const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1]?.version ?? 0;

/**
 * Checks SQLite integrity, current schema version, pending migrations, and table row counts.
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function checkDatabaseStatus(db) {
  const integrityRows = db.prepare('PRAGMA integrity_check').all();
  const integrityMessage = integrityRows
    .map((r) => String(r.integrity_check ?? ''))
    .filter(Boolean)
    .join('; ');
  const integrityOk = integrityMessage.toLowerCase() === 'ok';

  let appliedVersions = new Set();
  let appliedRecords = [];
  if (tableExists(db, 'schema_migrations')) {
    appliedRecords = db
      .prepare('SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC')
      .all();
    appliedVersions = new Set(appliedRecords.map((r) => Number(r.version)));
  }

  const pendingMigrations = MIGRATIONS.filter((m) => !appliedVersions.has(m.version)).map((m) => ({
    version: m.version,
    name: m.name,
  }));

  const currentVersion =
    appliedRecords.length > 0 ? Number(appliedRecords[appliedRecords.length - 1].version) : 0;

  const coreTables = [
    'local_users',
    'user_settings',
    'prayer_logs',
    'wishlist_items',
    'income_sources',
    'funding_allocations',
    'recurring_bills',
    'restock_items',
    'restock_shares',
  ];

  /** @type {Record<string, number>} */
  const counts = {};
  for (const tbl of coreTables) {
    if (tableExists(db, tbl)) {
      const row = db.prepare(`SELECT COUNT(*) AS cnt FROM ${tbl}`).get();
      counts[tbl] = Number(row?.cnt ?? 0);
    }
  }

  return {
    integrityOk,
    integrityMessage: integrityMessage || 'unknown',
    currentVersion,
    latestVersion: LATEST_SCHEMA_VERSION,
    pendingMigrations,
    counts,
  };
}

/**
 * Applies any pending SQLite migrations inside transactions and returns summary.
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function applyDatabaseMigrations(db) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db.prepare('SELECT version FROM schema_migrations').all();
  const appliedVersions = new Set(appliedRows.map((r) => Number(r.version)));

  /** @type {{ version: number; name: string }[]} */
  const appliedNow = [];

  for (const migration of MIGRATIONS) {
    if (appliedVersions.has(migration.version)) continue;

    db.exec('BEGIN');
    try {
      migration.up(db);
      db.prepare(
        'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
      ).run(migration.version, migration.name, new Date().toISOString());
      db.exec('COMMIT');
      appliedNow.push({ version: migration.version, name: migration.name });
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  const status = checkDatabaseStatus(db);
  return {
    appliedNow,
    ...status,
  };
}
