import { CONFIG } from './env.mjs';
import { createDatabase } from './db/client.mjs';
import { createSqliteAdapter } from './db/adapters/sqlite-adapter.mjs';
import {
  buildMssqlConfig,
  createMssqlAdapter,
  ensureSqlServerSchema
} from './db/adapters/mssql-adapter.mjs';
import {
  hashPassword,
  verifyPassword,
  signSessionToken,
  verifySessionToken
} from './auth-crypto.mjs';

let activeDb = null;
let activeAdapter = null;

function ensureInitialized() {
  if (!activeDb) {
    throw new Error('[DB] Database has not been initialized. Call initDatabase() first.');
  }
  return activeDb;
}

/**
 * Initializes the configured database adapter (Microsoft SQL Server or SQLite)
 * behind the shared Database seam.
 */
export async function initDatabase({
  client = CONFIG.DB_CLIENT,
  allowSqliteFallback = process.env.MSSQL_ALLOW_SQLITE_FALLBACK === '1',
  sqlitePath = null
} = {}) {
  await closeDatabase();

  if (client === 'mssql') {
    const mssqlAdapter = createMssqlAdapter();
    const mssqlDb = createDatabase(mssqlAdapter);
    try {
      await mssqlDb.connect();
      activeAdapter = mssqlAdapter;
      activeDb = mssqlDb;
      const target = CONFIG.MSSQL.instanceName
        ? `${CONFIG.MSSQL.server}\\${CONFIG.MSSQL.instanceName}`
        : `${CONFIG.MSSQL.server}:${CONFIG.MSSQL.port}`;
      console.log(`[DB] Connected to Microsoft SQL Server (${target} / ${CONFIG.MSSQL.database})`);
      return activeDb.client;
    } catch (err) {
      await mssqlDb.close();
      if (allowSqliteFallback) {
        console.warn(`[DB] SQL Server unavailable (${err.message}). Falling back to SQLite (${CONFIG.SQLITE_PATH}).`);
      } else {
        throw new Error(`[DB] Cannot connect to Microsoft SQL Server (${err.message}). Check SQL Server service and .env settings.`);
      }
    }
  }

  const sqliteAdapter = createSqliteAdapter(sqlitePath ? { filePath: sqlitePath } : undefined);
  const sqliteDb = createDatabase(sqliteAdapter);
  await sqliteDb.connect();
  activeAdapter = sqliteAdapter;
  activeDb = sqliteDb;
  console.log(`[DB] Connected to SQLite ERP database (${CONFIG.SQLITE_PATH})`);
  return activeDb.client;
}

export function getActiveDbClient() {
  return activeDb ? activeDb.client : 'sqlite';
}

export function getMssqlPool() {
  return activeAdapter && typeof activeAdapter.getPool === 'function' ? activeAdapter.getPool() : null;
}

export async function closeDatabase() {
  if (activeDb) {
    await activeDb.close();
    activeDb = null;
    activeAdapter = null;
  }
}

export async function dbAll(sql, params = []) {
  return ensureInitialized().all(sql, params);
}

export async function dbGet(sql, params = []) {
  return ensureInitialized().get(sql, params);
}

export async function dbRun(sql, params = []) {
  return ensureInitialized().run(sql, params);
}

export async function dbTransaction(fn) {
  return ensureInitialized().transaction(fn);
}

export async function dbHealth() {
  return ensureInitialized().health();
}

// Re-exports preserving backward compatibility for consumers & tests.
export {
  createDatabase,
  createSqliteAdapter,
  createMssqlAdapter,
  buildMssqlConfig,
  ensureSqlServerSchema,
  hashPassword,
  verifyPassword,
  signSessionToken,
  verifySessionToken
};
