import fs from 'fs';
import { DatabaseSync } from 'node:sqlite';
import { CONFIG } from '../../env.mjs';
import { normalizeSqliteError } from '../errors.mjs';

const INDEX_MARKER = '-- CHỈ MỤC TỐI ƯU TRUY VẤN';

function createSqliteTxHandle(db) {
  return {
    client: 'sqlite',
    async all(sql, params = []) {
      try {
        return db.prepare(sql).all(...params);
      } catch (e) {
        throw normalizeSqliteError(e);
      }
    },
    async get(sql, params = []) {
      try {
        return db.prepare(sql).get(...params) || null;
      } catch (e) {
        throw normalizeSqliteError(e);
      }
    },
    async run(sql, params = []) {
      try {
        const res = db.prepare(sql).run(...params);
        return {
          changes: Number(res.changes || 0),
          lastInsertRowid: Number(res.lastInsertRowid || 0)
        };
      } catch (e) {
        throw normalizeSqliteError(e);
      }
    }
  };
}

function ensureSqliteSchema(db, schemaPath) {
  const hasRoles = db
    .prepare(`SELECT COUNT(*) AS cnt FROM sqlite_master WHERE type = 'table' AND name = 'roles'`)
    .get();

  const ddl = schemaPath && fs.existsSync(schemaPath) ? fs.readFileSync(schemaPath, 'utf8') : '';

  if (!hasRoles || Number(hasRoles.cnt || 0) === 0) {
    if (!ddl) {
      throw new Error(`[DB] Missing SQLite schema file at ${schemaPath}`);
    }
    db.exec(ddl);
    return;
  }

  // Upgrade pre-existing SQLite database files idempotently without disturbing populated data.
  const ptTbl = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'payment_transactions'`)
    .get();
  if (ptTbl && ptTbl.sql) {
    const ptCols = db.prepare(`PRAGMA table_info(payment_transactions)`).all().map((c) => c.name);
    if (!ptTbl.sql.includes("'OPERATING_EXPENSE'")) {
      const catExpr = ptCols.includes('category') ? 'category' : "''";
      const cpExpr = ptCols.includes('counterparty_name') ? 'counterparty_name' : "''";
      const refExpr = ptCols.includes('external_ref') ? 'external_ref' : 'NULL';
      db.exec('PRAGMA foreign_keys = OFF;');
      db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE payment_transactions_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          payment_code TEXT NOT NULL UNIQUE CHECK (length(trim(payment_code)) >= 4),
          tx_direction TEXT NOT NULL CHECK (tx_direction IN ('RECEIPT_FROM_CUSTOMER', 'OTHER_RECEIPT', 'PAYMENT_TO_SUPPLIER', 'OPERATING_EXPENSE')),
          customer_id INTEGER,
          supplier_id INTEGER,
          invoice_id INTEGER,
          receipt_id INTEGER,
          amount REAL NOT NULL CHECK (amount > 0),
          payment_method TEXT NOT NULL DEFAULT 'BANK_TRANSFER',
          category TEXT NOT NULL DEFAULT '',
          counterparty_name TEXT NOT NULL DEFAULT '',
          external_ref TEXT NULL,
          note TEXT NOT NULL DEFAULT '',
          created_by INTEGER,
          created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
          FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE NO ACTION,
          FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE NO ACTION,
          FOREIGN KEY (invoice_id) REFERENCES sales_invoices(id) ON DELETE NO ACTION,
          FOREIGN KEY (receipt_id) REFERENCES purchase_receipts(id) ON DELETE NO ACTION,
          FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE NO ACTION
        );
        INSERT INTO payment_transactions_new (
          id, payment_code, tx_direction, customer_id, supplier_id, invoice_id, receipt_id,
          amount, payment_method, category, counterparty_name, external_ref, note, created_by, created_at
        )
        SELECT
          id, payment_code, tx_direction, customer_id, supplier_id, invoice_id, receipt_id,
          amount, payment_method, ${catExpr}, ${cpExpr}, ${refExpr}, note, created_by, created_at
        FROM payment_transactions;
        DROP TABLE payment_transactions;
        ALTER TABLE payment_transactions_new RENAME TO payment_transactions;
        COMMIT;
      `);
      db.exec('PRAGMA foreign_keys = ON;');
    } else {
      if (!ptCols.includes('category')) {
        db.exec(`ALTER TABLE payment_transactions ADD COLUMN category TEXT NOT NULL DEFAULT ''`);
      }
      if (!ptCols.includes('counterparty_name')) {
        db.exec(`ALTER TABLE payment_transactions ADD COLUMN counterparty_name TEXT NOT NULL DEFAULT ''`);
      }
      if (!ptCols.includes('external_ref')) {
        db.exec(`ALTER TABLE payment_transactions ADD COLUMN external_ref TEXT NULL`);
      }
    }

    db.exec(`
      UPDATE payment_transactions
      SET
        category = CASE
          WHEN category = '' AND tx_direction = 'RECEIPT_FROM_CUSTOMER' THEN 'Thu công nợ / Bán hàng'
          WHEN category = '' AND tx_direction = 'PAYMENT_TO_SUPPLIER' THEN 'Thanh toán công nợ NCC'
          WHEN category = '' AND tx_direction = 'OTHER_RECEIPT' THEN 'Thu nhập khác'
          WHEN category = '' AND tx_direction = 'OPERATING_EXPENSE' THEN 'Chi phí vận hành'
          ELSE category
        END,
        counterparty_name = CASE
          WHEN counterparty_name = '' AND customer_id IS NOT NULL THEN COALESCE((SELECT c.name FROM customers c WHERE c.id = payment_transactions.customer_id), '')
          WHEN counterparty_name = '' AND supplier_id IS NOT NULL THEN COALESCE((SELECT s.name FROM suppliers s WHERE s.id = payment_transactions.supplier_id), '')
          ELSE counterparty_name
        END
      WHERE category = '' OR counterparty_name = '';
    `);
  }

  const custCols = db.prepare(`PRAGMA table_info(customers)`).all().map((c) => c.name);
  if (custCols.length && !custCols.includes('password_hash')) {
    db.exec(`ALTER TABLE customers ADD COLUMN password_hash TEXT NOT NULL DEFAULT ''`);
  }

  // Ensure all 11 query optimization & idempotency indexes exist on pre-existing SQLite databases.
  const idxMarker = ddl.indexOf(INDEX_MARKER);
  if (idxMarker >= 0) {
    const indexesSql = ddl.slice(idxMarker).trim();
    if (indexesSql) db.exec(indexesSql);
  }
}

