import {
  ERP,
  apiFetch,
  refreshMeta,
  refreshProductsCache,
  esc,
  vnd,
  num,
  showToast,
  setBanner,
  attachMoneyInput,
  getMoneyInputValue,
  setMoneyInputValue,
  validateVndAmount,
  disableNumberWheelScroll,
  confirmAction,
  withButtonLoading,
  setFormEditState,
  flashTableRow,
  animateRowDelete,
  bindEnterSearch,
  clearFormFieldErrors,
  markFieldInvalid,
  applyApiFieldErrors,
  downloadXlsxWorkbook
} from './api.js';
import { buildProductsExcelSpec } from './analytics/excel-reports.js';

let prodInit = false;
let catInit = false;
let editingProductId = null;
let editingCategoryId = null;
let productsList = [];
let categoriesList = [];

function buildSelectOptions(items, valKey, labelFn, emptyLabel = '') {
  const head = emptyLabel ? `<option value="">${esc(emptyLabel)}</option>` : '';
  return head + (items || []).map((it) => `<option value="${esc(it[valKey])}">${esc(labelFn(it))}</option>`).join('');
}

/* ============================================================================
 *  TAB 1: PRODUCTS CRUD + IMAGE UPLOAD + MULTI-CRITERIA SEARCH
 * ============================================================================ */
