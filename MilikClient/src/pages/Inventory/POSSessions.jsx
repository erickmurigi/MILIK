import React, { useCallback, useMemo, useState } from "react";
import { useSelector } from "react-redux";
import { useQuery } from "@tanstack/react-query";
import { FaFileAlt, FaLock, FaPrint, FaRedoAlt } from "react-icons/fa";
import { toast } from "react-toastify";
import { selectCurrentCompany } from "../../redux/selectors";
import InventoryShell from "./InventoryShell";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import PaginationBar from "../../components/PaginationBar";
import AppSelect from "../../components/common/AppSelect";
import CurrencyInput from "../../components/common/CurrencyInput";
import Modal from "../../components/common/Modal";
import MilikLoader from "../../components/common/MilikLoader";
import { useArrivalFilters, useTabState } from "../../hooks/useTabState";
import { useLocation } from "react-router-dom";
import { usePagedList } from "../../hooks/usePagedList";
import { useChangeEffect } from "../../hooks/useChangeEffect";
import { inventoryApi, inventoryPages, toPage, approvalNeeded, closeCountProblem } from "../../services/inventoryApi";
import useManagerApproval from "../../components/pos/useManagerApproval";
import { CASH_DIFF_REASONS, cashDiffReasonLabel } from "../../components/pos/posPinUtils";
import {
  NS_PAGE_SIZE, Section, Field, Pill, cell, cellLast, actionBtn, footerBtn, footerPrimary,
} from "./invUi";
import { apiError, activeBusinessId, fmtAmt, personName, payLabel, fmtDateShort, fmtTime } from "./invHelpers";
import { useInvLocations } from "./invStockPickers";
import { printSessionReport } from "./invPrint";
import CashCount from "./CashCount";
import { cashCountRows, cashCountTotal } from "./cashCountMath";
import TextArea from "../../components/common/TextArea";

const NS = "/pos/sessions";
// "Left open" = still open from an earlier day: nobody counted the drawer and closed it
const STATUS_OPTIONS = [{ value: "open", label: "Open" }, { value: "left_open", label: "Left open (earlier day)" }, { value: "closed", label: "Closed" }];
const defaultFilters = () => ({ location: "", status: "", from: "", to: "" });

const COLUMNS = [
  { label: "Session", width: "10%" },
  { label: "Till · Location" },
  { label: "Cashier", width: "12%" },
  { label: "Opened", width: "11%" },
  { label: "Closed", width: "11%" },
  { label: "Sales", align: "right", width: "6%" },
  { label: "Takings", align: "right", width: "10%" },
  { label: "Difference", align: "right", width: "9%" },
  { label: "Status", width: "7%" },
];

const signed = (v) => `${v > 0 ? "+" : ""}${fmtAmt(v)}`;
const diffTone = (v) => (!v ? "text-slate-500" : v < 0 ? "text-red-600" : "text-emerald-700");