/**
 * Creates a SQLite adapter supporting both file-backed storage and `:memory:` seam testing.
 */
export function createSqliteAdapter({
  filePath = CONFIG.SQLITE_PATH,
  schemaPath = CONFIG.SQLITE_SCHEMA_PATH
} = {}) {
  let db = null;

  return {
    client: 'sqlite',

    async connect() {
      if (db) return;
      db = new DatabaseSync(filePath);
      db.exec('PRAGMA foreign_keys = ON;');
      if (filePath !== ':memory:') {
        db.exec('PRAGMA journal_mode = WAL;');
      }
      db.exec('PRAGMA busy_timeout = 5000;');
      ensureSqliteSchema(db, schemaPath);
    },

    async all(sql, params = []) {
      return createSqliteTxHandle(db).all(sql, params);
    },

    async get(sql, params = []) {
      return createSqliteTxHandle(db).get(sql, params);
    },

    async run(sql, params = []) {
      return createSqliteTxHandle(db).run(sql, params);
    },

    async transaction(fn) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const handle = createSqliteTxHandle(db);
        const result = await fn(handle);
        db.exec('COMMIT');
        return result;
      } catch (err) {
        try { db.exec('ROLLBACK'); } catch {}
        throw normalizeSqliteError(err);
      }
    },

    async health() {
      const fk = db.prepare('PRAGMA foreign_keys').get();
      const tbl = db
        .prepare(`SELECT COUNT(*) AS cnt FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
        .get();
      const idx = db
        .prepare(`SELECT COUNT(*) AS cnt FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'`)
        .get();
      return {
        ok: true,
        client: 'sqlite',
        filePath,
        foreignKeys: Number(fk?.foreign_keys || 0) === 1,
        tableCount: Number(tbl?.cnt || 0),
        indexCount: Number(idx?.cnt || 0)
      };
    },

    async close() {
      if (db) {
        try { db.close(); } catch {}
        db = null;
      }
    }
  };
}