export async function renderProductsTab() {
  const host = document.getElementById('tab-products');
  if (!prodInit) {
    prodInit = true;
    host.innerHTML = `
      <div class="admin-card" id="prodFormCard">
        <div class="admin-card-head">
          <h2 class="admin-card-title" id="prodFormHeading">Thông tin Sản phẩm</h2>
          <span class="admin-card-sub">Thêm mới hoặc cập nhật thông tin, giá bán và định mức tồn kho sản phẩm</span>
        </div>
        <div id="prodFormBanner" class="erp-alert-banner"></div>
        <form id="prodForm">
          <div class="admin-form-grid">
            <div class="admin-field">
              <label>Mã sản phẩm <span class="req">*</span></label>
              <input type="text" id="pfSku" class="admin-input" placeholder="VD: GPU-RTX5090-01" required />
            </div>
            <div class="admin-field span-2">
              <label>Tên sản phẩm <span class="req">*</span></label>
              <input type="text" id="pfName" class="admin-input" placeholder="Nhập tên đầy đủ sản phẩm..." required />
            </div>
            <div class="admin-field">
              <label>Loại hàng <span class="req">*</span></label>
              <select id="pfCategory" class="admin-select" required></select>
            </div>
            <div class="admin-field">
              <label>Nhà cung cấp chính</label>
              <select id="pfSupplier" class="admin-select"></select>
            </div>
            <div class="admin-field">
              <label>Đơn vị tính</label>
              <input type="text" id="pfUnit" class="admin-input" value="Chiếc" />
            </div>
            <div class="admin-field">
              <label>Giá vốn nhập (VNĐ) <span class="req">*</span></label>
              <input type="text" inputmode="numeric" id="pfCost" class="admin-input" value="0" required />
            </div>
            <div class="admin-field">
              <label>Giá bán lẻ (VNĐ) <span class="req">*</span></label>
              <input type="text" inputmode="numeric" id="pfRetail" class="admin-input" value="0" required />
            </div>
            <div class="admin-field">
              <label>Giá bán sỉ (VNĐ)</label>
              <input type="text" inputmode="numeric" id="pfWholesale" class="admin-input" value="0" />
            </div>
            <div class="admin-field">
              <label>Bảo hành (Tháng)</label>
              <input type="number" id="pfWarranty" class="admin-input" min="0" max="120" value="36" />
            </div>
            <div class="admin-field">
              <label>Định mức tồn tối thiểu</label>
              <input type="number" id="pfRop" class="admin-input" min="0" max="10000" value="5" />
            </div>
            <div class="admin-field">
              <label>Quản lý Serial / IMEI</label>
              <select id="pfSerial" class="admin-select">
                <option value="1">Có theo dõi Serial/IMEI</option>
                <option value="0">Không bắt buộc Serial</option>
              </select>
            </div>
            <div class="admin-field">
              <label>Kho khởi tạo tồn (khi thêm mới)</label>
              <select id="pfInitWh" class="admin-select"></select>
            </div>
            <div class="admin-field">
              <label>Tồn kho ban đầu</label>
              <input type="number" id="pfInitQty" class="admin-input" min="0" max="100000" value="0" />
            </div>
            <div class="admin-field">
              <label>Trạng thái kinh doanh</label>
              <select id="pfActive" class="admin-select">
                <option value="1">Đang kinh doanh</option>
                <option value="0">Ngừng kinh doanh</option>
              </select>
            </div>
            <div class="admin-field">
              <label>Ảnh sản phẩm (URL hoặc Tải lên)</label>
              <div style="display:flex;gap:6px;">
                <input type="text" id="pfImgUrl" class="admin-input" placeholder="./assets/images/..." />
                <label class="erp-btn erp-btn-outline" style="height:38px;padding:0 10px;cursor:pointer;">
                  <span>Tải ảnh</span>
                  <input type="file" id="pfImgFile" accept="image/png,image/jpeg,image/webp,image/gif" style="display:none;" />
                </label>
              </div>
            </div>
            <div class="admin-field span-3">
              <label>Thông số kỹ thuật tóm tắt</label>
              <input type="text" id="pfSpecs" class="admin-input" placeholder="VD: 24GB GDDR7 • PCIe 5.0 • 3 Quạt tản nhiệt..." />
            </div>
            <div class="admin-field">
              <label>Xem trước ảnh</label>
              <div style="display:flex;align-items:center;gap:10px;">
                <img id="pfImgPreview" class="erp-thumb" src="./assets/images/placeholders/hardware-wide.png" alt="Preview" />
                <span id="pfImgNote" style="font-size:0.72rem;color:var(--erp-muted);">Sẵn sàng</span>
              </div>
            </div>
          </div>

          <div id="pfMarginPreview" class="erp-margin-strip"></div>

          <div class="admin-form-actions">
            <button type="submit" class="erp-btn erp-btn-primary" id="pfSubmitBtn">Thêm mới Sản phẩm</button>
            <button type="button" class="erp-btn erp-btn-danger" id="pfDeleteBtn" style="display:none;">Xóa sản phẩm</button>
            <button type="button" class="erp-btn erp-btn-outline" id="pfResetBtn">Làm mới Form</button>
          </div>
        </form>
      </div>

      <div class="admin-card">
        <div class="admin-card-head">
          <h2 class="admin-card-title">Tìm kiếm &amp; Lọc Sản phẩm Đa tiêu chí</h2>
          <span class="admin-card-sub" id="prodCountLabel">0 sản phẩm</span>
        </div>
        <div class="admin-form-grid">
          <div class="admin-field span-2">
            <label>Từ khóa (Mã hàng, Tên SP, Thông số, NCC)</label>
            <input type="text" id="psQuery" class="admin-input" placeholder="Nhập tên, mã hàng hoặc thông số..." />
          </div>
          <div class="admin-field">
            <label>Loại hàng</label>
            <select id="psCat" class="admin-select"></select>
          </div>
          <div class="admin-field">
            <label>Nhà cung cấp</label>
            <select id="psSup" class="admin-select"></select>
          </div>
          <div class="admin-field">
            <label>Kho chi nhánh</label>
            <select id="psWh" class="admin-select"></select>
          </div>
          <div class="admin-field">
            <label>Trạng thái tồn kho</label>
            <select id="psStock" class="admin-select">
              <option value="">Tất cả mức tồn</option>
              <option value="ok">Còn nhiều hàng</option>
              <option value="low">Sắp hết hàng</option>
              <option value="out">Hết hàng (0)</option>
              <option value="alert">Tất cả cảnh báo (Thấp + Hết)</option>
            </select>
          </div>
          <div class="admin-field">
            <label>Giá lẻ từ (VNĐ)</label>
            <input type="text" inputmode="numeric" id="psMinPrice" class="admin-input" placeholder="0" />
          </div>
          <div class="admin-field">
            <label>Đến giá lẻ (VNĐ)</label>
            <input type="text" inputmode="numeric" id="psMaxPrice" class="admin-input" placeholder="200.000.000" />
          </div>
        </div>
        <div class="admin-form-actions" style="margin-top:12px;">
          <button type="button" class="erp-btn erp-btn-navy" id="psSearchBtn">Tìm kiếm</button>
          <button type="button" class="erp-btn erp-btn-outline" id="psResetBtn">Hiển thị tất cả</button>
          <button type="button" class="erp-btn erp-btn-outline" id="prodExportXlsxBtn">Xuất Excel (.xlsx)</button>
        </div>
      </div>

      <div class="admin-summary-cards" id="prodKpiCards"></div>

      <div class="admin-card">
        <div class="admin-table-wrap">
          <table class="admin-data-table">
            <thead>
              <tr>
                <th>Ảnh</th>
                <th>Mã hàng / Sản phẩm</th>
                <th>Loại hàng &amp; NCC</th>
                <th class="num">Giá vốn</th>
                <th class="num">Giá lẻ / Giá sỉ</th>
                <th class="num">Khả dụng</th>
                <th>Trạng thái</th>
                <th style="text-align:right;">Thao tác</th>
              </tr>
            </thead>
            <tbody id="prodTableBody"></tbody>
          </table>
        </div>
      </div>
    `;

    disableNumberWheelScroll(host);
    attachMoneyInput(document.getElementById('pfCost'), {
      min: 0,
      showWords: true,
      onValueChange: () => updateProductMarginPreview()
    });
    attachMoneyInput(document.getElementById('pfRetail'), {
      min: 0,
      showWords: true,
      onValueChange: (retail) => {
        if (!editingProductId) {
          const cost = Math.max(0, getMoneyInputValue(document.getElementById('pfCost'), 0));
          const rVal = Math.max(0, Number(retail || 0));
          const safeWholesale = rVal <= 0 ? 0 : Math.min(rVal, Math.max(cost, Math.round(rVal * 0.91)));
          setMoneyInputValue(document.getElementById('pfWholesale'), safeWholesale);
        }
        updateProductMarginPreview();
      }
    });
    attachMoneyInput(document.getElementById('pfWholesale'), {
      min: 0,
      showWords: true,
      onValueChange: () => updateProductMarginPreview()
    });
    attachMoneyInput(document.getElementById('psMinPrice'), { allowEmpty: true, min: 0, showWords: false });
    attachMoneyInput(document.getElementById('psMaxPrice'), { allowEmpty: true, min: 0, showWords: false });
    bindEnterSearch(document.getElementById('psQuery'), loadProductsTable);

    document.getElementById('pfImgUrl').addEventListener('input', (e) => {
      document.getElementById('pfImgPreview').src = e.target.value.trim() || './assets/images/placeholders/hardware-wide.png';
    });

    document.getElementById('pfImgFile').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (file.size > 5 * 1024 * 1024) {
        setBanner('prodFormBanner', 'err', 'Ảnh vượt quá giới hạn 5MB.');
        return;
      }
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          document.getElementById('pfImgNote').textContent = 'Đang tải lên...';
          const up = await apiFetch('/api/upload-image', {
            method: 'POST',
            body: { filename: file.name, dataUrl: reader.result }
          });
          document.getElementById('pfImgUrl').value = up.url;
          document.getElementById('pfImgPreview').src = up.url;
          document.getElementById('pfImgNote').textContent = 'Đã tải lên thành công';
          showToast('Đã tải ảnh sản phẩm lên máy chủ.', 'ok');
        } catch (err) {
          document.getElementById('pfImgNote').textContent = 'Lỗi tải ảnh';
          setBanner('prodFormBanner', 'err', err.message);
        }
      };
      reader.readAsDataURL(file);
    });

    document.getElementById('prodForm').onsubmit = handleSaveProduct;
    document.getElementById('pfResetBtn').onclick = resetProductForm;
    document.getElementById('pfDeleteBtn').onclick = () => {
      if (editingProductId) deleteProduct(editingProductId);
    };
    document.getElementById('psSearchBtn').onclick = loadProductsTable;
    document.getElementById('psResetBtn').onclick = () => {
      ['psQuery', 'psCat', 'psSup', 'psWh', 'psStock', 'psMinPrice', 'psMaxPrice'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.value = '';
      });
      loadProductsTable();
    };
    document.getElementById('prodExportXlsxBtn').onclick = () => {
      if (!productsList.length) {
        showToast('Chưa có sản phẩm trong danh sách để xuất Excel.', 'err');
        return;
      }
      const stamp = new Date().toISOString().slice(0, 10);
      downloadXlsxWorkbook(
        `skycrumb_danh_muc_san_pham_${stamp}.xlsx`,
        buildProductsExcelSpec(productsList, { creator: ERP.user?.full_name || 'Quản trị hệ thống' })
      );
      showToast(`Đã xuất ${productsList.length} sản phẩm ra Excel (.xlsx).`, 'ok');
    };
  }

  populateProductDropdowns();
  updateProductMarginPreview();
  await loadProductsTable();
}

