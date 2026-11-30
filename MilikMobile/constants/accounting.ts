// Shared vocabulary for the Accounting module's mobile screens — kept in one place so the list
// and detail screens for vouchers/requisitions can't drift into inconsistent status labels again
// (they had before: see the Accounting Module Improvement Plan, Phase 1).

export type StatusCfg = { bg: string; color: string; label: string };

// --- Payment Vouchers -------------------------------------------------------------------------
// Mirrors PaymentVoucherSchema.status in MilikApi/models/PaymentVoucher.js exactly.
export const VOUCHER_STATUS_CFG: Record<string, StatusCfg> = {
  draft:    { bg: '#F1F5F9', color: '#64748B', label: 'Draft'    },
  approved: { bg: '#EDE9FE', color: '#7C3AED', label: 'Approved' },
  paid:     { bg: '#D1FAE5', color: '#065F46', label: 'Paid'     },
  reversed: { bg: '#FEE2E2', color: '#DC2626', label: 'Reversed' },
};

// Mirrors PAYMENT_METHODS in MilikApi/controllers/propertyController/paymentVoucher.js.
export const PAYMENT_METHOD_OPTIONS = [
  { key: 'bank_transfer', label: 'Bank Transfer' },
  { key: 'mobile_money',  label: 'Mobile Money'  },
  { key: 'cash',          label: 'Cash'          },
  { key: 'cheque',        label: 'Cheque'        },
  { key: 'other',         label: 'Other'         },
] as const;

// The backend's category enum (models/PaymentVoucher.js) has 8 values. Three are deliberately not
// offered here, matching the backend's own stated intent or workflow for each:
//   - landlord_remittance: the model's own comment says this is system-generated only (statement
//     payouts), never offered in a manual "New Voucher" form.
//   - deposit_refund: the backend's own error message for this category ("...refund the deposit
//     with Settle Deposit on the tenant") shows it expects a dedicated tenant deposit-settlement
//     flow (which resolves the tenant/property/holder context itself), not this generic form.
//   - sale_owner_expense: needs a Property Sales sale-owner picker, a different, out-of-scope
//     module on mobile this round.
export const VOUCHER_CATEGORY_OPTIONS = [
  { key: 'landlord_maintenance', label: 'Landlord Maintenance' },
  { key: 'landlord_other',       label: 'Landlord Other'       },
  { key: 'manager_property',     label: 'Manager Property'     },
  { key: 'company_operational',  label: 'Company Operational'  },
  { key: 'petty_cash_float',     label: 'Petty Cash Float'     },
  { key: 'petty_cash_expense',   label: 'Petty Cash Expense'   },
] as const;

// Mirrors PROPERTY_REQUIRED_CATEGORIES in paymentVoucher.js, restricted to the categories above.
export const VOUCHER_CATEGORY_NEEDS_PROPERTY = new Set(['landlord_maintenance', 'landlord_other', 'manager_property']);

// Mirrors CONTROL_ACCOUNT_CATEGORIES in paymentVoucher.js, restricted to the categories above —
// a control-account voucher posts to one automatically-resolved property/landlord control
// account, so its lines never pick their own expense/payable account.
export const VOUCHER_CATEGORY_IS_CONTROL = new Set(['landlord_maintenance', 'landlord_other']);

// --- Expense Requisitions ----------------------------------------------------------------------
// Mirrors VALID_STATUSES in MilikApi/controllers/propertyController/expenseRequisition.js.
export const REQUISITION_STATUS_CFG: Record<string, StatusCfg> = {
  draft:     { bg: '#F1F5F9', color: '#64748B', label: 'Draft'     },
  submitted: { bg: '#FEF3C7', color: '#D97706', label: 'Submitted' },
  approved:  { bg: '#D1FAE5', color: '#065F46', label: 'Approved'  },
  rejected:  { bg: '#FEE2E2', color: '#DC2626', label: 'Rejected'  },
  converted: { bg: '#EDE9FE', color: '#7C3AED', label: 'Converted' },
  cancelled: { bg: '#F1F5F9', color: '#94A3B8', label: 'Cancelled' },
};

// Mirrors ExpenseRequisitionSchema.category (models/ExpenseRequisition.js).
export const REQUISITION_CATEGORY_OPTIONS = [
  { key: 'maintenance', label: 'Maintenance' },
  { key: 'repair',      label: 'Repair'      },
  { key: 'utility',     label: 'Utility'     },
  { key: 'tax',         label: 'Tax'         },
  { key: 'insurance',   label: 'Insurance'   },
  { key: 'supplies',    label: 'Supplies'    },
  { key: 'general',     label: 'General'     },
  { key: 'other',       label: 'Other'       },
] as const;

// Mirrors ExpenseRequisitionSchema.priority.
export const REQUISITION_PRIORITY_OPTIONS = [
  { key: 'low',    label: 'Low',    color: '#64748B' },
  { key: 'normal', label: 'Normal', color: '#0D9488' },
  { key: 'high',   label: 'High',   color: '#D97706' },
  { key: 'urgent', label: 'Urgent', color: '#DC2626' },
] as const;
