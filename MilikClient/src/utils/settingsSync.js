// One "settings changed" signal for the whole app.
//
// Any screen that saves settings calls   settingsChanged("carWash")   after a successful save. Every copy
// of those settings kept in memory is dropped, so the next read fetches the new values — in this tab and
// in any other Milik tab open in the same browser (BroadcastChannel). No refresh needed.
//
// To add an area: list its react-query key prefixes in AREAS, and/or register a cache-clearing function
// with onSettingsChanged(area, fn) from the module that owns the cache. Mount <SettingsSync /> once.
import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";

// area -> react-query key prefixes to refetch
const AREAS = {
  inventoryPos:   [["inv-pos-settings-ref"]],
  paymentMethods: [["inv-payment-methods-active"], ["inv-takings-accounts"]],
  carWash:        [["cw-settings"], ["cw-savings-settings"], ["cw-job-defaults"], ["cw-commission-rules"]],
  propertySales:  [["sale-settings"]],
  companySettings: [], // redux companySettings — re-fetched by the listener registered in App
  legal:          [],
};

const listeners = new Map(); // area -> Set<fn>
let client = null;
let channel = null;

/** Registers a clearer for an area; returns an unsubscribe. */
export const onSettingsChanged = (area, fn) => {
  if (!listeners.has(area)) listeners.set(area, new Set());
  listeners.get(area).add(fn);
  return () => listeners.get(area)?.delete(fn);
};

const apply = (area) => {
  for (const queryKey of AREAS[area] || []) client?.invalidateQueries({ queryKey });
  for (const fn of listeners.get(area) || []) {
    try { fn(); } catch { /* one stale cache never blocks the rest */ }
  }
};

/** Call after a settings save succeeds. */
export const settingsChanged = (...areas) => {
  for (const area of areas) {
    apply(area);
    try { channel?.postMessage({ area }); } catch { /* other tabs just miss it */ }
  }
};

/** Only the OTHER tabs: for a save that already updated this tab's own copy. */
export const tellOtherTabs = (area) => { try { channel?.postMessage({ area }); } catch { /* fine */ } };

/** Mount once inside the QueryClientProvider. */
export const SettingsSync = () => {
  const queryClient = useQueryClient();
  useEffect(() => {
    client = queryClient;
    if (typeof BroadcastChannel === "undefined") return undefined;
    channel = new BroadcastChannel("milik-settings");
    channel.onmessage = (e) => { if (e?.data?.area) apply(e.data.area); };
    return () => { channel?.close(); channel = null; };
  }, [queryClient]);
  return null;
};
