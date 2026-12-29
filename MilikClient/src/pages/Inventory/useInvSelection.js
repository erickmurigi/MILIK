// Row selection + bulk-run helpers shared by the Inventory list pages (the toolbar menu is in invBulk.jsx).
import React, { useCallback, useMemo, useState } from "react";
import { toast } from "react-toastify";
import ListToolbar from "../../components/common/ListToolbar";
import { useChangeEffect } from "../../hooks/useChangeEffect";

/**
 * Checkbox selection for the visible rows. `resetKey` clears it when filters/page change.
 * `tableProps` spreads straight onto MilikTable.
 */
export function useInvSelection(rows, resetKey) {
  const [selected, setSelected] = useState(() => new Set());
  const clear = useCallback(() => setSelected(new Set()), []);
  useChangeEffect(clear, [resetKey]);

  const toggleRow = useCallback((row) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(row._id)) next.delete(row._id); else next.add(row._id);
    return next;
  }), []);
  const toggleAll = useCallback(() => setSelected((prev) => {
    const next = new Set(prev);
    if (rows.every((r) => next.has(r._id))) rows.forEach((r) => next.delete(r._id));
    else rows.forEach((r) => next.add(r._id));
    return next;
  }), [rows]);

  const allChecked = rows.length > 0 && rows.every((r) => selected.has(r._id));
  const someChecked = !allChecked && rows.some((r) => selected.has(r._id));
  const isChecked = useCallback((r) => selected.has(r._id), [selected]);

  const tableProps = useMemo(() => ({
    checkboxes: true, allChecked, someChecked, onCheckAll: toggleAll,
    isChecked, onCheckRow: toggleRow, onRowClick: toggleRow, isSelected: isChecked,
  }), [allChecked, someChecked, toggleAll, isChecked, toggleRow]);

  const leftExtra = selected.size ? React.createElement(ListToolbar.Stat, { label: "Selected", value: selected.size }) : null;
  return { selected, count: selected.size, clear, tableProps, leftExtra };
}

/**
 * Run one call per selected id, then toast how many worked / failed.
 * `noun` is plural-ready ("location"), `verb` past tense ("activated").
 */
export async function runBulk(ids, fn, { noun, verb, failHint = "" }) {
  const results = await Promise.allSettled(ids.map(fn));
  const failed = results.filter((r) => r.status === "rejected").length;
  const done = ids.length - failed;
  if (done) toast.success(`${done} ${noun}${done === 1 ? "" : "s"} ${verb}`);
  if (failed) {
    const msg = results.find((r) => r.status === "rejected")?.reason?.response?.data?.message;
    toast.error(`${failed} ${noun}${failed === 1 ? "" : "s"} could not be ${verb}${failHint ? ` (${failHint})` : msg ? ` · ${msg}` : ""}`);
  }
  return done;
}
