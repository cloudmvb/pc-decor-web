/* ============================================================================
   SKYCRUMB ERP — SMART VND MONEY INPUTS, SHORTHAND PARSER & NUMERIC GUARDS
   ============================================================================ */

import { esc, readMoneyVietnamese } from './formatters.js';

/**
 * Parses Vietnamese currency inputs including formatted dots/commas and shorthands:
 * e.g. "15.000.000", "15,000,000 đ", "500k", "1.5tr", "1,5tr", "2m", "1.2tỷ".
 * Returns null for empty strings, or NaN for invalid inputs.
 */
export function parseVndInput(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? Math.round(raw) : NaN;

  let s = String(raw).trim().toLowerCase();
  if (!s) return null;

  s = s.replace(/đ|vnđ|vnd/gi, '').trim();
  if (!s) return null;

  const shortMatch = s.match(/^(-?\d+(?:[.,]\d+)?)\s*(k|nghin|ngan|tr|trieu|m|ty|tỷ|b)$/i);
  if (shortMatch) {
    const base = Number(shortMatch[1].replace(',', '.'));
    if (!Number.isFinite(base)) return NaN;
    const unit = shortMatch[2].toLowerCase();
    let mult = 1;
    if (unit === 'k' || unit === 'nghin' || unit === 'ngan') mult = 1000;
    else if (unit === 'tr' || unit === 'trieu' || unit === 'm') mult = 1000000;
    else if (unit === 'ty' || unit === 'tỷ' || unit === 'b') mult = 1000000000;
    return Math.round(base * mult);
  }

  const normalized = s.replace(/[\s._,]/g, '');
  if (!/^-?\d+$/.test(normalized)) return NaN;
  const numVal = Number(normalized);
  return Number.isSafeInteger(numVal) ? numVal : NaN;
}

