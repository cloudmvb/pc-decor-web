import fs from 'fs';
import { CONFIG } from '../../env.mjs';
import {
  convertPlaceholdersToMssql,
  normalizeMssqlError,
  normalizeMssqlRow
} from '../errors.mjs';

const INDEX_MARKER = '-- CHỈ MỤC TỐI ƯU TRUY VẤN';

function createMssqlTxHandle(reqFactory) {
  return {
    client: 'mssql',
    async all(sql, params = []) {
      try {
        const { mappedSql } = convertPlaceholdersToMssql(sql, params);
        const req = reqFactory();
        params.forEach((v, i) => req.input(`p${i}`, v === undefined ? null : v));
        const res = await req.query(mappedSql);
        return (res.recordset || []).map(normalizeMssqlRow);
      } catch (e) {
        throw normalizeMssqlError(e);
      }
    },
    async get(sql, params = []) {
      const rows = await this.all(sql, params);
      return rows[0] || null;
    },
    async run(sql, params = []) {
      try {
        const isInsert = /^\s*INSERT\s+INTO\s+/i.test(sql);
        const execSql = isInsert ? `${sql}; SELECT SCOPE_IDENTITY() AS id;` : sql;
        const { mappedSql } = convertPlaceholdersToMssql(execSql, params);
        const req = reqFactory();
        params.forEach((v, i) => req.input(`p${i}`, v === undefined ? null : v));
        const res = await req.query(mappedSql);
        const rawId = isInsert ? res.recordset?.[0]?.id : 0;
        const lastId = rawId !== null && rawId !== undefined ? Number(rawId) : 0;
        const changes = Array.isArray(res.rowsAffected) ? Number(res.rowsAffected[0] || 0) : 0;
        return { changes, lastInsertRowid: lastId };
      } catch (e) {
        throw normalizeMssqlError(e);
      }
    }
  };
}

/**
 * Builds an mssql ConnectionPool configuration from environment settings.
 */
export function buildMssqlConfig(databaseOverride = null, mssqlSettings = CONFIG.MSSQL) {
  const cfg = {
    server: mssqlSettings.server,
    user: mssqlSettings.user,
    password: mssqlSettings.password,
    database: databaseOverride || mssqlSettings.database,
    connectionTimeout: 15000,
    requestTimeout: 30000,
    pool: { max: 10, min: 0, idleTimeoutMillis: 30000 },
    options: {
      encrypt: mssqlSettings.encrypt,
      trustServerCertificate: mssqlSettings.trustServerCertificate
    }
  };
  if (mssqlSettings.instanceName) {
    cfg.options.instanceName = mssqlSettings.instanceName;
  } else {
    cfg.port = mssqlSettings.port;
  }
  return cfg;
}

/**
 * Applies T-SQL schema tables, missing columns, accounting CHECK invariants, and indexes idempotently.
 */
