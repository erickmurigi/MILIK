// Keeps the PIN cashier for one till: token in sessionStorage per company + till, auto-lock when idle
// or when the shift token runs out. See CashierLock.jsx for usage.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const storageKey = (companyId, tillId) => `milik_pos_cashier:${companyId || "-"}:${tillId || "-"}`;
const readStored = (key) => {
  try {
    const raw = sessionStorage.getItem(key);
    const v = raw ? JSON.parse(raw) : null;
    return v?.token && (!v.expiresAt || v.expiresAt > Date.now()) ? v : null;
  } catch { return null; }
};
const writeStored = (key, v) => {
  try {
    if (v) sessionStorage.setItem(key, JSON.stringify(v));
    else sessionStorage.removeItem(key);
  } catch { /* storage blocked: the PIN just won't survive a reload */ }
};

/**
 * @param {string} companyId
 * @param {string} tillId     the till (or session) this device is selling on
 * @param {{ idleMinutes?: number, enabled?: boolean }} options
 * @returns {{ cashier: {token,userId,name,expiresAt}|null, cashierToken: string|null, locked: boolean,
 *             lock: () => void, unlock: (verifyResult) => void, touch: () => void }}
 */
export const useCashierPin = (companyId, tillId, { idleMinutes = 5, enabled = true } = {}) => {
  const key = storageKey(companyId, tillId);
  const stateKey = enabled ? key : null;
  const [state, setState] = useState(() => ({ key: stateKey, cashier: stateKey ? readStored(stateKey) : null }));
  // another till / company selected: pick up whoever is signed in there (adjusting state during render)
  if (state.key !== stateKey) setState({ key: stateKey, cashier: stateKey ? readStored(stateKey) : null });
  const cashier = state.key === stateKey ? state.cashier : null;
  const setCashier = useCallback((v) => setState({ key: stateKey, cashier: v }), [stateKey]);
  const lastActivity = useRef(0);

  const lock = useCallback(() => { writeStored(key, null); setCashier(null); }, [key, setCashier]);
  const unlock = useCallback((result) => {
    if (!result?.token) return;
    const v = {
      token: result.token, userId: result.userId, name: result.name,
      expiresAt: Date.now() + (Number(result.expiresIn) || 12 * 3600) * 1000,
    };
    lastActivity.current = Date.now();
    writeStored(key, v);
    setCashier(v);
  }, [key, setCashier]);
  const touch = useCallback(() => { lastActivity.current = Date.now(); }, []);

  useEffect(() => {
    if (!enabled || !cashier) return undefined;
    lastActivity.current = Math.max(lastActivity.current, Date.now() - 1000);
    const onActivity = () => { lastActivity.current = Date.now(); };
    window.addEventListener("pointerdown", onActivity, { passive: true });
    window.addEventListener("keydown", onActivity);
    const idleMs = Math.max(0, Number(idleMinutes) || 0) * 60000;
    const timer = window.setInterval(() => {
      const now = Date.now();
      if ((cashier.expiresAt && now >= cashier.expiresAt) || (idleMs && now - lastActivity.current >= idleMs)) lock();
    }, 10000);
    return () => {
      window.removeEventListener("pointerdown", onActivity);
      window.removeEventListener("keydown", onActivity);
      window.clearInterval(timer);
    };
  }, [enabled, cashier, idleMinutes, lock]);

  return useMemo(() => ({
    cashier,
    cashierToken: enabled ? cashier?.token || null : null,
    locked: enabled && !cashier,
    lock,
    unlock,
    touch,
  }), [cashier, enabled, lock, unlock, touch]);
};

export default useCashierPin;
