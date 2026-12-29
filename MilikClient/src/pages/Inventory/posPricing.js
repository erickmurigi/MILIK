// How a POS sale is priced — one pure function the server trusts and tests pin down. The till screen
// mirrors this file line for line (MilikApi/modules/inventory/services/posPricing.js), so what the cashier sees is
// exactly what gets saved.
//
// Per line (unit price p, discount per unit d, qty q, VAT rate r%):
//   VAT on top   (pricesIncludeVat = false): net = (p − d)·q, vat = net·r/100,           total = net + vat
//   VAT included (pricesIncludeVat = true):  total = (p − d)·q, vat = total·r/(100 + r),  net = total − vat
// Sale: subtotal = Σ p·q, totalDiscount = Σ d·q, totalVat = Σ vat, grandTotal = Σ total.

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

export const priceLine = ({ unitPrice, discount = 0, qty, vatRate = 0 }, { pricesIncludeVat = false } = {}) => {
  const p = Number(unitPrice) || 0;
  const d = Number(discount) || 0;
  const q = Number(qty) || 0;
  const rate = Number(vatRate) || 0;
  if (pricesIncludeVat) {
    const lineTotal = r2((p - d) * q);
    const vatAmount = rate > 0 ? r2((lineTotal * rate) / (100 + rate)) : 0;
    return { netAmount: r2(lineTotal - vatAmount), vatAmount, lineTotal };
  }
  const netAmount = r2((p - d) * q);
  const vatAmount = rate > 0 ? r2((netAmount * rate) / 100) : 0;
  return { netAmount, vatAmount, lineTotal: r2(netAmount + vatAmount) };
};

export const priceSale = (lines = [], options = {}) => {
  let subtotal = 0;
  let totalDiscount = 0;
  let totalVat = 0;
  let grandTotal = 0;
  const priced = lines.map((line) => {
    const out = priceLine(line, options);
    subtotal += (Number(line.unitPrice) || 0) * (Number(line.qty) || 0);
    totalDiscount += (Number(line.discount) || 0) * (Number(line.qty) || 0);
    totalVat += out.vatAmount;
    grandTotal += out.lineTotal;
    return { ...line, ...out };
  });
  return {
    lines: priced,
    subtotal: r2(subtotal),
    totalDiscount: r2(totalDiscount),
    totalVat: r2(totalVat),
    grandTotal: r2(grandTotal),
  };
};

// What `qty` units of a sale line refund, from what the customer actually paid on that line (discount
// and VAT included). The last units back take whatever is left, so a line returned in pieces always
// adds up to the cent. line: { qty, lineTotal, vatAmount, qtyReturned, amountReturned, vatReturned }.
export const refundForLine = (line, qty) => {
  const sold = Number(line.qty) || 0;
  const remaining = sold - (Number(line.qtyReturned) || 0);
  if (sold <= 0 || qty <= 0) return { lineTotal: 0, vatAmount: 0, netAmount: 0 };
  if (qty >= remaining - 1e-9) {
    const lineTotal = r2((Number(line.lineTotal) || 0) - (Number(line.amountReturned) || 0));
    const vatAmount = r2((Number(line.vatAmount) || 0) - (Number(line.vatReturned) || 0));
    return { lineTotal, vatAmount, netAmount: r2(lineTotal - vatAmount) };
  }
  const lineTotal = r2(((Number(line.lineTotal) || 0) * qty) / sold);
  const vatAmount = r2(((Number(line.vatAmount) || 0) * qty) / sold);
  return { lineTotal, vatAmount, netAmount: r2(lineTotal - vatAmount) };
};