export async function ensureSqlServerSchema(pool, schemaPath = CONFIG.SQLSERVER_SCHEMA_PATH) {
  if (!schemaPath || !fs.existsSync(schemaPath)) return;
  const ddl = fs.readFileSync(schemaPath, 'utf8');
  const idx = ddl.indexOf(INDEX_MARKER);
  let indexesBatch = '';

  if (idx > 0) {
    const tablesBatch = ddl.slice(0, idx).trim();
    indexesBatch = ddl.slice(idx).trim();
    if (tablesBatch) await pool.request().batch(tablesBatch);
  } else {
    await pool.request().batch(ddl);
  }

  // Batch 1: Add cashbook/customer columns and expand tx_direction CHECK constraint on existing DBs.
  await pool.request().batch(`
    IF COL_LENGTH(N'dbo.payment_transactions', N'category') IS NULL
      ALTER TABLE dbo.payment_transactions ADD category NVARCHAR(100) NOT NULL CONSTRAINT DF_pt_category DEFAULT N'';
    IF COL_LENGTH(N'dbo.payment_transactions', N'counterparty_name') IS NULL
      ALTER TABLE dbo.payment_transactions ADD counterparty_name NVARCHAR(250) NOT NULL CONSTRAINT DF_pt_counterparty DEFAULT N'';
    IF COL_LENGTH(N'dbo.payment_transactions', N'external_ref') IS NULL
      ALTER TABLE dbo.payment_transactions ADD external_ref NVARCHAR(120) NULL;
    IF COL_LENGTH(N'dbo.customers', N'password_hash') IS NULL
      ALTER TABLE dbo.customers ADD password_hash NVARCHAR(255) NOT NULL CONSTRAINT DF_cust_password_hash DEFAULT N'';

    DECLARE @oldChk NVARCHAR(256);
    SELECT TOP 1 @oldChk = cc.name
    FROM sys.check_constraints cc
    WHERE cc.parent_object_id = OBJECT_ID(N'dbo.payment_transactions')
      AND cc.definition LIKE N'%tx_direction%'
      AND cc.definition NOT LIKE N'%OPERATING_EXPENSE%';
    IF @oldChk IS NOT NULL
    BEGIN
      EXEC(N'ALTER TABLE dbo.payment_transactions DROP CONSTRAINT [' + @oldChk + N']');
    END;

    IF NOT EXISTS (
      SELECT 1 FROM sys.check_constraints
      WHERE parent_object_id = OBJECT_ID(N'dbo.payment_transactions')
        AND name = N'CK_pt_tx_direction'
    )
    BEGIN
      ALTER TABLE dbo.payment_transactions
      ADD CONSTRAINT CK_pt_tx_direction
      CHECK (tx_direction IN ('RECEIPT_FROM_CUSTOMER', 'OTHER_RECEIPT', 'PAYMENT_TO_SUPPLIER', 'OPERATING_EXPENSE'));
    END;
  `);

  // Batch 1b: Enforce database-level accounting balance, non-zero ledger, and payment code CHECKs on existing tables.
  await pool.request().batch(`
    IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE parent_object_id = OBJECT_ID(N'dbo.purchase_receipts') AND name = N'CHK_pr_paid_le_total')
      ALTER TABLE dbo.purchase_receipts ADD CONSTRAINT CHK_pr_paid_le_total CHECK (paid_amount <= total_amount);

    IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE parent_object_id = OBJECT_ID(N'dbo.purchase_receipts') AND name = N'CHK_pr_debt_balance')
      ALTER TABLE dbo.purchase_receipts ADD CONSTRAINT CHK_pr_debt_balance CHECK (debt_amount = total_amount - paid_amount);

    IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE parent_object_id = OBJECT_ID(N'dbo.sales_invoices') AND name = N'CHK_si_paid_le_total')
      ALTER TABLE dbo.sales_invoices ADD CONSTRAINT CHK_si_paid_le_total CHECK (paid_amount <= total_amount);

    IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE parent_object_id = OBJECT_ID(N'dbo.sales_invoices') AND name = N'CHK_si_debt_balance')
      ALTER TABLE dbo.sales_invoices ADD CONSTRAINT CHK_si_debt_balance CHECK (debt_amount = total_amount - paid_amount);

    IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE parent_object_id = OBJECT_ID(N'dbo.inventory_ledger') AND name = N'CHK_ledger_nonzero')
      ALTER TABLE dbo.inventory_ledger ADD CONSTRAINT CHK_ledger_nonzero CHECK (qty_change <> 0);

    IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE parent_object_id = OBJECT_ID(N'dbo.payment_transactions') AND name = N'CHK_pt_code_len')
      ALTER TABLE dbo.payment_transactions ADD CONSTRAINT CHK_pt_code_len CHECK (LEN(LTRIM(RTRIM(payment_code))) >= 4);
  `);

  if (indexesBatch) {
    await pool.request().batch(indexesBatch);
  }

  // Batch 2: Backfill historical cashbook metadata in a separate compile scope after ALTER ADD.
  await pool.request().batch(`
    UPDATE pt
    SET
      category = CASE
        WHEN pt.category = N'' AND pt.tx_direction = 'RECEIPT_FROM_CUSTOMER' THEN N'Thu công nợ / Bán hàng'
        WHEN pt.category = N'' AND pt.tx_direction = 'PAYMENT_TO_SUPPLIER' THEN N'Thanh toán công nợ NCC'
        WHEN pt.category = N'' AND pt.tx_direction = 'OTHER_RECEIPT' THEN N'Thu nhập khác'
        WHEN pt.category = N'' AND pt.tx_direction = 'OPERATING_EXPENSE' THEN N'Chi phí vận hành'
        ELSE pt.category
      END,
      counterparty_name = CASE
        WHEN pt.counterparty_name = N'' AND c.name IS NOT NULL THEN c.name
        WHEN pt.counterparty_name = N'' AND s.name IS NOT NULL THEN s.name
        ELSE pt.counterparty_name
      END
    FROM dbo.payment_transactions pt
    LEFT JOIN dbo.customers c ON c.id = pt.customer_id
    LEFT JOIN dbo.suppliers s ON s.id = pt.supplier_id
    WHERE pt.category = N'' OR pt.counterparty_name = N'';
  `);

  // Batch 3: Filtered unique index for external payment webhook idempotency.
  await pool.request().batch(`
    IF NOT EXISTS (
      SELECT 1 FROM sys.indexes
      WHERE name = N'uq_pt_external_ref'
        AND object_id = OBJECT_ID(N'dbo.payment_transactions')
    )
      CREATE UNIQUE INDEX uq_pt_external_ref
      ON dbo.payment_transactions(external_ref)
      WHERE external_ref IS NOT NULL;
  `);
}

