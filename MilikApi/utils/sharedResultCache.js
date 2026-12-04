// Short in-memory cache so many users opening the same dashboard share one set of calculations. It holds the
// promise, so people who ask at the same moment wait for one calculation instead of each starting theirs.
export const createSharedResultCache = ({ ttlMs = 60_000, max = 200 } = {}) => {
  const entries = new Map(); // key -> { promise, expiresAt }
  return (key, build, { refresh = false } = {}) => {
    const found = entries.get(key);
    if (found && !refresh && Date.now() < found.expiresAt) return found.promise;
    const entry = { expiresAt: Date.now() + ttlMs };
    entry.promise = build().catch((err) => {
      if (entries.get(key) === entry) entries.delete(key); // never keep a failure
      throw err;
    });
    if (entries.size >= max) entries.delete(entries.keys().next().value);
    entries.set(key, entry);
    return entry.promise;
  };
};
