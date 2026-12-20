import SaleDeal from "../models/SaleDeal.js";
import SalePayment from "../models/SalePayment.js";
import { round2 } from "../../../utils/math.js";

const inPeriod = (date, start, end) => date && date >= start && date <= end;

// Gathers one deal's full obligation (purchase price + additionalCharges) and every payment
// allocation against it within a period, folded into a flat, running-balance line list — the buyer-
// side mirror of ownerStatementService.generateOwnerStatementData. Debit = an obligation accrued
// (the buyer owes more); credit = a payment allocation (the buyer paid some of it off) — the
// opposite sense from the owner statement, which is about money flowing TO the owner.
export const generateBuyerStatementData = async ({ businessId, dealId, periodStart, periodEnd }) => {
  const start = new Date(periodStart);
  const end = new Date(periodEnd);

  const deal = await SaleDeal.findOne({ _id: dealId, business: businessId })
    .select("dealNumber agreedPrice additionalCharges buyer dealDate collectionMode depositPct depositAmount depositConfirmations").lean();
  if (!deal) return { deal: null, lines: [], totals: { totalObligation: 0, totalPaid: 0, netBalance: 0 } };

  const rawLines = [];

  // Deposit-only deal: the buyer owes only the deposit (paid to the programme and confirmed here); the rest
  // of the price is between the buyer and the programme, so it never appears as owed.
  if (deal.collectionMode === "deposit_only") {
    if (inPeriod(deal.dealDate, start, end)) {
      rawLines.push({
        transactionDate: deal.dealDate, category: "deposit_accrual", chargeType: "deposit",
        direction: "debit", amount: round2(deal.depositAmount),
        description: `Deposit (${deal.depositPct}% of KES ${round2(deal.agreedPrice).toLocaleString()}) — ${deal.dealNumber}`,
        sourceTransactionType: "property_sale_deal", sourceTransactionId: String(deal._id),
      });
    }
    for (const c of deal.depositConfirmations || []) {
      if (c.voided || !inPeriod(c.date, start, end)) continue;
      rawLines.push({
        transactionDate: c.date, category: "deposit_confirmation", chargeType: "deposit",
        direction: "credit", amount: round2(c.amount),
        description: `Deposit paid to programme${c.reference ? ` · ${c.reference}` : ""}`,
        sourceTransactionType: "property_sale_deposit_confirmation", sourceTransactionId: String(c._id),
      });
    }
  }
  if (deal.collectionMode !== "deposit_only") {

  // Both obligation types accrue the moment the deal itself was struck — same date for both, so a
  // same-day payment line (pushed after these in the array below) sorts after them in the stable sort.
  if (inPeriod(deal.dealDate, start, end)) {
    rawLines.push({
      transactionDate: deal.dealDate, category: "purchase_price_accrual", chargeType: "purchase_price",
      direction: "debit", amount: round2(deal.agreedPrice),
      description: `Purchase Price — ${deal.dealNumber}`,
      sourceTransactionType: "property_sale_deal", sourceTransactionId: String(deal._id),
    });
    for (const charge of deal.additionalCharges || []) {
      rawLines.push({
        transactionDate: deal.dealDate, category: "charge_accrual", chargeType: charge.chargeType,
        direction: "debit", amount: round2(charge.amount),
        description: `${charge.label} — ${deal.dealNumber}`,
        sourceTransactionType: "property_sale_deal_charge", sourceTransactionId: `${deal._id}:${charge.chargeType}`,
      });
    }
  }

  const payments = await SalePayment.find({
    business: businessId, deal: dealId, status: "paid", paymentDate: { $gte: start, $lte: end },
  }).select("amount paymentDate paymentNumber allocations isTakeOn").lean();

  for (const payment of payments) {
    // A payment with no allocations is, by the same fallback every other part of this feature uses,
    // entirely a purchase_price payment — this is the one place that fallback is made explicit as a
    // real line, rather than left implicit inside an aggregate.
    const allocations = payment.allocations?.length ? payment.allocations : [{ chargeType: "purchase_price", amount: payment.amount }];
    for (const a of allocations) {
      rawLines.push({
        transactionDate: payment.paymentDate, category: "payment_allocation", chargeType: a.chargeType,
        direction: "credit", amount: round2(a.amount),
        description: payment.isTakeOn
          ? `Paid before going live on Milik · ${payment.paymentNumber}`
          : a.chargeType === "purchase_price"
          ? `Payment received · ${payment.paymentNumber}`
          : `Payment received (${a.chargeType}) · ${payment.paymentNumber}`,
        sourceTransactionType: "property_sale_payment", sourceTransactionId: String(payment._id),
      });
    }
  }
  }

  rawLines.sort((a, b) => new Date(a.transactionDate) - new Date(b.transactionDate));

  let runningBalance = 0;
  const lines = rawLines.map((line, i) => {
    runningBalance = round2(runningBalance + (line.direction === "debit" ? line.amount : -line.amount));
    return { ...line, lineNumber: i + 1, runningBalance };
  });

  const sumBy = (direction) => round2(lines.filter((l) => l.direction === direction).reduce((s, l) => s + l.amount, 0));
  const totalObligation = sumBy("debit");
  const totalPaid = sumBy("credit");
  const netBalance = round2(totalObligation - totalPaid);

  return { deal, lines, totals: { totalObligation, totalPaid, netBalance } };
};
