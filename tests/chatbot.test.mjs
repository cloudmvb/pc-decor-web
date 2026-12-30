import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import {
  extractBudget,
  searchCatalogForChat,
  generateLocalChatReply,
  handleStorefrontChat
} from '../scripts/server/modules/chatbot.mjs';
import { initDatabase, closeDatabase, dbRun } from '../scripts/server/db.mjs';
import { HttpError } from '../scripts/server/validators.mjs';

function makeReq(body) {
  const payload = body === undefined ? '' : JSON.stringify(body);
  const stream = Readable.from(payload ? [Buffer.from(payload, 'utf8')] : []);
  stream.headers = {};
  return stream;
}

function makeRes() {
  const out = { status: null, headers: null, body: null };
  return {
    out,
    writeHead(status, headers) {
      out.status = status;
      out.headers = headers;
    },
    end(raw) {
      out.body = raw ? JSON.parse(raw) : null;
    }
  };
}

test('extractBudget parses Vietnamese ranges, upper/lower bounds, and units without tripping on SKU numbers', () => {
  assert.deepEqual(extractBudget('25-35tr'), {
    min: 25_000_000,
    max: 35_000_000,
    target: 30_000_000,
    mode: 'range'
  });

  const under = extractBudget('PC Gaming dưới 20 triệu');
  assert.equal(under?.mode, 'max');
  assert.equal(under?.min, 0);
  assert.equal(under?.max, 20_000_000);

  const over = extractBudget('trên 40tr');
  assert.equal(over?.mode, 'min');
  assert.equal(over?.min, 40_000_000);
  assert.equal(over?.max, Infinity);

  const around = extractBudget('tư vấn PC tầm 35 triệu màu trắng');
  assert.equal(around?.mode, 'around');
  assert.equal(around?.target, 35_000_000);

  const kUnit = extractBudget('mô hình dưới 500k');
  assert.equal(kUnit?.max, 500_000);

  // SKU numbers like RTX 5070 or 9800X3D must not be misread as VND budget
  assert.equal(extractBudget('Tìm VGA RTX 5070 trắng'), null);
});

test('searchCatalogForChat and generateLocalChatReply return relevant real catalog products, promos, policies, and cart summaries', async () => {
  const whitePcs = await generateLocalChatReply({
    message: 'tư vấn PC gaming tầm 35 triệu màu trắng'
  });
  assert.equal(whitePcs.intent, 'product_search');
  assert.ok(whitePcs.products.length >= 2);
  assert.ok(whitePcs.products.every((p) => p.category === 'pc' && p.price > 0));
  assert.ok(whitePcs.products.some((p) => /white|trắng/i.test(p.name)));

  const rtx5070 = searchCatalogForChat('tìm VGA RTX 5070', { limit: 4 });
  assert.ok(rtx5070.length >= 1);
  assert.ok(rtx5070.every((p) => p.category === 'linh-kien-may-tinh'));
  assert.ok(rtx5070.some((p) => /5070/i.test(p.name)));

  const decorHits = await generateLocalChatReply({ message: 'tìm mô hình gundam decor' });
  assert.equal(decorHits.intent, 'product_search');
  assert.ok(decorHits.products.length >= 1);
  assert.ok(decorHits.products.every((p) => p.category === 'decor'));

  const promoReply = await generateLocalChatReply({ message: 'mã giảm giá và minigame lắp case' });
  assert.equal(promoReply.intent, 'promo');
  assert.match(promoReply.reply, /SKY10/);
  assert.match(promoReply.reply, /CASE1TR/);

  const policyReply = await generateLocalChatReply({ message: 'thanh toán VietQR xác nhận bao lâu?' });
  assert.equal(policyReply.intent, 'policy');
  assert.match(policyReply.reply, /3\s*–\s*15 giây/);

  const contactReply = await generateLocalChatReply({ message: 'địa chỉ kho và liên hệ' });
  assert.equal(contactReply.intent, 'policy');
  assert.match(contactReply.reply, /0336 245 664/);
  assert.match(contactReply.reply, /maibinh14042006@gmail\.com/);
  assert.ok(contactReply.actions.some((a) => a.url === './about.html'));

  const cartReply = await generateLocalChatReply({
    message: 'giỏ hàng của tôi có gì',
    cartSummary: {
      itemCount: 1,
      subtotal: 35_280_000,
      total: 35_280_000,
      promoCode: '',
      items: [{ id: '1072100912', name: 'PC WHITE RTX 5060 Ti', qty: 1, priceNum: 35_280_000 }]
    }
  });
  assert.equal(cartReply.intent, 'cart');
  assert.match(cartReply.reply, /1 sản phẩm/);
  assert.match(cartReply.reply, /CASE1TR/);
});

