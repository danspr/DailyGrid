import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { applyDatabaseMigrations, resolveDbPaths } from '../server/dbMigrations.mjs';

const args = process.argv.slice(2);
const requestedFile = args.find((a) => !a.startsWith('--')) || '';
const listMode = args.includes('--list');

const { backupDir, dbPath } = resolveDbPaths();

if (listMode || !requestedFile) {
  const files = fs
    .readdirSync(backupDir)
    .filter((f) => f.endsWith('.sqlite') || f.endsWith('.db') || f.endsWith('.bak'))
    .sort()
    .reverse();

  if (files.length === 0) {
    console.log(`[db:restore] No backup files found in ${backupDir}`);
  } else {
    console.log(`[db:restore] Available backups in ${backupDir}:`);
    for (const f of files) {
      const size = fs.statSync(path.join(backupDir, f)).size;
      console.log(`  - ${f} (${size} bytes)`);
    }
  }
  if (!requestedFile) {
    console.error('[db:restore] Usage: npm run db:restore -- <backup-filename.sqlite>');
    process.exit(listMode ? 0 : 1);
  }
}

const sourcePath = path.resolve(backupDir, requestedFile);
if (!sourcePath.startsWith(backupDir + path.sep)) {
  console.error(`[db:restore] Backup file must reside inside ${backupDir}`);
  process.exit(1);
}

if (!fs.existsSync(sourcePath)) {
  console.error(`[db:restore] Backup file not found: ${sourcePath}`);
  process.exit(1);
}

// 1. Validate backup file integrity before touching the live database
const checkDb = new DatabaseSync(sourcePath, { readOnly: true });
try {
  const row = checkDb.prepare('PRAGMA integrity_check').get();
  const status = String(row?.integrity_check ?? '');
  if (status.toLowerCase() !== 'ok') {
    throw new Error(`Backup integrity check failed: ${status}`);
  }
} finally {
  checkDb.close();
}

// 2. Save a pre-restore safety snapshot of the current database if present
if (fs.existsSync(dbPath)) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const safetyPath = path.join(backupDir, `pre-restore-${stamp}.sqlite`);
  const currentDb = new DatabaseSync(dbPath);
  try {
    currentDb.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    currentDb.prepare('VACUUM INTO ?').run(safetyPath);
    console.log(`[db:restore] Saved pre-restore safety backup: ${safetyPath}`);
  } finally {
    currentDb.close();
  }
}

// 3. Remove stale WAL/SHM sidecar files and replace the live database atomically
for (const suffix of ['-wal', '-shm', '-journal']) {
  const sidecar = `${dbPath}${suffix}`;
  if (fs.existsSync(sidecar)) {
    fs.unlinkSync(sidecar);
  }
}

const tempTarget = `${dbPath}.restoring`;
fs.copyFileSync(sourcePath, tempTarget);
fs.renameSync(tempTarget, dbPath);

// 4. Upgrade restored database to the latest application schema if needed
const restoredDb = new DatabaseSync(dbPath);
try {
  const migrationResult = applyDatabaseMigrations(restoredDb);
  restoredDb.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  if (!migrationResult.integrityOk) {
    throw new Error(`Restored database failed integrity check: ${migrationResult.integrityMessage}`);
  }
  console.log(`[db:restore] Restored ${sourcePath} -> ${dbPath}`);
  if (migrationResult.appliedNow.length > 0) {
    console.log(
      `[db:restore] Upgraded restored database with ${migrationResult.appliedNow.length} update(s): ${migrationResult.appliedNow
        .map((m) => `v${m.version}:${m.name}`)
        .join(', ')}`
    );
  }
  console.log(
    `[db:restore] Integrity: ${migrationResult.integrityMessage} | Schema: v${migrationResult.currentVersion}/${migrationResult.latestVersion}`
  );
  console.log(`[db:restore] Restored row counts: ${JSON.stringify(migrationResult.counts)}`);
} finally {
  restoredDb.close();
}
