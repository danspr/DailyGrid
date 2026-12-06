import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js';
import type {
  DailyPrayerTimes,
  FundingAllocation,
  IncomeSource,
  LocalAccount,
  LocalAuthConfig,
  PrayerLog,
  RecurringBill,
  RestockItem,
  SyncResponse,
  UserRole,
  UserSettings,
  WishlistItem,
} from '../types/app';
import { constantTimeEqual, generateSaltHex, hashPasscode } from '../utils/authCrypto';

const IDB_NAME = 'miqati-sqlite-db';
const IDB_STORE = 'snapshots';
const IDB_KEY = 'main_sqlite';

let SQL: SqlJsStatic | null = null;
let dbInstance: Database | null = null;
let initPromise: Promise<Database> | null = null;

function openIDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const idb = req.result;
      if (!idb.objectStoreNames.contains(IDB_STORE)) {
        idb.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function loadSnapshotFromIDB(): Promise<Uint8Array | null> {
  try {
    const idb = await openIDB();
    return await new Promise((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(IDB_KEY);
      req.onsuccess = () => {
        const val = req.result;
        if (val instanceof Uint8Array) resolve(val);
        else if (val instanceof ArrayBuffer) resolve(new Uint8Array(val));
        else resolve(null);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function saveSnapshotToIDB(bytes: Uint8Array): Promise<void> {
  try {
    const idb = await openIDB();
    await new Promise<void>((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      const req = store.put(bytes, IDB_KEY);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('IndexedDB snapshot save failed:', err);
  }
}

function queryAll<T>(db: Database, sql: string, params: (string | number | null)[] = []): T[] {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows: T[] = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject() as unknown as T);
  }
  stmt.free();
  return rows;
}

function queryOne<T>(db: Database, sql: string, params: (string | number | null)[] = []): T | null {
  const rows = queryAll<T>(db, sql, params);
  return rows[0] ?? null;
}

function tableExists(db: Database, tableName: string): boolean {
  const row = queryOne<{ name: string }>(
    db,
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
    [tableName]
  );
  return Boolean(row);
}

function tableHasColumn(db: Database, tableName: string, colName: string): boolean {
  const cols = queryAll<{ name: string }>(db, `PRAGMA table_info(${tableName})`);
  return cols.some((c) => c.name === colName);
}

function createSchema(db: Database): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS prayer_times_cache (
      date TEXT PRIMARY KEY,
      fajr TEXT NOT NULL,
      sunrise TEXT NOT NULL,
      dhuhr TEXT NOT NULL,
      asr TEXT NOT NULL,
      maghrib TEXT NOT NULL,
      isha TEXT NOT NULL,
      location_key TEXT NOT NULL,
      source TEXT NOT NULL,
      synced_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sync_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS local_auth (
      id TEXT PRIMARY KEY,
      pin_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      hint TEXT NOT NULL DEFAULT '',
      auto_lock_minutes INTEGER NOT NULL DEFAULT 5,
      enabled INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS local_accounts (
      username TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      password_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      hint TEXT NOT NULL DEFAULT '',
      auto_lock_minutes INTEGER NOT NULL DEFAULT 5,
      enabled INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );
  `);

  if (!tableHasColumn(db, 'local_accounts', 'is_active')) {
    db.run('ALTER TABLE local_accounts ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1');
  }

  const tenantTables: { name: string; ddl: string; cols: string }[] = [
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
    {
      name: 'sync_dirty',
      ddl: `CREATE TABLE sync_dirty (
        user_id TEXT NOT NULL,
        table_name TEXT NOT NULL,
        record_id TEXT NOT NULL,
        PRIMARY KEY (user_id, table_name, record_id)
      )`,
      cols: 'table_name, record_id',
    },
  ];

  for (const def of tenantTables) {
    if (!tableExists(db, def.name)) {
      db.run(def.ddl);
    } else if (!tableHasColumn(db, def.name, 'user_id')) {
      db.run('BEGIN');
      try {
        db.run(`ALTER TABLE ${def.name} RENAME TO ${def.name}_legacy`);
        db.run(def.ddl);
        db.run(
          `INSERT INTO ${def.name} (user_id, ${def.cols}) SELECT '__legacy__', ${def.cols} FROM ${def.name}_legacy`
        );
        db.run(`DROP TABLE ${def.name}_legacy`);
        db.run('COMMIT');
      } catch (err) {
        db.run('ROLLBACK');
        throw err;
      }
    }
  }

  if (tableExists(db, 'restock_items') && !tableHasColumn(db, 'restock_items', 'created_by')) {
    db.run("ALTER TABLE restock_items ADD COLUMN created_by TEXT NOT NULL DEFAULT ''");
  }
}

async function persist(db: Database): Promise<void> {
  const bytes = db.export();
  await saveSnapshotToIDB(bytes);
}

export const DEFAULT_SETTINGS: UserSettings = {
  id: 'default',
  latitude: -6.2088,
  longitude: 106.8456,
  city_name: 'Jakarta',
  calculation_method: 'Kemenag',
  madhab: 'Shafi',
  before_minutes: 10,
  after_minutes: 15,
  nudge_enabled: 1,
  nudge_minutes: 25,
  notifications_enabled: 0,
  currency: 'USD',
  dark_mode: 0,
  updated_at: '2026-01-01T00:00:00.000Z',
};

export async function getLocalDb(): Promise<Database> {
  if (dbInstance) return dbInstance;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    if (!SQL) {
      SQL = await initSqlJs({
        locateFile: () => '/sql-wasm.wasm',
      });
    }
    const existingBytes = await loadSnapshotFromIDB();
    const db = existingBytes ? new SQL.Database(existingBytes) : new SQL.Database();
    createSchema(db);
    await persist(db);

    dbInstance = db;
    return db;
  })();

  return initPromise;
}

function markDirty(db: Database, userId: string, tableName: string, recordId: string): void {
  db.run(
    'INSERT OR REPLACE INTO sync_dirty (user_id, table_name, record_id) VALUES (?, ?, ?)',
    [userId, tableName, recordId]
  );
}

export async function getUserSettings(userId: string): Promise<UserSettings> {
  const db = await getLocalDb();
  const row = queryOne<UserSettings>(
    db,
    'SELECT id, latitude, longitude, city_name, calculation_method, madhab, before_minutes, after_minutes, nudge_enabled, nudge_minutes, notifications_enabled, currency, dark_mode, updated_at FROM user_settings WHERE user_id = ? AND id = ?',
    [userId, 'default']
  );
  return row ?? DEFAULT_SETTINGS;
}

export async function saveUserSettings(
  userId: string,
  patch: Partial<UserSettings>
): Promise<UserSettings> {
  const db = await getLocalDb();
  const current = await getUserSettings(userId);
  const next: UserSettings = {
    ...current,
    ...patch,
    id: 'default',
    updated_at: new Date().toISOString(),
  };
  db.run(
    `INSERT OR REPLACE INTO user_settings (
      user_id, id, latitude, longitude, city_name, calculation_method, madhab,
      before_minutes, after_minutes, nudge_enabled, nudge_minutes,
      notifications_enabled, currency, dark_mode, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      userId,
      next.id,
      next.latitude,
      next.longitude,
      next.city_name,
      next.calculation_method,
      next.madhab,
      next.before_minutes,
      next.after_minutes,
      next.nudge_enabled,
      next.nudge_minutes,
      next.notifications_enabled,
      next.currency,
      next.dark_mode,
      next.updated_at,
    ]
  );
  markDirty(db, userId, 'user_settings', 'default');
  await persist(db);
  return next;
}

export async function getPrayerLogs(userId: string): Promise<PrayerLog[]> {
  const db = await getLocalDb();
  return queryAll<PrayerLog>(
    db,
    'SELECT id, date, prayer_name, completed, completed_at, scheduled_time, on_time, updated_at, deleted FROM prayer_logs WHERE user_id = ? AND deleted = 0 ORDER BY date DESC',
    [userId]
  );
}

export async function upsertPrayerLog(
  userId: string,
  log: Omit<PrayerLog, 'updated_at' | 'deleted'>
): Promise<PrayerLog> {
  const db = await getLocalDb();
  const full: PrayerLog = {
    ...log,
    updated_at: new Date().toISOString(),
    deleted: 0,
  };
  db.run(
    `INSERT OR REPLACE INTO prayer_logs (
      user_id, id, date, prayer_name, completed, completed_at, scheduled_time, on_time, updated_at, deleted
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      userId,
      full.id,
      full.date,
      full.prayer_name,
      full.completed,
      full.completed_at,
      full.scheduled_time,
      full.on_time,
      full.updated_at,
      full.deleted,
    ]
  );
  markDirty(db, userId, 'prayer_logs', full.id);
  await persist(db);
  return full;
}

export async function deletePrayerLogs(userId: string, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await getLocalDb();
  const now = new Date().toISOString();
  for (const id of ids) {
    db.run(
      'UPDATE prayer_logs SET deleted = 1, completed = 0, completed_at = NULL, on_time = 0, updated_at = ? WHERE user_id = ? AND id = ?',
      [now, userId, id]
    );
    markDirty(db, userId, 'prayer_logs', id);
  }
  await persist(db);
}

export async function getCachedPrayerTimes(
  date: string,
  locationKey: string
): Promise<DailyPrayerTimes | null> {
  const db = await getLocalDb();
  const row = queryOne<{
    date: string;
    fajr: string;
    sunrise: string;
    dhuhr: string;
    asr: string;
    maghrib: string;
    isha: string;
    location_key: string;
    source: 'aladhan-api' | 'local-adhan';
    synced_at: string;
  }>(db, 'SELECT * FROM prayer_times_cache WHERE date = ? AND location_key = ?', [date, locationKey]);
  if (!row) return null;
  return {
    date: row.date,
    Fajr: row.fajr,
    Sunrise: row.sunrise,
    Dhuhr: row.dhuhr,
    Asr: row.asr,
    Maghrib: row.maghrib,
    Isha: row.isha,
    source: row.source,
    synced_at: row.synced_at,
  };
}

export async function cachePrayerTimes(times: DailyPrayerTimes, locationKey: string): Promise<void> {
  const db = await getLocalDb();
  db.run(
    `INSERT OR REPLACE INTO prayer_times_cache (
      date, fajr, sunrise, dhuhr, asr, maghrib, isha, location_key, source, synced_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      times.date,
      times.Fajr,
      times.Sunrise,
      times.Dhuhr,
      times.Asr,
      times.Maghrib,
      times.Isha,
      locationKey,
      times.source,
      times.synced_at,
    ]
  );
  await persist(db);
}

export async function getWishlistItems(userId: string): Promise<WishlistItem[]> {
  const db = await getLocalDb();
  return queryAll<WishlistItem>(
    db,
    'SELECT id, name, category, target_price, priority, target_date, notes, status, purchased_at, updated_at, deleted FROM wishlist_items WHERE user_id = ? AND deleted = 0 ORDER BY updated_at DESC',
    [userId]
  );
}

export async function upsertWishlistItem(
  userId: string,
  item: Omit<WishlistItem, 'updated_at' | 'deleted'>
): Promise<WishlistItem> {
  const db = await getLocalDb();
  const full: WishlistItem = {
    ...item,
    updated_at: new Date().toISOString(),
    deleted: 0,
  };
  db.run(
    `INSERT OR REPLACE INTO wishlist_items (
      user_id, id, name, category, target_price, priority, target_date, notes, status, purchased_at, updated_at, deleted
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      userId,
      full.id,
      full.name,
      full.category,
      full.target_price,
      full.priority,
      full.target_date,
      full.notes,
      full.status,
      full.purchased_at,
      full.updated_at,
      full.deleted,
    ]
  );
  markDirty(db, userId, 'wishlist_items', full.id);
  await persist(db);
  return full;
}

export async function deleteWishlistItem(userId: string, id: string): Promise<void> {
  const db = await getLocalDb();
  const now = new Date().toISOString();
  db.run('UPDATE wishlist_items SET deleted = 1, updated_at = ? WHERE user_id = ? AND id = ?', [
    now,
    userId,
    id,
  ]);
  markDirty(db, userId, 'wishlist_items', id);
  const allocs = queryAll<FundingAllocation>(
    db,
    'SELECT id FROM funding_allocations WHERE user_id = ? AND wishlist_item_id = ? AND deleted = 0',
    [userId, id]
  );
  for (const a of allocs) {
    db.run('UPDATE funding_allocations SET deleted = 1, updated_at = ? WHERE user_id = ? AND id = ?', [
      now,
      userId,
      a.id,
    ]);
    markDirty(db, userId, 'funding_allocations', a.id);
  }
  await persist(db);
}

export async function getIncomeSources(userId: string): Promise<IncomeSource[]> {
  const db = await getLocalDb();
  return queryAll<IncomeSource>(
    db,
    'SELECT id, title, source_type, amount, expected_date, is_received, notes, updated_at, deleted FROM income_sources WHERE user_id = ? AND deleted = 0 ORDER BY expected_date ASC',
    [userId]
  );
}

export async function upsertIncomeSource(
  userId: string,
  src: Omit<IncomeSource, 'updated_at' | 'deleted'>
): Promise<IncomeSource> {
  const db = await getLocalDb();
  const full: IncomeSource = {
    ...src,
    updated_at: new Date().toISOString(),
    deleted: 0,
  };
  db.run(
    `INSERT OR REPLACE INTO income_sources (
      user_id, id, title, source_type, amount, expected_date, is_received, notes, updated_at, deleted
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      userId,
      full.id,
      full.title,
      full.source_type,
      full.amount,
      full.expected_date,
      full.is_received,
      full.notes,
      full.updated_at,
      full.deleted,
    ]
  );
  markDirty(db, userId, 'income_sources', full.id);
  await persist(db);
  return full;
}

export async function deleteIncomeSource(userId: string, id: string): Promise<void> {
  const db = await getLocalDb();
  const now = new Date().toISOString();
  db.run('UPDATE income_sources SET deleted = 1, updated_at = ? WHERE user_id = ? AND id = ?', [
    now,
    userId,
    id,
  ]);
  markDirty(db, userId, 'income_sources', id);
  const allocs = queryAll<FundingAllocation>(
    db,
    'SELECT id FROM funding_allocations WHERE user_id = ? AND income_source_id = ? AND deleted = 0',
    [userId, id]
  );
  for (const a of allocs) {
    db.run('UPDATE funding_allocations SET deleted = 1, updated_at = ? WHERE user_id = ? AND id = ?', [
      now,
      userId,
      a.id,
    ]);
    markDirty(db, userId, 'funding_allocations', a.id);
  }
  await persist(db);
}

export async function getFundingAllocations(userId: string): Promise<FundingAllocation[]> {
  const db = await getLocalDb();
  return queryAll<FundingAllocation>(
    db,
    'SELECT id, wishlist_item_id, income_source_id, allocated_amount, installment_date, is_collected, note, updated_at, deleted FROM funding_allocations WHERE user_id = ? AND deleted = 0 ORDER BY installment_date ASC',
    [userId]
  );
}

export async function upsertFundingAllocation(
  userId: string,
  alloc: Omit<FundingAllocation, 'updated_at' | 'deleted'>
): Promise<FundingAllocation> {
  const db = await getLocalDb();
  const full: FundingAllocation = {
    ...alloc,
    updated_at: new Date().toISOString(),
    deleted: 0,
  };
  db.run(
    `INSERT OR REPLACE INTO funding_allocations (
      user_id, id, wishlist_item_id, income_source_id, allocated_amount, installment_date, is_collected, note, updated_at, deleted
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      userId,
      full.id,
      full.wishlist_item_id,
      full.income_source_id,
      full.allocated_amount,
      full.installment_date,
      full.is_collected,
      full.note,
      full.updated_at,
      full.deleted,
    ]
  );
  markDirty(db, userId, 'funding_allocations', full.id);
  await persist(db);
  return full;
}

export async function deleteFundingAllocation(userId: string, id: string): Promise<void> {
  const db = await getLocalDb();
  const now = new Date().toISOString();
  db.run('UPDATE funding_allocations SET deleted = 1, updated_at = ? WHERE user_id = ? AND id = ?', [
    now,
    userId,
    id,
  ]);
  markDirty(db, userId, 'funding_allocations', id);
  await persist(db);
}

export async function getRecurringBills(userId: string): Promise<RecurringBill[]> {
  const db = await getLocalDb();
  return queryAll<RecurringBill>(
    db,
    'SELECT id, title, category, amount, due_day, remind_days_before, is_active, last_paid_month, notes, updated_at, deleted FROM recurring_bills WHERE user_id = ? AND deleted = 0 ORDER BY due_day ASC, title ASC',
    [userId]
  );
}

export async function upsertRecurringBill(
  userId: string,
  bill: Omit<RecurringBill, 'updated_at' | 'deleted'>
): Promise<RecurringBill> {
  const db = await getLocalDb();
  const full: RecurringBill = {
    ...bill,
    updated_at: new Date().toISOString(),
    deleted: 0,
  };
  db.run(
    `INSERT OR REPLACE INTO recurring_bills (
      user_id, id, title, category, amount, due_day, remind_days_before, is_active, last_paid_month, notes, updated_at, deleted
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      userId,
      full.id,
      full.title,
      full.category,
      full.amount,
      full.due_day,
      full.remind_days_before,
      full.is_active,
      full.last_paid_month,
      full.notes,
      full.updated_at,
      full.deleted,
    ]
  );
  markDirty(db, userId, 'recurring_bills', full.id);
  await persist(db);
  return full;
}

export async function deleteRecurringBills(userId: string, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await getLocalDb();
  const now = new Date().toISOString();
  for (const id of ids) {
    db.run('UPDATE recurring_bills SET deleted = 1, updated_at = ? WHERE user_id = ? AND id = ?', [
      now,
      userId,
      id,
    ]);
    markDirty(db, userId, 'recurring_bills', id);
  }
  await persist(db);
}

export async function getRestockItems(userId: string): Promise<RestockItem[]> {
  const db = await getLocalDb();
  return queryAll<RestockItem>(
    db,
    'SELECT id, name, category, quantity_label, estimated_price, is_consumable, stock_status, in_cart, notes, created_by, updated_at, deleted FROM restock_items WHERE user_id = ? AND deleted = 0 ORDER BY name ASC',
    [userId]
  );
}

export async function upsertRestockItem(
  userId: string,
  item: Omit<RestockItem, 'updated_at' | 'deleted'>
): Promise<RestockItem> {
  const db = await getLocalDb();
  const existing = queryOne<{ created_by?: string }>(
    db,
    'SELECT created_by FROM restock_items WHERE user_id = ? AND id = ?',
    [userId, item.id]
  );
  const createdBy = (item.created_by ?? existing?.created_by ?? userId) || userId;
  const full: RestockItem = {
    ...item,
    created_by: createdBy,
    updated_at: new Date().toISOString(),
    deleted: 0,
  };
  db.run(
    `INSERT OR REPLACE INTO restock_items (
      user_id, id, name, category, quantity_label, estimated_price, is_consumable, stock_status, in_cart, notes, created_by, updated_at, deleted
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      userId,
      full.id,
      full.name,
      full.category,
      full.quantity_label,
      full.estimated_price,
      full.is_consumable,
      full.stock_status,
      full.in_cart,
      full.notes,
      createdBy,
      full.updated_at,
      full.deleted,
    ]
  );
  markDirty(db, userId, 'restock_items', full.id);
  await persist(db);
  return full;
}

export async function bulkUpsertRestockItems(
  userId: string,
  items: Omit<RestockItem, 'updated_at' | 'deleted'>[]
): Promise<void> {
  if (items.length === 0) return;
  const db = await getLocalDb();
  const now = new Date().toISOString();
  for (const item of items) {
    const existing = queryOne<{ created_by?: string }>(
      db,
      'SELECT created_by FROM restock_items WHERE user_id = ? AND id = ?',
      [userId, item.id]
    );
    const createdBy = (item.created_by ?? existing?.created_by ?? userId) || userId;
    db.run(
      `INSERT OR REPLACE INTO restock_items (
        user_id, id, name, category, quantity_label, estimated_price, is_consumable, stock_status, in_cart, notes, created_by, updated_at, deleted
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        userId,
        item.id,
        item.name,
        item.category,
        item.quantity_label,
        item.estimated_price,
        item.is_consumable,
        item.stock_status,
        item.in_cart,
        item.notes,
        createdBy,
        now,
        0,
      ]
    );
    markDirty(db, userId, 'restock_items', item.id);
  }
  await persist(db);
}

export async function deleteRestockItems(userId: string, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await getLocalDb();
  const now = new Date().toISOString();
  for (const id of ids) {
    db.run('UPDATE restock_items SET deleted = 1, updated_at = ? WHERE user_id = ? AND id = ?', [
      now,
      userId,
      id,
    ]);
    markDirty(db, userId, 'restock_items', id);
  }
  await persist(db);
}

export async function getPendingSyncCount(userId: string): Promise<number> {
  const db = await getLocalDb();
  const row = queryOne<{ cnt: number }>(
    db,
    'SELECT COUNT(*) as cnt FROM sync_dirty WHERE user_id = ?',
    [userId]
  );
  return Number(row?.cnt ?? 0);
}

export async function getLastSyncedAt(userId: string): Promise<string | null> {
  const db = await getLocalDb();
  const row = queryOne<{ value: string }>(
    db,
    'SELECT value FROM sync_meta WHERE key = ?',
    [`last_synced_at:${userId}`]
  );
  return row?.value ?? null;
}

export async function syncWithServer(
  userId: string,
  authToken?: string | null
): Promise<{
  ok: boolean;
  pendingCount: number;
  lastSyncedAt: string | null;
}> {
  const db = await getLocalDb();
  const lastSyncedAt = await getLastSyncedAt(userId);

  if (!authToken || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return { ok: false, pendingCount: await getPendingSyncCount(userId), lastSyncedAt };
  }

  const dirtyRows = queryAll<{ table_name: string; record_id: string }>(
    db,
    'SELECT table_name, record_id FROM sync_dirty WHERE user_id = ?',
    [userId]
  );
  const dirtyMap = new Map<string, Set<string>>();
  for (const r of dirtyRows) {
    if (!dirtyMap.has(r.table_name)) dirtyMap.set(r.table_name, new Set());
    dirtyMap.get(r.table_name)!.add(r.record_id);
  }

  const getDirtyFor = <T extends { id: string }>(
    tableName:
      | 'user_settings'
      | 'prayer_logs'
      | 'wishlist_items'
      | 'income_sources'
      | 'funding_allocations'
      | 'recurring_bills'
      | 'restock_items'
  ): T[] => {
    const ids = dirtyMap.get(tableName);
    if (!ids || ids.size === 0) return [];
    let sql = '';
    switch (tableName) {
      case 'user_settings':
        sql =
          'SELECT id, latitude, longitude, city_name, calculation_method, madhab, before_minutes, after_minutes, nudge_enabled, nudge_minutes, notifications_enabled, currency, dark_mode, updated_at FROM user_settings WHERE user_id = ?';
        break;
      case 'prayer_logs':
        sql =
          'SELECT id, date, prayer_name, completed, completed_at, scheduled_time, on_time, updated_at, deleted FROM prayer_logs WHERE user_id = ?';
        break;
      case 'wishlist_items':
        sql =
          'SELECT id, name, category, target_price, priority, target_date, notes, status, purchased_at, updated_at, deleted FROM wishlist_items WHERE user_id = ?';
        break;
      case 'income_sources':
        sql =
          'SELECT id, title, source_type, amount, expected_date, is_received, notes, updated_at, deleted FROM income_sources WHERE user_id = ?';
        break;
      case 'funding_allocations':
        sql =
          'SELECT id, wishlist_item_id, income_source_id, allocated_amount, installment_date, is_collected, note, updated_at, deleted FROM funding_allocations WHERE user_id = ?';
        break;
      case 'recurring_bills':
        sql =
          'SELECT id, title, category, amount, due_day, remind_days_before, is_active, last_paid_month, notes, updated_at, deleted FROM recurring_bills WHERE user_id = ?';
        break;
      case 'restock_items':
        sql =
          'SELECT id, name, category, quantity_label, estimated_price, is_consumable, stock_status, in_cart, notes, created_by, updated_at, deleted FROM restock_items WHERE user_id = ?';
        break;
    }
    const all = queryAll<T>(db, sql, [userId]);
    return all.filter((row) => ids.has(row.id));
  };

  const payload = {
    lastSyncedAt,
    changes: {
      user_settings: getDirtyFor<UserSettings>('user_settings'),
      prayer_logs: getDirtyFor<PrayerLog>('prayer_logs'),
      wishlist_items: getDirtyFor<WishlistItem>('wishlist_items'),
      income_sources: getDirtyFor<IncomeSource>('income_sources'),
      funding_allocations: getDirtyFor<FundingAllocation>('funding_allocations'),
      recurring_bills: getDirtyFor<RecurringBill>('recurring_bills'),
      restock_items: getDirtyFor<RestockItem>('restock_items'),
    },
  };

  try {
    const res = await fetch('/api/sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`Sync HTTP ${res.status}`);
    const data = (await res.json()) as SyncResponse;

    for (const row of data.records.user_settings) {
      const local = queryOne<UserSettings>(
        db,
        'SELECT updated_at FROM user_settings WHERE user_id = ? AND id = ?',
        [userId, row.id]
      );
      if (!local || row.updated_at > local.updated_at) {
        db.run(
          `INSERT OR REPLACE INTO user_settings (
            user_id, id, latitude, longitude, city_name, calculation_method, madhab,
            before_minutes, after_minutes, nudge_enabled, nudge_minutes,
            notifications_enabled, currency, dark_mode, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            userId,
            row.id,
            row.latitude,
            row.longitude,
            row.city_name,
            row.calculation_method,
            row.madhab,
            row.before_minutes,
            row.after_minutes,
            row.nudge_enabled,
            row.nudge_minutes,
            row.notifications_enabled,
            row.currency,
            row.dark_mode,
            row.updated_at,
          ]
        );
      }
    }

    for (const row of data.records.prayer_logs) {
      const local = queryOne<PrayerLog>(
        db,
        'SELECT updated_at FROM prayer_logs WHERE user_id = ? AND id = ?',
        [userId, row.id]
      );
      if (!local || row.updated_at > local.updated_at) {
        db.run(
          `INSERT OR REPLACE INTO prayer_logs (
            user_id, id, date, prayer_name, completed, completed_at, scheduled_time, on_time, updated_at, deleted
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            userId,
            row.id,
            row.date,
            row.prayer_name,
            row.completed,
            row.completed_at,
            row.scheduled_time,
            row.on_time,
            row.updated_at,
            row.deleted,
          ]
        );
      }
    }

    for (const row of data.records.wishlist_items) {
      const local = queryOne<WishlistItem>(
        db,
        'SELECT updated_at FROM wishlist_items WHERE user_id = ? AND id = ?',
        [userId, row.id]
      );
      if (!local || row.updated_at > local.updated_at) {
        db.run(
          `INSERT OR REPLACE INTO wishlist_items (
            user_id, id, name, category, target_price, priority, target_date, notes, status, purchased_at, updated_at, deleted
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            userId,
            row.id,
            row.name,
            row.category,
            row.target_price,
            row.priority,
            row.target_date,
            row.notes,
            row.status,
            row.purchased_at,
            row.updated_at,
            row.deleted,
          ]
        );
      }
    }

    for (const row of data.records.income_sources) {
      const local = queryOne<IncomeSource>(
        db,
        'SELECT updated_at FROM income_sources WHERE user_id = ? AND id = ?',
        [userId, row.id]
      );
      if (!local || row.updated_at > local.updated_at) {
        db.run(
          `INSERT OR REPLACE INTO income_sources (
            user_id, id, title, source_type, amount, expected_date, is_received, notes, updated_at, deleted
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            userId,
            row.id,
            row.title,
            row.source_type,
            row.amount,
            row.expected_date,
            row.is_received,
            row.notes,
            row.updated_at,
            row.deleted,
          ]
        );
      }
    }

    for (const row of data.records.funding_allocations) {
      const local = queryOne<FundingAllocation>(
        db,
        'SELECT updated_at FROM funding_allocations WHERE user_id = ? AND id = ?',
        [userId, row.id]
      );
      if (!local || row.updated_at > local.updated_at) {
        db.run(
          `INSERT OR REPLACE INTO funding_allocations (
            user_id, id, wishlist_item_id, income_source_id, allocated_amount, installment_date, is_collected, note, updated_at, deleted
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            userId,
            row.id,
            row.wishlist_item_id,
            row.income_source_id,
            row.allocated_amount,
            row.installment_date,
            row.is_collected,
            row.note,
            row.updated_at,
            row.deleted,
          ]
        );
      }
    }

    for (const row of data.records.recurring_bills ?? []) {
      const local = queryOne<RecurringBill>(
        db,
        'SELECT updated_at FROM recurring_bills WHERE user_id = ? AND id = ?',
        [userId, row.id]
      );
      if (!local || row.updated_at > local.updated_at) {
        db.run(
          `INSERT OR REPLACE INTO recurring_bills (
            user_id, id, title, category, amount, due_day, remind_days_before, is_active, last_paid_month, notes, updated_at, deleted
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            userId,
            row.id,
            row.title,
            row.category,
            row.amount,
            row.due_day,
            row.remind_days_before,
            row.is_active,
            row.last_paid_month,
            row.notes,
            row.updated_at,
            row.deleted,
          ]
        );
      }
    }

    for (const row of data.records.restock_items ?? []) {
      const local = queryOne<RestockItem>(
        db,
        'SELECT updated_at FROM restock_items WHERE user_id = ? AND id = ?',
        [userId, row.id]
      );
      if (!local || row.updated_at > local.updated_at) {
        db.run(
          `INSERT OR REPLACE INTO restock_items (
            user_id, id, name, category, quantity_label, estimated_price, is_consumable, stock_status, in_cart, notes, created_by, updated_at, deleted
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            userId,
            row.id,
            row.name,
            row.category,
            row.quantity_label,
            row.estimated_price,
            row.is_consumable,
            row.stock_status,
            row.in_cart,
            row.notes,
            row.created_by ?? userId,
            row.updated_at,
            row.deleted,
          ]
        );
      }
    }

    for (const r of dirtyRows) {
      db.run(
        'DELETE FROM sync_dirty WHERE user_id = ? AND table_name = ? AND record_id = ?',
        [userId, r.table_name, r.record_id]
      );
    }
    db.run('INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?)', [
      `last_synced_at:${userId}`,
      data.serverTime,
    ]);
    await persist(db);

    return {
      ok: true,
      pendingCount: await getPendingSyncCount(userId),
      lastSyncedAt: data.serverTime,
    };
  } catch {
    return {
      ok: false,
      pendingCount: await getPendingSyncCount(userId),
      lastSyncedAt,
    };
  }
}

export async function exportSqliteFile(): Promise<Blob> {
  const db = await getLocalDb();
  const bytes = db.export();
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return new Blob([buffer], { type: 'application/x-sqlite3' });
}

export async function getLocalAuth(): Promise<LocalAuthConfig | null> {
  const db = await getLocalDb();
  return queryOne<LocalAuthConfig>(db, 'SELECT * FROM local_auth WHERE id = ?', ['local']);
}

export async function getLocalAccounts(): Promise<LocalAccount[]> {
  const db = await getLocalDb();
  return queryAll<LocalAccount>(db, 'SELECT * FROM local_accounts ORDER BY username ASC');
}

export async function getLocalAccount(username: string): Promise<LocalAccount | null> {
  const db = await getLocalDb();
  const normalized = username.trim().toLowerCase();
  if (!normalized) return null;
  return queryOne<LocalAccount>(db, 'SELECT * FROM local_accounts WHERE username = ?', [normalized]);
}

export async function saveLocalAccountCredential(params: {
  username: string;
  displayName?: string;
  role: UserRole;
  password: string;
  hint?: string;
  autoLockMinutes?: number;
  isActive?: number;
}): Promise<LocalAccount> {
  const db = await getLocalDb();
  const normalized = params.username.trim().toLowerCase();
  const existing = await getLocalAccount(normalized);
  const salt = generateSaltHex(16);
  const passwordHash = await hashPasscode(params.password, salt);

  const account: LocalAccount = {
    username: normalized,
    display_name: (params.displayName || existing?.display_name || normalized).trim(),
    role: params.role,
    password_hash: passwordHash,
    salt,
    hint: params.hint !== undefined ? params.hint.trim() : existing?.hint ?? '',
    auto_lock_minutes:
      params.autoLockMinutes !== undefined
        ? params.autoLockMinutes
        : existing?.auto_lock_minutes ?? 5,
    enabled: existing?.enabled ?? 1,
    is_active: params.isActive !== undefined ? params.isActive : existing?.is_active ?? 1,
    updated_at: new Date().toISOString(),
  };

  db.run(
    `INSERT OR REPLACE INTO local_accounts (
      username, display_name, role, password_hash, salt, hint, auto_lock_minutes, enabled, is_active, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      account.username,
      account.display_name,
      account.role,
      account.password_hash,
      account.salt,
      account.hint,
      account.auto_lock_minutes,
      account.enabled,
      account.is_active,
      account.updated_at,
    ]
  );
  await persist(db);
  return account;
}

export async function updateLocalAccountDetails(
  username: string,
  patch: {
    displayName?: string;
    password?: string;
    isActive?: number;
    hint?: string;
    auto_lock_minutes?: number;
    enabled?: number;
  }
): Promise<LocalAccount | null> {
  const db = await getLocalDb();
  const current = await getLocalAccount(username);
  if (!current) return null;

  let nextHash = current.password_hash;
  let nextSalt = current.salt;
  if (patch.password && patch.password.length >= 4) {
    nextSalt = generateSaltHex(16);
    nextHash = await hashPasscode(patch.password, nextSalt);
  }

  const next: LocalAccount = {
    ...current,
    display_name: patch.displayName !== undefined ? patch.displayName.trim() : current.display_name,
    password_hash: nextHash,
    salt: nextSalt,
    is_active: patch.isActive !== undefined ? patch.isActive : current.is_active,
    hint: patch.hint !== undefined ? patch.hint : current.hint,
    auto_lock_minutes:
      patch.auto_lock_minutes !== undefined
        ? patch.auto_lock_minutes
        : current.auto_lock_minutes,
    enabled: patch.enabled !== undefined ? patch.enabled : current.enabled,
    updated_at: new Date().toISOString(),
  };

  db.run(
    `UPDATE local_accounts SET display_name = ?, password_hash = ?, salt = ?, hint = ?, auto_lock_minutes = ?, enabled = ?, is_active = ?, updated_at = ? WHERE username = ?`,
    [
      next.display_name,
      next.password_hash,
      next.salt,
      next.hint,
      next.auto_lock_minutes,
      next.enabled,
      next.is_active,
      next.updated_at,
      next.username,
    ]
  );
  await persist(db);
  return next;
}

export async function deleteLocalTenantUsers(usernames: string[]): Promise<void> {
  if (usernames.length === 0) return;
  const db = await getLocalDb();
  for (const raw of usernames) {
    const u = raw.trim().toLowerCase();
    db.run("DELETE FROM local_accounts WHERE username = ? AND role = 'user'", [u]);
    db.run('DELETE FROM user_settings WHERE user_id = ?', [u]);
    db.run('DELETE FROM prayer_logs WHERE user_id = ?', [u]);
    db.run('DELETE FROM wishlist_items WHERE user_id = ?', [u]);
    db.run('DELETE FROM income_sources WHERE user_id = ?', [u]);
    db.run('DELETE FROM funding_allocations WHERE user_id = ?', [u]);
    db.run('DELETE FROM recurring_bills WHERE user_id = ?', [u]);
    db.run('DELETE FROM restock_items WHERE user_id = ?', [u]);
    db.run('DELETE FROM sync_dirty WHERE user_id = ?', [u]);
    db.run('DELETE FROM sync_meta WHERE key = ?', [`last_synced_at:${u}`]);
  }
  await persist(db);
}

export async function verifyLocalAccountPassword(
  username: string,
  password: string
): Promise<LocalAccount | null> {
  const account = await getLocalAccount(username);
  if (!account || account.is_active !== 1) return null;
  const candidate = await hashPasscode(password, account.salt);
  if (!constantTimeEqual(candidate, account.password_hash)) return null;
  return account;
}

export async function updateLocalAccountSettings(
  username: string,
  patch: { hint?: string; auto_lock_minutes?: number; enabled?: number }
): Promise<LocalAccount | null> {
  return updateLocalAccountDetails(username, patch);
}