// X-read (any time) and close (open sessions): live figures from the server, counted cash on close.
const SessionModal = ({ session, closing, onClose, onClosed }) => {
  const company = useSelector(selectCurrentCompany);
  const { data, isLoading } = useQuery({
    queryKey: ["inv-session-xread", session._id],
    queryFn: () => inventoryApi.getXRead(session._id),
    staleTime: 0,
  });
  const [counted, setCounted] = useState("");   // one typed total
  const [count, setCount] = useState({});         // note-and-coin count (default)
  const [byTotal, setByTotal] = useState(false);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  // off by more than the allowed gap: "recount", then "reason" (and a manager PIN if this person can't approve)
  const [step, setStep] = useState({ stage: "count" });
  const [reason, setReason] = useState("");
  const [reasonNote, setReasonNote] = useState("");
  const { requestApproval, approvalModal } = useManagerApproval();
  const s = data?.summary;
  const blind = !!s?.blind; // blind close: this user counts without seeing what the till expects
  const expected = Number(s?.expectedCash || 0);
  const countedValue = byTotal ? (counted === "" ? null : Number(counted)) : (cashCountRows(count).length ? cashCountTotal(count) : null);
  const diff = countedValue === null || blind ? null : Math.round((countedValue - expected) * 100) / 100;

  const close = async () => {
    if (byTotal && counted === "") { toast.error("Enter the cash you counted in the drawer"); return; }
    if (byTotal && Number(counted) < 0) { toast.error("Counted cash cannot be negative"); return; }
    if (!byTotal && countedValue === null && !window.confirm("No notes or coins entered — close with an empty drawer (KES 0)?")) return;
    const giving = step.stage === "reason";
    if (giving && !reason) { toast.error("Choose why the count is off"); return; }
    if (giving && reason === "other" && !reasonNote.trim()) { toast.error("Say what happened"); return; }
    setBusy(true);
    const body = {
      ...(byTotal ? { closingFloat: Number(counted) } : { cashCount: cashCountRows(count) }),
      notes: notes.trim() || undefined,
      ...(step.stage !== "count" ? { recount: true } : {}),
      ...(giving ? { varianceReason: reason, varianceNote: reasonNote.trim() } : {}),
    };
    try {
      try {
        await inventoryApi.closeSession(session._id, body);
      } catch (err) {
        if (approvalNeeded(err) !== "cashDiff") throw err;
        const token = await requestApproval("cashDiff", "Close this shift with a cash difference");
        if (!token) { setBusy(false); return; }
        await inventoryApi.closeSession(session._id, { ...body, approvalTokens: { cashDiff: token } });
      }
      toast.success(`Session ${session.sessionNumber} closed`);
      onClosed();
    } catch (err) {
      const problem = closeCountProblem(err);
      const message = err?.response?.data?.message || "";
      if (problem === "CASH_COUNT_OFF") {
        setStep({ stage: "recount", message });
        setCount({});
        setCounted("");
      } else if (problem === "CASH_DIFF_REASON") {
        setStep({ stage: "reason", message, short: err.response.data.direction !== "over" });
      } else {
        toast.error(apiError(err, "Could not close the session"));
      }
      setBusy(false);
    }
  };

  const row = (label, value, strong) => (
    <div className={`flex justify-between py-0.5 ${strong ? "font-black text-slate-900" : "text-slate-700"}`}>
      <span>{label}</span><span className="tabular-nums">{value}</span>
    </div>
  );

  return (
    <Modal
      title={`${closing ? "Close session" : "Session reading"} · ${session.sessionNumber}`}
      onClose={onClose}
      size="md"
      footer={closing ? (
        <>
          <button type="button" onClick={onClose} className={footerBtn}>Cancel</button>
          <button type="button" onClick={() => printSessionReport(session, data, company)} disabled={!s} className={footerBtn}><FaPrint size={10} /> Print X-Read</button>
          <button type="button" onClick={close} disabled={busy || isLoading} className={footerPrimary}><FaLock size={10} /> {busy ? "Closing…" : "Close session"}</button>
        </>
      ) : (
        <>
          <button type="button" onClick={() => printSessionReport(session, data, company)} disabled={!s} className={footerBtn}><FaPrint size={10} /> Print {session.status === "closed" ? "Z-Read" : "X-Read"}</button>
          <button type="button" onClick={onClose} className={footerBtn}>Done</button>
        </>
      )}
    >
      {isLoading || !s ? (
        <div className="py-10 text-center"><MilikLoader size="md" /></div>
      ) : (
        <div className="space-y-2 text-xs">
          <p className="text-slate-600">
            {session.till?.name || "Till"} · {session.location?.name || "-"} · {personName(session.openedBy)} · opened {fmtDateShort(session.openedAt)} {fmtTime(session.openedAt)}
          </p>
          {blind ? (
            <p className="border border-amber-200 bg-amber-50 px-2 py-1.5 text-[11px] text-amber-800">
              Blind close is on: takings and the expected cash are shown once the drawer has been counted.
              {" "}{s.salesCount} sale(s){s.refundCount ? `, ${s.refundCount} return(s)` : ""}{s.voidCount ? `, ${s.voidCount} void(s)` : ""} so far.
              {(s.byCashier || []).length > 1 && <> By cashier: {s.byCashier.map((c) => `${c.name} ${c.salesCount}`).join(" · ")}.</>}
            </p>
          ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            <Section title="Takings">
              {row("Sales", s.salesCount)}
              {row("Cash", fmtAmt(s.cashSales))}
              {row("M-Pesa", fmtAmt(s.mpesaSales))}
              {row("Card", fmtAmt(s.cardSales))}
              {row("Credit", fmtAmt(s.creditSales))}
              {Object.entries(s.otherSales || {}).map(([m, v]) => <React.Fragment key={m}>{row(payLabel(m), fmtAmt(v))}</React.Fragment>)}
              {row("Total", fmtAmt(s.totalSales), true)}
              {s.totalRefunds > 0 && row(`Refunds (${s.refundCount || 0})`, `-${fmtAmt(s.totalRefunds)}`)}
              {s.voidCount > 0 && row("Voided sales", s.voidCount)}
            </Section>
            <Section title="Cash drawer">
              {row("Opening float", fmtAmt(s.openingFloat))}
              {row("Cash sales", fmtAmt(s.cashSales))}
              {row("Cash in", fmtAmt(s.totalCashIn))}
              {s.cashRefunds > 0 && row("Cash refunds", `-${fmtAmt(s.cashRefunds)}`)}
              {row("Cash out", `-${fmtAmt(s.totalCashOut)}`)}
              {row("Expected in drawer", fmtAmt(expected), true)}
              {s.countedCash !== undefined && (
                <>
                  {row("Counted", fmtAmt(s.countedCash))}
                  <div className={`flex justify-between py-0.5 font-black ${diffTone(s.cashVariance)}`}><span>Difference</span><span className="tabular-nums">{signed(s.cashVariance)}</span></div>
                </>
              )}
            </Section>
          </div>
          )}
          {!blind && (s.byCashier || []).length > 1 && (
            <Section title="By cashier">
              {s.byCashier.map((c) => (
                <div key={c.cashier || "none"} className="flex justify-between gap-2 py-0.5">
                  <span className="truncate text-slate-600">{c.name} · {c.salesCount} sale(s){c.voidCount ? ` · ${c.voidCount} void(s)` : ""}</span>
                  <span className="shrink-0 tabular-nums text-slate-800">cash {fmtAmt(c.cashSales)} · <b>{fmtAmt(c.totalSales)}</b></span>
                </div>
              ))}
            </Section>
          )}
          {!closing && s.countedCash !== undefined && session.varianceReason && (
            <Section title="Why the count was off">
              <p className="text-slate-700">
                {cashDiffReasonLabel(session.varianceReason)}{session.varianceNote ? `: ${session.varianceNote}` : ""}
                {session.varianceApprovedByName && <span className="text-slate-500"> · approved by {session.varianceApprovedByName}</span>}
                {(session.countAttempts || []).length > 1 && <span className="text-slate-500"> · counts {session.countAttempts.map((c) => fmtAmt(c.total)).join(" → ")}</span>}
              </p>
            </Section>
          )}
          {closing && step.stage === "recount" && (
            <p className="border border-amber-200 bg-amber-50 px-2 py-1.5 text-[11px] font-semibold text-amber-800">{step.message}</p>
          )}
          {closing && step.stage === "reason" && (
            <Section title="Why is it off?">
              <p className="mb-2 border border-red-200 bg-red-50 px-2 py-1.5 text-[11px] font-semibold text-red-700">{step.message}</p>
              <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                <Field label="Reason" required>
                  <AppSelect value={reason} onChange={(v) => setReason(v ?? "")} options={CASH_DIFF_REASONS.filter((r) => step.short || !r.shortOnly)} placeholder="Choose a reason" size="sm" />
                </Field>
                <Field label="Counted">
                  <div className="flex h-7 items-center justify-between border border-slate-200 bg-slate-50 px-2.5 font-bold tabular-nums">
                    {fmtAmt(countedValue || 0)}
                    <button type="button" onClick={() => { setStep({ stage: "recount", message: "Count the drawer again." }); setCount({}); setCounted(""); }} className="text-[11px] font-bold text-[#0B3B2E] hover:underline">Count again</button>
                  </div>
                </Field>
                <Field label="What happened" required={reason === "other"} className="col-span-2">
                  <TextArea maxLength={500} value={reasonNote} onChange={(e) => setReasonNote(e.target.value)} placeholder="e.g. Paid the cleaner KES 200 from the drawer" />
                </Field>
              </div>
            </Section>
          )}
          {closing && step.stage !== "reason" && (
            <Section title="Count the drawer">
              {!byTotal && <div className="mb-2"><CashCount value={count} onChange={setCount} /></div>}
              <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                {byTotal && (
                  <Field label="Cash counted" required>
                    <CurrencyInput autoFocus value={counted} onChange={(e) => setCounted(e.target.value)} />
                  </Field>
                )}
                {!blind && (
                  <Field label="Difference" className={byTotal ? "" : "col-span-2"}>
                    <div className={`flex h-7 items-center border border-slate-200 bg-slate-50 px-2.5 text-sm font-black tabular-nums ${diff === null ? "text-slate-400" : diffTone(diff)}`}>
                      {diff === null ? "-" : `${signed(diff)} ${diff < 0 ? "short" : diff > 0 ? "over" : ""}`}
                    </div>
                  </Field>
                )}
                <button type="button" onClick={() => setByTotal((v) => !v)} className="col-span-2 text-left text-[11px] font-bold text-[#0B3B2E] hover:underline">
                  {byTotal ? "Count note by note instead" : "Type one total instead"}
                </button>
                <Field label="Notes" className="col-span-2">
                  <TextArea maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional, e.g. why the cash is short" />
                </Field>
              </div>
              <p className="mt-1.5 text-[11px] text-slate-600">Any difference is booked to Cash Short / Over when you close. Beyond the allowed gap you count again and give a reason.</p>
            </Section>
          )}
        </div>
      )}
      {approvalModal}
    </Modal>
  );
};

