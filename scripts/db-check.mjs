import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import {
  applyDatabaseMigrations,
  checkDatabaseStatus,
  LATEST_SCHEMA_VERSION,
  resolveDbPaths,
} from '../server/dbMigrations.mjs';

const args = new Set(process.argv.slice(2));
const applyUpdates = args.has('--apply');
const jsonOutput = args.has('--json');

const { dbPath } = resolveDbPaths();
const existed = fs.existsSync(dbPath);

if (!existed && !applyUpdates) {
  const report = {
    exists: false,
    dbPath,
    currentVersion: 0,
    latestVersion: LATEST_SCHEMA_VERSION,
    pendingCount: LATEST_SCHEMA_VERSION,
    message: 'Database file does not exist yet; it will be initialized on first start or --apply.',
  };
  if (jsonOutput) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`[db:check] Fresh install — no database yet at ${dbPath}`);
    console.log(`[db:check] Target schema version: v${LATEST_SCHEMA_VERSION}`);
  }
  process.exit(0);
}

const db = new DatabaseSync(dbPath);
try {
  if (applyUpdates) {
    const result = applyDatabaseMigrations(db);
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');

    if (jsonOutput) {
      console.log(JSON.stringify({ exists: existed, dbPath, ...result }, null, 2));
    } else {
      if (result.appliedNow.length > 0) {
        console.log(
          `[db:migrate] Applied ${result.appliedNow.length} database update(s): ${result.appliedNow
            .map((m) => `v${m.version} (${m.name})`)
            .join(', ')}`
        );
      } else {
        console.log(`[db:migrate] Database already up to date at schema v${result.currentVersion}`);
      }
      console.log(`[db:migrate] Integrity check: ${result.integrityMessage}`);
    }

    if (!result.integrityOk) {
      process.exitCode = 1;
    }
  } else {
    const status = checkDatabaseStatus(db);
    if (jsonOutput) {
      console.log(JSON.stringify({ exists: existed, dbPath, ...status }, null, 2));
    } else {
      console.log(`[db:check] Database: ${dbPath}`);
      console.log(`[db:check] Integrity: ${status.integrityMessage}`);
      console.log(
        `[db:check] Schema version: v${status.currentVersion} / latest v${status.latestVersion}`
      );
      if (status.pendingMigrations.length > 0) {
        console.log(
          `[db:check] Pending updates (${status.pendingMigrations.length}): ${status.pendingMigrations
            .map((m) => `v${m.version}:${m.name}`)
            .join(', ')}`
        );
        console.log('[db:check] Run "npm run db:migrate" to apply pending updates.');
      } else {
        console.log('[db:check] No pending schema updates.');
      }
      console.log(`[db:check] Table counts: ${JSON.stringify(status.counts)}`);
    }

    if (!status.integrityOk || (args.has('--strict') && status.pendingMigrations.length > 0)) {
      process.exitCode = 1;
    }
  }
} finally {
  db.close();
}
