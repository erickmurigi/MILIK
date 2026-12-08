// Mirrors the SERIALIZED (computed) status the backend returns from
// MilikApi/controllers/propertyController/landlordAdvancements.js's serializeAdvancement —
// never the raw/legacy status field. Showing anything else here would visibly disagree with
// what the web app shows for the same record.
export type { StatusCfg } from './theme';
import { statusCfg, type StatusCfg } from './theme';

export const ADVANCEMENT_STATUS_CFG: Record<string, StatusCfg> = {
  draft:     statusCfg('neutral', 'Draft'),
  submitted: statusCfg('warning', 'Submitted'),
  approved:  statusCfg('brand', 'Approved'),
  rejected:  statusCfg('danger', 'Rejected'),
  disbursed: statusCfg('info', 'Disbursed'),
  recovering: statusCfg('warning', 'Recovering'),
  cleared:   statusCfg('success', 'Cleared'),
  cancelled: statusCfg('neutral', 'Cancelled'),
  reversed:  statusCfg('danger', 'Reversed'),
  paused:    statusCfg('neutral', 'Paused'),
};

export const ADVANCE_TYPE_LABEL: Record<string, string> = {
  against_payable:    'Against Payable',
  future_recoverable: 'Future Recoverable',
};

// Mirrors LandlordStandingOrderSchema.status (models/LandlordStandingOrder.js) — a plain
// stored field here, unlike advancements' computed lifecycle status.
export const STANDING_ORDER_STATUS_CFG: Record<string, StatusCfg> = {
  draft:   statusCfg('neutral', 'Draft'),
  active:  statusCfg('success', 'Active'),
  paused:  statusCfg('warning', 'Paused'),
  stopped: statusCfg('danger', 'Stopped'),
};
