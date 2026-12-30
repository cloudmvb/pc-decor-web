/* ============================================================================
   SKYCRUMB ERP — PURE ADMIN FORMATTERS & CSV EXPORT HELPERS
   ============================================================================ */

export function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, (m) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]
  ));
}

export function vnd(n) {
  return `${Math.round(Number(n) || 0).toLocaleString('vi-VN')}đ`;
}

export function num(n) {
  return (Number(n) || 0).toLocaleString('vi-VN');
}

export function paymentBadge(status) {
  if (status === 'PAID') return '<span class="erp-badge ok">Đã thanh toán</span>';
  if (status === 'PARTIAL') return '<span class="erp-badge warn">Thanh toán 1 phần</span>';
  return '<span class="erp-badge danger">Chưa thanh toán</span>';
}

export function fulfillmentBadge(status) {
  if (status === 'COMPLETED') return '<span class="erp-badge ok">Hoàn tất</span>';
  if (status === 'DELIVERED') return '<span class="erp-badge info">Đang vận chuyển</span>';
  return '<span class="erp-badge warn">Đang xử lý</span>';
}

export function paymentMethodLabel(method) {
  if (method === 'CASH') return 'Tiền mặt';
  if (method === 'CARD') return 'Thẻ / VNPAY';
  return 'Chuyển khoản';
}

export function cashDirectionMeta(dir) {
  switch (dir) {
    case 'RECEIPT_FROM_CUSTOMER':
      return { label: 'Thu công nợ khách hàng', shortLabel: 'Thu nợ khách', badgeClass: 'ok', flowType: 'IN', prefix: 'PT', docTitle: 'PHIẾU THU TIỀN' };
    case 'OTHER_RECEIPT':
      return { label: 'Phiếu thu khác', shortLabel: 'Thu khác', badgeClass: 'info', flowType: 'IN', prefix: 'PT', docTitle: 'PHIẾU THU TIỀN' };
    case 'PAYMENT_TO_SUPPLIER':
      return { label: 'Chi trả nhà cung cấp', shortLabel: 'Trả nhà cung cấp', badgeClass: 'warn', flowType: 'OUT', prefix: 'PC', docTitle: 'PHIẾU CHI TIỀN' };
    case 'OPERATING_EXPENSE':
      return { label: 'Chi phí vận hành', shortLabel: 'Chi vận hành', badgeClass: 'danger', flowType: 'OUT', prefix: 'PC', docTitle: 'PHIẾU CHI TIỀN' };
    default:
      return { label: dir || '---', shortLabel: dir || '---', badgeClass: 'navy', flowType: 'IN', prefix: 'GD', docTitle: 'CHỨNG TỪ QUỸ' };
  }
}

export function escapeCsvCell(val) {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function downloadCsvUtf8(filename, headers, rows) {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(','))
  ];
  const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const VN_DIGITS = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];
const VN_SCALES = ['', 'nghìn', 'triệu', 'tỷ', 'nghìn tỷ', 'triệu tỷ'];

function readThreeDigits(val, fullZero) {
  const hundreds = Math.floor(val / 100);
  const tens = Math.floor((val % 100) / 10);
  const units = val % 10;
  const parts = [];

  if (hundreds > 0 || fullZero) {
    parts.push(`${VN_DIGITS[hundreds]} trăm`);
  }
  if (tens > 1) {
    parts.push(`${VN_DIGITS[tens]} mươi`);
    if (units === 1) parts.push('mốt');
    else if (units === 4) parts.push('bốn');
    else if (units === 5) parts.push('lăm');
    else if (units > 0) parts.push(VN_DIGITS[units]);
  } else if (tens === 1) {
    parts.push('mười');
    if (units === 5) parts.push('lăm');
    else if (units > 0) parts.push(VN_DIGITS[units]);
  } else if (units > 0) {
    if (hundreds > 0 || fullZero) parts.push('linh');
    parts.push(VN_DIGITS[units]);
  }
  return parts.join(' ').trim();
}

export function readMoneyVietnamese(amount) {
  const n = Math.round(Math.abs(Number(amount) || 0));
  if (n === 0) return 'Không đồng chẵn';

  const groups = [];
  let rem = n;
  while (rem > 0) {
    groups.push(rem % 1000);
    rem = Math.floor(rem / 1000);
  }

  const out = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i];
    if (g === 0) continue;
    const isMostSignificant = i === groups.length - 1;
    const txt = readThreeDigits(g, !isMostSignificant);
    out.push(`${txt}${VN_SCALES[i] ? ` ${VN_SCALES[i]}` : ''}`);
  }
  const joined = out.join(' ').replace(/\s+/g, ' ').trim();
  const cap = joined.charAt(0).toUpperCase() + joined.slice(1);
  return `${cap} đồng chẵn`;
}
