import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase } from '../scripts/server/db/client.mjs';
import { createSqliteAdapter } from '../scripts/server/db/adapters/sqlite-adapter.mjs';
import {
  convertPlaceholdersToMssql,
  normalizeMssqlError,
  normalizeMssqlRow
} from '../scripts/server/db/errors.mjs';
import {
  hashPassword,
  verifyPassword,
  signSessionToken,
  verifySessionToken
} from '../scripts/server/auth-crypto.mjs';
import { HttpError } from '../scripts/server/validators.mjs';

async function openMemoryDb() {
  const db = createDatabase(createSqliteAdapter({ filePath: ':memory:' }));
  await db.connect();
  return db;
}

async function seedBaseline(db) {
  await db.run(
    `INSERT INTO roles (code, name, description, permissions_json) VALUES (?, ?, ?, ?)`,
    ['ADMIN', 'Quản trị hệ thống', 'Toàn quyền', '["*"]']
  );
  await db.run(
    `INSERT INTO warehouses (code, name, region, warehouse_type, address) VALUES (?, ?, ?, ?, ?)`,
    ['WH-HN', 'Kho Trung Tâm Hà Nội', 'Miền Bắc', 'MEGA_HUB', '128 Cầu Giấy, Hà Nội']
  );
  await db.run(
    `INSERT INTO warehouses (code, name, region, warehouse_type, address) VALUES (?, ?, ?, ?, ?)`,
    ['WH-HCM', 'Kho Miền Nam', 'Miền Nam', 'REGIONAL_HUB', '45 Nguyễn Huệ, TP.HCM']
  );
  await db.run(
    `INSERT INTO users (username, password_hash, full_name, email, phone, role_id, warehouse_id) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ['admin', 'scrypt:salt:abcd1234', 'Mai Văn Bình', 'binh@skycrumb.vn', '0901000001', 1, 1]
  );
  await db.run(
    `INSERT INTO categories (code, name) VALUES (?, ?)`,
    ['CASE', 'Vỏ máy tính 3D']
  );
  await db.run(
    `INSERT INTO suppliers (code, name, phone, email) VALUES (?, ?, ?, ?)`,
    ['SUP-001', 'NZXT Việt Nam', '02438889999', 'sales@nzxt.vn']
  );
  await db.run(
    `INSERT INTO customers (code, name, customer_type, phone, email) VALUES (?, ?, ?, ?, ?)`,
    ['CUS-001', 'Nguyễn Minh Anh', 'RETAIL', '0912345678', 'minhanh@example.com']
  );
  await db.run(
    `INSERT INTO products (sku, name, category_id, supplier_id, cost_price, retail_price, wholesale_price) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ['SKU-H9-BLK', 'NZXT H9 Flow Black', 1, 1, 3200000, 4190000, 3890000]
  );
  await db.run(
    `INSERT INTO warehouse_stocks (warehouse_id, product_id, bin_location, qty_on_hand, qty_reserved) VALUES (?, ?, ?, ?, ?)`,
    [1, 1, 'A01-R01-B01', 20, 2]
  );
}

test('Database seam enforces connect() lifecycle, creates 16 tables + 11 indexes, and reports health()', async () => {
  const uninitDb = createDatabase(createSqliteAdapter({ filePath: ':memory:' }));
  await assert.rejects(() => uninitDb.get('SELECT 1 AS ok'), /is not connected/i);

  const db = await openMemoryDb();
  try {
    const h = await db.health();
    assert.equal(h.ok, true);
    assert.equal(h.client, 'sqlite');
    assert.equal(h.foreignKeys, true);
    assert.equal(h.tableCount, 16);

    const idxRows = await db.all(
      `SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name`
    );
    const idxNames = idxRows.map((r) => r.name);
    assert.deepEqual(idxNames, [
      'idx_ledger_created_at',
      'idx_ledger_wh_prod',
      'idx_payments_created_at',
      'idx_products_category',
      'idx_products_supplier',
      'idx_purchases_created_at',
      'idx_purchases_supplier',
      'idx_sales_created_at',
      'idx_sales_customer',
      'idx_stocks_product',
      'uq_pt_external_ref'
    ]);
  } finally {
    await db.close();
  }
});