test('handleStorefrontChat tracks live DB orders and enforces empty-message validation', async (t) => {
  await initDatabase({ client: 'sqlite', sqlitePath: ':memory:' });
  t.after(async () => { await closeDatabase(); });

  await dbRun(`INSERT INTO roles (code, name, description, permissions_json) VALUES (?, ?, ?, ?)`, ['ADMIN', 'Quản trị', 'Toàn quyền', '["ALL"]']);
  await dbRun(`INSERT INTO warehouses (code, name, region, warehouse_type, address) VALUES (?, ?, ?, ?, ?)`, ['WH-HN', 'Kho Hà Nội', 'Miền Bắc', 'MEGA_HUB', '128 Cầu Giấy, Hà Nội']);
  await dbRun(`INSERT INTO users (username, password_hash, full_name, email, phone, role_id, warehouse_id) VALUES (?, ?, ?, ?, ?, ?, ?)`, ['admin', 'scrypt:salt:hash', 'Admin', 'admin@skycrumb.vn', '0901000001', 1, 1]);
  await dbRun(`INSERT INTO customers (code, name, phone, email) VALUES (?, ?, ?, ?)`, ['KH-01', 'Trần Quốc Bảo', '0988777666', 'bao@example.com']);
  await dbRun(`INSERT INTO categories (code, name) VALUES (?, ?)`, ['CAT-PC', 'PC Gaming']);
  await dbRun(`INSERT INTO products (sku, name, category_id, cost_price, retail_price, wholesale_price) VALUES (?, ?, ?, ?, ?, ?)`, ['PC-01', 'PC Sky White RTX 5070', 1, 28000000, 35000000, 33000000]);
  await dbRun(
    `INSERT INTO sales_invoices (invoice_code, customer_id, warehouse_id, created_by, sales_channel, payment_method, payment_status, fulfillment_status, subtotal, discount_amount, shipping_fee, vat_amount, total_amount, paid_amount, debt_amount)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ['SKY-88991', 1, 1, 1, 'WEB3D', 'VIETQR', 'PAID', 'DELIVERED', 35000000, 0, 0, 0, 35000000, 35000000, 0]
  );
  await dbRun(
    `INSERT INTO sales_invoice_items (invoice_id, product_id, qty, unit_price, unit_cost_snapshot, line_total)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [1, 1, 1, 35000000, 28000000, 35000000]
  );

  // Empty message rejects with 400
  await assert.rejects(
    () => handleStorefrontChat(makeReq({ message: '   ' }), makeRes()),
    (e) => e instanceof HttpError && e.status === 400
  );

  // Lookup by invoice code returns live order card
  const codeRes = makeRes();
  await handleStorefrontChat(makeReq({ message: 'tra cứu đơn SKY-88991' }), codeRes);
  assert.equal(codeRes.out.status, 200);
  assert.equal(codeRes.out.body.intent, 'order_tracking');
  assert.equal(codeRes.out.body.order?.invoice_code, 'SKY-88991');
  assert.equal(codeRes.out.body.order?.fulfillment_status, 'DELIVERED');
  assert.equal(codeRes.out.body.order?.items?.[0]?.name, 'PC Sky White RTX 5070');

  // Lookup by customer phone also works
  const phoneRes = makeRes();
  await handleStorefrontChat(makeReq({ message: 'kiểm tra đơn sđt 0988777666' }), phoneRes);
  assert.equal(phoneRes.out.status, 200);
  assert.equal(phoneRes.out.body.order?.invoice_code, 'SKY-88991');
});
