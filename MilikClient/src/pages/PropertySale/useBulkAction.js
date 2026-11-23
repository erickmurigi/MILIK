// Shared bulk actions for the Property Sales list pages' "Actions" menu: run one per-record API call over many
// ticked rows (a few at a time, so 40 deletes don't hit the server at once), then one summary toast that names
// anything the server refused and why. Each call goes through the normal single-record endpoint, so every rule,
// ledger reversal and audit entry is exactly what deleting them one by one would do.
import { useCallback, useEffect, useState } from "react";
import { toast } from "react-toastify";
import { useConfirm } from "../../context/ConfirmContext";

const CONCURRENCY = 4;
const reasonOf = (err) => err?.response?.data?.message || err?.message || "failed";

export const runBulk = async (items, fn) => {
  const failed = [];
  let done = 0;
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++];
      try { await fn(item); done += 1; } catch (err) { failed.push({ item, reason: reasonOf(err) }); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));
  return { done, failed };
};

// Ticks on rows that left the list (deleted, or hidden once cancelled) are dropped, so the count and the
// Actions menu only ever reflect rows the user can see.
export const usePruneSelection = (rows, setSelectedIds) => {
  useEffect(() => {
    setSelectedIds((prev) => {
      if (!prev.size) return prev;
      const visible = new Set(rows.map((r) => r._id));
      let changed = false;
      const kept = new Set();
      prev.forEach((id) => (visible.has(id) ? kept.add(id) : (changed = true)));
      return changed ? kept : prev;
    });
  }, [rows, setSelectedIds]);
};

/**
 * const { bulkBusy, runBulkAction } = useBulkAction();
 * runBulkAction({ items, call: (row) => api.delete(row._id), verb: "Delete", noun: "deals", labelOf: (r) => r.dealNumber,
 *                 dangerous: true, message: "…", onDone: () => { invalidate(); setSelectedIds(new Set()); } })
 */
export const useBulkAction = () => {
  const confirm = useConfirm();
  const [bulkBusy, setBulkBusy] = useState(false);

  const runBulkAction = useCallback(async ({ items, call, verb, pastVerb, noun, labelOf, dangerous = false, message, onDone }) => {
    if (!items.length) return;
    const ok = await confirm({
      title: `${verb} ${items.length} ${noun}`,
      message: message || `${verb} ${items.length} ${noun}?`,
      confirmText: `${verb} ${items.length}`,
      isDangerous: dangerous,
    });
    if (!ok) return;
    setBulkBusy(true);
    try {
      const { done, failed } = await runBulk(items, call);
      const past = pastVerb || `${verb.toLowerCase()}d`;
      if (done) toast.success(`${done} ${noun} ${past}`);
      if (failed.length) {
        const shown = failed.slice(0, 3).map((f) => `${labelOf(f.item)}: ${f.reason}`).join(" · ");
        toast.error(`${failed.length} not ${past} — ${shown}${failed.length > 3 ? ` · and ${failed.length - 3} more` : ""}`, { autoClose: 10000 });
      }
      await onDone?.({ done, failed });
    } finally {
      setBulkBusy(false);
    }
  }, [confirm]);

  return { bulkBusy, runBulkAction };
};
