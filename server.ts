import 'dotenv/config';
import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import {
  applyDatabaseMigrations,
  checkDatabaseStatus,
  LATEST_SCHEMA_VERSION,
  resolveDbPaths,
} from './server/dbMigrations.mjs';
import type {
  FundingAllocation,
  IncomeSource,
  PrayerLog,
  RecurringBill,
  RestockItem,
  RestockShare,
  SharePermission,
  ShareStatus,
  SyncChangesPayload,
  UserRole,
  UserSettings,
  WishlistItem,
} from './src/types/app.js';

const PORT = Number(process.env.PORT) || 3000;
const { dbPath: DB_PATH } = resolveDbPaths();

const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

const db = new DatabaseSync(DB_PATH);
const migrationResult = applyDatabaseMigrations(db);
if (migrationResult.appliedNow.length > 0) {
  console.log(
    `Applied SQLite migrations: ${migrationResult.appliedNow
      .map((m) => `v${m.version}:${m.name}`)
      .join(', ')}`
  );
}

interface AuthenticatedRequest extends Request {
  authUser?: {
    username: string;
    displayName: string;
    role: UserRole;
    isEnvAdmin: boolean;
  };
}

function normalizeUsername(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase();
}

function isValidUsername(username: string): boolean {
  return /^[a-z0-9._-]{3,32}$/.test(username);
}

function hashServerPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function verifyServerPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(hashHex, 'hex');
  if (derivedBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derivedBuf, expectedBuf);
}

function safeEqualStrings(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function getEnvAdminConfig(): { username: string; password: string } | null {
  const password = process.env.LOCAL_ADMIN_PASSWORD;
  if (typeof password !== 'string' || password.length === 0) return null;
  const rawUser = process.env.LOCAL_ADMIN_USERNAME;
  const username = normalizeUsername(rawUser) || 'admin';
  return { username, password };
}

function signSessionToken(payload: {
  username: string;
  displayName: string;
  role: UserRole;
  isEnvAdmin: boolean;
}): string {
  const body = Buffer.from(
    JSON.stringify({
      sub: payload.username,
      name: payload.displayName,
      role: payload.role,
      env: payload.isEnvAdmin,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
    }),
    'utf8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(body)
    .digest('base64url');
  return `${body}.${sig}`;
}

function verifySessionToken(
  token: string
): AuthenticatedRequest['authUser'] | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(body)
    .digest('base64url');
  if (!safeEqualStrings(sig, expectedSig)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as {
      sub?: string;
      name?: string;
      role?: UserRole;
      env?: boolean;
      exp?: number;
    };
    if (!parsed.sub || !parsed.exp || Date.now() > parsed.exp) return null;
    return {
      username: parsed.sub,
      displayName: parsed.name || parsed.sub,
      role: parsed.role === 'admin' ? 'admin' : 'user',
      isEnvAdmin: Boolean(parsed.env),
    };
  } catch {
    return null;
  }
}

function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const user = verifySessionToken(token);
  if (!user) {
    res.status(401).json({ error: 'Invalid or expired session token' });
    return;
  }
  if (!user.isEnvAdmin) {
    const dbUser = db
      .prepare('SELECT role, is_active FROM local_users WHERE username = ?')
      .get(user.username) as { role: UserRole; is_active: number } | undefined;
    if (!dbUser || dbUser.is_active !== 1) {
      res.status(401).json({ error: 'Account is disabled or no longer exists' });
      return;
    }
    user.role = dbUser.role === 'admin' ? 'admin' : 'user';
  }
  req.authUser = user;
  next();
}

const loginAttemptMap = new Map<string, { count: number; resetAt: number }>();

function checkLoginRateLimit(key: string): boolean {
  const now = Date.now();
  const entry = loginAttemptMap.get(key);
  if (!entry || now > entry.resetAt) {
    loginAttemptMap.set(key, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 10) return false;
  entry.count += 1;
  return true;
}

function clearLoginRateLimit(key: string): void {
  loginAttemptMap.delete(key);
}

function isIsoString(val: unknown): val is string {
  return typeof val === 'string' && val.length >= 10 && val.length <= 40 && !Number.isNaN(Date.parse(val));
}

function isDateString(val: unknown): val is string {
  return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val);
}

function clampString(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.slice(0, maxLen);
}

function asBinary(val: unknown): number {
  return val === 1 || val === true ? 1 : 0;
}

const VALID_PRAYERS = new Set(['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha']);
const VALID_METHODS = new Set([
  'MuslimWorldLeague',
  'NorthAmerica',
  'Egyptian',
  'UmmAlQura',
  'Karachi',
  'Singapore',
  'Kemenag',
  'Dubai',
]);
const VALID_PRIORITIES = new Set(['low', 'medium', 'high']);
const VALID_STATUSES = new Set(['planning', 'saving', 'ready', 'purchased']);
const VALID_INCOME_TYPES = new Set(['salary', 'bonus', 'freelance', 'savings', 'other']);
const VALID_BILL_CATEGORIES = new Set([
  'electricity',
  'internet',
  'mobile',
  'subscription',
  'utilities',
  'other',
]);
const VALID_STOCK_STATUSES = new Set(['stocked', 'low', 'out']);

function isMonthString(val: unknown): val is string {
  return typeof val === 'string' && /^\d{4}-\d{2}$/.test(val);
}