export function formatVndInput(value) {
  if (value === null || value === undefined || value === '') return '';
  const n = typeof value === 'number' ? value : parseVndInput(value);
  if (n === null || !Number.isFinite(n)) return '';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  return sign + String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

export function validateVndAmount(raw, { required = false, min = 0, max = Infinity, label = 'Số tiền' } = {}) {
  const parsed = typeof raw === 'number' ? (Number.isFinite(raw) ? Math.round(raw) : NaN) : parseVndInput(raw);
  if (parsed === null) {
    if (required) return { ok: false, value: null, error: `${label} không được để trống.` };
    return { ok: true, value: null, error: '' };
  }
  if (!Number.isFinite(parsed)) {
    return { ok: false, value: null, error: `${label} không đúng định dạng số.` };
  }
  if (parsed < min) {
    return { ok: false, value: parsed, error: `${label} phải lớn hơn hoặc bằng ${formatVndInput(min)}đ.` };
  }
  if (Number.isFinite(max) && parsed > max) {
    return { ok: false, value: parsed, error: `${label} không được vượt quá ${formatVndInput(max)}đ.` };
  }
  return { ok: true, value: parsed, error: '' };
}

export function clampNumericValue(raw, { min = 0, max = Infinity, integer = false, fallback = 0 } = {}) {
  let n = typeof raw === 'number' ? raw : parseVndInput(raw);
  if (n === null || !Number.isFinite(n)) return fallback;
  if (integer) n = Math.round(n);
  if (n < min) n = min;
  if (Number.isFinite(max) && n > max) n = max;
  return n;
}

export function computePosChange(totalAmount, cashReceived) {
  const total = Math.max(0, Math.round(Number(totalAmount) || 0));
  if (cashReceived === null || cashReceived === undefined || cashReceived === '') {
    return { sufficient: false, change: 0, missing: total };
  }
  const received = typeof cashReceived === 'number' ? cashReceived : parseVndInput(cashReceived);
  if (received === null || !Number.isFinite(received)) {
    return { sufficient: false, change: 0, missing: total };
  }
  if (received >= total) {
    return { sufficient: true, change: received - total, missing: 0 };
  }
  return { sufficient: false, change: 0, missing: total - received };
}

export function disableNumberWheelScroll(rootEl) {
  if (!rootEl) return;
  rootEl.querySelectorAll('input[type="number"], input.erp-money-input').forEach((inp) => {
    if (inp._erpWheelGuarded) return;
    inp._erpWheelGuarded = true;
    inp.addEventListener('wheel', (e) => {
      if (document.activeElement === inp) {
        e.preventDefault();
      }
    }, { passive: false });
  });
}

export function getMoneyInputValue(el, fallback = 0) {
  if (!el) return fallback;
  const parsed = parseVndInput(el.value);
  if (parsed === null || !Number.isFinite(parsed)) return fallback;
  return parsed;
}

export function setMoneyInputValue(el, amount) {
  if (!el) return;
  if (amount === null || amount === undefined || amount === '') {
    el.value = '';
  } else {
    el.value = formatVndInput(amount);
  }
  if (typeof el._erpSyncMoneyHint === 'function') {
    el._erpSyncMoneyHint();
  }
}

/**
 * Enhances an <input> element into a smart Vietnamese currency field:
 * - Converts type to text + inputmode="numeric"
 * - Live formats thousands dots while keeping caret aligned
 * - Resolves shorthand suffixes (500k, 1.5tr, 2m, 1.2ty) on blur/Enter
 * - Displays Vietnamese text preview and optional quick denomination chips
 */
export function attachMoneyInput(el, {
  allowEmpty = false,
  emptyHint = '',
  min = 0,
  max = Infinity,
  showWords = true,
  quickChips = null,
  onValueChange = null
} = {}) {
  if (!el) return null;

  const opts = { allowEmpty, emptyHint, min, max, showWords, quickChips, onValueChange };
  el._erpMoneyOpts = opts;

  if (!el._erpMoneyInitialized) {
    el._erpMoneyInitialized = true;
    if (el.type === 'number') el.type = 'text';
    el.inputMode = 'numeric';
    el.autocomplete = 'off';
    el.classList.add('erp-money-input');

    disableNumberWheelScroll(el.parentElement || el);

    const mountContainer = el.closest('.admin-field') || el.parentElement;
    let wordsEl = null;
    if (opts.showWords && mountContainer) {
      wordsEl = document.createElement('div');
      wordsEl.className = 'erp-money-words';
      mountContainer.appendChild(wordsEl);
    }

    let chipsEl = null;
    if (Array.isArray(opts.quickChips) && opts.quickChips.length && mountContainer) {
      chipsEl = document.createElement('div');
      chipsEl.className = 'erp-money-chips';
      chipsEl.innerHTML = opts.quickChips.map((ch, idx) => (
        `<button type="button" class="erp-money-chip" data-chip-idx="${idx}">${esc(ch.label)}</button>`
      )).join('');
      mountContainer.appendChild(chipsEl);
      chipsEl.querySelectorAll('.erp-money-chip').forEach((btn) => {
        btn.addEventListener('click', () => {
          const curOpts = el._erpMoneyOpts || opts;
          const chip = curOpts.quickChips?.[Number(btn.dataset.chipIdx)];
          if (!chip) return;
          let nextVal = 0;
          if (typeof chip.value === 'function') nextVal = chip.value(getMoneyInputValue(el, 0));
          else if (chip.value !== undefined) nextVal = chip.value;
          else if (chip.delta !== undefined) nextVal = getMoneyInputValue(el, 0) + Number(chip.delta || 0);
          const bounded = chip.clear ? '' : clampNumericValue(nextVal, { min: curOpts.min, max: curOpts.max, integer: true });
          setMoneyInputValue(el, bounded);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          if (typeof curOpts.onValueChange === 'function') {
            curOpts.onValueChange(bounded === '' ? null : bounded);
          }
        });
      });
    }

    const syncHint = () => {
      const curOpts = el._erpMoneyOpts || opts;
      const val = parseVndInput(el.value);
      el.classList.remove('is-invalid');
      if (val === null) {
        if (wordsEl) wordsEl.textContent = curOpts.emptyHint || '';
        return;
      }
      if (!Number.isFinite(val) || val < curOpts.min || (Number.isFinite(curOpts.max) && val > curOpts.max)) {
        el.classList.add('is-invalid');
        if (wordsEl) {
          wordsEl.textContent = !Number.isFinite(val)
            ? 'Định dạng không hợp lệ (hỗ trợ số hoặc 500k, 1.5tr)'
            : val < curOpts.min
              ? `Tối thiểu ${formatVndInput(curOpts.min)}đ`
              : `Tối đa ${formatVndInput(curOpts.max)}đ`;
        }
        return;
      }
      if (wordsEl) {
        wordsEl.textContent = readMoneyVietnamese(val);
      }
    };

    el._erpSyncMoneyHint = syncHint;

    const commitFormatted = (notify = false) => {
      const curOpts = el._erpMoneyOpts || opts;
      const parsed = parseVndInput(el.value);
      if (parsed === null) {
        if (!curOpts.allowEmpty) {
          const fallback = Math.max(0, curOpts.min || 0);
          el.value = formatVndInput(fallback);
        }
        syncHint();
        if (notify && typeof curOpts.onValueChange === 'function') {
          curOpts.onValueChange(parseVndInput(el.value));
        }
        return;
      }
      if (Number.isFinite(parsed)) {
        const clamped = clampNumericValue(parsed, { min: curOpts.min, max: curOpts.max, integer: true });
        el.value = formatVndInput(clamped);
        syncHint();
        if (notify && typeof curOpts.onValueChange === 'function') {
          curOpts.onValueChange(clamped);
        }
      } else {
        syncHint();
      }
    };

    el.addEventListener('input', () => {
      const curOpts = el._erpMoneyOpts || opts;
      const raw = el.value;
      // Defer formatting while user types shorthand suffixes like 500k or 1.5tr
      if (/[a-zA-Z]/.test(raw)) {
        syncHint();
        const maybe = parseVndInput(raw);
        if (typeof curOpts.onValueChange === 'function' && Number.isFinite(maybe)) {
          curOpts.onValueChange(maybe);
        }
        return;
      }

      const caret = el.selectionStart ?? raw.length;
      const digitsBefore = raw.slice(0, caret).replace(/\D/g, '').length;
      const digitsOnly = raw.replace(/\D/g, '');
      if (!digitsOnly) {
        el.value = '';
        syncHint();
        if (typeof curOpts.onValueChange === 'function') curOpts.onValueChange(null);
        return;
      }

      const numVal = Number(digitsOnly);
      const formatted = formatVndInput(numVal);
      el.value = formatted;

      // Restore caret after the same Nth digit
      if (document.activeElement === el) {
        let seen = 0;
        let nextPos = formatted.length;
        for (let i = 0; i < formatted.length; i++) {
          if (/\d/.test(formatted[i])) seen += 1;
          if (seen === digitsBefore) {
            nextPos = i + 1;
            break;
          }
        }
        if (digitsBefore === 0) nextPos = 0;
        try { el.setSelectionRange(nextPos, nextPos); } catch (_) {}
      }

      syncHint();
      if (typeof curOpts.onValueChange === 'function') {
        curOpts.onValueChange(numVal);
      }
    });

    el.addEventListener('blur', () => commitFormatted(true));
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && /[a-zA-Z]/.test(el.value)) {
        e.preventDefault();
        commitFormatted(true);
      }
    });
  }

  // Format initial value cleanly
  if (el.value !== '') {
    const initialParsed = parseVndInput(el.value);
    if (Number.isFinite(initialParsed)) {
      el.value = formatVndInput(initialParsed);
    }
  }
  if (typeof el._erpSyncMoneyHint === 'function') el._erpSyncMoneyHint();
  return el;
}
