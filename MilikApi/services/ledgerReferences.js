// The document number people know (PM0134, RCT00012, INV00045) for each ledger entry, never an internal id.
import mongoose from "mongoose";

// Looked up where entries don't reliably carry their own number: [model, field]. "job.jobNumber" = on a linked record.
const DOCUMENTS = {
  payment_voucher: ["PaymentVoucher", "voucherNo"],
  petty_cash_disbursement: ["PettyCashDisbursement", "voucherNumber"],
  petty_cash_replenishment: ["PettyCashReplenishment", "replenishmentNumber"],
  processed_statement: ["ProcessedStatement", "sourceStatementNumber"],
  rent_payment: ["RentPayment", "receiptNumber"],
  invoice: ["TenantInvoice", "invoiceNumber"],
  invoice_note: ["TenantInvoiceNote", "noteNumber"],
  tax_remittance: ["TaxRemittance", "paymentReference"],
  expense_requisition: ["ExpenseRequisition", "requisitionNo"],
  advance: ["LandlordAdvancement", "referenceNo"],
  recurring_deduction: ["LandlordStandingOrder", "standingOrderNo"],
  landlord_receipt: ["LandlordReceipt", "receiptNumber"],
  client_invoice: ["ClientInvoice", "invoiceNumber"],
  client_invoice_note: ["ClientCreditNote", "noteNumber"],
  client_payment: ["ClientReceipt", "receiptNumber"],
  carwash_payment: ["CarWashPayment", "job.jobNumber"],
  carwash_loyalty_redemption: ["CarWashJob", "jobNumber"],
  carwash_expense: ["CarWashExpense", "expenseNumber"],
  carwash_commission: ["CarWashStaffCommission", "jobNumber"],
  carwash_commission_payout: ["CarWashCommissionPayout", "payoutNumber"],
  carwash_savings_disbursement: ["CarWashStaffSaving", "savingsPayoutNumber"],
  pos_sale: ["POSSale", "receiptNumber"],
  pos_purchase_receipt: ["InvStockEntry", "reference"],
  pos_stock_adjustment: ["InvStockEntry", "reference"],
  pos_session_close: ["POSSession", "sessionNumber"],
  inv_cost_revaluation: ["InvProduct", "sku"],
  inv_supplier_payment: ["InvSupplierPayment", "paymentNumber"],
  pos_credit_payment: ["POSCreditPayment", "paymentNumber"],
  pos_shortage_charge: ["POSShortageCharge", "chargeNumber"],
  pos_shortage_recovery: ["POSShortageRecovery", "recoveryNumber"],
  pos_return: ["POSReturn", "returnNumber"],
  pos_till_movement: ["POSTillMovement", "reference"],
  payroll_period: ["HRPayrollPeriod", "label"],
  property_sale_payment: ["SalePayment", "paymentNumber"],
  property_sale_commission: ["SaleCommission", "commissionNumber"],
  property_sale_commission_tier: ["SaleCommission", "commissionNumber"],
  property_sale_commission_payout: ["SaleCommission", "commissionNumber"],
  property_sale_owner_commission_tier: ["SaleOwnerCommission", "commissionNumber"],
  property_sale_owner_payout: ["SaleOwnerPayout", "payoutNumber"],
  property_sale_agency_commission_payout: ["SaleAgencyCommissionPayout", "payoutNumber"],
  property_sale_commission_receipt: ["SaleCommissionReceipt", "receiptNumber"],
  property_sale_advocate_recharge_remittance: ["SaleAdvocateRechargeRemittance", "remittanceNumber"],
};
const OWN_NUMBERS = [
  "voucherNo", "receiptNumber", "paymentNumber", "noteNumber", "invoiceNumber", "journalNo", "requisitionNo", "commissionNumber", "payoutNumber",
  "jobNumber", "standingOrderNo", "referenceNo", "sourceStatementNumber", "referenceNumber", "reference",
];

// Some entries belong to one part of a record: "<record id>:<part>"
const recordId = (entry) => String(entry.sourceTransactionId || "").split(":")[0];

export const addDocumentNumbers = async (entries) => {
  const idsByType = new Map();
  for (const entry of entries) {
    if (!DOCUMENTS[entry.sourceTransactionType] || !/^[a-f\d]{24}$/i.test(recordId(entry))) continue;
    if (!idsByType.has(entry.sourceTransactionType)) idsByType.set(entry.sourceTransactionType, []);
    idsByType.get(entry.sourceTransactionType).push(recordId(entry)); // push: copying the list per entry was quadratic
  }
  const numbers = new Map();
  await Promise.all([...idsByType].map(async ([type, ids]) => {
    const [name, path] = DOCUMENTS[type];
    const [field, linkedField] = path.split(".");
    const query = mongoose.models[name]?.find({ _id: { $in: ids } }).select(field).lean();
    const docs = query && (await (linkedField ? query.populate(field, linkedField) : query));
    docs?.forEach((doc) => numbers.set(`${type}:${doc._id}`, linkedField ? doc[field]?.[linkedField] : doc[field]));
  }));
  return entries.map((entry) => {
    const details = entry.metadata?.originalMetadata || entry.metadata || {};
    const own = OWN_NUMBERS.map((key) => details[key]).find(Boolean);
    return { ...entry, documentNumber: numbers.get(`${entry.sourceTransactionType}:${recordId(entry)}`) || own || "" };
  });
};