function upsertUserSettings(row: UserSettings, userId: string): boolean {
  if (!row || row.id !== 'default' || !isIsoString(row.updated_at)) return false;
  const lat = Number(row.latitude);
  const lng = Number(row.longitude);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) return false;
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) return false;
  const method = VALID_METHODS.has(row.calculation_method) ? row.calculation_method : 'MuslimWorldLeague';
  const madhab = row.madhab === 'Hanafi' ? 'Hanafi' : 'Shafi';

  const existing = db
    .prepare('SELECT updated_at FROM user_settings WHERE user_id = ? AND id = ?')
    .get(userId, 'default') as { updated_at: string } | undefined;
  if (existing && existing.updated_at >= row.updated_at) return false;

  db.prepare(`
    INSERT INTO user_settings (
      user_id, id, latitude, longitude, city_name, calculation_method, madhab,
      before_minutes, after_minutes, nudge_enabled, nudge_minutes,
      notifications_enabled, currency, dark_mode, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, id) DO UPDATE SET
      latitude = excluded.latitude,
      longitude = excluded.longitude,
      city_name = excluded.city_name,
      calculation_method = excluded.calculation_method,
      madhab = excluded.madhab,
      before_minutes = excluded.before_minutes,
      after_minutes = excluded.after_minutes,
      nudge_enabled = excluded.nudge_enabled,
      nudge_minutes = excluded.nudge_minutes,
      notifications_enabled = excluded.notifications_enabled,
      currency = excluded.currency,
      dark_mode = excluded.dark_mode,
      updated_at = excluded.updated_at
  `).run(
    userId,
    'default',
    lat,
    lng,
    clampString(row.city_name, 120) || 'Jakarta',
    method,
    madhab,
    Math.max(0, Math.min(60, Math.round(Number(row.before_minutes) || 0))),
    Math.max(0, Math.min(120, Math.round(Number(row.after_minutes) || 0))),
    asBinary(row.nudge_enabled),
    Math.max(5, Math.min(180, Math.round(Number(row.nudge_minutes) || 20))),
    asBinary(row.notifications_enabled),
    clampString(row.currency, 8) || 'USD',
    asBinary(row.dark_mode),
    row.updated_at
  );
  return true;
}

function upsertPrayerLog(row: PrayerLog, userId: string): boolean {
  if (!row || typeof row.id !== 'string' || row.id.length > 64) return false;
  if (!isDateString(row.date) || !VALID_PRAYERS.has(row.prayer_name) || !isIsoString(row.updated_at)) {
    return false;
  }

  const existing = db
    .prepare('SELECT updated_at FROM prayer_logs WHERE user_id = ? AND id = ?')
    .get(userId, row.id) as { updated_at: string } | undefined;
  if (existing && existing.updated_at >= row.updated_at) return false;

  db.prepare(`
    INSERT INTO prayer_logs (
      user_id, id, date, prayer_name, completed, completed_at, scheduled_time, on_time, updated_at, deleted
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, id) DO UPDATE SET
      date = excluded.date,
      prayer_name = excluded.prayer_name,
      completed = excluded.completed,
      completed_at = excluded.completed_at,
      scheduled_time = excluded.scheduled_time,
      on_time = excluded.on_time,
      updated_at = excluded.updated_at,
      deleted = excluded.deleted
  `).run(
    userId,
    row.id,
    row.date,
    row.prayer_name,
    asBinary(row.completed),
    row.completed_at && isIsoString(row.completed_at) ? row.completed_at : null,
    clampString(row.scheduled_time, 10) || '00:00',
    asBinary(row.on_time),
    row.updated_at,
    asBinary(row.deleted)
  );
  return true;
}

function upsertWishlistItem(row: WishlistItem, userId: string): boolean {
  if (!row || typeof row.id !== 'string' || row.id.length > 80 || !isIsoString(row.updated_at)) return false;
  const price = Number(row.target_price);
  if (!Number.isFinite(price) || price < 0 || price > 1e12) return false;

  const existing = db
    .prepare('SELECT updated_at FROM wishlist_items WHERE user_id = ? AND id = ?')
    .get(userId, row.id) as { updated_at: string } | undefined;
  if (existing && existing.updated_at >= row.updated_at) return false;

  db.prepare(`
    INSERT INTO wishlist_items (
      user_id, id, name, category, target_price, priority, target_date, notes, status, purchased_at, updated_at, deleted
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, id) DO UPDATE SET
      name = excluded.name,
      category = excluded.category,
      target_price = excluded.target_price,
      priority = excluded.priority,
      target_date = excluded.target_date,
      notes = excluded.notes,
      status = excluded.status,
      purchased_at = excluded.purchased_at,
      updated_at = excluded.updated_at,
      deleted = excluded.deleted
  `).run(
    userId,
    row.id,
    clampString(row.name, 140) || 'Untitled Item',
    clampString(row.category, 60) || 'Personal',
    price,
    VALID_PRIORITIES.has(row.priority) ? row.priority : 'medium',
    row.target_date && isDateString(row.target_date) ? row.target_date : null,
    clampString(row.notes, 500),
    VALID_STATUSES.has(row.status) ? row.status : 'planning',
    row.purchased_at && isIsoString(row.purchased_at) ? row.purchased_at : null,
    row.updated_at,
    asBinary(row.deleted)
  );
  return true;
}

function upsertIncomeSource(row: IncomeSource, userId: string): boolean {
  if (!row || typeof row.id !== 'string' || row.id.length > 80 || !isIsoString(row.updated_at)) return false;
  if (!isDateString(row.expected_date)) return false;
  const amount = Number(row.amount);
  if (!Number.isFinite(amount) || amount < 0 || amount > 1e12) return false;

  const existing = db
    .prepare('SELECT updated_at FROM income_sources WHERE user_id = ? AND id = ?')
    .get(userId, row.id) as { updated_at: string } | undefined;
  if (existing && existing.updated_at >= row.updated_at) return false;

  db.prepare(`
    INSERT INTO income_sources (
      user_id, id, title, source_type, amount, expected_date, is_received, notes, updated_at, deleted
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, id) DO UPDATE SET
      title = excluded.title,
      source_type = excluded.source_type,
      amount = excluded.amount,
      expected_date = excluded.expected_date,
      is_received = excluded.is_received,
      notes = excluded.notes,
      updated_at = excluded.updated_at,
      deleted = excluded.deleted
  `).run(
    userId,
    row.id,
    clampString(row.title, 140) || 'Income',
    VALID_INCOME_TYPES.has(row.source_type) ? row.source_type : 'salary',
    amount,
    row.expected_date,
    asBinary(row.is_received),
    clampString(row.notes, 500),
    row.updated_at,
    asBinary(row.deleted)
  );
  return true;
}

