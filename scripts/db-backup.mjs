import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { resolveDbPaths } from '../server/dbMigrations.mjs';

const args = process.argv.slice(2);
let requestedOut = '';
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--out' && args[i + 1]) {
    requestedOut = args[i + 1];
    i++;
  } else if (!args[i].startsWith('--') && !requestedOut) {
    requestedOut = args[i];
  }
}

const { backupDir, dbPath } = resolveDbPaths();

if (!fs.existsSync(dbPath)) {
  console.error(`[db:backup] Source database not found at ${dbPath}`);
  process.exit(1);
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const defaultFileName = `dailygrid-backup-${stamp}.sqlite`;

const targetPath = requestedOut
  ? path.resolve(backupDir, requestedOut)
  : path.join(backupDir, defaultFileName);

if (!targetPath.startsWith(backupDir + path.sep)) {
  console.error(`[db:backup] Output path must stay inside backup directory: ${backupDir}`);
  process.exit(1);
}

if (fs.existsSync(targetPath)) {
  fs.unlinkSync(targetPath);
}

const sourceDb = new DatabaseSync(dbPath);
try {
  sourceDb.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  sourceDb.prepare('VACUUM INTO ?').run(targetPath);
} finally {
  sourceDb.close();
}

// Verify backup integrity immediately after creation
const backupDb = new DatabaseSync(targetPath, { readOnly: true });
try {
  const row = backupDb.prepare('PRAGMA integrity_check').get();
  const status = String(row?.integrity_check ?? '');
  if (status.toLowerCase() !== 'ok') {
    throw new Error(`Backup integrity check failed: ${status}`);
  }
} finally {
  backupDb.close();
}

const stats = fs.statSync(targetPath);
console.log(`[db:backup] Verified SQLite backup created: ${targetPath} (${stats.size} bytes)`);
