// Shared vocabulary for Landlord Receipt mobile screens — mirrors MilikApi/models/LandlordReceipt.js
// exactly. Kept separate from constants/accounting.ts: this model's own paymentMethod enum differs
// from PaymentVoucher's (e.g. "check" not "cheque", no "other") — reusing that file's constant
// verbatim would silently send an invalid value.

export type StatusCfg = { bg: string; color: string; label: string };

// Mirrors LandlordReceiptSchema.status.
export const RECEIPT_STATUS_CFG: Record<string, StatusCfg> = {
  draft:    { bg: '#F1F5F9', color: '#64748B', label: 'Draft'    },
  posted:   { bg: '#D1FAE5', color: '#065F46', label: 'Posted'   },
  reversed: { bg: '#FEE2E2', color: '#DC2626', label: 'Reversed' },
};

// Mirrors RECEIPT_CATEGORIES in LandlordReceipt.js.
export const RECEIPT_CATEGORY_OPTIONS = [
  { key: 'owner_float',           label: 'Owner Float'           },
  { key: 'expense_reimbursement', label: 'Expense Reimbursement' },
  { key: 'advance_settlement',    label: 'Advance Settlement'    },
  { key: 'utility_funding',       label: 'Utility Funding'       },
  { key: 'deposit_funding',       label: 'Deposit Funding'       },
  { key: 'other_adjusted_receipt',label: 'Other Adjusted Receipt'},
] as const;

// Mirrors PAYMENT_METHODS in LandlordReceipt.js — NOT the same list as the voucher module's.
export const RECEIPT_PAYMENT_METHOD_OPTIONS = [
  { key: 'bank_transfer', label: 'Bank Transfer' },
  { key: 'mobile_money',  label: 'Mobile Money'  },
  { key: 'cash',          label: 'Cash'          },
  { key: 'check',         label: 'Check'         },
  { key: 'credit_card',   label: 'Credit Card'   },
] as const;
