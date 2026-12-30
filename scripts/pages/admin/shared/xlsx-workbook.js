/* ============================================================================
   SKYCRUMB ERP — PURE OOXML (.xlsx) MULTI-SHEET WORKBOOK BUILDER (DEEP MODULE)
   Zero-dependency binary ZIP (STORE + CRC-32) & SpreadsheetML generator.
   Works cleanly in Browser (Blob download) and Node.js (Uint8Array verification).
   ============================================================================ */

const UTF8_ENC = new TextEncoder();

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function toDosDateTime(dateInput) {
  const d = dateInput instanceof Date && !Number.isNaN(dateInput.getTime()) ? dateInput : new Date();
  const yr = Math.max(1980, d.getFullYear());
  const dosTime = ((d.getHours() & 0x1F) << 11) | ((d.getMinutes() & 0x3F) << 5) | ((d.getSeconds() >> 1) & 0x1F);
  const dosDate = (((yr - 1980) & 0x7F) << 9) | (((d.getMonth() + 1) & 0x0F) << 5) | (d.getDate() & 0x1F);
  return { dosTime, dosDate };
}

function buildZipArchive(entries, dateInput) {
  const { dosTime, dosDate } = toDosDateTime(dateInput);
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = UTF8_ENC.encode(entry.name);
    const dataBytes = entry.bytes instanceof Uint8Array ? entry.bytes : UTF8_ENC.encode(String(entry.bytes ?? ''));
    const crc = crc32(dataBytes);

    const lfh = new Uint8Array(30 + nameBytes.length);
    const ldv = new DataView(lfh.buffer);
    ldv.setUint32(0, 0x04034B50, true); // Local file header signature
    ldv.setUint16(4, 20, true); // Version needed to extract (2.0)
    ldv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    ldv.setUint16(8, 0, true); // STORE (no compression)
    ldv.setUint16(10, dosTime, true);
    ldv.setUint16(12, dosDate, true);
    ldv.setUint32(14, crc, true);
    ldv.setUint32(18, dataBytes.length, true);
    ldv.setUint32(22, dataBytes.length, true);
    ldv.setUint16(26, nameBytes.length, true);
    ldv.setUint16(28, 0, true);
    lfh.set(nameBytes, 30);

    const cdh = new Uint8Array(46 + nameBytes.length);
    const cdv = new DataView(cdh.buffer);
    cdv.setUint32(0, 0x02014B50, true); // Central directory header signature
    cdv.setUint16(4, 20, true); // Version made by
    cdv.setUint16(6, 20, true); // Version needed
    cdv.setUint16(8, 0x0800, true); // UTF-8 flag
    cdv.setUint16(10, 0, true); // STORE
    cdv.setUint16(12, dosTime, true);
    cdv.setUint16(14, dosDate, true);
    cdv.setUint32(16, crc, true);
    cdv.setUint32(20, dataBytes.length, true);
    cdv.setUint32(24, dataBytes.length, true);
    cdv.setUint16(28, nameBytes.length, true);
    cdv.setUint16(30, 0, true);
    cdv.setUint16(32, 0, true);
    cdv.setUint16(34, 0, true);
    cdv.setUint16(36, 0, true);
    cdv.setUint32(38, 0, true);
    cdv.setUint32(42, offset, true);
    cdh.set(nameBytes, 46);

    localChunks.push(lfh, dataBytes);
    centralChunks.push(cdh);
    offset += lfh.length + dataBytes.length;
  }

  const cdOffset = offset;
  let cdSize = 0;
  for (const ch of centralChunks) cdSize += ch.length;

  const eocd = new Uint8Array(22);
  const edv = new DataView(eocd.buffer);
  edv.setUint32(0, 0x06054B50, true);
  edv.setUint16(4, 0, true);
  edv.setUint16(6, 0, true);
  edv.setUint16(8, entries.length, true);
  edv.setUint16(10, entries.length, true);
  edv.setUint32(12, cdSize, true);
  edv.setUint32(16, cdOffset, true);
  edv.setUint16(20, 0, true);

  const out = new Uint8Array(offset + cdSize + eocd.length);
  let cursor = 0;
  for (const c of localChunks) {
    out.set(c, cursor);
    cursor += c.length;
  }
  for (const c of centralChunks) {
    out.set(c, cursor);
    cursor += c.length;
  }
  out.set(eocd, cursor);
  return out;
}