test('Transaction seam commits valid multi-step writes and rolls back atomically on failure', async () => {
  const db = await openMemoryDb();
  try {
    await seedBaseline(db);

    await db.transaction(async (tx) => {
      await tx.run(
        `UPDATE warehouse_stocks SET qty_on_hand = qty_on_hand - ? WHERE warehouse_id = ? AND product_id = ?`,
        [3, 1, 1]
      );
      await tx.run(
        `INSERT INTO inventory_ledger (warehouse_id, product_id, tx_type, ref_code, qty_change, balance_after, unit_price, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [1, 1, 'SALE_OUT', 'INV-0001', -3, 17, 4190000, 1]
      );
    });

    const committedStock = await db.get(
      `SELECT qty_on_hand FROM warehouse_stocks WHERE warehouse_id = ? AND product_id = ?`,
      [1, 1]
    );
    assert.equal(committedStock.qty_on_hand, 17);

    await assert.rejects(
      () =>
        db.transaction(async (tx) => {
          await tx.run(
            `UPDATE warehouse_stocks SET qty_on_hand = qty_on_hand - ? WHERE warehouse_id = ? AND product_id = ?`,
            [5, 1, 1]
          );
          // Zero delta violates CHK_ledger_nonzero and must roll back the stock update above.
          await tx.run(
            `INSERT INTO inventory_ledger (warehouse_id, product_id, tx_type, ref_code, qty_change, balance_after, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [1, 1, 'ADJUSTMENT', 'ADJ-BAD', 0, 12, 1]
          );
        }),
      (err) => err instanceof HttpError && err.status === 400
    );

    const rolledBackStock = await db.get(
      `SELECT qty_on_hand FROM warehouse_stocks WHERE warehouse_id = ? AND product_id = ?`,
      [1, 1]
    );
    assert.equal(rolledBackStock.qty_on_hand, 17);
  } finally {
    await db.close();
  }
});

test('Stock invariant prevents qty_reserved exceeding qty_on_hand', async () => {
  const db = await openMemoryDb();
  try {
    await seedBaseline(db);

    await assert.rejects(
      () =>
        db.run(
          `UPDATE warehouse_stocks SET qty_reserved = ? WHERE warehouse_id = ? AND product_id = ?`,
          [25, 1, 1]
        ),
      (err) => err instanceof HttpError && err.status === 400
    );

    await db.run(
      `UPDATE warehouse_stocks SET qty_reserved = ? WHERE warehouse_id = ? AND product_id = ?`,
      [20, 1, 1]
    );
    const row = await db.get(
      `SELECT qty_on_hand, qty_reserved FROM warehouse_stocks WHERE warehouse_id = ? AND product_id = ?`,
      [1, 1]
    );
    assert.equal(row.qty_on_hand, 20);
    assert.equal(row.qty_reserved, 20);
  } finally {
    await db.close();
  }
});