function updateProductMarginPreview() {
  const box = document.getElementById('pfMarginPreview');
  if (!box) return;
  const cost = getMoneyInputValue(document.getElementById('pfCost'), 0) || 0;
  const retail = getMoneyInputValue(document.getElementById('pfRetail'), 0) || 0;
  const wholesale = getMoneyInputValue(document.getElementById('pfWholesale'), 0) || 0;

  const retailDiff = retail - cost;
  const retailMarginPct = retail > 0 ? Math.round((retailDiff / retail) * 1000) / 10 : 0;
  const wholesaleDiff = wholesale - cost;
  const wholesaleMarginPct = wholesale > 0 ? Math.round((wholesaleDiff / wholesale) * 1000) / 10 : 0;

  let cls = 'is-ok';
  let statusText = `Biên lợi nhuận bán lẻ: <b>+${vnd(retailDiff)}</b> (${retailMarginPct}%)`;
  if (wholesale > 0) {
    statusText += ` • Giá sỉ B2B: <b>${wholesaleDiff >= 0 ? '+' : ''}${vnd(wholesaleDiff)}</b> (${wholesaleMarginPct}%)`;
  } else {
    statusText += ' • Giá sỉ B2B: <i>Áp dụng giá bán lẻ</i>';
  }

  let showSuggest = false;
  if (retail < cost) {
    cls = 'is-loss';
    statusText = `<b>Cảnh báo bán lỗ:</b> Giá bán lẻ (${vnd(retail)}) thấp hơn Giá vốn nhập (${vnd(cost)}) — lỗ <b>${vnd(cost - retail)}/đơn vị</b>.`;
    showSuggest = true;
  } else if (wholesale > 0 && wholesale < cost) {
    cls = 'is-loss';
    statusText = `<b>Cảnh báo bán lỗ B2B:</b> Giá bán sỉ (${vnd(wholesale)}) thấp hơn Giá vốn nhập (${vnd(cost)}) — lỗ <b>${vnd(cost - wholesale)}/đơn vị</b>.`;
    showSuggest = true;
  } else if (wholesale > 0 && wholesale > retail) {
    cls = 'is-loss';
    statusText = `<b>Giá chưa hợp lệ:</b> Giá bán sỉ (${vnd(wholesale)}) không được cao hơn Giá bán lẻ (${vnd(retail)}).`;
    showSuggest = true;
  } else if (cost > 0 && retail === cost) {
    cls = 'is-warn';
    statusText = '<b>Hòa vốn:</b> Giá bán lẻ bằng đúng Giá vốn nhập (biên lợi nhuận 0%).';
  }

  box.className = `erp-margin-strip ${cls}`;
  box.innerHTML = `
    <div>${statusText}</div>
    ${showSuggest && cost > 0 ? `<button type="button" class="erp-btn sm erp-btn-outline" id="pfAutoMarginBtn">Gợi ý giá bán (+15%)</button>` : ''}
  `;

  const suggestBtn = document.getElementById('pfAutoMarginBtn');
  if (suggestBtn) {
    suggestBtn.onclick = () => {
      const nextRetail = Math.ceil((cost * 1.15) / 1000) * 1000;
      const nextWhole = Math.min(nextRetail, Math.max(cost, Math.round(nextRetail * 0.91)));
      setMoneyInputValue(document.getElementById('pfRetail'), nextRetail);
      setMoneyInputValue(document.getElementById('pfWholesale'), nextWhole);
      clearFormFieldErrors(document.getElementById('prodForm'));
      updateProductMarginPreview();
    };
  }
}

