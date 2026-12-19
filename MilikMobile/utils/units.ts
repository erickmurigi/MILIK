// Shared bits for the Units & vacancies screens.
import type { Tone } from '../constants/theme';
import { humanizeStatus } from '../constants/theme';

// Server unit statuses (models/Unit.js). The API heals occupied/vacant from the live tenant before replying.
export const UNIT_STATUS_TONE: Record<string, Tone> = {
  vacant:         'warning',
  occupied:       'success',
  owner_occupied: 'brand',
  maintenance:    'danger',
  reserved:       'info',
  archived:       'neutral',
};

export const unitStatusTone = (status?: string | null): Tone => UNIT_STATUS_TONE[status ?? 'vacant'] ?? 'neutral';
export const unitStatusLabel = (status?: string | null) => humanizeStatus(status || 'vacant');

/** Whole days since a date (vacant since …); null when there is no usable date. */
export const daysSince = (d?: string | null): number | null => {
  if (!d) return null;
  const t = new Date(d).getTime();
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.floor((Date.now() - t) / 86_400_000));
};

/** "Vacant 12 days" style note; empty when the unit is not vacant or the date is unknown. */
export const vacantFor = (status?: string | null, vacantSince?: string | null) => {
  if ((status || 'vacant') !== 'vacant') return '';
  const n = daysSince(vacantSince);
  return n === null ? '' : `Vacant ${n} day${n === 1 ? '' : 's'}`;
};