/**
 * Creates a Microsoft SQL Server adapter implementing the shared Database seam contract.
 */
export function createMssqlAdapter({
  mssqlSettings = CONFIG.MSSQL,
  schemaPath = CONFIG.SQLSERVER_SCHEMA_PATH
} = {}) {
  let pool = null;

  return {
    client: 'mssql',

    getPool() {
      return pool;
    },

    async connect() {
      if (pool) return;
      const mssqlMod = await import('mssql');
      const sql = mssqlMod.default || mssqlMod;

      if (mssqlSettings.autoCreateDb) {
        const masterPool = await new sql.ConnectionPool(buildMssqlConfig('master', mssqlSettings)).connect();
        try {
          const safeDbName = mssqlSettings.database.replace(/[\]']/g, '');
          await masterPool.request().query(
            `IF DB_ID(N'${safeDbName}') IS NULL CREATE DATABASE [${safeDbName}];`
          );
        } finally {
          await masterPool.close();
        }
      }

      pool = await new sql.ConnectionPool(buildMssqlConfig(mssqlSettings.database, mssqlSettings)).connect();
      await ensureSqlServerSchema(pool, schemaPath);
    },

    async all(sqlText, params = []) {
      return createMssqlTxHandle(() => pool.request()).all(sqlText, params);
    },

    async get(sqlText, params = []) {
      return createMssqlTxHandle(() => pool.request()).get(sqlText, params);
    },

    async run(sqlText, params = []) {
      return createMssqlTxHandle(() => pool.request()).run(sqlText, params);
    },

    async transaction(fn) {
      const mssqlMod = await import('mssql');
      const sql = mssqlMod.default || mssqlMod;
      const tx = new sql.Transaction(pool);
      await tx.begin();
      try {
        const handle = createMssqlTxHandle(() => new sql.Request(tx));
        const result = await fn(handle);
        await tx.commit();
        return result;
      } catch (err) {
        try { await tx.rollback(); } catch {}
        throw normalizeMssqlError(err);
      }
    },

    async health() {
      const tbl = await createMssqlTxHandle(() => pool.request()).get(
        `SELECT DB_NAME() AS database_name, COUNT(*) AS table_count FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_TYPE = 'BASE TABLE' AND TABLE_SCHEMA = 'dbo'`,
        []
      );
      return {
        ok: true,
        client: 'mssql',
        database: tbl?.database_name || mssqlSettings.database,
        tableCount: Number(tbl?.table_count || 0)
      };
    },

    async close() {
      if (pool) {
        try { await pool.close(); } catch {}
        pool = null;
      }
    }
  };
}