function populateProductDropdowns() {
  const cats = ERP.meta.categories || [];
  const sups = ERP.meta.suppliers || [];
  const whs = ERP.meta.warehouses || [];

  document.getElementById('pfCategory').innerHTML = buildSelectOptions(cats, 'id', (c) => `${c.code} — ${c.name}`);
  document.getElementById('pfSupplier').innerHTML = buildSelectOptions(sups, 'id', (s) => `${s.code} — ${s.name}`, '-- Chưa gắn NCC --');
  document.getElementById('pfInitWh').innerHTML = buildSelectOptions(whs, 'id', (w) => `${w.code} — ${w.name}`);

  document.getElementById('psCat').innerHTML = buildSelectOptions(cats, 'id', (c) => c.name, 'Tất cả loại hàng');
  document.getElementById('psSup').innerHTML = buildSelectOptions(sups, 'id', (s) => s.name, 'Tất cả nhà cung cấp');
  document.getElementById('psWh').innerHTML = buildSelectOptions(whs, 'id', (w) => `${w.code} (${w.region})`, 'Tất cả kho');
}

function resetProductForm() {
  editingProductId = null;
  document.getElementById('prodForm').reset();
  clearFormFieldErrors(document.getElementById('prodForm'));
  setMoneyInputValue(document.getElementById('pfCost'), 0);
  setMoneyInputValue(document.getElementById('pfRetail'), 0);
  setMoneyInputValue(document.getElementById('pfWholesale'), 0);
  document.getElementById('pfUnit').value = 'Chiếc';
  document.getElementById('pfWarranty').value = '36';
  document.getElementById('pfRop').value = '5';
  document.getElementById('pfActive').value = '1';
  document.getElementById('pfInitQty').disabled = false;
  document.getElementById('pfInitWh').disabled = false;
  document.getElementById('pfImgPreview').src = './assets/images/placeholders/hardware-wide.png';
  document.getElementById('pfImgNote').textContent = 'Sẵn sàng';
  document.getElementById('prodFormHeading').textContent = 'Thông tin Sản phẩm';
  document.getElementById('pfSubmitBtn').textContent = 'Thêm mới Sản phẩm';
  document.getElementById('pfDeleteBtn').style.display = 'none';
  setFormEditState(document.getElementById('prodFormCard'), { editing: false });
  setBanner('prodFormBanner', '', '');
  updateProductMarginPreview();
}

