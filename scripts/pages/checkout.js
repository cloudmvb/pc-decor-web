const S = window.S25;
const I = S.ICONS;

const BANK_BIN = '970422';
const BANK_ACCOUNT = '414042006';
const BANK_NAME = 'MB Bank (Quân Đội)';
const ACCOUNT_HOLDER = 'MAI VAN BINH';
const CASE_VOUCHER_KEY = 's25_case_game_voucher_v1';

const WALLET_NAMES = {
  momo: 'MoMo',
  zalopay: 'ZaloPay',
  vnpay: 'VNPay'
};

let pendingPaymentOrder = null;
let currentQrOrder = null;
let activeWallet = 'momo';
let paymentPollTimer = null;
let isPollingPayment = false;
let autoPaidHandled = false;
let displayedQrAmount = 0;

const secIco = document.getElementById('coSecureIcon');
if (secIco) secIco.innerHTML = I.lock;
const protIco = document.getElementById('coProtIcon');
if (protIco) protIco.innerHTML = I.shieldCheck;
const emptyIco = document.getElementById('coEmptyIcon');
if (emptyIco) emptyIco.innerHTML = I.cart;

function readWonGameVoucher() {
  try {
    const raw = localStorage.getItem(CASE_VOUCHER_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw);
    const code = String(v?.code || '').toUpperCase();
    if (code && S.PROMOS[code]) {
      return { code, title: v.title || 'Thưởng Game 3D' };
    }
  } catch (_) {}
  return null;
}

function buildVietQrUrl(template, amount, content) {
  const cleanAmount = Math.max(0, Math.round(Number(amount || 0)));
  return `https://img.vietqr.io/image/${BANK_BIN}-${BANK_ACCOUNT}-${template}.png?amount=${cleanAmount}&addInfo=${encodeURIComponent(content)}&accountName=${encodeURIComponent(ACCOUNT_HOLDER)}`;
}

function buildFallbackQrUrl(label, amount, content) {
  const cleanAmount = Math.max(0, Math.round(Number(amount || 0)));
  const payload = `${label} | ${BANK_NAME} | STK ${BANK_ACCOUNT} | ${cleanAmount} VND | ND: ${content}`;
  return `https://api.qrserver.com/v1/create-qr-code/?size=240x240&data=${encodeURIComponent(payload)}`;
}

function setQrImageWithFallback(imgEl, primaryUrl, fallbackUrl) {
  if (!imgEl) return;
  imgEl.onerror = () => {
    imgEl.onerror = null;
    imgEl.src = fallbackUrl;
  };
  imgEl.src = primaryUrl;
}

function setFieldError(inputId, errId, msg) {
  const input = document.getElementById(inputId);
  const err = document.getElementById(errId);
  if (input) input.classList.toggle('is-invalid', Boolean(msg));
  if (err) err.textContent = msg || '';
}

function clearAllErrors() {
  setFieldError('coFullName', 'errFullName', '');
  setFieldError('coPhone', 'errPhone', '');
  setFieldError('coEmail', 'errEmail', '');
  setFieldError('coAddress', 'errAddress', '');
  const apiErr = document.getElementById('coApiError');
  if (apiErr) {
    apiErr.style.display = 'none';
    apiErr.textContent = '';
  }
}

function prefillFromUser() {
  const user = S.getUser();
  if (!user) return;
  const nameEl = document.getElementById('coFullName');
  const emailEl = document.getElementById('coEmail');
  const phoneEl = document.getElementById('coPhone');
  const addrEl = document.getElementById('coAddress');
  if (nameEl && !nameEl.value) nameEl.value = user.full_name || user.name || '';
  if (emailEl && !emailEl.value) emailEl.value = user.email || '';
  if (phoneEl && !phoneEl.value) phoneEl.value = user.phone || '';
  if (addrEl && !addrEl.value) addrEl.value = user.address || '';
}

