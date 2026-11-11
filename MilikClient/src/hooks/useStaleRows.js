import { useEffect, useRef, useState } from "react";

const SPINNER_DELAY_MS = 200;

// Loading without blanking — the Milik standard for every list/table (MilikTable uses it; custom
// tables should too).
//
// While a new page/filter loads, keep the last settled rows on screen; the caller renders them
// faded and inert (STALE_BODY_CLASS) under <TableProgressBar />, then the new rows swap in. The
// table never flashes empty and nothing can be clicked by mistake. Only a load with nothing to
// show gets the spinner, and only after SPINNER_DELAY_MS, so fast loads show no spinner at all.
//
//   const { displayRows, stale, showSpinner, spinnerVisible } = useStaleRows(rows, loading);
//   - render displayRows instead of rows
//   - stale          → add STALE_BODY_CLASS to the <tbody> and show <TableProgressBar />
//   - showSpinner    → render the loading row; make its content `invisible` until spinnerVisible
// `refreshing` (optional): the rows passed in are a placeholder for a query still loading — e.g.
// React Query `isPlaceholderData` with placeholderData: (prev) => prev — so they render stale too.
//
// The last settled rows live in a ref updated after each commit (no state), so passing a new array
// every render — `rows={x || []}`, an inline filter — costs nothing and can never loop.
export function useStaleRows(rows, loading, refreshing = false) {
  const list = Array.isArray(rows) ? rows : EMPTY;
  const lastRowsRef = useRef(list);
  useEffect(() => {
    if (!loading && (list.length > 0 || lastRowsRef.current.length > 0)) lastRowsRef.current = list;
  });

  // eslint-disable-next-line react-hooks/refs -- reads the previous commit's rows by design
  const displayRows = loading && list.length === 0 ? lastRowsRef.current : list;
  const stale = (!!loading || !!refreshing) && displayRows.length > 0;
  const showSpinner = !!loading && displayRows.length === 0;

  const [spinnerVisible, setSpinnerVisible] = useState(false);
  useEffect(() => {
    if (!showSpinner) return undefined;
    const t = setTimeout(() => setSpinnerVisible(true), SPINNER_DELAY_MS);
    return () => { clearTimeout(t); setSpinnerVisible(false); };
  }, [showSpinner]);

  return { displayRows, stale, showSpinner, spinnerVisible };
}

const EMPTY = [];

export const STALE_BODY_CLASS = "pointer-events-none select-none opacity-50 transition-opacity duration-150";
