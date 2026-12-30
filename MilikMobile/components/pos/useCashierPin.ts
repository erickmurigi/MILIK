// Keeps the PIN cashier for one till on this phone — the web's components/pos/useCashierPin.js.
// The token is kept per company + till (AsyncStorage, so it survives the app being closed until the token's
// shift time runs out) and the till locks itself after `idleMinutes` with no taps (0 = never).
// Send cashierToken as body.cashierToken on createSale / createReturn / voidSale / cash-in / cash-out.
import { useCallback, useEffect, useMemo, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getLastActivityAt, noteActivity } from '../../utils/appLock';
import { cashierFromVerify, cashierKey, cashierStillGood, shouldLock, type CashierSignIn } from '../../utils/pos';

export function useCashierPin(companyId: string, tillId: string, { idleMinutes = 5, enabled = true }: { idleMinutes?: number; enabled?: boolean }) {
  const key = enabled && tillId ? cashierKey(companyId, tillId) : '';
  // what is stored for each till, read once per key (ready = read for the current key)
  const [state, setState] = useState<{ key: string; cashier: CashierSignIn | null }>({ key: '', cashier: null });

  // another till / company: pick up whoever is signed in there
  useEffect(() => {
    if (!key) return undefined;
    let alive = true;
    AsyncStorage.getItem(key).then((raw) => {
      let v: CashierSignIn | null = null;
      try { v = raw ? JSON.parse(raw) : null; } catch { v = null; }
      if (alive) setState({ key, cashier: cashierStillGood(v) ? v : null });
    }).catch(() => { if (alive) setState({ key, cashier: null }); });
    return () => { alive = false; };
  }, [key]);

  const ready = !key || state.key === key;
  const cashier = key && state.key === key ? state.cashier : null;

  const lock = useCallback(() => {
    if (key) AsyncStorage.removeItem(key).catch(() => {});
    setState({ key, cashier: null });
  }, [key]);

  const unlock = useCallback((result: Parameters<typeof cashierFromVerify>[0]) => {
    const v = cashierFromVerify(result);
    if (!v) return;
    noteActivity();
    if (key) AsyncStorage.setItem(key, JSON.stringify(v)).catch(() => {});
    setState({ key, cashier: v });
  }, [key]);

  useEffect(() => {
    if (!enabled || !cashier) return undefined;
    const timer = setInterval(() => {
      if (shouldLock(cashier, getLastActivityAt(), idleMinutes)) lock();
    }, 10000);
    return () => clearInterval(timer);
  }, [enabled, cashier, idleMinutes, lock]);

  return useMemo(() => ({
    cashier,
    cashierToken: enabled ? cashier?.token || undefined : undefined,
    locked: enabled && (!ready || !cashier),
    ready,
    lock,
    unlock,
  }), [cashier, enabled, ready, lock, unlock]);
}
