import { HttpError } from './validators.mjs';

export function fmtVnd(n) {
  const rounded = Math.round(Number(n) || 0);
  const sign = rounded < 0 ? '-' : '';
  return `${sign}${String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ`;
}

/**
 * Builds a uniform 409 Conflict error explicitly naming every conflicting factor.
 */
export function buildDuplicateConflictError(entityLabel, conflicts = []) {
  const cleanConflicts = (conflicts || []).filter(Boolean);
  if (cleanConflicts.length === 1) {
    const c = cleanConflicts[0];
    const owner = c.conflict_record ? ` (đang thuộc ${c.conflict_record})` : '';
    return new HttpError(
      409,
      `Không thể lưu ${entityLabel} do bị trùng ${c.label} "${c.value}"${owner}. Vui lòng nhập ${c.label} khác.`,
      {
        code: 'DUPLICATE_DATA',
        entity: entityLabel,
        duplicate_fields: cleanConflicts
      }
    );
  }

  const summary = cleanConflicts
    .map((c) => `${c.label} "${c.value}"${c.conflict_record ? ` (${c.conflict_record})` : ''}`)
    .join('; ');
  return new HttpError(
    409,
    `Không thể lưu ${entityLabel} do bị trùng ${cleanConflicts.length} yếu tố: ${summary}. Vui lòng kiểm tra và đổi các trường bị trùng.`,
    {
      code: 'DUPLICATE_DATA',
      entity: entityLabel,
      duplicate_fields: cleanConflicts
    }
  );
}

/**
 * Computes a non-loss default B2B wholesale price (<= retail and >= cost when retail > 0).
 */
export function computeSafeDefaultWholesale(costPrice, retailPrice) {
  const cost = Math.max(0, Number(costPrice || 0));
  const retail = Math.max(0, Number(retailPrice || 0));
  if (retail <= 0) return 0;
  return Math.min(retail, Math.max(cost, Math.round(retail * 0.91)));
}

/**
 * Validates product cost/retail/wholesale prices so selling prices never sit below cost.
 */
export function validateProductPricing({ cost_price, retail_price, wholesale_price }) {
  const cost = Number(cost_price || 0);
  const retail = Number(retail_price || 0);
  const wholesale = Number(wholesale_price || 0);

  if (retail < cost) {
    const lossPerUnit = cost - retail;
    throw new HttpError(
      400,
      `Giá bán lẻ (${fmtVnd(retail)}) thấp hơn Giá vốn nhập (${fmtVnd(cost)}) — sẽ bán lỗ ${fmtVnd(lossPerUnit)}/đơn vị. Vui lòng đặt Giá bán lẻ >= Giá vốn nhập.`,
      {
        code: 'BELOW_COST_RETAIL',
        fields: ['retail_price', 'cost_price'],
        cost_price: cost,
        retail_price: retail,
        loss_per_unit: lossPerUnit
      }
    );
  }

  if (wholesale > 0 && wholesale < cost) {
    const lossPerUnit = cost - wholesale;
    throw new HttpError(
      400,
      `Giá bán sỉ B2B (${fmtVnd(wholesale)}) thấp hơn Giá vốn nhập (${fmtVnd(cost)}) — sẽ bán lỗ ${fmtVnd(lossPerUnit)}/đơn vị. Vui lòng đặt Giá bán sỉ >= Giá vốn nhập (hoặc để 0 nếu dùng giá lẻ).`,
      {
        code: 'BELOW_COST_WHOLESALE',
        fields: ['wholesale_price', 'cost_price'],
        cost_price: cost,
        wholesale_price: wholesale,
        loss_per_unit: lossPerUnit
      }
    );
  }

  if (wholesale > 0 && wholesale > retail) {
    throw new HttpError(
      400,
      `Giá bán sỉ B2B (${fmtVnd(wholesale)}) không được cao hơn Giá bán lẻ (${fmtVnd(retail)}).`,
      {
        code: 'WHOLESALE_EXCEEDS_RETAIL',
        fields: ['wholesale_price', 'retail_price'],
        retail_price: retail,
        wholesale_price: wholesale
      }
    );
  }
}

/**
 * Evaluates a purchase receipt line against the product's current selling prices
 * to prevent purchase costs from silently putting the product into a loss position.
 */