function upsertFundingAllocation(row: FundingAllocation, userId: string): boolean {
  if (
    !row ||
    typeof row.id !== 'string' ||
    row.id.length > 80 ||
    typeof row.wishlist_item_id !== 'string' ||
    typeof row.income_source_id !== 'string' ||
    !isDateString(row.installment_date) ||
    !isIsoString(row.updated_at)
  ) {
    return false;
  }
  const amount = Number(row.allocated_amount);
  if (!Number.isFinite(amount) || amount < 0 || amount > 1e12) return false;

  const existing = db
    .prepare('SELECT updated_at FROM funding_allocations WHERE user_id = ? AND id = ?')
    .get(userId, row.id) as { updated_at: string } | undefined;
  if (existing && existing.updated_at >= row.updated_at) return false;

  db.prepare(`
    INSERT INTO funding_allocations (
      user_id, id, wishlist_item_id, income_source_id, allocated_amount, installment_date, is_collected, note, updated_at, deleted
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, id) DO UPDATE SET
      wishlist_item_id = excluded.wishlist_item_id,
      income_source_id = excluded.income_source_id,
      allocated_amount = excluded.allocated_amount,
      installment_date = excluded.installment_date,
      is_collected = excluded.is_collected,
      note = excluded.note,
      updated_at = excluded.updated_at,
      deleted = excluded.deleted
  `).run(
    userId,
    row.id,
    clampString(row.wishlist_item_id, 80),
    clampString(row.income_source_id, 80),
    amount,
    row.installment_date,
    asBinary(row.is_collected),
    clampString(row.note, 300),
    row.updated_at,
    asBinary(row.deleted)
  );
  return true;
}

function upsertRecurringBill(row: RecurringBill, userId: string): boolean {
  if (!row || typeof row.id !== 'string' || row.id.length > 80 || !isIsoString(row.updated_at)) {
    return false;
  }
  const amount = Number(row.amount);
  const dueDay = Math.round(Number(row.due_day));
  if (!Number.isFinite(amount) || amount < 0 || amount > 1e12) return false;
  if (!Number.isFinite(dueDay) || dueDay < 1 || dueDay > 31) return false;

  const existing = db
    .prepare('SELECT updated_at FROM recurring_bills WHERE user_id = ? AND id = ?')
    .get(userId, row.id) as { updated_at: string } | undefined;
  if (existing && existing.updated_at >= row.updated_at) return false;

  db.prepare(`
    INSERT INTO recurring_bills (
      user_id, id, title, category, amount, due_day, remind_days_before,
      is_active, last_paid_month, notes, updated_at, deleted
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, id) DO UPDATE SET
      title = excluded.title,
      category = excluded.category,
      amount = excluded.amount,
      due_day = excluded.due_day,
      remind_days_before = excluded.remind_days_before,
      is_active = excluded.is_active,
      last_paid_month = excluded.last_paid_month,
      notes = excluded.notes,
      updated_at = excluded.updated_at,
      deleted = excluded.deleted
  `).run(
    userId,
    row.id,
    clampString(row.title, 120) || 'Monthly Bill',
    VALID_BILL_CATEGORIES.has(row.category) ? row.category : 'other',
    amount,
    dueDay,
    Math.max(0, Math.min(14, Math.round(Number(row.remind_days_before) || 0))),
    asBinary(row.is_active),
    row.last_paid_month && isMonthString(row.last_paid_month) ? row.last_paid_month : null,
    clampString(row.notes, 400),
    row.updated_at,
    asBinary(row.deleted)
  );
  return true;
}

function upsertRestockItem(row: RestockItem, userId: string): boolean {
  if (!row || typeof row.id !== 'string' || row.id.length > 80 || !isIsoString(row.updated_at)) {
    return false;
  }
  const price = Number(row.estimated_price) || 0;
  if (!Number.isFinite(price) || price < 0 || price > 1e12) return false;

  const existing = db
    .prepare('SELECT updated_at, created_by FROM restock_items WHERE user_id = ? AND id = ?')
    .get(userId, row.id) as { updated_at: string; created_by?: string } | undefined;
  if (existing && existing.updated_at >= row.updated_at) return false;

  const createdBy =
    (existing?.created_by && existing.created_by.trim()) ||
    (typeof row.created_by === 'string' && row.created_by.trim()
      ? clampString(row.created_by.trim(), 64)
      : userId);

  db.prepare(`
    INSERT INTO restock_items (
      user_id, id, name, category, quantity_label, estimated_price,
      is_consumable, stock_status, in_cart, notes, created_by, updated_at, deleted
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, id) DO UPDATE SET
      name = excluded.name,
      category = excluded.category,
      quantity_label = excluded.quantity_label,
      estimated_price = excluded.estimated_price,
      is_consumable = excluded.is_consumable,
      stock_status = excluded.stock_status,
      in_cart = excluded.in_cart,
      notes = excluded.notes,
      created_by = COALESCE(NULLIF(restock_items.created_by, ''), excluded.created_by),
      updated_at = excluded.updated_at,
      deleted = excluded.deleted
  `).run(
    userId,
    row.id,
    clampString(row.name, 120) || 'Household Item',
    clampString(row.category, 60) || 'Pantry & Staples',
    clampString(row.quantity_label, 40),
    price,
    asBinary(row.is_consumable),
    VALID_STOCK_STATUSES.has(row.stock_status) ? row.stock_status : 'low',
    asBinary(row.in_cart),
    clampString(row.notes, 400),
    createdBy,
    row.updated_at,
    asBinary(row.deleted)
  );
  return true;
}

const VALID_SHARE_PERMISSIONS = new Set<SharePermission>(['read', 'edit']);
const VALID_SHARE_RESPONSE_STATUSES = new Set<ShareStatus>(['approved', 'declined']);

function getShareWithNames(shareId: string): RestockShare | undefined {
  return db
    .prepare(
      `SELECT
         s.id,
         s.owner_username,
         o.display_name AS owner_display_name,
         s.target_username,
         t.display_name AS target_display_name,
         s.permission,
         s.status,
         s.created_at,
         s.updated_at
       FROM restock_shares s
       JOIN local_users o ON o.username = s.owner_username AND o.role = 'user' AND o.is_active = 1
       JOIN local_users t ON t.username = s.target_username AND t.role = 'user' AND t.is_active = 1
       WHERE s.id = ?`
    )
    .get(shareId) as unknown as RestockShare | undefined;
}

