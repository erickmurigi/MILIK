// Shared "split one payment across purchase price + additional charges" logic — used by both
// SaleDeals.jsx's and SalePayments.jsx's payment-recording/editing modals, so the two screens can
// never drift apart on how a split is built, defaulted or validated.
import { round2 } from "./SaleScheduleGenerator";

export { round2 };

// A payment that exceeds every real obligation above allocates the excess here instead of blocking —
// tracked as a liability on the deal (see MilikApi's chargeTypes.js UNAPPLIED_CHARGE_TYPE_CODE /
// propertySaleAccountingService.js's "2165" account), same idea as PMS's RentPayment "unapplied" bucket.
export const UNAPPLIED_CHARGE_TYPE = "unapplied";
export const UNAPPLIED_LABEL = "Unapplied / Advance Credit";

// One row per obligation a deal actually has — purchase price always first, same order a Buyer
// Statement shows. `purchasePriceRemaining` is passed in rather than recomputed here, since each
// caller already has its own "what's the balance" figure (SaleDeals.jsx's dealBalance(), SalePayments
// .jsx's selectedDeal.balance) and this stays a pure function of whatever that figure is.
export const buildChargeObligations = (deal, purchasePriceRemaining) => {
  const additionalCharges = deal?.additionalCharges ?? [];
  const chargesPaid = deal?.chargesPaid ?? {};
  return [
    { chargeType: "purchase_price", label: "Purchase Price", remaining: round2(purchasePriceRemaining) },
    ...additionalCharges.map((c) => ({ chargeType: c.chargeType, label: c.label, remaining: round2(c.amount - (chargesPaid[c.chargeType] || 0)) })),
  ];
};

// Fills obligations in order (price first) until `amount` is exhausted — a sensible default that's
// still fully editable per row afterward, same "apply then let the user adjust" shape as the Tenant
// Receipts allocation preview. Anything still left over once every obligation is fully covered (a
// genuine overpayment) lands in the UNAPPLIED_CHARGE_TYPE bucket automatically, so the total always
// reconciles to `amount` and the payment is never blocked for simply paying more than was owed.
export const distributeAmount = (amount, obligations) => {
  let left = round2(Number(amount) || 0);
  const next = [];
  for (const o of obligations) {
    if (left <= 0 || o.remaining <= 0) continue;
    const take = Math.min(left, o.remaining);
    next.push({ chargeType: o.chargeType, amount: take });
    left = round2(left - take);
  }
  if (left > 0) next.push({ chargeType: UNAPPLIED_CHARGE_TYPE, amount: left });
  return next;
};

// The derived numbers a submit-guard / payload needs — kept as one function so a caller can't compute
// allocatedTotal/mismatch slightly differently from what PaymentAllocationFields itself renders.
export const computeAllocationState = (amount, allocations, obligations) => {
  const allocationRows = allocations?.length ? allocations : distributeAmount(amount, obligations);
  const allocatedTotal = round2(allocationRows.reduce((s, a) => s + (Number(a.amount) || 0), 0));
  const allocationMismatch = Number(amount) > 0 && Math.abs(allocatedTotal - Number(amount)) > 0.01;
  return { allocationRows, allocatedTotal, allocationMismatch };
};
