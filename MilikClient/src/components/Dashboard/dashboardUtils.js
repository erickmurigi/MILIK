// Shared by the PMS dashboard panels.
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// "KSh 1.2M"; prefix = false gives "1.2M"
export const fmtKES = (v, prefix = true) => {
  const n = Number(v || 0);
  const abs = Math.abs(n);
  const pfx = `${n < 0 ? '-' : ''}${prefix ? 'KSh ' : ''}`;
  if (abs >= 1_000_000) return `${pfx}${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${pfx}${(abs / 1_000).toFixed(1)}K`;
  return `${pfx}${Math.round(abs).toLocaleString()}`;
};

export const shortKES = (v) => fmtKES(v, false);
export const fullKES = (v) => `KES ${Number(v || 0).toLocaleString('en-KE')}`;

// How much of a period's bills has been paid; null when nothing was billed
export const collectionRate = (paid, billed) => (billed > 0 ? Math.min(100, Math.max(0, (paid / billed) * 100)) : null);

// False while a month's rent isn't due yet, when a low collection rate is nothing to warn about
export const isMonthDue = (summary, month) =>
  !summary || summary.year < summary.currentYear || month < summary.currentMonth
  || (month === summary.currentMonth && summary.currentMonthDue);