function getApprovedSharedAccess(
  ownerUsername: string,
  targetUsername: string
): RestockShare | undefined {
  return db
    .prepare(
      `SELECT
         s.id,
         s.owner_username,
         o.display_name AS owner_display_name,
         s.target_username,
         t.display_name AS target_display_name,
         s.permission,
         s.status,
         s.created_at,
         s.updated_at
       FROM restock_shares s
       JOIN local_users o ON o.username = s.owner_username AND o.role = 'user' AND o.is_active = 1
       JOIN local_users t ON t.username = s.target_username AND t.role = 'user' AND t.is_active = 1
       WHERE s.owner_username = ? AND s.target_username = ? AND s.status = 'approved'`
    )
    .get(ownerUsername, targetUsername) as unknown as RestockShare | undefined;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    const status = checkDatabaseStatus(db);
    res.json({
      status: status.integrityOk ? 'ok' : 'degraded',
      engine: 'sqlite',
      schemaVersion: status.currentVersion,
      latestSchemaVersion: LATEST_SCHEMA_VERSION,
      pendingUpdates: status.pendingMigrations.length,
      integrityOk: status.integrityOk,
      serverTime: new Date().toISOString(),
    });
  });

  app.get('/api/auth/status', (_req, res) => {
    const envAdmin = getEnvAdminConfig();
    const claimedRow = db
      .prepare("SELECT COUNT(*) as cnt FROM local_users WHERE role = 'admin'")
      .get() as { cnt: number };
    const totalRow = db
      .prepare('SELECT COUNT(*) as cnt FROM local_users')
      .get() as { cnt: number };
    res.json({
      hasEnvAdmin: Boolean(envAdmin),
      hasClaimedAdmin: Number(claimedRow?.cnt ?? 0) > 0,
      userCount: Number(totalRow?.cnt ?? 0) + (envAdmin ? 1 : 0),
    });
  });

  app.post('/api/auth/bootstrap-admin', (req, res) => {
    const envAdmin = getEnvAdminConfig();
    if (envAdmin) {
      res.status(409).json({ error: 'Admin account is already configured via environment variables' });
      return;
    }
    const claimedRow = db
      .prepare("SELECT COUNT(*) as cnt FROM local_users WHERE role = 'admin'")
      .get() as { cnt: number };
    if (Number(claimedRow?.cnt ?? 0) > 0) {
      res.status(409).json({ error: 'Admin account has already been claimed' });
      return;
    }

    const body = req.body as { username?: unknown; password?: unknown; displayName?: unknown } | undefined;
    const username = normalizeUsername(body?.username);
    const password = typeof body?.password === 'string' ? body.password : '';
    const displayName = clampString(body?.displayName, 60).trim() || username;

    if (!isValidUsername(username)) {
      res.status(400).json({ error: 'Username must be 3-32 characters (letters, numbers, ., _, -)' });
      return;
    }
    if (password.length < 4 || password.length > 128) {
      res.status(400).json({ error: 'Password must be 4-128 characters' });
      return;
    }

    const now = new Date().toISOString();
    const passwordHash = hashServerPassword(password);
    db.prepare(
      `INSERT INTO local_users (username, display_name, password_hash, role, updated_at)
       VALUES (?, ?, ?, 'admin', ?)`
    ).run(username, displayName, passwordHash, now);

    const user = { username, displayName, role: 'admin' as const, isEnvAdmin: false };
    const token = signSessionToken(user);
    res.status(201).json({ token, user });
  });

  app.post('/api/auth/login', (req, res) => {
    const rateKey = req.ip || 'unknown';
    if (!checkLoginRateLimit(rateKey)) {
      res.status(429).json({ error: 'Too many login attempts. Please wait a minute.' });
      return;
    }

    const body = req.body as { username?: unknown; password?: unknown } | undefined;
    const username = normalizeUsername(body?.username);
    const password = typeof body?.password === 'string' ? body.password : '';

    if (!username || !password) {
      res.status(400).json({ error: 'Username and password are required' });
      return;
    }

    const envAdmin = getEnvAdminConfig();
    if (envAdmin && username === envAdmin.username) {
      if (!safeEqualStrings(password, envAdmin.password)) {
        res.status(401).json({ error: 'Invalid username or password' });
        return;
      }
      clearLoginRateLimit(rateKey);
      const user = {
        username: envAdmin.username,
        displayName: 'Administrator',
        role: 'admin' as const,
        isEnvAdmin: true,
      };
      const token = signSessionToken(user);
      res.json({ token, user });
      return;
    }

    const row = db
      .prepare('SELECT username, display_name, password_hash, role, is_active FROM local_users WHERE username = ?')
      .get(username) as
      | { username: string; display_name: string; password_hash: string; role: UserRole; is_active: number }
      | undefined;

    if (!row || !verifyServerPassword(password, row.password_hash)) {
      res.status(401).json({ error: 'Invalid username or password' });
      return;
    }

    if (row.is_active !== 1) {
      res.status(403).json({ error: 'Account is disabled. Contact your administrator.' });
      return;
    }

    clearLoginRateLimit(rateKey);
    const user = {
      username: row.username,
      displayName: row.display_name,
      role: row.role === 'admin' ? ('admin' as const) : ('user' as const),
      isEnvAdmin: false,
    };
    const token = signSessionToken(user);
    res.json({ token, user });
  });

  app.get('/api/auth/users', requireAuth, (req: AuthenticatedRequest, res) => {
    if (req.authUser?.role !== 'admin') {
      res.status(403).json({ error: 'Admin access required' });
      return;
    }
    const users = db
      .prepare(
        "SELECT username, display_name, role, is_active, updated_at FROM local_users WHERE role = 'user' ORDER BY username ASC"
      )
      .all() as unknown as {
      username: string;
      display_name: string;
      role: UserRole;
      is_active: number;
      updated_at: string;
    }[];
    res.json({ users });
  });

  app.post('/api/auth/users', requireAuth, (req: AuthenticatedRequest, res) => {
    if (req.authUser?.role !== 'admin') {
      res.status(403).json({ error: 'Admin access required' });
      return;
    }
    const body = req.body as { username?: unknown; password?: unknown; displayName?: unknown } | undefined;
    const username = normalizeUsername(body?.username);
    const password = typeof body?.password === 'string' ? body.password : '';
    const displayName = clampString(body?.displayName, 60).trim() || username;

    if (!isValidUsername(username)) {
      res.status(400).json({ error: 'Username must be 3-32 characters (letters, numbers, ., _, -)' });
      return;
    }
    if (password.length < 4 || password.length > 128) {
      res.status(400).json({ error: 'Password must be 4-128 characters' });
      return;
    }
    const envAdmin = getEnvAdminConfig();
    if (envAdmin && username === envAdmin.username) {
      res.status(409).json({ error: 'Username is reserved for administrator' });
      return;
    }

    const existing = db.prepare('SELECT username FROM local_users WHERE username = ?').get(username);
    if (existing) {
      res.status(409).json({ error: 'Username already exists' });
      return;
    }

    const now = new Date().toISOString();
    const passwordHash = hashServerPassword(password);
    db.prepare(
      `INSERT INTO local_users (username, display_name, password_hash, role, is_active, updated_at)
       VALUES (?, ?, ?, 'user', 1, ?)`
    ).run(username, displayName, passwordHash, now);

    res.status(201).json({
      user: { username, display_name: displayName, role: 'user', is_active: 1, updated_at: now },
    });
  });

  app.patch('/api/auth/users/:username', requireAuth, (req: AuthenticatedRequest, res) => {
    if (req.authUser?.role !== 'admin') {
      res.status(403).json({ error: 'Admin access required' });
      return;
    }
    const targetUsername = normalizeUsername(req.params.username);
    const existing = db
      .prepare("SELECT username, display_name, is_active FROM local_users WHERE username = ? AND role = 'user'")
      .get(targetUsername) as
      | { username: string; display_name: string; is_active: number }
      | undefined;

    if (!existing) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const body = req.body as {
      displayName?: unknown;
      password?: unknown;
      isActive?: unknown;
    } | undefined;

    const nextDisplayName =
      typeof body?.displayName === 'string' && body.displayName.trim()
        ? clampString(body.displayName, 60).trim()
        : existing.display_name;
    const nextIsActive =
      typeof body?.isActive === 'boolean' || body?.isActive === 0 || body?.isActive === 1
        ? asBinary(body.isActive)
        : existing.is_active;

    const now = new Date().toISOString();
    if (typeof body?.password === 'string' && body.password.length > 0) {
      if (body.password.length < 4 || body.password.length > 128) {
        res.status(400).json({ error: 'Password must be 4-128 characters' });
        return;
      }
      const nextHash = hashServerPassword(body.password);
      db.prepare(
        "UPDATE local_users SET display_name = ?, password_hash = ?, is_active = ?, updated_at = ? WHERE username = ? AND role = 'user'"
      ).run(nextDisplayName, nextHash, nextIsActive, now, targetUsername);
    } else {
      db.prepare(
        "UPDATE local_users SET display_name = ?, is_active = ?, updated_at = ? WHERE username = ? AND role = 'user'"
      ).run(nextDisplayName, nextIsActive, now, targetUsername);
    }

    res.json({
      user: {
        username: targetUsername,
        display_name: nextDisplayName,
        role: 'user',
        is_active: nextIsActive,
        updated_at: now,
      },
    });
  });

  app.post('/api/auth/users/bulk-delete', requireAuth, (req: AuthenticatedRequest, res) => {
    if (req.authUser?.role !== 'admin') {
      res.status(403).json({ error: 'Admin access required' });
      return;
    }
    const body = req.body as { usernames?: unknown } | undefined;
    if (!Array.isArray(body?.usernames) || body.usernames.length === 0) {
      res.status(400).json({ error: 'No usernames provided' });
      return;
    }

    const cleanNames = body.usernames
      .map((u) => normalizeUsername(u))
      .filter((u) => u.length > 0)
      .slice(0, 100);

    db.exec('BEGIN');
    let deleted = 0;
    try {
      for (const uname of cleanNames) {
        const result = db
          .prepare("DELETE FROM local_users WHERE username = ? AND role = 'user'")
          .run(uname);
        if (result.changes > 0) {
          deleted++;
          db.prepare('DELETE FROM user_settings WHERE user_id = ?').run(uname);
          db.prepare('DELETE FROM prayer_logs WHERE user_id = ?').run(uname);
          db.prepare('DELETE FROM wishlist_items WHERE user_id = ?').run(uname);
          db.prepare('DELETE FROM income_sources WHERE user_id = ?').run(uname);
          db.prepare('DELETE FROM funding_allocations WHERE user_id = ?').run(uname);
          db.prepare('DELETE FROM recurring_bills WHERE user_id = ?').run(uname);
          db.prepare('DELETE FROM restock_items WHERE user_id = ?').run(uname);
          db.prepare('DELETE FROM restock_shares WHERE owner_username = ? OR target_username = ?').run(
            uname,
            uname
          );
        }
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    res.json({ deleted });
  });

  app.post('/api/auth/change-password', requireAuth, (req: AuthenticatedRequest, res) => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (req.authUser.isEnvAdmin) {
      res.status(400).json({ error: 'Update environment admin credentials via server Secrets' });
      return;
    }
    const body = req.body as { currentPassword?: unknown; newPassword?: unknown } | undefined;
    const currentPassword = typeof body?.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : '';
    if (newPassword.length < 4 || newPassword.length > 128) {
      res.status(400).json({ error: 'New password must be 4-128 characters' });
      return;
    }
    const row = db
      .prepare('SELECT password_hash FROM local_users WHERE username = ?')
      .get(req.authUser.username) as { password_hash: string } | undefined;
    if (!row || !verifyServerPassword(currentPassword, row.password_hash)) {
      res.status(401).json({ error: 'Current password is incorrect' });
      return;
    }
    const updatedHash = hashServerPassword(newPassword);
    db.prepare('UPDATE local_users SET password_hash = ?, updated_at = ? WHERE username = ?').run(
      updatedHash,
      new Date().toISOString(),
      req.authUser.username
    );
    res.json({ ok: true });
  });

  // Multi-tenant SQLite delta sync endpoint (regular registered users only)
  app.post('/api/sync', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      if (!req.authUser || req.authUser.role !== 'user') {
        res.status(403).json({ error: 'User account required for tenant data sync' });
        return;
      }
      const userId = req.authUser.username;

      const body = req.body as SyncChangesPayload | undefined;
      if (!body || typeof body !== 'object' || !body.changes || typeof body.changes !== 'object') {
        res.status(400).json({ error: 'Invalid sync payload' });
        return;
      }

      const { changes, lastSyncedAt } = body;
      const since = isIsoString(lastSyncedAt) ? lastSyncedAt : '1970-01-01T00:00:00.000Z';

      let accepted = 0;
      db.exec('BEGIN');
      try {
        if (Array.isArray(changes.user_settings)) {
          for (const row of changes.user_settings.slice(0, 10)) {
            if (upsertUserSettings(row, userId)) accepted++;
          }
        }
        if (Array.isArray(changes.prayer_logs)) {
          for (const row of changes.prayer_logs.slice(0, 2000)) {
            if (upsertPrayerLog(row, userId)) accepted++;
          }
        }
        if (Array.isArray(changes.wishlist_items)) {
          for (const row of changes.wishlist_items.slice(0, 1000)) {
            if (upsertWishlistItem(row, userId)) accepted++;
          }
        }
        if (Array.isArray(changes.income_sources)) {
          for (const row of changes.income_sources.slice(0, 1000)) {
            if (upsertIncomeSource(row, userId)) accepted++;
          }
        }
        if (Array.isArray(changes.funding_allocations)) {
          for (const row of changes.funding_allocations.slice(0, 2000)) {
            if (upsertFundingAllocation(row, userId)) accepted++;
          }
        }
        if (Array.isArray(changes.recurring_bills)) {
          for (const row of changes.recurring_bills.slice(0, 500)) {
            if (upsertRecurringBill(row, userId)) accepted++;
          }
        }
        if (Array.isArray(changes.restock_items)) {
          for (const row of changes.restock_items.slice(0, 1000)) {
            if (upsertRestockItem(row, userId)) accepted++;
          }
        }
        db.exec('COMMIT');
      } catch (innerErr) {
        db.exec('ROLLBACK');
        throw innerErr;
      }

      const records = {
        user_settings: db
          .prepare('SELECT id, latitude, longitude, city_name, calculation_method, madhab, before_minutes, after_minutes, nudge_enabled, nudge_minutes, notifications_enabled, currency, dark_mode, updated_at FROM user_settings WHERE user_id = ? AND updated_at > ?')
          .all(userId, since) as unknown as UserSettings[],
        prayer_logs: db
          .prepare('SELECT id, date, prayer_name, completed, completed_at, scheduled_time, on_time, updated_at, deleted FROM prayer_logs WHERE user_id = ? AND updated_at > ?')
          .all(userId, since) as unknown as PrayerLog[],
        wishlist_items: db
          .prepare('SELECT id, name, category, target_price, priority, target_date, notes, status, purchased_at, updated_at, deleted FROM wishlist_items WHERE user_id = ? AND updated_at > ?')
          .all(userId, since) as unknown as WishlistItem[],
        income_sources: db
          .prepare('SELECT id, title, source_type, amount, expected_date, is_received, notes, updated_at, deleted FROM income_sources WHERE user_id = ? AND updated_at > ?')
          .all(userId, since) as unknown as IncomeSource[],
        funding_allocations: db
          .prepare('SELECT id, wishlist_item_id, income_source_id, allocated_amount, installment_date, is_collected, note, updated_at, deleted FROM funding_allocations WHERE user_id = ? AND updated_at > ?')
          .all(userId, since) as unknown as FundingAllocation[],
        recurring_bills: db
          .prepare('SELECT id, title, category, amount, due_day, remind_days_before, is_active, last_paid_month, notes, updated_at, deleted FROM recurring_bills WHERE user_id = ? AND updated_at > ?')
          .all(userId, since) as unknown as RecurringBill[],
        restock_items: db
          .prepare('SELECT id, name, category, quantity_label, estimated_price, is_consumable, stock_status, in_cart, notes, created_by, updated_at, deleted FROM restock_items WHERE user_id = ? AND updated_at > ?')
          .all(userId, since) as unknown as RestockItem[],
      };

      res.json({
        serverTime: new Date().toISOString(),
        accepted,
        records,
      });
    } catch (err) {
      console.error('Sync error:', err);
      res.status(500).json({ error: 'Failed to sync SQLite database' });
    }
  });

  // Restock Sharing & Multi-User Access APIs (regular registered users only)
  app.get('/api/restock/shares', requireAuth, (req: AuthenticatedRequest, res) => {
    if (!req.authUser || req.authUser.role !== 'user') {
      res.status(403).json({ error: 'User account required' });
      return;
    }
    const me = req.authUser.username;
    const baseQuery = `
      SELECT
        s.id,
        s.owner_username,
        o.display_name AS owner_display_name,
        s.target_username,
        t.display_name AS target_display_name,
        s.permission,
        s.status,
        s.created_at,
        s.updated_at
      FROM restock_shares s
      JOIN local_users o ON o.username = s.owner_username AND o.role = 'user' AND o.is_active = 1
      JOIN local_users t ON t.username = s.target_username AND t.role = 'user' AND t.is_active = 1
    `;
    const outgoing = db
      .prepare(`${baseQuery} WHERE s.owner_username = ? ORDER BY s.updated_at DESC`)
      .all(me) as unknown as RestockShare[];
    const incoming = db
      .prepare(`${baseQuery} WHERE s.target_username = ? ORDER BY s.updated_at DESC`)
      .all(me) as unknown as RestockShare[];

    res.json({ outgoing, incoming });
  });

  app.post('/api/restock/shares', requireAuth, (req: AuthenticatedRequest, res) => {
    if (!req.authUser || req.authUser.role !== 'user') {
      res.status(403).json({ error: 'User account required' });
      return;
    }
    const owner = req.authUser.username;
    const body = req.body as { targetUsername?: unknown; permission?: unknown } | undefined;
    const target = normalizeUsername(body?.targetUsername);
    const permission: SharePermission = VALID_SHARE_PERMISSIONS.has(body?.permission as SharePermission)
      ? (body?.permission as SharePermission)
      : 'read';

    if (!isValidUsername(target)) {
      res.status(400).json({ error: 'Please enter a valid target username' });
      return;
    }
    if (target === owner) {
      res.status(400).json({ error: 'You cannot share your restock list with yourself' });
      return;
    }

    const targetRow = db
      .prepare("SELECT username FROM local_users WHERE username = ? AND role = 'user' AND is_active = 1")
      .get(target) as { username: string } | undefined;
    if (!targetRow) {
      res.status(404).json({ error: 'Target user not found or is inactive' });
      return;
    }

    const existing = db
      .prepare('SELECT id, status FROM restock_shares WHERE owner_username = ? AND target_username = ?')
      .get(owner, target) as { id: string; status: ShareStatus } | undefined;
    const now = new Date().toISOString();

    if (existing) {
      const nextStatus: ShareStatus = existing.status === 'declined' ? 'pending' : existing.status;
      db.prepare(
        'UPDATE restock_shares SET permission = ?, status = ?, updated_at = ? WHERE id = ?'
      ).run(permission, nextStatus, now, existing.id);
      const share = getShareWithNames(existing.id);
      res.json({ share });
      return;
    }

    const id = `share_${crypto.randomUUID().slice(0, 12)}`;
    db.prepare(
      `INSERT INTO restock_shares (
        id, owner_username, target_username, permission, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'pending', ?, ?)`
    ).run(id, owner, target, permission, now, now);

    const share = getShareWithNames(id);
    res.status(201).json({ share });
  });

  app.patch('/api/restock/shares/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    if (!req.authUser || req.authUser.role !== 'user') {
      res.status(403).json({ error: 'User account required' });
      return;
    }
    const shareId = clampString(req.params.id, 64);
    const existing = db
      .prepare('SELECT id, owner_username, target_username, permission, status FROM restock_shares WHERE id = ?')
      .get(shareId) as
      | {
          id: string;
          owner_username: string;
          target_username: string;
          permission: SharePermission;
          status: ShareStatus;
        }
      | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Share invite not found' });
      return;
    }

    const me = req.authUser.username;
    const body = req.body as { permission?: unknown; status?: unknown } | undefined;
    const now = new Date().toISOString();

    if (me === existing.owner_username) {
      if (!VALID_SHARE_PERMISSIONS.has(body?.permission as SharePermission)) {
        res.status(400).json({ error: 'Valid permission (read or edit) is required' });
        return;
      }
      db.prepare('UPDATE restock_shares SET permission = ?, updated_at = ? WHERE id = ?').run(
        body?.permission as SharePermission,
        now,
        shareId
      );
      const share = getShareWithNames(shareId);
      res.json({ share });
      return;
    }

    if (me === existing.target_username) {
      if (!VALID_SHARE_RESPONSE_STATUSES.has(body?.status as ShareStatus)) {
        res.status(400).json({ error: 'Valid response (approved or declined) is required' });
        return;
      }
      db.prepare('UPDATE restock_shares SET status = ?, updated_at = ? WHERE id = ?').run(
        body?.status as ShareStatus,
        now,
        shareId
      );
      const share = getShareWithNames(shareId);
      res.json({ share });
      return;
    }

    res.status(403).json({ error: 'You do not have permission to update this share' });
  });

  app.delete('/api/restock/shares/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    if (!req.authUser || req.authUser.role !== 'user') {
      res.status(403).json({ error: 'User account required' });
      return;
    }
    const shareId = clampString(req.params.id, 64);
    const existing = db
      .prepare('SELECT id, owner_username, target_username FROM restock_shares WHERE id = ?')
      .get(shareId) as { id: string; owner_username: string; target_username: string } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Share not found' });
      return;
    }

    const me = req.authUser.username;
    if (me !== existing.owner_username && me !== existing.target_username) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    db.prepare('DELETE FROM restock_shares WHERE id = ?').run(shareId);
    res.json({ ok: true });
  });

  app.get(
    '/api/restock/shared/:ownerUsername/items',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      if (!req.authUser || req.authUser.role !== 'user') {
        res.status(403).json({ error: 'User account required' });
        return;
      }
      const owner = normalizeUsername(req.params.ownerUsername);
      const share = getApprovedSharedAccess(owner, req.authUser.username);
      if (!share) {
        res.status(403).json({ error: 'No approved access to this shared restock list' });
        return;
      }

      const items = db
        .prepare(
          'SELECT id, name, category, quantity_label, estimated_price, is_consumable, stock_status, in_cart, notes, created_by, updated_at, deleted FROM restock_items WHERE user_id = ? AND deleted = 0 ORDER BY name ASC'
        )
        .all(owner) as unknown as RestockItem[];

      res.json({ share, items });
    }
  );

  app.post(
    '/api/restock/shared/:ownerUsername/items',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      if (!req.authUser || req.authUser.role !== 'user') {
        res.status(403).json({ error: 'User account required' });
        return;
      }
      const owner = normalizeUsername(req.params.ownerUsername);
      const me = req.authUser.username;
      const share = getApprovedSharedAccess(owner, me);
      if (!share || share.permission !== 'edit') {
        res.status(403).json({ error: 'Edit permission is required to add items to this shared list' });
        return;
      }

      const body = req.body as Partial<RestockItem> | undefined;
      const name = clampString(body?.name, 120).trim();
      if (!name) {
        res.status(400).json({ error: 'Item name is required' });
        return;
      }
      const price = Number(body?.estimated_price) || 0;
      if (!Number.isFinite(price) || price < 0 || price > 1e12) {
        res.status(400).json({ error: 'Invalid estimated price' });
        return;
      }

      const id = `restock_${crypto.randomUUID().slice(0, 12)}`;
      const now = new Date().toISOString();
      const stockStatus = VALID_STOCK_STATUSES.has(body?.stock_status ?? '')
        ? (body?.stock_status as RestockItem['stock_status'])
        : 'low';
      const inCart = stockStatus === 'stocked' ? 0 : asBinary(body?.in_cart);

      db.prepare(
        `INSERT INTO restock_items (
          user_id, id, name, category, quantity_label, estimated_price,
          is_consumable, stock_status, in_cart, notes, created_by, updated_at, deleted
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
      ).run(
        owner,
        id,
        name,
        clampString(body?.category, 60).trim() || 'Pantry & Staples',
        clampString(body?.quantity_label, 40).trim(),
        price,
        body?.is_consumable === undefined ? 1 : asBinary(body.is_consumable),
        stockStatus,
        inCart,
        clampString(body?.notes, 400).trim(),
        me,
        now
      );

      const item = db
        .prepare(
          'SELECT id, name, category, quantity_label, estimated_price, is_consumable, stock_status, in_cart, notes, created_by, updated_at, deleted FROM restock_items WHERE user_id = ? AND id = ?'
        )
        .get(owner, id) as unknown as RestockItem;

      res.status(201).json({ item });
    }
  );

  app.patch(
    '/api/restock/shared/:ownerUsername/items/:id',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      if (!req.authUser || req.authUser.role !== 'user') {
        res.status(403).json({ error: 'User account required' });
        return;
      }
      const owner = normalizeUsername(req.params.ownerUsername);
      const me = req.authUser.username;
      const share = getApprovedSharedAccess(owner, me);
      if (!share || share.permission !== 'edit') {
        res.status(403).json({ error: 'Edit permission is required to modify shared items' });
        return;
      }

      const itemId = clampString(req.params.id, 80);
      const existing = db
        .prepare(
          'SELECT id, name, category, quantity_label, estimated_price, is_consumable, stock_status, in_cart, notes, created_by FROM restock_items WHERE user_id = ? AND id = ? AND deleted = 0'
        )
        .get(owner, itemId) as unknown as RestockItem | undefined;

      if (!existing) {
        res.status(404).json({ error: 'Shared restock item not found' });
        return;
      }

      const body = req.body as Partial<RestockItem> | undefined;
      const nextName =
        typeof body?.name === 'string' && body.name.trim()
          ? clampString(body.name, 120).trim()
          : existing.name;
      const nextCategory =
        typeof body?.category === 'string' && body.category.trim()
          ? clampString(body.category, 60).trim()
          : existing.category;
      const nextQty =
        typeof body?.quantity_label === 'string'
          ? clampString(body.quantity_label, 40).trim()
          : existing.quantity_label;
      const nextPrice =
        body?.estimated_price !== undefined
          ? Math.max(0, Math.min(1e12, Number(body.estimated_price) || 0))
          : existing.estimated_price;
      const nextConsumable =
        body?.is_consumable !== undefined ? asBinary(body.is_consumable) : existing.is_consumable;
      const nextStock = VALID_STOCK_STATUSES.has(body?.stock_status ?? '')
        ? (body?.stock_status as RestockItem['stock_status'])
        : existing.stock_status;
      const nextInCart =
        nextStock === 'stocked'
          ? 0
          : body?.in_cart !== undefined
          ? asBinary(body.in_cart)
          : existing.in_cart;
      const nextNotes =
        typeof body?.notes === 'string' ? clampString(body.notes, 400).trim() : existing.notes;
      const now = new Date().toISOString();

      db.prepare(
        `UPDATE restock_items
         SET name = ?, category = ?, quantity_label = ?, estimated_price = ?,
             is_consumable = ?, stock_status = ?, in_cart = ?, notes = ?, updated_at = ?
         WHERE user_id = ? AND id = ? AND deleted = 0`
      ).run(
        nextName,
        nextCategory,
        nextQty,
        nextPrice,
        nextConsumable,
        nextStock,
        nextInCart,
        nextNotes,
        now,
        owner,
        itemId
      );

      const item = db
        .prepare(
          'SELECT id, name, category, quantity_label, estimated_price, is_consumable, stock_status, in_cart, notes, created_by, updated_at, deleted FROM restock_items WHERE user_id = ? AND id = ?'
        )
        .get(owner, itemId) as unknown as RestockItem;

      res.json({ item });
    }
  );

  app.post(
    '/api/restock/shared/:ownerUsername/items/bulk',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      if (!req.authUser || req.authUser.role !== 'user') {
        res.status(403).json({ error: 'User account required' });
        return;
      }
      const owner = normalizeUsername(req.params.ownerUsername);
      const me = req.authUser.username;
      const share = getApprovedSharedAccess(owner, me);
      if (!share || share.permission !== 'edit') {
        res.status(403).json({ error: 'Edit permission is required to modify shared items' });
        return;
      }

      const body = req.body as {
        updates?: { id?: unknown; stock_status?: unknown; in_cart?: unknown }[];
      };
      if (!Array.isArray(body?.updates) || body.updates.length === 0) {
        res.status(400).json({ error: 'No item updates provided' });
        return;
      }

      const now = new Date().toISOString();
      db.exec('BEGIN');
      try {
        for (const u of body.updates.slice(0, 500)) {
          const itemId = clampString(u?.id, 80);
          if (!itemId) continue;
          const existing = db
            .prepare(
              'SELECT id, stock_status, in_cart FROM restock_items WHERE user_id = ? AND id = ? AND deleted = 0'
            )
            .get(owner, itemId) as
            | { id: string; stock_status: RestockItem['stock_status']; in_cart: number }
            | undefined;
          if (!existing) continue;
          const nextStock = VALID_STOCK_STATUSES.has(String(u.stock_status ?? ''))
            ? (u.stock_status as RestockItem['stock_status'])
            : existing.stock_status;
          const nextInCart =
            nextStock === 'stocked'
              ? 0
              : u.in_cart !== undefined
              ? asBinary(u.in_cart)
              : existing.in_cart;

          db.prepare(
            'UPDATE restock_items SET stock_status = ?, in_cart = ?, updated_at = ? WHERE user_id = ? AND id = ? AND deleted = 0'
          ).run(nextStock, nextInCart, now, owner, itemId);
        }
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }

      const items = db
        .prepare(
          'SELECT id, name, category, quantity_label, estimated_price, is_consumable, stock_status, in_cart, notes, created_by, updated_at, deleted FROM restock_items WHERE user_id = ? AND deleted = 0 ORDER BY name ASC'
        )
        .all(owner) as unknown as RestockItem[];

      res.json({ items });
    }
  );

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `DailyGrid server listening on http://0.0.0.0:${PORT} (SQLite schema v${migrationResult.currentVersion}/${LATEST_SCHEMA_VERSION})`
    );
  });

  const gracefulShutdown = (signal: string) => {
    console.log(`Received ${signal}, checkpointing SQLite WAL and shutting down…`);
    server.close(() => {
      try {
        db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
        db.close();
      } catch {
        // Ignore close errors during exit
      }
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
}

startServer();