function fillProductForm(p) {
  editingProductId = p.id;
  clearFormFieldErrors(document.getElementById('prodForm'));
  document.getElementById('pfSku').value = p.sku;
  document.getElementById('pfName').value = p.name;
  document.getElementById('pfCategory').value = String(p.category_id);
  document.getElementById('pfSupplier').value = p.supplier_id ? String(p.supplier_id) : '';
  document.getElementById('pfUnit').value = p.unit || 'Chiếc';
  setMoneyInputValue(document.getElementById('pfCost'), p.cost_price);
  setMoneyInputValue(document.getElementById('pfRetail'), p.retail_price);
  setMoneyInputValue(document.getElementById('pfWholesale'), p.wholesale_price);
  document.getElementById('pfWarranty').value = p.warranty_months;
  document.getElementById('pfRop').value = p.min_reorder_level;
  document.getElementById('pfSerial').value = String(p.track_serial ? 1 : 0);
  document.getElementById('pfActive').value = String(p.is_active ? 1 : 0);
  document.getElementById('pfImgUrl').value = p.image_url || '';
  document.getElementById('pfImgPreview').src = p.image_url || './assets/images/placeholders/hardware-wide.png';
  document.getElementById('pfSpecs').value = p.specs_summary || '';
  document.getElementById('pfInitQty').value = p.total_on_hand || 0;
  document.getElementById('pfInitQty').disabled = true;
  document.getElementById('pfInitWh').disabled = true;
  document.getElementById('prodFormHeading').textContent = `Đang chỉnh sửa Sản phẩm #${p.id} — ${p.sku}`;
  document.getElementById('pfSubmitBtn').textContent = 'Cập nhật Sản phẩm';
  document.getElementById('pfDeleteBtn').style.display = 'inline-flex';
  setFormEditState(document.getElementById('prodFormCard'), {
    editing: true,
    label: `Đang sửa ${p.sku}`,
    onCancel: resetProductForm
  });
  setBanner('prodFormBanner', 'info', `Đang sửa SKU ${p.sku}. Để thay đổi tồn kho thực tế, sử dụng tab Mua hàng hoặc Kiểm kê kho.`);
  updateProductMarginPreview();
  document.getElementById('tab-products').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function handleSaveProduct(e) {
  e.preventDefault();
  setBanner('prodFormBanner', '', '');
  const prodForm = document.getElementById('prodForm');
  clearFormFieldErrors(prodForm);
  const costCheck = validateVndAmount(document.getElementById('pfCost').value, { required: true, min: 0, label: 'Giá vốn nhập' });
  const retailCheck = validateVndAmount(document.getElementById('pfRetail').value, { required: true, min: 0, label: 'Giá bán lẻ' });
  const wholesaleCheck = validateVndAmount(document.getElementById('pfWholesale').value || '0', { min: 0, label: 'Giá bán sỉ' });
  const moneyErr = costCheck.error || retailCheck.error || wholesaleCheck.error;
  if (moneyErr) {
    setBanner('prodFormBanner', 'err', moneyErr);
    return;
  }

  const wVal = wholesaleCheck.value ?? 0;
  if (retailCheck.value < costCheck.value) {
    const msg = `Giá bán lẻ (${vnd(retailCheck.value)}) phải lớn hơn hoặc bằng Giá vốn nhập (${vnd(costCheck.value)}) để không bán lỗ.`;
    markFieldInvalid(document.getElementById('pfRetail'), msg);
    markFieldInvalid(document.getElementById('pfCost'));
    setBanner('prodFormBanner', 'err', msg);
    return;
  }
  if (wVal > 0 && wVal < costCheck.value) {
    const msg = `Giá bán sỉ B2B (${vnd(wVal)}) phải lớn hơn hoặc bằng Giá vốn nhập (${vnd(costCheck.value)}) để không bán lỗ.`;
    markFieldInvalid(document.getElementById('pfWholesale'), msg);
    markFieldInvalid(document.getElementById('pfCost'));
    setBanner('prodFormBanner', 'err', msg);
    return;
  }
  if (wVal > 0 && wVal > retailCheck.value) {
    const msg = `Giá bán sỉ B2B (${vnd(wVal)}) không được cao hơn Giá bán lẻ (${vnd(retailCheck.value)}).`;
    markFieldInvalid(document.getElementById('pfWholesale'), msg);
    markFieldInvalid(document.getElementById('pfRetail'));
    setBanner('prodFormBanner', 'err', msg);
    return;
  }

  const payload = {
    sku: document.getElementById('pfSku').value.trim(),
    name: document.getElementById('pfName').value.trim(),
    category_id: Number(document.getElementById('pfCategory').value),
    supplier_id: document.getElementById('pfSupplier').value ? Number(document.getElementById('pfSupplier').value) : null,
    unit: document.getElementById('pfUnit').value.trim() || 'Chiếc',
    cost_price: costCheck.value,
    retail_price: retailCheck.value,
    wholesale_price: wVal,
    warranty_months: Number(document.getElementById('pfWarranty').value),
    min_reorder_level: Number(document.getElementById('pfRop').value),
    track_serial: Number(document.getElementById('pfSerial').value),
    is_active: Number(document.getElementById('pfActive').value),
    image_url: document.getElementById('pfImgUrl').value.trim(),
    specs_summary: document.getElementById('pfSpecs').value.trim(),
    initial_warehouse_id: Number(document.getElementById('pfInitWh').value || 1),
    initial_qty: Number(document.getElementById('pfInitQty').value || 0)
  };

  if (payload.sku.length < 2 || payload.name.length < 2) {
    setBanner('prodFormBanner', 'err', 'Mã SKU và Tên sản phẩm cần tối thiểu 2 ký tự.');
    return;
  }

  const btn = document.getElementById('pfSubmitBtn');
  let savedId = null;
  let savedOk = false;
  await withButtonLoading(btn, editingProductId ? 'Đang cập nhật...' : 'Đang lưu...', async () => {
    try {
      const prevEditId = editingProductId;
      const res = editingProductId
        ? await apiFetch(`/api/products/${editingProductId}`, { method: 'PUT', body: payload })
        : await apiFetch('/api/products', { method: 'POST', body: payload });
      savedId = res.item?.id || prevEditId;
      savedOk = true;
      showToast(res.message || 'Đã lưu sản phẩm.', 'ok');
    } catch (err) {
      applyApiFieldErrors(prodForm, err, {
        sku: '#pfSku',
        name: '#pfName',
        cost_price: '#pfCost',
        retail_price: '#pfRetail',
        wholesale_price: '#pfWholesale'
      });
      setBanner('prodFormBanner', 'err', err.message);
    }
  });
  if (savedOk) {
    resetProductForm();
    await refreshProductsCache();
    await loadProductsTable();
    if (savedId) flashTableRow(document.getElementById('prodTableBody'), `tr[data-prod-row="${savedId}"]`, 'ok');
  }
}

async function deleteProduct(id) {
  const prod = productsList.find((x) => x.id === id);
  const ok = await confirmAction({
    title: 'Xóa sản phẩm khỏi danh mục',
    message: `Xác nhận xóa vĩnh viễn sản phẩm ${prod ? `[${prod.sku}] ${prod.name}` : `#${id}`}?`,
    detail: 'Hành động này không thể hoàn tác. Hệ thống chỉ cho phép xóa sản phẩm chưa phát sinh giao dịch nhập/xuất.',
    confirmText: 'Xóa sản phẩm',
    variant: 'danger'
  });
  if (!ok) return;
  try {
    const res = await apiFetch(`/api/products/${id}`, { method: 'DELETE' });
    await animateRowDelete(document.querySelector(`#prodTableBody tr[data-prod-row="${id}"]`));
    showToast(res.message || 'Đã xóa sản phẩm.', 'ok');
    if (editingProductId === id) resetProductForm();
    await refreshProductsCache();
    await loadProductsTable();
  } catch (err) {
    setBanner('prodFormBanner', 'err', err.message);
    showToast(err.message, 'err');
  }
}

async function loadProductsTable() {
  const qs = new URLSearchParams();
  const map = {
    q: 'psQuery',
    category_id: 'psCat',
    supplier_id: 'psSup',
    warehouse_id: 'psWh',
    stock_state: 'psStock'
  };
  for (const [k, id] of Object.entries(map)) {
    const v = document.getElementById(id)?.value?.trim();
    if (v) qs.set(k, v);
  }
  const minPrice = getMoneyInputValue(document.getElementById('psMinPrice'), null);
  const maxPrice = getMoneyInputValue(document.getElementById('psMaxPrice'), null);
  if (minPrice !== null) qs.set('min_price', String(minPrice));
  if (maxPrice !== null) qs.set('max_price', String(maxPrice));

  const res = await apiFetch(`/api/products?${qs.toString()}`);
  productsList = res.items || [];
  document.getElementById('prodCountLabel').textContent = `Hiển thị ${productsList.length} sản phẩm`;

  const totalUnits = productsList.reduce((s, p) => s + p.wh_qty_available, 0);
  const totalVal = productsList.reduce((s, p) => s + p.wh_qty_available * p.cost_price, 0);
  const lowCnt = productsList.filter((p) => p.wh_qty_available <= p.min_reorder_level).length;

  document.getElementById('prodKpiCards').innerHTML = `
    <div class="sales-stat-card"><div class="sales-stat-label">Tổng mặt hàng khớp lọc</div><div class="sales-stat-value">${num(productsList.length)}</div><div class="sales-stat-sub">Danh mục đang theo dõi</div></div>
    <div class="sales-stat-card ok"><div class="sales-stat-label">Tồn khả dụng</div><div class="sales-stat-value">${num(totalUnits)}</div><div class="sales-stat-sub">Đơn vị sẵn sàng xuất bán</div></div>
    <div class="sales-stat-card navy"><div class="sales-stat-label">Giá trị vốn tồn</div><div class="sales-stat-value">${vnd(totalVal)}</div><div class="sales-stat-sub">Tính theo giá vốn bình quân</div></div>
    <div class="sales-stat-card ${lowCnt > 0 ? 'danger' : 'ok'}"><div class="sales-stat-label">Sắp hết hàng</div><div class="sales-stat-value">${num(lowCnt)} mặt hàng</div><div class="sales-stat-sub">Dưới hoặc bằng định mức tồn tối thiểu</div></div>
  `;

  const tbody = document.getElementById('prodTableBody');
  if (!productsList.length) {
    tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:24px;color:var(--erp-muted);">Không tìm thấy sản phẩm phù hợp điều kiện lọc.</td></tr>';
    return;
  }

  tbody.innerHTML = productsList.map((p) => {
    const img = p.image_url || './assets/images/placeholders/hardware-wide.png';
    const stCls = p.wh_qty_available === 0 ? 'danger' : p.wh_qty_available <= p.min_reorder_level ? 'warn' : 'ok';
    const whMini = (p.warehouse_stocks || []).filter((w) => w.qty_on_hand > 0).map((w) => `${w.warehouse_code.replace('WH-', '')}:${w.qty_available}`).join(' • ');
    return `
      <tr data-prod-row="${p.id}">
        <td><img class="erp-thumb" src="${esc(img)}" alt="${esc(p.name)}" loading="lazy" /></td>
        <td>
          <div style="font-weight:800;color:var(--erp-ink);">${esc(p.name)}</div>
          <div style="font-size:0.72rem;color:var(--erp-muted);">Mã: <b>${esc(p.sku)}</b> • BH ${p.warranty_months}T ${p.track_serial ? '• Serial/IMEI' : ''}</div>
          ${whMini ? `<div style="font-size:0.69rem;color:var(--erp-sky-dark);margin-top:2px;">${esc(whMini)}</div>` : ''}
        </td>
        <td>
          <div><span class="erp-badge info">${esc(p.category_name)}</span></div>
          <div style="font-size:0.72rem;color:var(--erp-muted);margin-top:3px;">${esc(p.supplier_name || 'Chưa gắn NCC')}</div>
        </td>
        <td class="num">${vnd(p.cost_price)}</td>
        <td class="num">
          <div style="font-weight:800;color:var(--erp-ink);">${vnd(p.retail_price)}</div>
          <div style="font-size:0.71rem;color:var(--erp-muted);">Giá sỉ: ${vnd(p.wholesale_price)}</div>
          ${p.retail_price < p.cost_price
            ? `<div style="margin-top:2px;"><span class="erp-badge danger">BÁN LỖ ${vnd(p.cost_price - p.retail_price)}</span></div>`
            : `<div style="font-size:0.68rem;color:${p.retail_price === p.cost_price ? '#b45309' : '#047857'};font-weight:700;">Biên lẻ: ${p.retail_price > 0 ? Math.round(((p.retail_price - p.cost_price) / p.retail_price) * 1000) / 10 : 0}%</div>`}
        </td>
        <td class="num">
          <span class="erp-badge ${stCls}">${num(p.wh_qty_available)} ${esc(p.unit)}</span>
          <div style="font-size:0.68rem;color:var(--erp-muted);margin-top:2px;">Tối thiểu: ${p.min_reorder_level}</div>
        </td>
        <td>${p.is_active ? '<span class="erp-badge ok">Đang bán</span>' : '<span class="erp-badge navy">Ngừng bán</span>'}</td>
        <td style="text-align:right;white-space:nowrap;">
          <button type="button" class="erp-btn sm erp-btn-outline" data-edit-prod="${p.id}">Sửa</button>
          <button type="button" class="erp-btn sm erp-btn-danger" data-del-prod="${p.id}">Xóa</button>
        </td>
      </tr>`;
  }).join('');

  tbody.querySelectorAll('[data-edit-prod]').forEach((b) => {
    b.onclick = () => {
      const found = productsList.find((x) => x.id === Number(b.dataset.editProd));
      if (found) fillProductForm(found);
    };
  });
  tbody.querySelectorAll('[data-del-prod]').forEach((b) => {
    b.onclick = () => deleteProduct(Number(b.dataset.delProd));
  });
}

/* ============================================================================
 *  TAB 2: CATEGORIES CRUD
 * ============================================================================ */
export async function renderCategoriesTab() {
  const host = document.getElementById('tab-categories');
  if (!catInit) {
    catInit = true;
    host.innerHTML = `
      <div class="admin-card" id="catFormCard">
        <div class="admin-card-head">
          <h2 class="admin-card-title" id="catFormHeading">Quản lý Loại hàng — Thêm mới / Cập nhật</h2>
          <span class="admin-card-sub">Thiết lập nhóm sản phẩm, thời gian bảo hành và định mức tồn tối thiểu mặc định</span>
        </div>
        <div id="catFormBanner" class="erp-alert-banner"></div>
        <form id="catForm">
          <div class="admin-form-grid">
            <div class="admin-field">
              <label>Mã Loại hàng <span class="req">*</span></label>
              <input type="text" id="cfCode" class="admin-input" placeholder="VD: CAT-NET" required />
            </div>
            <div class="admin-field span-2">
              <label>Tên Loại hàng <span class="req">*</span></label>
              <input type="text" id="cfName" class="admin-input" placeholder="VD: Thiết Bị Mạng & NAS Studio" required />
            </div>
            <div class="admin-field">
              <label>Nhóm danh mục cha</label>
              <input type="text" id="cfParent" class="admin-input" value="Linh Kiện & Thiết Bị" />
            </div>
            <div class="admin-field">
              <label>Bảo hành mặc định (Tháng)</label>
              <input type="number" id="cfWarranty" class="admin-input" min="0" max="120" value="36" />
            </div>
            <div class="admin-field">
              <label>Mức tồn tối thiểu mặc định</label>
              <input type="number" id="cfRop" class="admin-input" min="0" max="1000" value="5" />
            </div>
            <div class="admin-field">
              <label>Trạng thái</label>
              <select id="cfActive" class="admin-select">
                <option value="1">Đang áp dụng</option>
                <option value="0">Tạm khóa</option>
              </select>
            </div>
            <div class="admin-field">
              <label>Mô tả ngắn</label>
              <input type="text" id="cfDesc" class="admin-input" placeholder="Ghi chú phân nhóm sản phẩm..." />
            </div>
          </div>
          <div class="admin-form-actions">
            <button type="submit" class="erp-btn erp-btn-primary" id="cfSubmitBtn">Thêm mới Loại hàng</button>
            <button type="button" class="erp-btn erp-btn-danger" id="cfDeleteBtn" style="display:none;">Xóa Loại hàng</button>
            <button type="button" class="erp-btn erp-btn-outline" id="cfResetBtn">Làm mới Form</button>
          </div>
        </form>
      </div>

      <div class="admin-card">
        <div class="admin-card-head">
          <h2 class="admin-card-title">Danh sách Loại hàng</h2>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <input type="text" id="csQuery" class="admin-input" style="width:240px;" placeholder="Tìm mã, tên, nhóm cha..." />
            <button type="button" class="erp-btn erp-btn-navy" id="csSearchBtn">Tìm kiếm</button>
            <button type="button" class="erp-btn erp-btn-outline" id="csResetBtn">Tất cả</button>
          </div>
        </div>
        <div class="admin-table-wrap">
          <table class="admin-data-table">
            <thead>
              <tr>
                <th>Mã Loại</th>
                <th>Tên Loại hàng</th>
                <th>Nhóm cha</th>
                <th class="num">BH mặc định</th>
                <th class="num">Tồn tối thiểu</th>
                <th class="num">Số sản phẩm</th>
                <th class="num">Tổng tồn</th>
                <th>Trạng thái</th>
                <th style="text-align:right;">Thao tác</th>
              </tr>
            </thead>
            <tbody id="catTableBody"></tbody>
          </table>
        </div>
      </div>
    `;

    disableNumberWheelScroll(host);
    bindEnterSearch(document.getElementById('csQuery'), loadCategoriesTable);
    document.getElementById('catForm').onsubmit = handleSaveCategory;
    document.getElementById('cfResetBtn').onclick = resetCategoryForm;
    document.getElementById('cfDeleteBtn').onclick = () => { if (editingCategoryId) deleteCategory(editingCategoryId); };
    document.getElementById('csSearchBtn').onclick = loadCategoriesTable;
    document.getElementById('csResetBtn').onclick = () => { document.getElementById('csQuery').value = ''; loadCategoriesTable(); };
  }

  await loadCategoriesTable();
}

function resetCategoryForm() {
  editingCategoryId = null;
  document.getElementById('catForm').reset();
  clearFormFieldErrors(document.getElementById('catForm'));
  document.getElementById('cfParent').value = 'Linh Kiện & Thiết Bị';
  document.getElementById('cfWarranty').value = '36';
  document.getElementById('cfRop').value = '5';
  document.getElementById('cfActive').value = '1';
  document.getElementById('catFormHeading').textContent = 'Quản lý Loại hàng — Thêm mới / Cập nhật';
  document.getElementById('cfSubmitBtn').textContent = 'Thêm mới Loại hàng';
  document.getElementById('cfDeleteBtn').style.display = 'none';
  setFormEditState(document.getElementById('catFormCard'), { editing: false });
  setBanner('catFormBanner', '', '');
}

async function handleSaveCategory(e) {
  e.preventDefault();
  setBanner('catFormBanner', '', '');
  const catForm = document.getElementById('catForm');
  clearFormFieldErrors(catForm);
  const payload = {
    code: document.getElementById('cfCode').value.trim(),
    name: document.getElementById('cfName').value.trim(),
    parent_group: document.getElementById('cfParent').value.trim(),
    default_warranty_months: Number(document.getElementById('cfWarranty').value),
    min_stock_default: Number(document.getElementById('cfRop').value),
    is_active: Number(document.getElementById('cfActive').value),
    description: document.getElementById('cfDesc').value.trim()
  };
  const btn = document.getElementById('cfSubmitBtn');
  let savedId = null;
  let savedOk = false;
  await withButtonLoading(btn, editingCategoryId ? 'Đang cập nhật...' : 'Đang lưu...', async () => {
    try {
      const prevEditId = editingCategoryId;
      const res = editingCategoryId
        ? await apiFetch(`/api/categories/${editingCategoryId}`, { method: 'PUT', body: payload })
        : await apiFetch('/api/categories', { method: 'POST', body: payload });
      savedId = res.item?.id || prevEditId;
      savedOk = true;
      showToast(res.message || 'Đã lưu loại hàng.', 'ok');
    } catch (err) {
      applyApiFieldErrors(catForm, err, { code: '#cfCode', name: '#cfName' });
      setBanner('catFormBanner', 'err', err.message);
    }
  });
  if (savedOk) {
    resetCategoryForm();
    await refreshMeta();
    await loadCategoriesTable();
    if (savedId) flashTableRow(document.getElementById('catTableBody'), `tr[data-cat-row="${savedId}"]`, 'ok');
  }
}

async function deleteCategory(id) {
  const cat = categoriesList.find((x) => x.id === id);
  const ok = await confirmAction({
    title: 'Xóa loại hàng',
    message: `Xác nhận xóa loại hàng ${cat ? `[${cat.code}] ${cat.name}` : `#${id}`}?`,
    detail: 'Loại hàng đang chứa sản phẩm sẽ không thể xóa.',
    confirmText: 'Xóa loại hàng',
    variant: 'danger'
  });
  if (!ok) return;
  try {
    const res = await apiFetch(`/api/categories/${id}`, { method: 'DELETE' });
    await animateRowDelete(document.querySelector(`#catTableBody tr[data-cat-row="${id}"]`));
    showToast(res.message || 'Đã xóa loại hàng.', 'ok');
    if (editingCategoryId === id) resetCategoryForm();
    await refreshMeta();
    await loadCategoriesTable();
  } catch (err) {
    setBanner('catFormBanner', 'err', err.message);
    showToast(err.message, 'err');
  }
}

async function loadCategoriesTable() {
  const q = document.getElementById('csQuery')?.value?.trim() || '';
  const res = await apiFetch(`/api/categories${q ? `?q=${encodeURIComponent(q)}` : ''}`);
  categoriesList = res.items || [];
  const tbody = document.getElementById('catTableBody');
  tbody.innerHTML = categoriesList.map((c) => `
    <tr data-cat-row="${c.id}">
      <td><b>${esc(c.code)}</b></td>
      <td>
        <div style="font-weight:800;">${esc(c.name)}</div>
        ${c.description ? `<div style="font-size:0.71rem;color:var(--erp-muted);">${esc(c.description)}</div>` : ''}
      </td>
      <td>${esc(c.parent_group)}</td>
      <td class="num">${c.default_warranty_months}T</td>
      <td class="num">${c.min_stock_default}</td>
      <td class="num"><b>${num(c.product_count)}</b></td>
      <td class="num">${num(c.total_stock)}</td>
      <td>${c.is_active ? '<span class="erp-badge ok">Hoạt động</span>' : '<span class="erp-badge navy">Tạm khóa</span>'}</td>
      <td style="text-align:right;white-space:nowrap;">
        <button type="button" class="erp-btn sm erp-btn-outline" data-edit-cat="${c.id}">Sửa</button>
        <button type="button" class="erp-btn sm erp-btn-danger" data-del-cat="${c.id}">Xóa</button>
      </td>
    </tr>`).join('');

  tbody.querySelectorAll('[data-edit-cat]').forEach((b) => {
    b.onclick = () => {
      const c = categoriesList.find((x) => x.id === Number(b.dataset.editCat));
      if (!c) return;
      editingCategoryId = c.id;
      document.getElementById('cfCode').value = c.code;
      document.getElementById('cfName').value = c.name;
      document.getElementById('cfParent').value = c.parent_group;
      document.getElementById('cfWarranty').value = c.default_warranty_months;
      document.getElementById('cfRop').value = c.min_stock_default;
      document.getElementById('cfActive').value = String(c.is_active);
      document.getElementById('cfDesc').value = c.description || '';
      document.getElementById('catFormHeading').textContent = `Đang chỉnh sửa Loại hàng #${c.id} — ${c.code}`;
      document.getElementById('cfSubmitBtn').textContent = 'Cập nhật Loại hàng';
      document.getElementById('cfDeleteBtn').style.display = 'inline-flex';
      setFormEditState(document.getElementById('catFormCard'), {
        editing: true,
        label: `Đang sửa ${c.code}`,
        onCancel: resetCategoryForm
      });
      setBanner('catFormBanner', '', '');
    };
  });
  tbody.querySelectorAll('[data-del-cat]').forEach((b) => {
    b.onclick = () => deleteCategory(Number(b.dataset.delCat));
  });
}
