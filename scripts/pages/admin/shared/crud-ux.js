/* ============================================================================
   SKYCRUMB ERP — SHARED CRUD UX, CUSTOM CONFIRM MODAL & MICRO-ANIMATIONS
   ============================================================================ */

export function confirmAction({
  title = 'Xác nhận thao tác',
  message = 'Bạn có chắc muốn thực hiện thao tác này?',
  detail = '',
  confirmText = 'Xác nhận',
  cancelText = 'Hủy',
  variant = 'danger'
} = {}) {
  const modal = document.getElementById('adminConfirmModal');
  if (!modal) {
    return Promise.resolve(window.confirm(message));
  }

  const titleEl = document.getElementById('adminConfirmTitle');
  const msgEl = document.getElementById('adminConfirmMessage');
  const detailEl = document.getElementById('adminConfirmDetail');
  const okBtn = document.getElementById('adminConfirmOk');
  const cancelBtn = document.getElementById('adminConfirmCancel');
  const closeBtn = document.getElementById('adminConfirmClose');

  if (titleEl) titleEl.textContent = title;
  if (msgEl) msgEl.textContent = message;
  if (detailEl) {
    detailEl.textContent = detail;
    detailEl.style.display = detail ? 'block' : 'none';
  }
  if (okBtn) {
    okBtn.textContent = confirmText;
    okBtn.className = `erp-btn ${variant === 'danger' ? 'erp-btn-danger-solid' : variant === 'ok' ? 'erp-btn-ok' : 'erp-btn-primary'}`;
  }
  if (cancelBtn) cancelBtn.textContent = cancelText;

  modal.classList.add('open');

  return new Promise((resolve) => {
    let settled = false;
    const cleanup = (answer) => {
      if (settled) return;
      settled = true;
      modal.classList.remove('open');
      okBtn?.removeEventListener('click', onOk);
      cancelBtn?.removeEventListener('click', onCancel);
      closeBtn?.removeEventListener('click', onCancel);
      modal.removeEventListener('click', onBackdrop);
      document.removeEventListener('keydown', onKeyDown);
      resolve(answer);
    };

    const onOk = () => cleanup(true);
    const onCancel = () => cleanup(false);
    const onBackdrop = (e) => {
      if (e.target === modal) cleanup(false);
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        cleanup(false);
      }
    };

    okBtn?.addEventListener('click', onOk);
    cancelBtn?.addEventListener('click', onCancel);
    closeBtn?.addEventListener('click', onCancel);
    modal.addEventListener('click', onBackdrop);
    document.addEventListener('keydown', onKeyDown);
    setTimeout(() => cancelBtn?.focus(), 20);
  });
}

export async function withButtonLoading(btn, loadingText, fn) {
  if (!btn) return await fn();
  const prevHtml = btn.innerHTML;
  const prevDisabled = btn.disabled;
  btn.disabled = true;
  btn.classList.add('is-loading');
  btn.innerHTML = `<span class="erp-btn-spinner" aria-hidden="true"></span><span>${loadingText || 'Đang xử lý...'}</span>`;
  try {
    return await fn();
  } finally {
    btn.classList.remove('is-loading');
    btn.innerHTML = prevHtml;
    btn.disabled = prevDisabled;
  }
}

export function setFormEditState(cardEl, { editing = false, label = '', onCancel = null } = {}) {
  if (!cardEl) return;
  cardEl.classList.toggle('erp-card-editing', Boolean(editing));
  const head = cardEl.querySelector('.admin-card-head');
  let pill = head?.querySelector('.erp-edit-mode-pill');

  if (editing) {
    if (head && !pill) {
      pill = document.createElement('div');
      pill.className = 'erp-edit-mode-pill';
      head.appendChild(pill);
    }
    if (pill) {
      pill.innerHTML = `<span>${label || 'Đang chỉnh sửa'}</span><button type="button" class="erp-edit-cancel-x" title="Thoát chế độ sửa (Esc)">&times; Hủy sửa</button>`;
      pill.querySelector('.erp-edit-cancel-x').onclick = () => {
        if (typeof onCancel === 'function') onCancel();
      };
    }
    if (cardEl._erpEscHandler) {
      document.removeEventListener('keydown', cardEl._erpEscHandler);
    }
    if (typeof onCancel === 'function') {
      cardEl._erpEscHandler = (e) => {
        if (e.key === 'Escape' && !document.querySelector('.admin-modal-overlay.open')) {
          onCancel();
        }
      };
      document.addEventListener('keydown', cardEl._erpEscHandler);
    }
    cardEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } else {
    if (pill) pill.remove();
    if (cardEl._erpEscHandler) {
      document.removeEventListener('keydown', cardEl._erpEscHandler);
      cardEl._erpEscHandler = null;
    }
  }
}