function renderVoucherChips() {
  const host = document.getElementById('coVoucherChips');
  if (!host) return;
  const gameV = readWonGameVoucher();
  const chips = [
    { code: 'SKY10', label: 'SKY10 (-10%)', cls: '' },
    { code: 'SKYVIP', label: 'SKYVIP (-500K)', cls: '' },
    { code: 'FREESHIP', label: 'FREESHIP', cls: '' }
  ];
  if (gameV && !chips.some((c) => c.code === gameV.code)) {
    chips.push({ code: gameV.code, label: `${gameV.code} (Game 3D)`, cls: 'is-game' });
  }
  host.innerHTML = chips
    .map((c) => `<button type="button" class="promo-quick-chip ${c.cls}" data-voucher-chip="${S.esc(c.code)}">${S.esc(c.label)}</button>`)
    .join('');

  host.querySelectorAll('[data-voucher-chip]').forEach((btn) => {
    btn.addEventListener('click', () => applyVoucherCode(btn.getAttribute('data-voucher-chip')));
  });
}

function applyVoucherCode(rawCode, { silentEmpty = false } = {}) {
  const code = String(rawCode || '').trim().toUpperCase();
  const msgEl = document.getElementById('coVoucherMsg');
  const inp = document.getElementById('coVoucherInput');
  if (inp) inp.value = code;

  if (!code) {
    S.setCartMeta({ promoCode: '' });
    if (msgEl) {
      msgEl.style.color = silentEmpty ? 'var(--text-muted)' : '#be123c';
      msgEl.textContent = silentEmpty ? '' : 'Vui lòng nhập mã voucher giảm giá!';
    }
    renderCheckoutSummary();
    return;
  }

  if (Object.prototype.hasOwnProperty.call(S.PROMOS, code)) {
    S.setCartMeta({ promoCode: code });
    const sum = S.computeSummary();
    if (msgEl) {
      const info = S.PROMOS[code];
      if (!info.freeProt && sum.discountAmount <= 0 && (code === 'SKYVIP' || code.startsWith('CASE'))) {
        msgEl.style.color = '#b45309';
        msgEl.textContent = `Đã lưu mã ${code} (${info.label}) — đơn hiện tại chưa đạt giá trị tối thiểu.`;
      } else {
        msgEl.style.color = '#047857';
        msgEl.textContent = `✓ Đã áp dụng ${code}: ${info.label}`;
      }
    }
  } else {
    S.setCartMeta({ promoCode: '' });
    if (msgEl) {
      msgEl.style.color = '#be123c';
      msgEl.textContent = '✕ Mã voucher không hợp lệ hoặc đã hết hạn.';
    }
  }
  renderCheckoutSummary();
}

function renderCheckoutSummary() {
  const successView = document.getElementById('checkoutSuccessView');
  if (successView && successView.style.display === 'block') return;

  const items = S.getCart();
  const emptyView = document.getElementById('checkoutEmptyView');
  const formContainer = document.getElementById('checkoutFormContainer');

  if (!items.length) {
    if (formContainer) formContainer.style.display = 'none';
    if (emptyView) emptyView.style.display = 'block';
    return;
  }

  if (emptyView) emptyView.style.display = 'none';
  if (formContainer) formContainer.style.display = 'block';

  const meta = S.getCartMeta();
  const sum = S.computeSummary(items, meta);

  const countEl = document.getElementById('coItemsCount');
  if (countEl) countEl.textContent = sum.itemCount;

  const listEl = document.getElementById('coItemsList');
  if (listEl) {
    listEl.innerHTML = items.map((it) => {
      const qty = Math.max(1, Number(it.qty || 1));
      const unit = Number(it.priceNum || 0);
      return `
        <div class="co-item-row">
          <div class="co-item-left">
            <img class="co-item-thumb" src="${S.esc(S.resolveThumb(it))}" alt="${S.esc(it.name)}" />
            <div style="min-width:0;flex:1;">
              <div class="co-item-name" title="${S.esc(it.name)}">${S.esc(it.name)}</div>
              <div class="co-item-sub s25-mono">SL: ${qty} &times; ${S.vnd(unit)}${it.variant ? ` &bull; ${S.esc(it.variant)}` : ''}</div>
            </div>
          </div>
          <div class="co-item-price s25-mono">${S.vnd(unit * qty)}</div>
        </div>`;
    }).join('');
  }

  const protChk = document.getElementById('coProtChk');
  if (protChk) protChk.checked = sum.protectionSelected;

  const protBase = document.getElementById('coProtBaseFee');
  if (protBase) {
    protBase.textContent = sum.promoInfo && sum.promoInfo.freeProt ? 'Miễn phí' : `+${S.vnd(sum.baseProtFee)}`;
  }

  const voucherInp = document.getElementById('coVoucherInput');
  if (voucherInp && sum.promoCode && voucherInp.value !== sum.promoCode) {
    voucherInp.value = sum.promoCode;
  }

  const msgEl = document.getElementById('coVoucherMsg');
  if (msgEl && !msgEl.textContent && sum.promoCode) {
    if (sum.promoInfo) {
      msgEl.style.color = sum.promoInfo.freeProt || sum.discountAmount > 0 ? '#047857' : '#b45309';
      msgEl.textContent = sum.promoInfo.freeProt || sum.discountAmount > 0
        ? `✓ Đã áp dụng ${sum.promoCode}: ${sum.promoInfo.label}`
        : `Đã lưu mã ${sum.promoCode} (${sum.promoInfo.label}) — đơn hiện tại chưa đạt mức tối thiểu.`;
    }
  }

  document.getElementById('coSubtotal').textContent = S.vnd(sum.subtotal);

  const protRow = document.getElementById('coProtRow');
  const protVal = document.getElementById('coProtVal');
  if (protRow && protVal) {
    protRow.style.display = sum.protectionSelected ? 'flex' : 'none';
    protVal.textContent = sum.promoInfo && sum.promoInfo.freeProt ? 'Miễn phí' : S.vnd(sum.protectionFee);
  }

  const discRow = document.getElementById('coDiscountRow');
  const discLabel = document.getElementById('coDiscountLabel');
  const discVal = document.getElementById('coDiscountVal');
  if (discRow && discVal) {
    discRow.style.display = sum.discountAmount > 0 ? 'flex' : 'none';
    if (discLabel) discLabel.textContent = `Giảm giá (${sum.promoCode})`;
    discVal.textContent = `-${S.vnd(sum.discountAmount)}`;
  }

  document.getElementById('coGrandTotal').textContent = S.vnd(sum.total);
}