function stripIllegalXmlChars(str) {
  return String(str ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
}

function escXml(str) {
  return stripIllegalXmlChars(str).replace(/[&<>"']/g, (m) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[m]
  ));
}

function colLetters(colIdxZero) {
  let n = colIdxZero + 1;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function sanitizeSheetName(raw, usedSet) {
  let base = stripIllegalXmlChars(raw || 'BaoCao')
    .replace(/[:\\/?*\[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!base) base = 'Sheet';
  base = base.slice(0, 31).trim();

  let candidate = base;
  let seq = 2;
  while (usedSet.has(candidate.toLowerCase())) {
    const suffix = ` (${seq++})`;
    candidate = `${base.slice(0, Math.max(1, 31 - suffix.length)).trim()}${suffix}`;
  }
  usedSet.add(candidate.toLowerCase());
  return candidate;
}

// Style indices matching buildStylesXml() cellXfs order
const SX = {
  DEFAULT: 0,
  TITLE_BANNER: 1,
  SUBTITLE_BAR: 2,
  KPI_LABEL: 3,
  KPI_VAL_TEXT: 4,
  KPI_VAL_VND: 5,
  KPI_VAL_INT: 6,
  KPI_VAL_PCT: 7,
  KPI_VAL_OK_VND: 8,
  KPI_VAL_OK_PCT: 9,
  KPI_VAL_WARN_VND: 10,
  KPI_VAL_WARN_PCT: 11,
  KPI_VAL_DANGER_VND: 12,
  KPI_VAL_DANGER_PCT: 13,
  TH: 14,
  EVEN_TEXT: 15,
  ODD_TEXT: 16,
  EVEN_DATE: 17,
  ODD_DATE: 18,
  EVEN_INT: 19,
  ODD_INT: 20,
  EVEN_VND: 21,
  ODD_VND: 22,
  EVEN_PCT: 23,
  ODD_PCT: 24,
  TONE_OK_TEXT: 25,
  TONE_OK_VND: 26,
  TONE_OK_INT: 27,
  TONE_OK_PCT: 28,
  TONE_WARN_TEXT: 29,
  TONE_WARN_VND: 30,
  TONE_WARN_INT: 31,
  TONE_WARN_PCT: 32,
  TONE_DANGER_TEXT: 33,
  TONE_DANGER_VND: 34,
  TONE_DANGER_INT: 35,
  TONE_DANGER_PCT: 36,
  TOTAL_LABEL: 37,
  TOTAL_TEXT: 38,
  TOTAL_INT: 39,
  TOTAL_VND: 40,
  TOTAL_PCT: 41,
  EMPTY_MSG: 42
};

function buildStylesXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="3">
    <numFmt numFmtId="164" formatCode="#,##0&quot; ₫&quot;;-#,##0&quot; ₫&quot;;0&quot; ₫&quot;"/>
    <numFmt numFmtId="165" formatCode="#,##0"/>
    <numFmt numFmtId="166" formatCode="0.0%"/>
  </numFmts>
  <fonts count="15">
    <font><sz val="10.5"/><color rgb="FF0F172A"/><name val="Segoe UI"/></font>
    <font><b/><sz val="10.5"/><color rgb="FF0F172A"/><name val="Segoe UI"/></font>
    <font><b/><sz val="14"/><color rgb="FFFFFFFF"/><name val="Segoe UI"/></font>
    <font><i/><sz val="9.5"/><color rgb="FF1E3A5F"/><name val="Segoe UI"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Segoe UI"/></font>
    <font><b/><sz val="8.5"/><color rgb="FF475569"/><name val="Segoe UI"/></font>
    <font><b/><sz val="11"/><color rgb="FF0369A1"/><name val="Segoe UI"/></font>
    <font><b/><sz val="11"/><color rgb="FF047857"/><name val="Segoe UI"/></font>
    <font><b/><sz val="11"/><color rgb="FFB45309"/><name val="Segoe UI"/></font>
    <font><b/><sz val="11"/><color rgb="FFBE123C"/><name val="Segoe UI"/></font>
    <font><b/><sz val="10"/><color rgb="FF047857"/><name val="Segoe UI"/></font>
    <font><b/><sz val="10"/><color rgb="FFB45309"/><name val="Segoe UI"/></font>
    <font><b/><sz val="10"/><color rgb="FFBE123C"/><name val="Segoe UI"/></font>
    <font><b/><sz val="10.5"/><color rgb="FF071A33"/><name val="Segoe UI"/></font>
    <font><i/><sz val="10"/><color rgb="FF64748B"/><name val="Segoe UI"/></font>
  </fonts>
  <fills count="12">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF071A33"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFEAF3FC"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0369A1"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFFFFF"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF8FBFE"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF0F9FF"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE0F2FE"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFECFDF5"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFFBEB"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFF1F2"/></patternFill></fill>
  </fills>
  <borders count="6">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
    </border>
    <border>
      <left style="thin"><color rgb="FF0284C7"/></left>
      <right style="thin"><color rgb="FF0284C7"/></right>
      <top style="thin"><color rgb="FF0284C7"/></top>
      <bottom style="medium"><color rgb="FF071A33"/></bottom>
    </border>
    <border>
      <left/><right/><top/>
      <bottom style="thin"><color rgb="FF7DD3FC"/></bottom>
    </border>
    <border>
      <left style="thin"><color rgb="FFBAE6FD"/></left>
      <right style="thin"><color rgb="FFBAE6FD"/></right>
      <top style="thin"><color rgb="FFBAE6FD"/></top>
      <bottom style="thin"><color rgb="FFBAE6FD"/></bottom>
    </border>
    <border>
      <left style="thin"><color rgb="FFBAE6FD"/></left>
      <right style="thin"><color rgb="FFBAE6FD"/></right>
      <top style="thin"><color rgb="FF0369A1"/></top>
      <bottom style="double"><color rgb="FF071A33"/></bottom>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="43">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="left" vertical="center" indent="1"/></xf>
    <xf numFmtId="0" fontId="3" fillId="3" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" indent="1"/></xf>
    <xf numFmtId="0" fontId="5" fillId="7" borderId="4" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="6" fillId="7" borderId="4" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="6" fillId="7" borderId="4" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="6" fillId="7" borderId="4" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="166" fontId="6" fillId="7" borderId="4" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="7" fillId="9" borderId="4" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="166" fontId="7" fillId="9" borderId="4" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="8" fillId="10" borderId="4" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="166" fontId="8" fillId="10" borderId="4" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="9" fillId="11" borderId="4" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="166" fontId="9" fillId="11" borderId="4" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="4" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="165" fontId="0" fillId="5" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="0" fillId="6" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="5" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="6" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="166" fontId="0" fillId="5" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="166" fontId="0" fillId="6" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="10" fillId="9" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="164" fontId="10" fillId="9" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="10" fillId="9" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="166" fontId="10" fillId="9" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="11" fillId="10" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="164" fontId="11" fillId="10" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="11" fillId="10" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="166" fontId="11" fillId="10" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="12" fillId="11" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="164" fontId="12" fillId="11" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="12" fillId="11" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="166" fontId="12" fillId="11" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="13" fillId="8" borderId="5" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="13" fillId="8" borderId="5" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="165" fontId="13" fillId="8" borderId="5" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="13" fillId="8" borderId="5" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="166" fontId="13" fillId="8" borderId="5" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="14" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
  </cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
}

function inlineStrCell(ref, styleIdx, text) {
  const s = stripIllegalXmlChars(text);
  const preserve = /^\s|\s$|\n/.test(s) ? ' xml:space="preserve"' : '';
  return `<c r="${ref}" s="${styleIdx}" t="inlineStr"><is><t${preserve}>${escXml(s)}</t></is></c>`;
}

function numCell(ref, styleIdx, val) {
  const n = Number(val);
  const safe = Number.isFinite(n) ? n : 0;
  return `<c r="${ref}" s="${styleIdx}" t="n"><v>${safe}</v></c>`;
}

function formulaCell(ref, styleIdx, formula, cachedVal) {
  const safe = Number.isFinite(Number(cachedVal)) ? Number(cachedVal) : 0;
  return `<c r="${ref}" s="${styleIdx}"><f>${escXml(formula)}</f><v>${safe}</v></c>`;
}

function resolveCellStyle(colType, rowIndex, tone, toneBySign, numVal) {
  const isOdd = rowIndex % 2 === 1;
  let effTone = tone;
  if (!effTone && toneBySign && typeof numVal === 'number' && Number.isFinite(numVal)) {
    if (numVal > 0) effTone = 'ok';
    else if (numVal < 0) effTone = 'danger';
  }
  if (effTone === 'ok' || effTone === 'warn' || effTone === 'danger') {
    const prefix = effTone === 'ok' ? 'TONE_OK' : effTone === 'warn' ? 'TONE_WARN' : 'TONE_DANGER';
    if (colType === 'vnd') return SX[`${prefix}_VND`];
    if (colType === 'int') return SX[`${prefix}_INT`];
    if (colType === 'percent') return SX[`${prefix}_PCT`];
    return SX[`${prefix}_TEXT`];
  }
  if (colType === 'vnd') return isOdd ? SX.ODD_VND : SX.EVEN_VND;
  if (colType === 'int') return isOdd ? SX.ODD_INT : SX.EVEN_INT;
  if (colType === 'percent') return isOdd ? SX.ODD_PCT : SX.EVEN_PCT;
  if (colType === 'date') return isOdd ? SX.ODD_DATE : SX.EVEN_DATE;
  return isOdd ? SX.ODD_TEXT : SX.EVEN_TEXT;
}

function resolveKpiValStyle(type, tone) {
  if (tone === 'ok') return type === 'percent' ? SX.KPI_VAL_OK_PCT : SX.KPI_VAL_OK_VND;
  if (tone === 'warn') return type === 'percent' ? SX.KPI_VAL_WARN_PCT : SX.KPI_VAL_WARN_VND;
  if (tone === 'danger') return type === 'percent' ? SX.KPI_VAL_DANGER_PCT : SX.KPI_VAL_DANGER_VND;
  if (type === 'vnd') return SX.KPI_VAL_VND;
  if (type === 'int') return SX.KPI_VAL_INT;
  if (type === 'percent') return SX.KPI_VAL_PCT;
  return SX.KPI_VAL_TEXT;
}

function buildWorksheetXml(sheetSpec, isFirstSheet = true) {
  const cols = Array.isArray(sheetSpec.columns) && sheetSpec.columns.length
    ? sheetSpec.columns
    : [{ key: 'value', header: 'Dữ liệu', type: 'text' }];
  const rows = Array.isArray(sheetSpec.rows) ? sheetSpec.rows : [];
  const kpis = Array.isArray(sheetSpec.kpis) ? sheetSpec.kpis : [];
  const colCount = cols.length;
  const lastCol = colLetters(colCount - 1);

  const widthScores = cols.map((c) => (String(c.header || '').length + 4));
  const rowXmlList = [];
  const merges = [];
  let rIdx = 1;

  // 1. Title Banner Row
  const titleCells = [];
  for (let c = 0; c < colCount; c++) {
    const ref = `${colLetters(c)}${rIdx}`;
    titleCells.push(inlineStrCell(ref, SX.TITLE_BANNER, c === 0 ? (sheetSpec.title || sheetSpec.name || 'SKYCRUMB ERP') : ''));
  }
  rowXmlList.push(`<row r="${rIdx}" ht="30" customHeight="1">${titleCells.join('')}</row>`);
  if (colCount > 1) merges.push(`A${rIdx}:${lastCol}${rIdx}`);
  rIdx++;

  // 2. Subtitle / Filter Scope Row
  if (sheetSpec.subtitle) {
    const subCells = [];
    for (let c = 0; c < colCount; c++) {
      const ref = `${colLetters(c)}${rIdx}`;
      subCells.push(inlineStrCell(ref, SX.SUBTITLE_BAR, c === 0 ? sheetSpec.subtitle : ''));
    }
    rowXmlList.push(`<row r="${rIdx}" ht="21" customHeight="1">${subCells.join('')}</row>`);
    if (colCount > 1) merges.push(`A${rIdx}:${lastCol}${rIdx}`);
    rIdx++;
  }

  // 3. Optional KPI Strip (2-row block: labels + values)
  if (kpis.length) {
    const lblCells = [];
    const valCells = [];
    const spanEach = Math.max(1, Math.floor(colCount / kpis.length));
    const slotMap = new Array(colCount).fill(null);

    kpis.forEach((k, idx) => {
      const startC = idx * spanEach;
      if (startC >= colCount) return;
      const endC = idx === kpis.length - 1 ? colCount - 1 : Math.min(colCount - 1, startC + spanEach - 1);
      for (let c = startC; c <= endC; c++) slotMap[c] = { kpi: k, isStart: c === startC };
      if (endC > startC) {
        merges.push(`${colLetters(startC)}${rIdx}:${colLetters(endC)}${rIdx}`);
        merges.push(`${colLetters(startC)}${rIdx + 1}:${colLetters(endC)}${rIdx + 1}`);
      }
    });

    for (let c = 0; c < colCount; c++) {
      const slot = slotMap[c];
      const lblRef = `${colLetters(c)}${rIdx}`;
      const valRef = `${colLetters(c)}${rIdx + 1}`;
      if (!slot || !slot.isStart) {
        lblCells.push(inlineStrCell(lblRef, SX.KPI_LABEL, ''));
        valCells.push(inlineStrCell(valRef, SX.KPI_VAL_TEXT, ''));
        continue;
      }
      const k = slot.kpi;
      lblCells.push(inlineStrCell(lblRef, SX.KPI_LABEL, k.label || ''));
      const kType = k.type || 'text';
      const vStyle = resolveKpiValStyle(kType, k.tone);
      if (kType === 'vnd' || kType === 'int') {
        const numVal = Number(k.value || 0);
        valCells.push(numCell(valRef, vStyle, numVal));
        widthScores[c] = Math.max(widthScores[c], String(Math.round(numVal)).length + (kType === 'vnd' ? 6 : 3));
      } else if (kType === 'percent') {
        const pctScaled = (Number(k.value) || 0) / 100;
        valCells.push(numCell(valRef, vStyle, pctScaled));
      } else {
        valCells.push(inlineStrCell(valRef, vStyle, k.value ?? ''));
      }
    }
    rowXmlList.push(`<row r="${rIdx}" ht="18" customHeight="1">${lblCells.join('')}</row>`);
    rIdx++;
    rowXmlList.push(`<row r="${rIdx}" ht="23" customHeight="1">${valCells.join('')}</row>`);
    rIdx++;
    // Spacer row
    rowXmlList.push(`<row r="${rIdx}" ht="8" customHeight="1"/>`);
    rIdx++;
  }

  // 4. Table Header Row
  const headerRowNum = rIdx;
  const headerCells = cols.map((col, c) => inlineStrCell(`${colLetters(c)}${headerRowNum}`, SX.TH, col.header || col.key));
  rowXmlList.push(`<row r="${headerRowNum}" ht="26" customHeight="1">${headerCells.join('')}</row>`);
  rIdx++;

  const firstDataRow = rIdx;
  const colSums = new Array(colCount).fill(0);

  // 5. Data Rows
  if (rows.length === 0) {
    const emptyCells = [];
    for (let c = 0; c < colCount; c++) {
      emptyCells.push(inlineStrCell(`${colLetters(c)}${rIdx}`, SX.EMPTY_MSG, c === 0 ? 'Không có dữ liệu phù hợp trong kỳ đã chọn.' : ''));
    }
    rowXmlList.push(`<row r="${rIdx}" ht="26" customHeight="1">${emptyCells.join('')}</row>`);
    if (colCount > 1) merges.push(`A${rIdx}:${lastCol}${rIdx}`);
    rIdx++;
  } else {
    rows.forEach((rawRow, rOffset) => {
      const cells = [];
      for (let c = 0; c < colCount; c++) {
        const col = cols[c];
        const ref = `${colLetters(c)}${rIdx}`;
        const colType = col.type || 'text';
        const rawCell = Array.isArray(rawRow) ? rawRow[c] : rawRow?.[col.key];
        const isMeta = rawCell !== null && typeof rawCell === 'object' && !(rawCell instanceof Date);
        const val = isMeta ? rawCell.value : rawCell;
        const tone = isMeta ? rawCell.tone : null;

        if (colType === 'vnd' || colType === 'int') {
          const numVal = Number(val ?? 0);
          const safeNum = Number.isFinite(numVal) ? numVal : 0;
          colSums[c] += safeNum;
          const styleIdx = resolveCellStyle(colType, rOffset, tone, col.toneBySign, safeNum);
          cells.push(numCell(ref, styleIdx, safeNum));
          const displayLen = Math.round(Math.abs(safeNum)).toLocaleString('en-US').length + (colType === 'vnd' ? 5 : 2);
          widthScores[c] = Math.max(widthScores[c], displayLen);
        } else if (colType === 'percent') {
          const rawPct = Number(val ?? 0);
          const safePct = Number.isFinite(rawPct) ? rawPct : 0;
          const scaled = Math.round(safePct * 1000) / 100000; // avoids float noise e.g. 16.7 / 100
          const styleIdx = resolveCellStyle('percent', rOffset, tone, col.toneBySign, safePct);
          cells.push(numCell(ref, styleIdx, scaled));
          widthScores[c] = Math.max(widthScores[c], 10);
        } else {
          const txt = val === null || val === undefined ? '' : String(val);
          const styleIdx = resolveCellStyle(colType, rOffset, tone, false, null);
          cells.push(inlineStrCell(ref, styleIdx, txt));
          const maxLineLen = txt.split('\n').reduce((m, s) => Math.max(m, s.length), 0);
          widthScores[c] = Math.max(widthScores[c], maxLineLen + 3);
        }
      }
      rowXmlList.push(`<row r="${rIdx}" ht="21" customHeight="1">${cells.join('')}</row>`);
      rIdx++;
    });
  }

  const lastDataRow = Math.max(firstDataRow, rIdx - 1);
  const hasSumCol = cols.some((c) => c.sum && (c.type === 'vnd' || c.type === 'int'));
  const showTotals = rows.length > 0 && (sheetSpec.showTotals ?? hasSumCol);

  // 6. Accounting Totals Row with Real Excel SUM() Formulas
  if (showTotals) {
    const totalCells = [];
    for (let c = 0; c < colCount; c++) {
      const col = cols[c];
      const colLtr = colLetters(c);
      const ref = `${colLtr}${rIdx}`;
      if (c === 0) {
        totalCells.push(inlineStrCell(ref, SX.TOTAL_LABEL, sheetSpec.totalsLabel || 'TỔNG CỘNG'));
      } else if (col.sum && (col.type === 'vnd' || col.type === 'int')) {
        const sIdx = col.type === 'vnd' ? SX.TOTAL_VND : SX.TOTAL_INT;
        totalCells.push(formulaCell(ref, sIdx, `SUM(${colLtr}${firstDataRow}:${colLtr}${lastDataRow})`, colSums[c]));
      } else {
        totalCells.push(inlineStrCell(ref, SX.TOTAL_TEXT, ''));
      }
    }
    rowXmlList.push(`<row r="${rIdx}" ht="25" customHeight="1">${totalCells.join('')}</row>`);
    rIdx++;
  }

  const colsXml = cols.map((c, idx) => {
    const w = c.width ? Number(c.width) : Math.min(44, Math.max(10, Math.round(widthScores[idx] * 1.08)));
    return `<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`;
  }).join('');

  const autoFilterLastRow = rows.length > 0 ? lastDataRow : headerRowNum;
  const mergesXml = merges.length
    ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>`
    : '';

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
  <sheetViews>
    <sheetView${isFirstSheet ? ' tabSelected="1"' : ''} workbookViewId="0">
      <pane ySplit="${headerRowNum}" topLeftCell="A${headerRowNum + 1}" activePane="bottomLeft" state="frozen"/>
    </sheetView>
  </sheetViews>
  <sheetFormatPr defaultRowHeight="21" customHeight="1"/>
  <cols>${colsXml}</cols>
  <sheetData>${rowXmlList.join('')}</sheetData>
  <autoFilter ref="A${headerRowNum}:${lastCol}${autoFilterLastRow}"/>
  ${mergesXml}
  <pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.25" footer="0.25"/>
  <pageSetup orientation="landscape" paperSize="9" fitToWidth="1" fitToHeight="0"/>
</worksheet>`;
}

/**
 * Builds an OOXML .xlsx binary workbook from a clean multi-sheet spec.
 * Returns Uint8Array suitable for Blob download or automated Node tests.
 */
export function buildXlsxWorkbook(spec = {}) {
  const rawSheets = Array.isArray(spec.sheets) && spec.sheets.length
    ? spec.sheets
    : [{ name: 'BaoCao', title: spec.title || 'SKYCRUMB ERP', columns: [], rows: [] }];

  const usedNames = new Set();
  const sheets = rawSheets.map((s, idx) => ({
    ...s,
    safeName: sanitizeSheetName(s.name || `Sheet ${idx + 1}`, usedNames)
  }));

  const isoNow = (spec.createdAt instanceof Date ? spec.createdAt : new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const creator = stripIllegalXmlChars(spec.creator || 'SKYCRUMB ERP');
  const docTitle = stripIllegalXmlChars(spec.title || sheets[0].title || 'Báo cáo SKYCRUMB ERP');

  const contentTypesOverrides = sheets.map((_, i) => (
    `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
  )).join('');

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
  ${contentTypesOverrides}
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;

  const coreXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>${escXml(docTitle)}</dc:title>
  <dc:creator>${escXml(creator)}</dc:creator>
  <cp:lastModifiedBy>${escXml(creator)}</cp:lastModifiedBy>
  <dcterms:created xsi:type="dcterms:W3CDTF">${isoNow}</dcterms:created>
  <dcterms:modified xsi:type="dcterms:W3CDTF">${isoNow}</dcterms:modified>
</cp:coreProperties>`;

  const appXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">
  <Application>SKYCRUMB Studio ERP</Application>
</Properties>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${sheets.map((s, i) => `<sheet name="${escXml(s.safeName)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}
  </sheets>
  <calcPr calcId="191029" fullCalcOnLoad="1"/>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}
  <Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const zipFiles = [
    { name: '[Content_Types].xml', bytes: contentTypesXml },
    { name: '_rels/.rels', bytes: rootRelsXml },
    { name: 'docProps/core.xml', bytes: coreXml },
    { name: 'docProps/app.xml', bytes: appXml },
    { name: 'xl/workbook.xml', bytes: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', bytes: workbookRelsXml },
    { name: 'xl/styles.xml', bytes: buildStylesXml() },
    ...sheets.map((s, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      bytes: buildWorksheetXml(s, i === 0)
    }))
  ];

  return buildZipArchive(zipFiles, spec.createdAt);
}

/**
 * Compiles a workbook spec to .xlsx and downloads it in the browser (or via injected adapter in tests).
 */
export function downloadXlsxWorkbook(filename, spec, downloadAdapter = null) {
  const cleanName = String(filename || 'bao_cao_skycrumb.xlsx').replace(/\.csv$/i, '').replace(/(\.xlsx)?$/i, '.xlsx');
  const bytes = buildXlsxWorkbook(spec);

  if (typeof downloadAdapter === 'function') {
    downloadAdapter(cleanName, bytes);
    return bytes;
  }

  const blob = new Blob([bytes], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = cleanName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return bytes;
}
