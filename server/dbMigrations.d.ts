import type { DatabaseSync } from 'node:sqlite';

export interface DbPaths {
  dataDir: string;
  backupDir: string;
  dbPath: string;
}

export interface MigrationSummary {
  version: number;
  name: string;
}

export interface DatabaseStatusReport {
  integrityOk: boolean;
  integrityMessage: string;
  currentVersion: number;
  latestVersion: number;
  pendingMigrations: MigrationSummary[];
  counts: Record<string, number>;
}

export interface ApplyMigrationsResult extends DatabaseStatusReport {
  appliedNow: MigrationSummary[];
}

export const LATEST_SCHEMA_VERSION: number;
export function resolveDbPaths(): DbPaths;
export function tableExists(db: DatabaseSync, tableName: string): boolean;
export function tableHasColumn(db: DatabaseSync, tableName: string, columnName: string): boolean;
export function checkDatabaseStatus(db: DatabaseSync): DatabaseStatusReport;
export function applyDatabaseMigrations(db: DatabaseSync): ApplyMigrationsResult;