function updatePaymentMethodHighlight() {
  document.querySelectorAll('.co-pay-option').forEach((lbl) => {
    const radio = lbl.querySelector('input[type="radio"]');
    lbl.classList.toggle('is-selected', Boolean(radio && radio.checked));
  });
}

function switchQrTab(tab) {
  document.querySelectorAll('.qr-tab-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });
  document.querySelectorAll('.qr-tab-panel').forEach((p) => {
    p.classList.toggle('active', p.id === (tab === 'ewallet' ? 'panelEwallet' : 'panelBank'));
  });
}

function updateEwalletQr(amount, transferContent) {
  const walletLabel = WALLET_NAMES[activeWallet] || activeWallet;
  const labelEl = document.getElementById('ewalletSelectedLabel');
  if (labelEl) labelEl.textContent = `${walletLabel} \u2022 Quét mã VietQR MB Bank`;
  const imgEl = document.getElementById('ewalletQrImg');
  setQrImageWithFallback(
    imgEl,
    buildVietQrUrl('qr_only', amount, transferContent),
    buildFallbackQrUrl(walletLabel.toUpperCase(), amount, transferContent)
  );
}

function setQrAutoStatus(state, title, sub) {
  const box = document.getElementById('qrAutoStatusBox');
  const titleEl = document.getElementById('qrAutoStatusTitle');
  const subEl = document.getElementById('qrAutoStatusSub');
  if (box) {
    box.classList.remove('is-waiting', 'is-partial', 'is-paid');
    box.classList.add(state === 'paid' ? 'is-paid' : state === 'partial' ? 'is-partial' : 'is-waiting');
  }
  if (titleEl && title) titleEl.textContent = title;
  if (subEl && sub) subEl.textContent = sub;
}

function updateQrModalAmounts(orderCode, remainingAmount) {
  const cleanAmt = Math.max(0, Math.round(Number(remainingAmount || 0)));
  displayedQrAmount = cleanAmt;
  const transferContent = `SKYCRUMB ${orderCode}`;

  document.getElementById('qrTotalAmount').textContent = S.vnd(cleanAmt);
  document.getElementById('qrBankAmount').textContent = S.vnd(cleanAmt);
  document.getElementById('copyBankAmountBtn').setAttribute('data-copy', String(cleanAmt));

  setQrImageWithFallback(
    document.getElementById('bankQrImg'),
    buildVietQrUrl('compact2', cleanAmt, transferContent),
    buildFallbackQrUrl('MB BANK VIETQR', cleanAmt, transferContent)
  );
  updateEwalletQr(cleanAmt, transferContent);
}

function stopPaymentPolling() {
  if (paymentPollTimer) {
    clearInterval(paymentPollTimer);
    paymentPollTimer = null;
  }
}

async function checkOrderPaymentStatus({ manual = false } = {}) {
  if (!currentQrOrder || autoPaidHandled || isPollingPayment) return;
  const code = currentQrOrder.invoice_code || currentQrOrder.code;
  if (!code) return;

  isPollingPayment = true;
  const checkBtn = manual ? document.getElementById('qrCheckNowBtn') : null;
  if (checkBtn) {
    checkBtn.disabled = true;
    checkBtn.textContent = 'Đang kiểm tra giao dịch...';
  }

  try {
    const resp = await fetch(`/api/storefront/orders/payment-status?code=${encodeURIComponent(code)}`, {
      cache: 'no-store'
    });
    if (!resp.ok) return;
    const data = await resp.json().catch(() => null);
    if (!data || !currentQrOrder || autoPaidHandled) return;

    if (data.payment_status === 'PAID') {
      autoPaidHandled = true;
      stopPaymentPolling();
      setQrAutoStatus(
        'paid',
        'Đã nhận thanh toán thành công!',
        'Đang tự động hoàn tất đơn hàng và cập nhật kho xuất...'
      );

      if (typeof S.updateOrderPaymentStatus === 'function') {
        S.updateOrderPaymentStatus(code, {
          paymentStatus: 'PAID',
          paidAmount: data.paid_amount,
          debtAmount: 0,
          status: 'Đã thanh toán chuyển khoản thành công — Đang xuất kho'
        });
      }

      const doneOrder = {
        ...currentQrOrder,
        payment_status: 'PAID',
        paid_amount: Number(data.paid_amount || 0),
        debt_amount: 0,
        last_payment: data.last_payment || null
      };
      pendingPaymentOrder = null;
      currentQrOrder = null;
      S.clearCart();

      setTimeout(() => {
        closeQrModal();
        showOrderSuccess(doneOrder, { isPendingTransfer: false, isAutoPaid: true });
      }, 650);
      return;
    }

    if (data.payment_status === 'PARTIAL') {
      const paidAmt = Number(data.paid_amount || 0);
      const debtAmt = Math.max(0, Math.round(Number(data.debt_amount || 0)));
      currentQrOrder.paid_amount = paidAmt;
      currentQrOrder.debt_amount = debtAmt;
      currentQrOrder.payment_status = 'PARTIAL';

      if (typeof S.updateOrderPaymentStatus === 'function') {
        S.updateOrderPaymentStatus(code, {
          paymentStatus: 'PARTIAL',
          paidAmount: paidAmt,
          debtAmount: debtAmt
        });
      }

      setQrAutoStatus(
        'partial',
        `Đã nhận ${S.vnd(paidAmt)} — Còn thiếu ${S.vnd(debtAmt)}`,
        'Mã VietQR đã tự cập nhật đúng số tiền còn thiếu. Vui lòng chuyển nốt phần còn lại với cùng nội dung chuyển khoản.'
      );

      if (debtAmt !== displayedQrAmount) {
        updateQrModalAmounts(code, debtAmt);
      }
      return;
    }

    if (manual) {
      const hhmmss = new Date().toLocaleTimeString('vi-VN', { hour12: false });
      setQrAutoStatus(
        'waiting',
        'Đang tự động chờ xác nhận giao dịch từ MB Bank...',
        `Chưa ghi nhận giao dịch mới lúc ${hhmmss}. Nếu bạn vừa chuyển khoản, hãy chờ thêm 5–10 giây — hệ thống vẫn đang tự kiểm tra mỗi 3 giây.`
      );
    }
  } catch (_) {
    // Silent retry on next 3s interval
  } finally {
    isPollingPayment = false;
    if (checkBtn) {
      checkBtn.disabled = false;
      checkBtn.textContent = 'Kiểm tra giao dịch ngay';
    }
  }
}

function startPaymentPolling() {
  stopPaymentPolling();
  autoPaidHandled = false;
  checkOrderPaymentStatus({ manual: false });
  paymentPollTimer = setInterval(() => {
    checkOrderPaymentStatus({ manual: false });
  }, 3000);
}

function showQrModal(order, method) {
  currentQrOrder = order;
  const code = order.invoice_code || order.code;
  const remainingAmount = Math.max(0, Math.round(Number(order.debt_amount ?? order.total_amount ?? order.total ?? 0)));
  const transferContent = `SKYCRUMB ${code}`;

  document.getElementById('qrOrderCode').textContent = code;
  document.getElementById('qrTransferContent').textContent = transferContent;
  document.getElementById('copyTransferContentBtn').setAttribute('data-copy', transferContent);
  document.getElementById('qrBankNoteCode').textContent = transferContent;

  document.getElementById('ewalletTransferContent').textContent = transferContent;
  document.getElementById('copyEwalletContentBtn').setAttribute('data-copy', transferContent);
  document.getElementById('ewalletNoteCode').textContent = transferContent;
  activeWallet = 'momo';
  document.querySelectorAll('.ewallet-card').forEach((c) => c.classList.toggle('selected', c.dataset.wallet === 'momo'));

  updateQrModalAmounts(code, remainingAmount);

  if (order.payment_status === 'PARTIAL' && Number(order.paid_amount || 0) > 0) {
    setQrAutoStatus(
      'partial',
      `Đã nhận ${S.vnd(order.paid_amount)} — Còn thiếu ${S.vnd(remainingAmount)}`,
      'Mã VietQR đã tự cập nhật đúng số tiền còn thiếu. Vui lòng chuyển nốt phần còn lại với cùng nội dung chuyển khoản.'
    );
  } else {
    setQrAutoStatus(
      'waiting',
      'Đang tự động chờ xác nhận giao dịch từ MB Bank...',
      'Hệ thống tự động kiểm tra mỗi 3 giây. Sau khi bạn chuyển khoản thành công, đơn hàng sẽ tự động hoàn tất mà không cần thao tác thêm.'
    );
  }

  switchQrTab(method === 'EWALLET' ? 'ewallet' : 'bank');

  document.getElementById('qrPaymentModal').classList.add('open');
  document.body.style.overflow = 'hidden';
  startPaymentPolling();
}

function closeQrModal() {
  stopPaymentPolling();
  document.getElementById('qrPaymentModal').classList.remove('open');
  document.body.style.overflow = '';
}

function cancelQrPayment() {
  closeQrModal();
  const note = document.getElementById('coCancelNote');
  const btn = document.getElementById('coSubmitBtn');
  const code = pendingPaymentOrder ? (pendingPaymentOrder.invoice_code || pendingPaymentOrder.code) : '';
  if (note) {
    note.textContent = `Đã tạm đóng bước quét QR. Sản phẩm vẫn được giữ nguyên trong giỏ hàng; đơn ${code} đang chờ thanh toán. Bấm nút bên dưới để mở lại mã QR (không tạo trùng đơn).`;
    note.style.display = 'block';
  }
  if (btn) {
    btn.disabled = false;
    btn.textContent = 'Tiếp tục thanh toán';
  }
}

function showOrderSuccess(order, { isPendingTransfer = false, isAutoPaid = false } = {}) {
  const code = order.invoice_code || order.code;
  document.getElementById('checkoutFormContainer').style.display = 'none';
  document.getElementById('checkoutEmptyView').style.display = 'none';
  document.getElementById('checkoutSuccessView').style.display = 'block';

  const titleEl = document.querySelector('#checkoutSuccessView .co-success-title');
  if (titleEl) {
    titleEl.textContent = isAutoPaid ? 'Thanh toán & Đặt hàng thành công!' : 'Đặt hàng thành công!';
  }

  document.getElementById('coSuccessCode').textContent = code;
  document.getElementById('coCopySuccessCode').setAttribute('data-copy', code);
  document.getElementById('coSuccessEmail').textContent = order.customerEmail || '';

  const whEl = document.getElementById('coSuccessWarehouse');
  if (whEl) {
    whEl.textContent = order.warehouse_name ? `Kho điều phối tự động: ${order.warehouse_name}` : '';
  }

  const paidBanner = document.getElementById('coSuccessPaidBanner');
  if (paidBanner) {
    if (isAutoPaid) {
      const paidAmt = Number(order.paid_amount ?? order.total_amount ?? order.total ?? 0);
      const ptCode = order.last_payment?.payment_code ? ` (Phiếu thu ${order.last_payment.payment_code})` : '';
      paidBanner.textContent = `✓ Đã tự động xác nhận thanh toán ${S.vnd(paidAmt)} qua MB Bank / SePay${ptCode}!`;
      paidBanner.style.display = 'block';
    } else {
      paidBanner.style.display = 'none';
    }
  }

  const payNote = document.getElementById('coSuccessPayNote');
  if (payNote) {
    payNote.style.display = isPendingTransfer && !isAutoPaid ? 'block' : 'none';
  }

  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function validateForm() {
  clearAllErrors();
  const fullName = document.getElementById('coFullName').value.trim();
  const phone = document.getElementById('coPhone').value.trim().replace(/[\s.-]/g, '');
  const email = document.getElementById('coEmail').value.trim();
  const address = document.getElementById('coAddress').value.trim();
  const note = document.getElementById('coNote').value.trim();
  const paymentMethod = document.querySelector('input[name="paymentMethod"]:checked')?.value || 'COD';

  let firstBad = null;
  if (fullName.length < 2) {
    setFieldError('coFullName', 'errFullName', 'Họ và tên phải có ít nhất 2 ký tự.');
    firstBad = firstBad || 'coFullName';
  }
  if (!/^(0[35789])\d{8}$/.test(phone)) {
    setFieldError('coPhone', 'errPhone', 'Số điện thoại phải gồm 10 chữ số (bắt đầu bằng 03, 05, 07, 08, 09).');
    firstBad = firstBad || 'coPhone';
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    setFieldError('coEmail', 'errEmail', 'Địa chỉ Email không hợp lệ.');
    firstBad = firstBad || 'coEmail';
  }
  if (address.length < 5) {
    setFieldError('coAddress', 'errAddress', 'Địa chỉ nhận hàng cần chi tiết (tối thiểu 5 ký tự).');
    firstBad = firstBad || 'coAddress';
  }

  if (firstBad) {
    document.getElementById(firstBad)?.focus();
    return null;
  }
  return { fullName, phone, email, address, note, paymentMethod };
}

async function handleCheckoutSubmit(e) {
  e.preventDefault();
  const selectedMethod = document.querySelector('input[name="paymentMethod"]:checked')?.value || 'COD';
  if (pendingPaymentOrder) {
    showQrModal(pendingPaymentOrder, selectedMethod === 'EWALLET' ? 'EWALLET' : 'BANK_TRANSFER');
    return;
  }

  const formVals = validateForm();
  if (!formVals) return;

  const items = S.getCart();
  if (!items.length) {
    renderCheckoutSummary();
    return;
  }

  const sum = S.computeSummary(items);
  const submitBtn = document.getElementById('coSubmitBtn');
  submitBtn.disabled = true;
  submitBtn.textContent = 'Đang xử lý đơn hàng...';

  try {
    const resp = await fetch('/api/storefront/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer: {
          name: formVals.fullName,
          email: formVals.email,
          phone: formVals.phone,
          address: formVals.address
        },
        items: items.map((it) => ({
          sku: it.id,
          id: it.id,
          name: it.name,
          qty: Math.max(1, Number(it.qty || 1)),
          price: Number(it.priceNum || 0)
        })),
        promo_code: sum.promoCode || '',
        discount_amount: sum.discountAmount || 0,
        shipping_fee: sum.protectionFee || 0,
        payment_method: formVals.paymentMethod,
        note: formVals.note
      })
    });

    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.order) {
      throw new Error(data.error || data.message || `Không thể tạo đơn hàng (HTTP ${resp.status}).`);
    }

    const erpOrder = data.order;
    const isCod = formVals.paymentMethod === 'COD';

    const localRec = S.createOrder({
      code: erpOrder.invoice_code,
      customerName: formVals.fullName,
      email: formVals.email,
      phone: formVals.phone,
      address: formVals.address,
      note: formVals.note,
      summary: {
        ...sum,
        discountAmount: Number(erpOrder.discount_amount ?? sum.discountAmount ?? 0),
        protectionFee: Number(erpOrder.shipping_fee ?? sum.protectionFee ?? 0),
        total: Number(erpOrder.total_amount ?? sum.total ?? 0)
      },
      items,
      paymentMethod: formVals.paymentMethod,
      paymentStatus: erpOrder.payment_status || 'UNPAID',
      warehouseName: erpOrder.warehouse_name || '',
      clearCartAfter: isCod
    });

    const orderView = {
      ...erpOrder,
      code: erpOrder.invoice_code || localRec.code,
      payment_method: formVals.paymentMethod,
      customerEmail: formVals.email
    };

    if (isCod) {
      showOrderSuccess(orderView, { isPendingTransfer: false });
    } else {
      pendingPaymentOrder = orderView;
      submitBtn.disabled = false;
      submitBtn.textContent = 'Tiếp tục thanh toán';
      showQrModal(orderView, formVals.paymentMethod);
    }
  } catch (err) {
    const apiErr = document.getElementById('coApiError');
    if (apiErr) {
      apiErr.textContent = err.message || 'Không thể kết nối máy chủ đặt hàng. Vui lòng thử lại.';
      apiErr.style.display = 'block';
    }
    submitBtn.disabled = false;
    submitBtn.textContent = 'Xác nhận đặt hàng ngay';
  }
}

