/* ============================================================================
   SKYCRUMB ERP — SHARED API CLIENT, STATE CACHE & MODAL HELPERS
   ============================================================================ */

import {
  esc,
  vnd,
  num,
  paymentBadge,
  fulfillmentBadge,
  paymentMethodLabel,
  cashDirectionMeta,
  escapeCsvCell,
  downloadCsvUtf8,
  readMoneyVietnamese
} from './shared/formatters.js';
import {
  buildXlsxWorkbook,
  downloadXlsxWorkbook
} from './shared/xlsx-workbook.js';
import {
  parseVndInput,
  formatVndInput,
  validateVndAmount,
  clampNumericValue,
  computePosChange,
  attachMoneyInput,
  setMoneyInputValue,
  getMoneyInputValue,
  disableNumberWheelScroll
} from './shared/form-inputs.js';
import {
  confirmAction,
  withButtonLoading,
  setFormEditState,
  flashTableRow,
  animateRowDelete,
  bindEnterSearch,
  clearFormFieldErrors,
  markFieldInvalid,
  applyApiFieldErrors
} from './shared/crud-ux.js';

export {
  esc,
  vnd,
  num,
  paymentBadge,
  fulfillmentBadge,
  paymentMethodLabel,
  cashDirectionMeta,
  escapeCsvCell,
  downloadCsvUtf8,
  buildXlsxWorkbook,
  downloadXlsxWorkbook,
  readMoneyVietnamese,
  parseVndInput,
  formatVndInput,
  validateVndAmount,
  clampNumericValue,
  computePosChange,
  attachMoneyInput,
  setMoneyInputValue,
  getMoneyInputValue,
  disableNumberWheelScroll,
  confirmAction,
  withButtonLoading,
  setFormEditState,
  flashTableRow,
  animateRowDelete,
  bindEnterSearch,
  clearFormFieldErrors,
  markFieldInvalid,
  applyApiFieldErrors
};

export const ERP = {
  user: null,
  meta: {
    db_client: 'sqlite',
    roles: [],
    warehouses: [],
    categories: [],
    suppliers: []
  },
  productsCache: [],
  customersCache: [],
  suppliersCache: [],
  activeTab: 'analytics',
  switchTab: null
};

export function getToken() {
  return (window.S25 && window.S25.getToken && window.S25.getToken()) || localStorage.getItem('skycrumb_erp_token_v1') || '';
}

export function hasPerm(perms) {
  const u = ERP.user;
  if (!u || !u.is_staff) return false;
  if (u.role_code === 'ADMIN' || (u.permissions || []).includes('ALL')) return true;
  const list = Array.isArray(perms) ? perms : [perms];
  return list.some((p) => !p || (u.permissions || []).includes(p));
}

export function showToast(message, type = 'ok') {
  const host = document.getElementById('adminToastHost');
  if (!host) return;
  while (host.children.length >= 3) host.firstElementChild.remove();
  const el = document.createElement('div');
  el.className = `admin-toast ${type}`;
  el.textContent = message;
  host.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 3000);
}

export async function apiFetch(url, options = {}) {
  const token = getToken();
  const headers = {
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {})
  };
  const resp = await fetch(url, {
    ...options,
    headers,
    signal: options.signal,
    body: options.body && typeof options.body !== 'string' ? JSON.stringify(options.body) : options.body
  });
  let data = {};
  try { data = await resp.json(); } catch (_) {}
  if (resp.status === 401) {
    if (window.S25 && window.S25.logoutUser) window.S25.logoutUser();
    window.location.href = './login.html?next=admin.html';
    throw new Error('Phiên đăng nhập đã hết hạn.');
  }
  if (!resp.ok) {
    const err = new Error(data.error || 'Không thể xử lý yêu cầu. Vui lòng thử lại.');
    err.status = resp.status;
    err.data = data;
    throw err;
  }
  return data;
}

export async function refreshMeta() {
  const meta = await apiFetch('/api/meta');
  ERP.meta = meta;
  ERP.suppliersCache = meta.suppliers || [];
  return meta;
}

export async function refreshProductsCache() {
  const res = await apiFetch('/api/products');
  ERP.productsCache = res.items || [];
  return ERP.productsCache;
}

export async function refreshCustomersCache() {
  const res = await apiFetch('/api/customers');
  ERP.customersCache = res.items || [];
  return ERP.customersCache;
}

export async function refreshSuppliersCache() {
  const res = await apiFetch('/api/suppliers');
  ERP.suppliersCache = res.items || [];
  return ERP.suppliersCache;
}

export function setBanner(elId, type, msg) {
  const el = document.getElementById(elId);
  if (!el) return;
  if (!msg) {
    el.className = 'erp-alert-banner';
    el.textContent = '';
    return;
  }
  el.className = `erp-alert-banner show ${type}`;
  el.textContent = msg;
}

export function openDetailModal(title, htmlContent) {
  const modal = document.getElementById('adminDetailModal');
  document.getElementById('adminDetailTitle').textContent = title;
  document.getElementById('adminDetailBody').innerHTML = htmlContent;
  modal.classList.add('open');
}

