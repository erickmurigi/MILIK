// Mirrors the SERIALIZED (computed) status the backend returns from
// MilikApi/controllers/propertyController/landlordAdvancements.js's serializeAdvancement —
// never the raw/legacy status field. Showing anything else here would visibly disagree with
// what the web app shows for the same record.
export type StatusCfg = { bg: string; color: string; label: string };

export const ADVANCEMENT_STATUS_CFG: Record<string, StatusCfg> = {
  draft:     { bg: '#F1F5F9', color: '#64748B', label: 'Draft'      },
  submitted: { bg: '#FEF3C7', color: '#D97706', label: 'Submitted'  },
  approved:  { bg: '#EDE9FE', color: '#7C3AED', label: 'Approved'   },
  rejected:  { bg: '#FEE2E2', color: '#DC2626', label: 'Rejected'   },
  disbursed: { bg: '#DBEAFE', color: '#1D4ED8', label: 'Disbursed'  },
  recovering:{ bg: '#FEF3C7', color: '#D97706', label: 'Recovering' },
  cleared:   { bg: '#D1FAE5', color: '#065F46', label: 'Cleared'    },
  cancelled: { bg: '#F1F5F9', color: '#94A3B8', label: 'Cancelled'  },
  reversed:  { bg: '#FEE2E2', color: '#DC2626', label: 'Reversed'   },
  paused:    { bg: '#F1F5F9', color: '#64748B', label: 'Paused'     },
};

export const ADVANCE_TYPE_LABEL: Record<string, string> = {
  against_payable:    'Against Payable',
  future_recoverable: 'Future Recoverable',
};

// Mirrors LandlordStandingOrderSchema.status (models/LandlordStandingOrder.js) — a plain
// stored field here, unlike advancements' computed lifecycle status.
export const STANDING_ORDER_STATUS_CFG: Record<string, StatusCfg> = {
  draft:   { bg: '#F1F5F9', color: '#64748B', label: 'Draft'   },
  active:  { bg: '#D1FAE5', color: '#065F46', label: 'Active'  },
  paused:  { bg: '#FEF3C7', color: '#D97706', label: 'Paused'  },
  stopped: { bg: '#FEE2E2', color: '#DC2626', label: 'Stopped' },
};
