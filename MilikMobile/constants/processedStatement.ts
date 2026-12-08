// Shared vocabulary for Processed Statements (the finalized landlord-statement archive) and the
// landlord-payment/recovery actions taken against them — kept in one place so the list and detail
// screens can't drift into inconsistent status/payment-method vocabulary.

export type { StatusCfg } from './theme';
import { statusCfg, type StatusCfg } from './theme';

// Mirrors ProcessedStatementSchema.status in MilikApi/models/ProcessedStatement.js exactly.
export const STATEMENT_STATUS_CFG: Record<string, StatusCfg> = {
  unpaid:    statusCfg('danger', 'Unpaid'),
  part_paid: statusCfg('warning', 'Part Paid'),
  paid:      statusCfg('success', 'Paid'),
  processed: statusCfg('neutral', 'Processed'),
  reversed:  statusCfg('neutral', 'Reversed'),
};

// Mirrors the `tab` query param handled by getStatementsByBusiness
// (MilikApi/controllers/propertyController/processedStatements.js) exactly — these override the
// plain `status` filter server-side, and are the most useful mobile filter chips since they match
// the web app's own tab vocabulary.
export const STATEMENT_TABS = [
  { key: 'all',              label: 'All'             },
  { key: 'outstanding',      label: 'Outstanding'      },
  { key: 'recoveries',       label: 'Recoveries'       },
  { key: 'paid',             label: 'Paid'             },
  { key: 'processed',        label: 'Processed'        },
  { key: 'management_fees',  label: 'Mgmt Fees'        },
] as const;

// Mirrors statementTransactionHistorySchema.paymentMethod (same file) — the enum accepted by
// POST /landlord-payments/pay and /record-recovery (via normalizePaymentMethod in
// landlordPaymentController.js). This is a THIRD, distinct payment-method vocabulary in the
// Landlord module: different from PaymentVoucher's (bank_transfer/mobile_money/cash/cheque/other)
// and from LandlordReceipt's (bank_transfer/mobile_money/cash/check/credit_card) — do not reuse
// either of those constants files here.
export const STATEMENT_PAYMENT_METHOD_OPTIONS = [
  { key: 'bank_transfer', label: 'Bank Transfer' },
  { key: 'cash',          label: 'Cash'          },
  { key: 'cheque',        label: 'Cheque'        },
  { key: 'mpesa',         label: 'M-Pesa'        },
  { key: 'paypal',        label: 'PayPal'        },
  { key: 'pesapal',       label: 'Pesapal'       },
] as const;