export function evaluatePurchaseLinePricing({
  product,
  qty,
  unit_cost,
  discount_pct = 0,
  line_total,
  oldTotalQty = 0,
  autoAdjustSalePrice = false,
  lineIndex = 0
}) {
  const q = Math.max(0, Number(qty || 0));
  const rawCost = Number(unit_cost || 0);
  const gross = q * rawCost;
  const effLineTotal = line_total !== undefined && line_total !== null
    ? Number(line_total)
    : gross - Math.round((gross * Number(discount_pct || 0)) / 100);
  const effUnitCost = q > 0 ? Math.round(effLineTotal / q) : rawCost;

  const oldCost = Number(product.cost_price || 0);
  const oldRetail = Number(product.retail_price || 0);
  const oldWholesale = Number(product.wholesale_price || 0);

  const denom = oldTotalQty + q;
  const newAvgCost = denom > 0
    ? Math.round(((oldTotalQty * oldCost) + (q * effUnitCost)) / denom)
    : effUnitCost;

  const costFloor = Math.max(effUnitCost, newAvgCost);
  const retailLoss = costFloor > 0 && oldRetail < costFloor;
  const wholesaleLoss = costFloor > 0 && oldWholesale > 0 && oldWholesale < costFloor;

  if (retailLoss || wholesaleLoss) {
    const reasons = [];
    if (retailLoss) reasons.push(`Giá bán lẻ hiện tại (${fmtVnd(oldRetail)})`);
    if (wholesaleLoss) reasons.push(`Giá bán sỉ hiện tại (${fmtVnd(oldWholesale)})`);
    const deficit = Math.max(
      retailLoss ? costFloor - oldRetail : 0,
      wholesaleLoss ? costFloor - oldWholesale : 0
    );

    if (!autoAdjustSalePrice) {
      throw new HttpError(
        400,
        `Dòng #${lineIndex + 1} ([${product.sku}] ${product.name}): đơn giá nhập sau chiết khấu ${fmtVnd(effUnitCost)} (giá vốn bình quân sau nhập ${fmtVnd(newAvgCost)}) cao hơn ${reasons.join(' và ')} — sẽ gây bán lỗ ${fmtVnd(deficit)}/đơn vị. Hãy giảm giá nhập, cập nhật giá bán trước, hoặc bật tùy chọn "Tự động điều chỉnh giá bán theo giá nhập mới".`,
        {
          code: 'PURCHASE_EXCEEDS_SALE_PRICE',
          line_index: lineIndex,
          product_id: product.id,
          sku: product.sku,
          eff_unit_cost: effUnitCost,
          new_avg_cost: newAvgCost,
          retail_price: oldRetail,
          wholesale_price: oldWholesale,
          loss_per_unit: deficit
        }
      );
    }

    const retailRatio = (oldCost > 0 && oldRetail > oldCost)
      ? Math.max(1.10, oldRetail / oldCost)
      : 1.15;
    const nextRetail = retailLoss
      ? Math.max(costFloor, Math.ceil((costFloor * retailRatio) / 1000) * 1000)
      : oldRetail;

    let nextWholesale = oldWholesale;
    if (oldWholesale > 0) {
      const wholeRatio = (oldCost > 0 && oldWholesale > oldCost)
        ? Math.max(1.05, oldWholesale / oldCost)
        : null;
      const cand = wholeRatio
        ? Math.ceil((costFloor * wholeRatio) / 1000) * 1000
        : computeSafeDefaultWholesale(costFloor, nextRetail);
      nextWholesale = Math.min(nextRetail, Math.max(costFloor, cand));
    }

    return { newAvgCost, effUnitCost, adjusted: true, nextRetail, nextWholesale };
  }

  return { newAvgCost, effUnitCost, adjusted: false, nextRetail: oldRetail, nextWholesale: oldWholesale };
}

/**
 * Blocks any sales invoice or POS checkout whose line net or total net merchandise
 * revenue drops below product cost price.
 */
export function validateSaleAntiLoss({ parsedLines = [], prodCache, extraDiscount = 0 }) {
  let totalCogs = 0;
  let netBeforeExtra = 0;

  for (let idx = 0; idx < parsedLines.length; idx++) {
    const line = parsedLines[idx];
    const prod = prodCache.get(line.product_id);
    if (!prod) continue;
    const cost = Number(prod.cost_price || 0);
    const lineCost = line.qty * cost;
    totalCogs += lineCost;
    netBeforeExtra += Number(line.line_total || 0);

    if (line.line_total < lineCost) {
      const effUnitSell = line.qty > 0 ? Math.round(line.line_total / line.qty) : Number(line.unit_price || 0);
      const lossAmt = lineCost - line.line_total;
      throw new HttpError(
        400,
        `Không cho phép bán lỗ ở dòng #${idx + 1} ([${prod.sku}] ${prod.name}): đơn giá bán sau chiết khấu (${fmtVnd(effUnitSell)}) thấp hơn giá vốn nhập (${fmtVnd(cost)}) — lỗ ${fmtVnd(lossAmt)}.`,
        {
          code: 'BELOW_COST_SALE_LINE',
          line_index: idx,
          product_id: prod.id,
          sku: prod.sku,
          cost_price: cost,
          effective_unit_price: effUnitSell,
          loss_amount: lossAmt
        }
      );
    }
  }

  const netAfterExtra = Math.max(0, netBeforeExtra - Math.max(0, Number(extraDiscount || 0)));
  if (netAfterExtra < totalCogs) {
    const lossAmount = totalCogs - netAfterExtra;
    const maxAllowedExtra = Math.max(0, netBeforeExtra - totalCogs);
    throw new HttpError(
      400,
      `Không cho phép xuất hóa đơn bán lỗ: doanh thu hàng hóa sau giảm giá (${fmtVnd(netAfterExtra)}) thấp hơn tổng giá vốn nhập (${fmtVnd(totalCogs)}) — lỗ ${fmtVnd(lossAmount)}. Mức giảm thêm tối đa để không lỗ là ${fmtVnd(maxAllowedExtra)}.`,
      {
        code: 'BELOW_COST_SALE_TOTAL',
        total_cogs: totalCogs,
        net_revenue: netAfterExtra,
        loss_amount: lossAmount,
        max_extra_discount: maxAllowedExtra
      }
    );
  }
}