test('Purchase receipt accounting CHECK constraints reject over-payment and imbalanced debt', async () => {
  const db = await openMemoryDb();
  try {
    await seedBaseline(db);

    await assert.rejects(
      () =>
        db.run(
          `INSERT INTO purchase_receipts (receipt_code, supplier_id, warehouse_id, created_by, total_amount, paid_amount, debt_amount, payment_status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          ['PN-BAD-1', 1, 1, 1, 1000000, 1200000, 0, 'PAID']
        ),
      (err) => err instanceof HttpError && err.status === 400
    );

    await assert.rejects(
      () =>
        db.run(
          `INSERT INTO purchase_receipts (receipt_code, supplier_id, warehouse_id, created_by, total_amount, paid_amount, debt_amount, payment_status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          ['PN-BAD-2', 1, 1, 1, 1000000, 400000, 500000, 'PARTIAL']
        ),
      (err) => err instanceof HttpError && err.status === 400
    );

    const res = await db.run(
      `INSERT INTO purchase_receipts (receipt_code, supplier_id, warehouse_id, created_by, total_amount, paid_amount, debt_amount, payment_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ['PN-2026-01', 1, 1, 1, 1500000, 500000, 1000000, 'PARTIAL']
    );
    assert.equal(res.changes, 1);
  } finally {
    await db.close();
  }
});

test('Sales invoice accounting CHECK constraints reject imbalanced debt and handle 2-decimal amounts', async () => {
  const db = await openMemoryDb();
  try {
    await seedBaseline(db);

    await assert.rejects(
      () =>
        db.run(
          `INSERT INTO sales_invoices (invoice_code, customer_id, warehouse_id, created_by, total_amount, paid_amount, debt_amount, payment_status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          ['HD-BAD-1', 1, 1, 1, 500000, 100000, 300000, 'PARTIAL']
        ),
      (err) => err instanceof HttpError && err.status === 400
    );

    const res = await db.run(
      `INSERT INTO sales_invoices (invoice_code, customer_id, warehouse_id, created_by, sales_channel, total_amount, paid_amount, debt_amount, payment_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ['HD-DEC-01', 1, 1, 1, 'WEB3D', 100.1, 40.05, 60.05, 'PARTIAL']
    );
    assert.equal(res.changes, 1);
  } finally {
    await db.close();
  }
});

test('Stock transfer constraint rejects same-warehouse transfer and accepts distinct warehouses', async () => {
  const db = await openMemoryDb();
  try {
    await seedBaseline(db);

    await assert.rejects(
      () =>
        db.run(
          `INSERT INTO stock_transfers (transfer_code, from_warehouse_id, to_warehouse_id, created_by, status)
           VALUES (?, ?, ?, ?, ?)`,
          ['DC-SELF', 1, 1, 1, 'IN_TRANSIT']
        ),
      (err) => err instanceof HttpError && err.status === 400
    );

    const res = await db.run(
      `INSERT INTO stock_transfers (transfer_code, from_warehouse_id, to_warehouse_id, created_by, status)
       VALUES (?, ?, ?, ?, ?)`,
      ['DC-2026-01', 1, 2, 1, 'IN_TRANSIT']
    );
    assert.equal(res.changes, 1);
  } finally {
    await db.close();
  }
});

test('Inventory ledger rejects zero qty_change and payment_transactions enforces 4+ char payment_code', async () => {
  const db = await openMemoryDb();
  try {
    await seedBaseline(db);

    await assert.rejects(
      () =>
        db.run(
          `INSERT INTO inventory_ledger (warehouse_id, product_id, tx_type, ref_code, qty_change, balance_after)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [1, 1, 'ADJUSTMENT', 'ADJ-001', 0, 20]
        ),
      (err) => err instanceof HttpError && err.status === 400
    );

    await assert.rejects(
      () =>
        db.run(
          `INSERT INTO payment_transactions (payment_code, tx_direction, amount) VALUES (?, ?, ?)`,
          [' A ', 'OTHER_RECEIPT', 50000]
        ),
      (err) => err instanceof HttpError && err.status === 400
    );
  } finally {
    await db.close();
  }
});

test('Filtered unique index uq_pt_external_ref allows multiple NULL refs but rejects duplicate webhook ref with 409', async () => {
  const db = await openMemoryDb();
  try {
    await seedBaseline(db);

    await db.run(
      `INSERT INTO payment_transactions (payment_code, tx_direction, amount, external_ref) VALUES (?, ?, ?, ?)`,
      ['PT-NULL-1', 'OTHER_RECEIPT', 100000, null]
    );
    await db.run(
      `INSERT INTO payment_transactions (payment_code, tx_direction, amount, external_ref) VALUES (?, ?, ?, ?)`,
      ['PT-NULL-2', 'OTHER_RECEIPT', 200000, null]
    );
    await db.run(
      `INSERT INTO payment_transactions (payment_code, tx_direction, amount, external_ref) VALUES (?, ?, ?, ?)`,
      ['PT-HOOK-1', 'RECEIPT_FROM_CUSTOMER', 350000, 'SEPAY-TX-9001']
    );

    await assert.rejects(
      () =>
        db.run(
          `INSERT INTO payment_transactions (payment_code, tx_direction, amount, external_ref) VALUES (?, ?, ?, ?)`,
          ['PT-HOOK-2', 'RECEIPT_FROM_CUSTOMER', 350000, 'SEPAY-TX-9001']
        ),
      (err) => err instanceof HttpError && err.status === 409
    );
  } finally {
    await db.close();
  }
});