export function closeDetailModal() {
  document.getElementById('adminDetailModal')?.classList.remove('open');
}

export function openPaymentModal({ direction, entityId, entityName, currentDebt, refId = null, refCode = '', onDone }) {
  const modal = document.getElementById('adminPaymentModal');
  const isCust = direction === 'RECEIPT_FROM_CUSTOMER';
  document.getElementById('adminPayTitle').textContent = isCust ? 'Thu hồi Công nợ Khách hàng' : 'Thanh toán Công nợ Nhà cung cấp';
  const maxDebt = Math.max(1, Math.round(Number(currentDebt) || 0));
  const body = document.getElementById('adminPayBody');
  body.innerHTML = `
    <div id="payModalErr" class="erp-alert-banner"></div>
    <form id="erpPayForm" style="display:flex;flex-direction:column;gap:12px;">
      <div style="padding:12px;border-radius:10px;background:#f0f9ff;border:1px solid #bae6fd;font-size:0.82rem;">
        <div><b>${isCust ? 'Khách hàng' : 'Nhà cung cấp'}:</b> ${esc(entityName)}</div>
        ${refCode ? `<div><b>Chứng từ áp dụng:</b> ${esc(refCode)}</div>` : ''}
        <div style="margin-top:4px;"><b>Số dư công nợ hiện tại:</b> <span style="color:#be123c;font-weight:800;">${vnd(currentDebt)}</span></div>
      </div>
      <div class="admin-field">
        <label>Số tiền ${isCust ? 'thu' : 'chi trả'} (VNĐ) <span class="req">*</span></label>
        <input type="text" id="payModalAmount" class="admin-input" value="${formatVndInput(maxDebt)}" required />
      </div>
      <div class="admin-field">
        <label>Phương thức thanh toán</label>
        <select id="payModalMethod" class="admin-select">
          <option value="BANK_TRANSFER">Chuyển khoản Ngân hàng</option>
          <option value="CASH">Tiền mặt tại quầy</option>
          <option value="CARD">Thẻ / VNPAY</option>
        </select>
      </div>
      <div class="admin-field">
        <label>Ghi chú chứng từ</label>
        <input type="text" id="payModalNote" class="admin-input" value="${esc(refCode ? `Thanh toán cho ${refCode}` : `Đối trừ công nợ ${entityName}`)}" />
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:6px;">
        <button type="button" class="erp-btn erp-btn-outline" id="payModalCancelBtn">Hủy</button>
        <button type="submit" class="erp-btn erp-btn-ok" id="payModalSubmitBtn">Xác nhận Ghi sổ</button>
      </div>
    </form>
  `;
  modal.classList.add('open');

  const amtEl = document.getElementById('payModalAmount');
  attachMoneyInput(amtEl, {
    min: 1,
    max: maxDebt,
    showWords: true,
    quickChips: [
      { label: '50% nợ', value: () => Math.max(1, Math.round(maxDebt / 2)) },
      { label: 'Đủ 100% nợ', value: () => maxDebt }
    ]
  });

  document.getElementById('payModalCancelBtn').onclick = () => modal.classList.remove('open');
  document.getElementById('erpPayForm').onsubmit = async (e) => {
    e.preventDefault();
    setBanner('payModalErr', '', '');
    const check = validateVndAmount(amtEl.value, { required: true, min: 1, max: maxDebt, label: 'Số tiền thanh toán' });
    if (!check.ok) {
      setBanner('payModalErr', 'err', check.error);
      amtEl.focus();
      return;
    }
    const payment_method = document.getElementById('payModalMethod').value;
    const note = document.getElementById('payModalNote').value.trim();
    const btn = document.getElementById('payModalSubmitBtn');
    await withButtonLoading(btn, 'Đang ghi sổ...', async () => {
      try {
        const payload = {
          tx_direction: direction,
          amount: check.value,
          payment_method,
          note,
          ...(isCust ? { customer_id: entityId, invoice_id: refId } : { supplier_id: entityId, receipt_id: refId })
        };
        const res = await apiFetch('/api/payments', { method: 'POST', body: payload });
        showToast(res.message || 'Đã ghi nhận thanh toán công nợ.', 'ok');
        modal.classList.remove('open');
        if (onDone) await onDone();
      } catch (err) {
        setBanner('payModalErr', 'err', err.message);
      }
    });
  };
}

export function bindSharedModals() {
  document.getElementById('adminDetailCloseBtn')?.addEventListener('click', closeDetailModal);
  document.getElementById('adminDetailCloseFoot')?.addEventListener('click', closeDetailModal);
  document.getElementById('adminDetailPrintBtn')?.addEventListener('click', () => window.print());
  document.getElementById('adminDetailModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'adminDetailModal') closeDetailModal();
  });
  document.getElementById('adminPayCloseBtn')?.addEventListener('click', () => {
    document.getElementById('adminPaymentModal')?.classList.remove('open');
  });
  document.getElementById('adminPaymentModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'adminPaymentModal') e.target.classList.remove('open');
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeDetailModal();
      document.getElementById('adminPaymentModal')?.classList.remove('open');
    }
  });
}