function copyText(text, btnEl) {
  if (!text) return;
  const finish = () => {
    if (!btnEl) return;
    const orig = btnEl.dataset.origText || btnEl.textContent;
    btnEl.dataset.origText = orig;
    btnEl.textContent = '✓ Đã sao chép';
    setTimeout(() => { btnEl.textContent = orig; }, 1800);
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(finish).catch(() => {
      fallbackCopy(text);
      finish();
    });
  } else {
    fallbackCopy(text);
    finish();
  }
}

function fallbackCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); } catch (_) {}
  ta.remove();
}

function initCheckout() {
  prefillFromUser();
  renderVoucherChips();
  updatePaymentMethodHighlight();

  const qs = new URLSearchParams(window.location.search);
  const urlVoucher = qs.get('voucher');
  if (urlVoucher) {
    applyVoucherCode(urlVoucher);
    window.history.replaceState({}, document.title, window.location.pathname);
  } else {
    renderCheckoutSummary();
  }

  document.getElementById('coProtChk')?.addEventListener('change', (e) => {
    S.setCartMeta({ shippingProtection: Boolean(e.target.checked) });
    renderCheckoutSummary();
  });

  document.getElementById('coApplyVoucherBtn')?.addEventListener('click', () => {
    applyVoucherCode(document.getElementById('coVoucherInput')?.value || '');
  });
  document.getElementById('coVoucherInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      applyVoucherCode(e.target.value);
    }
  });

  document.querySelectorAll('input[name="paymentMethod"]').forEach((r) => {
    r.addEventListener('change', updatePaymentMethodHighlight);
  });

  document.getElementById('checkoutOrderForm')?.addEventListener('submit', handleCheckoutSubmit);

  document.querySelectorAll('.qr-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchQrTab(btn.dataset.tab));
  });

  document.querySelectorAll('.ewallet-card').forEach((card) => {
    card.addEventListener('click', () => {
      activeWallet = card.dataset.wallet || 'momo';
      document.querySelectorAll('.ewallet-card').forEach((c) => c.classList.toggle('selected', c === card));
      if (currentQrOrder) {
        const code = currentQrOrder.invoice_code || currentQrOrder.code;
        const amount = displayedQrAmount || Math.max(0, Math.round(Number(currentQrOrder.debt_amount ?? currentQrOrder.total_amount ?? currentQrOrder.total ?? 0)));
        updateEwalletQr(amount, `SKYCRUMB ${code}`);
      }
    });
  });

  document.addEventListener('click', (e) => {
    const copyBtn = e.target.closest('.qr-copy-btn');
    if (copyBtn) {
      copyText(copyBtn.getAttribute('data-copy') || '', copyBtn);
    }
  });

  document.getElementById('qrCloseBtn')?.addEventListener('click', cancelQrPayment);
  document.getElementById('qrContinueLaterBtn')?.addEventListener('click', cancelQrPayment);
  document.getElementById('qrPaymentModal')?.addEventListener('click', (e) => {
    if (e.target === document.getElementById('qrPaymentModal')) cancelQrPayment();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.getElementById('qrPaymentModal')?.classList.contains('open')) {
      cancelQrPayment();
    }
  });

  document.getElementById('qrCancelHomeBtn')?.addEventListener('click', () => {
    closeQrModal();
    window.location.href = './index.html';
  });

  document.getElementById('qrCheckNowBtn')?.addEventListener('click', () => {
    checkOrderPaymentStatus({ manual: true });
  });

  window.addEventListener('beforeunload', stopPaymentPolling);

  window.addEventListener('s25:sync', () => {
    renderCheckoutSummary();
  });

  S.renderFooter(document.getElementById('s25FooterHost'));
  S.syncHeaderAuthAndWish();
}

initCheckout();
