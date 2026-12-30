import { useEffect, useState } from 'react';

/**
 * Loads one cached picker list (services/inventoryLookups.ts) into a screen. `rows` stays [] until it arrives;
 * `loaded` tells "still loading" from "really empty". `enabled: false` skips the call.
 */
export function useInvChoices<T>(load: () => Promise<T[]>, enabled = true) {
  const [rows, setRows] = useState<T[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    load()
      .then((r) => { if (alive) { setRows(r); setError(false); } })
      .catch(() => { if (alive) setError(true); })
      .finally(() => { if (alive) setLoaded(true); });
    return () => { alive = false; };
  }, [load, enabled]);
  return { rows, loaded, error };
}
