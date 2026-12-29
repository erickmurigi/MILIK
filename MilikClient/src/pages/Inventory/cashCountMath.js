// Note-and-coin drawer count maths, shared by the till close and the Sessions page.
// The server re-adds the same rows (posBlindClose.tallyCashCount).
export const NOTES = [1000, 500, 200, 100, 50];
export const COINS = [40, 20, 10, 5, 1];

export const cashCountRows = (count) =>
  [...NOTES, ...COINS].map((denom) => ({ denom, qty: Math.max(0, Math.floor(Number(count?.[denom] || 0))) })).filter((r) => r.qty > 0);
export const cashCountTotal = (count) =>
  Math.round(cashCountRows(count).reduce((s, r) => s + r.denom * r.qty, 0) * 100) / 100;