test('Foreign key enforcement blocks deleting referenced customer and inserting orphan product with 409', async () => {
  const db = await openMemoryDb();
  try {
    await seedBaseline(db);

    await db.run(
      `INSERT INTO sales_invoices (invoice_code, customer_id, warehouse_id, created_by, total_amount, paid_amount, debt_amount)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ['HD-FK-01', 1, 1, 1, 500000, 500000, 0]
    );

    await assert.rejects(
      () => db.run(`DELETE FROM customers WHERE id = ?`, [1]),
      (err) => err instanceof HttpError && err.status === 409
    );

    await assert.rejects(
      () =>
        db.run(
          `INSERT INTO products (sku, name, category_id) VALUES (?, ?, ?)`,
          ['SKU-ORPHAN', 'Orphan Item', 999]
        ),
      (err) => err instanceof HttpError && err.status === 409
    );
  } finally {
    await db.close();
  }
});

test('SQL Server placeholder mapping, Date normalization, and error normalization produce uniform HttpError codes', async () => {
  const db = await openMemoryDb();
  try {
    await seedBaseline(db);

    let capturedDupErr = null;
    await assert.rejects(
      () =>
        db.run(
          `INSERT INTO products (sku, name, category_id) VALUES (?, ?, ?)`,
          ['SKU-H9-BLK', 'Duplicate SKU', 1]
        ),
      (err) => {
        capturedDupErr = err;
        return err instanceof HttpError && err.status === 409;
      }
    );
    assert.match(capturedDupErr.message, /Mã sản phẩm \(SKU\)/);
    assert.equal(capturedDupErr.details?.duplicate_fields?.[0]?.field, 'sku');
  } finally {
    await db.close();
  }

  const mapped = convertPlaceholdersToMssql(
    'SELECT * FROM products WHERE category_id = ? AND is_active = ?',
    [3, 1]
  );
  assert.equal(mapped.mappedSql, 'SELECT * FROM products WHERE category_id = @p0 AND is_active = @p1');
  assert.equal(mapped.count, 2);

  const row = normalizeMssqlRow({ id: 5, created_at: new Date(2026, 3, 9, 8, 5, 7) });
  assert.equal(row.id, 5);
  assert.equal(row.created_at, '2026-04-09 08:05:07');

  const uniqErr = normalizeMssqlError({ number: 2627, message: 'Violation of UNIQUE KEY constraint' });
  assert.equal(uniqErr.status, 409);
  const skuMssqlErr = normalizeMssqlError({
    number: 2627,
    message: "Violation of UNIQUE KEY constraint 'UQ_products_sku'. Cannot insert duplicate key in object 'dbo.products'. The duplicate key value is (SKU-H9-BLK)."
  });
  assert.equal(skuMssqlErr.status, 409);
  assert.match(skuMssqlErr.message, /Mã sản phẩm \(SKU\)/);
  assert.match(skuMssqlErr.message, /SKU-H9-BLK/);
  assert.equal(skuMssqlErr.details?.duplicate_fields?.[0]?.field, 'sku');

  const emailMssqlErr = normalizeMssqlError({
    number: 2601,
    message: "Cannot insert duplicate key row in object 'dbo.users' with unique index 'UQ_users_email'. The duplicate key value is (binh@skycrumb.vn)."
  });
  assert.equal(emailMssqlErr.status, 409);
  assert.match(emailMssqlErr.message, /Email/);
  assert.match(emailMssqlErr.message, /binh@skycrumb\.vn/);
  assert.equal(emailMssqlErr.details?.duplicate_fields?.[0]?.field, 'email');

  const dupIdxErr = normalizeMssqlError({ number: 2601, message: 'Cannot insert duplicate key row' });
  assert.equal(dupIdxErr.status, 409);
  const fkErr = normalizeMssqlError({ number: 547, message: 'DELETE statement conflicted with the REFERENCE constraint FK_si_customer' });
  assert.equal(fkErr.status, 409);
  const chkErr = normalizeMssqlError({ number: 547, message: 'INSERT statement conflicted with the CHECK constraint CHK_pr_paid_le_total' });
  assert.equal(chkErr.status, 400);
});

test('auth-crypto hashes passwords with random salts and verifies HMAC session token secret & TTL', () => {
  const h1 = hashPassword('SkyCrumb#2026');
  const h2 = hashPassword('SkyCrumb#2026');
  assert.ok(h1.startsWith('scrypt:'));
  assert.notEqual(h1, h2);
  assert.equal(verifyPassword('SkyCrumb#2026', h1), true);
  assert.equal(verifyPassword('WrongPass', h1), false);

  const token = signSessionToken({ userId: 7, role: 'ADMIN' }, 'unit-test-secret', 60000);
  const verified = verifySessionToken(token, 'unit-test-secret');
  assert.equal(verified.userId, 7);
  assert.equal(verified.role, 'ADMIN');

  assert.equal(verifySessionToken(token, 'wrong-secret'), null);
  const expired = signSessionToken({ userId: 7 }, 'unit-test-secret', -50);
  assert.equal(verifySessionToken(expired, 'unit-test-secret'), null);
});