const POSSessions = () => {
  const company = useSelector(selectCurrentCompany);
  const business = activeBusinessId(company);
  // the dashboard's "Shifts left open" opens this list already filtered
  useArrivalFilters(NS, useLocation().state?.listFilters, (f) => ({ filters: { ...defaultFilters(), ...f }, page: 1 }));
  const [filters, setFilters] = useTabState(`${NS}:filters`, defaultFilters);
  const [page, setPage] = useTabState(`${NS}:page`, 1);
  const [pageSize, setPageSize] = useTabState(`${NS}:pageSize`, NS_PAGE_SIZE);
  const [modal, setModal] = useState(null); // { session, closing }

  const setF = useCallback((k, v) => setFilters((p) => ({ ...p, [k]: v })), [setFilters]);
  useChangeEffect(() => setPage(1), [filters.location, filters.status, filters.from, filters.to, pageSize]);

  const params = useMemo(() => (business ? {
    business,
    location: filters.location || undefined,
    status: filters.status === "left_open" ? undefined : filters.status || undefined,
    leftOpen: filters.status === "left_open" ? "1" : undefined,
    from: filters.from || undefined,
    to: filters.to || undefined,
    page,
    limit: pageSize,
  } : null), [business, filters.location, filters.status, filters.from, filters.to, page, pageSize]);
  const fetchPage = useCallback(({ business: _b, ...p }, opts) => inventoryPages.sessions(p, opts).then(toPage), []);
  const onError = useCallback(() => toast.error("Could not load sessions"), []);
  const { rows, total, pages, meta: summary, loading, reload, prefetchPage } = usePagedList(NS, params, fetchPage, { onError });

  const locations = useInvLocations();
  const locationOptions = useMemo(() => locations.map((l) => ({ value: l._id, label: l.name })), [locations]);

  const renderRow = useCallback((s) => {
    const open = s.status === "open";
    const closedByOther = s.closedBy && s.openedBy && String(s.closedBy._id || s.closedBy) !== String(s.openedBy._id || s.openedBy);
    return (
      <>
        <td className={`${cell} truncate font-bold text-slate-900`}>{s.sessionNumber || "-"}</td>
        <td className={`${cell} truncate normal-case`}>
          <span className="font-semibold text-slate-900">{s.till?.name || "No till"}</span>
          <span className="ml-1.5 text-slate-500">· {s.location?.name || "-"}</span>
        </td>
        <td className={`${cell} truncate normal-case text-slate-700`}>{personName(s.openedBy)}</td>
        <td className={`${cell} truncate text-slate-600`}>{fmtDateShort(s.openedAt)}<span className="ml-1.5 text-slate-500">{fmtTime(s.openedAt)}</span></td>
        <td className={`${cell} truncate text-slate-600`} title={closedByOther ? `Closed by ${personName(s.closedBy)}, not the cashier who opened it` : undefined}>
          {s.closedAt ? <>{fmtDateShort(s.closedAt)}<span className="ml-1.5 text-slate-500">{fmtTime(s.closedAt)}</span>{closedByOther && <span className="ml-1.5 normal-case text-slate-500">· by {personName(s.closedBy)}</span>}</> : "-"}
        </td>
        <td className={`${cell} text-right tabular-nums text-slate-700`}>{s.salesCount ?? 0}</td>
        <td className={`${cell} text-right font-bold tabular-nums text-slate-900`} title={open ? "Live: still trading" : undefined}>
          {open && <span className="mr-1.5 text-[10px] font-semibold normal-case text-emerald-700">Live</span>}{fmtAmt(s.totalSales)}
        </td>
        <td className={`${cell} text-right font-semibold tabular-nums ${open ? "" : diffTone(s.cashVariance)}`}>{open ? "" : signed(s.cashVariance || 0)}</td>
        <td className={cellLast}>
          {s.leftOpen
            ? <Pill tone="amber" title="Still open from an earlier day: count the drawer and close it">Left open</Pill>
            : <Pill tone={open ? "green" : "slate"}>{open ? "Open" : "Closed"}</Pill>}
        </td>
      </>
    );
  }, []);

  const renderActions = useCallback((s) => (
    <div className="flex items-center justify-end gap-0.5">
      <button type="button" title="Reading (X-read)" onClick={() => setModal({ session: s, closing: false })} className={actionBtn}><FaFileAlt size={11} /></button>
      {s.status === "open" && <button type="button" title="Count the drawer and close" onClick={() => setModal({ session: s, closing: true })} className={actionBtn}><FaLock size={11} /></button>}
    </div>
  ), []);

  const hasFilters = Object.values(filters).some(Boolean);

  return (
    <InventoryShell>
      <ListToolbar className="mb-1">
        <ListToolbar.Stat label="Sessions" value={total.toLocaleString()} />
        {summary && <ListToolbar.Stat label="Open" value={summary.open} />}
        {summary?.leftOpen > 0 && (
          <ListToolbar.Stat label="Left open" value={summary.leftOpen} tone="bad" active={filters.status === "left_open"}
            onClick={() => setF("status", filters.status === "left_open" ? "" : "left_open")} title="Shifts still open from an earlier day. Click to show them, then count and close each." />
        )}
        {summary && <ListToolbar.Stat label="Takings" value={`KES ${fmtAmt(summary.sales)}`} title="Closed sessions in this filter" />}
        {summary && <ListToolbar.Stat label="Till difference" value={signed(summary.variance)} tone={summary.variance < 0 ? "warn" : "neutral"} title="Net cash short (−) or over (+) across closed sessions" />}
        <ListToolbar.Divider />
        <AppSelect value={filters.location} onChange={(v) => setF("location", v ?? "")} options={locationOptions} placeholder="All locations" clearable compact />
        <AppSelect value={filters.status} onChange={(v) => setF("status", v ?? "")} options={STATUS_OPTIONS} placeholder="All statuses" clearable compact />
        <ListToolbar.DateRange from={filters.from} to={filters.to} onChange={({ from, to }) => setFilters((p) => ({ ...p, from, to }))} />
        {hasFilters && <ListToolbar.Button onClick={() => setFilters(defaultFilters())} icon={FaRedoAlt} variant="dark">Reset</ListToolbar.Button>}
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={reload} icon={FaRedoAlt} variant="outline" iconClassName={loading ? "animate-spin" : ""}>Refresh</ListToolbar.Button>
      </ListToolbar>

      <div className="flex min-h-0 flex-1 flex-col border border-slate-200 bg-white shadow-sm">
        <MilikTable
          columns={COLUMNS}
          rows={rows}
          loading={loading && rows.length === 0}
          refreshing={loading && rows.length > 0}
          tableFixed
          minWidth="1040px"
          actionsWidth="80px"
          empty={hasFilters ? "No sessions match these filters." : "No sessions yet. A session starts when a cashier opens a till on the POS terminal."}
          renderRow={renderRow}
          renderActions={renderActions}
        />
        <PaginationBar
          page={page}
          pages={pages}
          total={total}
          label="sessions"
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          loading={loading}
          onPrefetch={prefetchPage}
        />
      </div>

      {modal && (
        <SessionModal
          session={modal.session}
          closing={modal.closing}
          onClose={() => setModal(null)}
          onClosed={() => { setModal(null); reload(); }}
        />
      )}
    </InventoryShell>
  );
};

export default POSSessions;