export function flashTableRow(tbody, selector, kind = 'ok') {
  if (!tbody || !selector) return;
  const row = tbody.querySelector(selector);
  if (!row) return;
  const cls = kind === 'warn' ? 'erp-row-flash-warn' : 'erp-row-flash';
  row.classList.remove('erp-row-flash', 'erp-row-flash-warn');
  void row.offsetWidth;
  row.classList.add(cls);
  setTimeout(() => row.classList.remove(cls), 1600);
}

export function animateRowDelete(rowEl) {
  if (!rowEl) return Promise.resolve();
  rowEl.classList.add('erp-row-deleting');
  return new Promise((resolve) => setTimeout(resolve, 210));
}

export function bindEnterSearch(inputEl, onSearch) {
  if (!inputEl || typeof onSearch !== 'function' || inputEl._erpEnterBound) return;
  inputEl._erpEnterBound = true;
  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      onSearch();
    }
  });
}

export function clearFormFieldErrors(formEl) {
  if (!formEl) return;
  formEl.querySelectorAll('.is-invalid').forEach((el) => el.classList.remove('is-invalid'));
  formEl.querySelectorAll('.erp-field-err-msg').forEach((el) => el.remove());
}

export function markFieldInvalid(inputEl, message = '') {
  if (!inputEl) return;
  inputEl.classList.add('is-invalid');
  const wrap = inputEl.closest('.admin-field') || inputEl.parentElement;
  if (wrap && message) {
    wrap.querySelectorAll('.erp-field-err-msg').forEach((el) => el.remove());
    const errDiv = document.createElement('div');
    errDiv.className = 'erp-field-err-msg';
    errDiv.textContent = message;
    wrap.appendChild(errDiv);
  }
  if (!inputEl._erpClearInvalidBound) {
    inputEl._erpClearInvalidBound = true;
    const clearThis = () => {
      inputEl.classList.remove('is-invalid');
      const box = inputEl.closest('.admin-field') || inputEl.parentElement;
      box?.querySelectorAll('.erp-field-err-msg').forEach((el) => el.remove());
    };
    inputEl.addEventListener('input', clearThis);
    inputEl.addEventListener('change', clearThis);
  }
}

export function applyApiFieldErrors(formEl, err, fieldSelectorMap = {}) {
  if (!formEl) return 0;
  clearFormFieldErrors(formEl);
  const details = err?.data?.details;
  if (!details) return 0;

  let focused = null;
  let count = 0;

  const dupFields = Array.isArray(details.duplicate_fields) ? details.duplicate_fields : [];
  for (const d of dupFields) {
    const sel = fieldSelectorMap[d.field];
    const inp = sel ? formEl.querySelector(sel) : null;
    if (!inp) continue;
    const owner = d.conflict_record ? ` (${d.conflict_record})` : '';
    const msg = `Trùng ${d.label || d.field}${d.value ? ` "${d.value}"` : ''}${owner}`;
    markFieldInvalid(inp, msg);
    if (!focused) focused = inp;
    count += 1;
  }

  const priceFields = Array.isArray(details.fields) ? details.fields : [];
  for (let i = 0; i < priceFields.length; i++) {
    const sel = fieldSelectorMap[priceFields[i]];
    const inp = sel ? formEl.querySelector(sel) : null;
    if (!inp) continue;
    markFieldInvalid(inp, i === 0 ? (err.message || 'Giá trị không hợp lệ') : '');
    if (!focused) focused = inp;
    count += 1;
  }

  if (focused) {
    try {
      focused.scrollIntoView({ behavior: 'smooth', block: 'center' });
      focused.focus();
    } catch (_) {}
  }
  return count;
}
