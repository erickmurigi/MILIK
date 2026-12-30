import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSelector } from "react-redux";
import { selectCurrentCompany } from "../../redux/selectors";
import {
  FaChevronDown,
  FaChevronUp,
  FaClock,
  FaHandHoldingUsd,
  FaFlag,
  FaPiggyBank,
  FaPrint,
  FaRedoAlt,
  FaTimes,
  FaTrash,
  FaTv,
  FaUndo,
  FaUsers,
} from "react-icons/fa";
import { toast } from "react-toastify";
import { carWashApi, formatMoney, normalizeListPayload } from "../../services/carWashApi";
import CarWashShell from "./CarWashShell";
import ListToolbar from "../../components/common/ListToolbar";
import useCarWashPermission from "../../hooks/useCarWashPermission";
import { useTabState } from "../../hooks/useTabState";
import { useStaleRows, STALE_BODY_CLASS } from "../../hooks/useStaleRows";
import TableProgressBar from "../../components/common/TableProgressBar";
import AppSelect from "../../components/common/AppSelect";
import PaginationBar from "../../components/PaginationBar";
import MilikTable from "../../components/common/MilikTable";
import { fmtDate, todayISO } from "../../utils/dates";
import { openPrintWindow, printTabularList } from "../../utils/printKit";
import TextArea from "../../components/common/TextArea";

// ─── Helpers ──────────────────────────────────────────────────────────────────
const icc = "h-9 w-full border border-slate-300 px-2 text-sm text-slate-800 focus:border-[#0B3B2E] focus:outline-none";
const lc  = "mb-1 block text-[11px] font-extrabold uppercase tracking-wide text-slate-500";

const round2 = (v) => Math.round((Number(v || 0) + Number.EPSILON) * 100) / 100;

// Avatar
const AVATAR_PALETTES = [
  { bg: "#D4EAE0", fg: "#0B3B2E" }, { bg: "#dbeafe", fg: "#1e3a5f" },
  { bg: "#ffedd5", fg: "#7c2d12" }, { bg: "#ede9fe", fg: "#4c1d95" },
  { bg: "#dcfce7", fg: "#14532d" }, { bg: "#fee2e2", fg: "#7f1d1d" },
  { bg: "#fef9c3", fg: "#713f12" }, { bg: "#e0f2fe", fg: "#0c4a6e" },
];
const avatarPalette = (name = "") => {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = ((h << 5) - h + name.charCodeAt(i)) | 0;
  return AVATAR_PALETTES[Math.abs(h) % AVATAR_PALETTES.length];
};
const getInitials = (name = "") => {
  const p = name.trim().split(/\s+/);
  return (p.length >= 2 ? p[0][0] + p[1][0] : name.slice(0, 2)).toUpperCase();
};

// Type pill
const typePillClass = (type) =>
  type === "disbursement" ? "border-emerald-200 bg-emerald-50 text-emerald-700"
  : type === "deduction"  ? "border-orange-200 bg-orange-50 text-[#F85A00]"
  :                         "border-slate-200 bg-slate-50 text-slate-400";

const DEFAULT_DETAIL_LIMIT = 50;

const STAFF_SAVINGS_COLUMNS = [
  { label: "Staff" },
  { label: "Total Accrued", align: "right" },
  { label: "Deducted", align: "right" },
  { label: "Pending", align: "right" },
  { label: "Paid Out", align: "right" },
  { label: "Balance", align: "right" },
];

// ─── Sub-components ────────────────────────────────────────────────────────────

// Stacked progress bar: deducted (green) + pending (amber) + disbursed (red) over totalAccrued
function SavingsBar({ deducted, pending, disbursed }) {
  const total = round2(deducted + pending + disbursed);
  if (total <= 0) return <div className="h-1 w-full rounded-full bg-slate-100" />;
  const dPct = round2(deducted / total * 100);
  const pPct = round2(pending  / total * 100);
  const sPct = round2(disbursed / total * 100);
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 flex">
      <div style={{ width: `${dPct}%` }}  className="h-full bg-[#0B3B2E] transition-all" />
      <div style={{ width: `${pPct}%` }}  className="h-full bg-amber-400 transition-all" />
      <div style={{ width: `${sPct}%` }}  className="h-full bg-emerald-400 transition-all" />
    </div>
  );
}

// ─── Main Component ────────────────────────────────────────────────────────────
const CarWashStaffSavings = () => {
  const currentCompany = useSelector(selectCurrentCompany);
  const canPay    = useCarWashPermission("carwash-commissions", "pay");
  const canManage = useCarWashPermission("carwash-commissions", "manage");

  const [balances,        setBalances]        = useState([]);
  const [balancesLoading, setBalancesLoading] = useState(true); // true until the first reply, so a revisit never flashes an empty list
  const [selectedStaff,   setSelectedStaff]   = useTabState("/carwash/commissions/savings:selectedStaff", null);
  const [records,         setRecords]         = useState([]);
  const [recordsTotal,    setRecordsTotal]    = useState(0);
  const [recordsLoading,  setRecordsLoading]  = useState(() => !!selectedStaff); // a remembered staff's records are about to load
  const [detailFrom,      setDetailFrom]      = useTabState("/carwash/commissions/savings:detailFrom", "");
  const [detailTo,        setDetailTo]        = useTabState("/carwash/commissions/savings:detailTo", todayISO());
  const [detailPage,     setDetailPage]     = useTabState("/carwash/commissions/savings:detailPage", 1);
  const [detailPageSize, setDetailPageSize] = useTabState("/carwash/commissions/savings:detailPageSize", DEFAULT_DETAIL_LIMIT);
  const detailRef   = useRef(null);
  const prevStaffId = useRef(null);
  const recordsReqRef = useRef(0); // latest request wins across staff/range/page changes

  const { data: cashbooksRaw } = useQuery({
    queryKey: ["cw-savings-cashbooks", currentCompany?._id],
    queryFn: () => carWashApi.listChartOfAccounts({ type: "asset", moduleScope: "carwash" }),
    enabled: !!currentCompany?._id,
    staleTime: 5 * 60_000,
    select: (data) => Array.isArray(data) ? data : normalizeListPayload(data, "accounts"),
  });
  const cashbooks = useMemo(() => cashbooksRaw ?? [], [cashbooksRaw]);

  const { data: settingsRaw } = useQuery({
    queryKey: ["cw-savings-settings", currentCompany?._id],
    queryFn: () => carWashApi.getCarWashSettings(),
    enabled: !!currentCompany?._id,
    staleTime: 5 * 60_000,
  });
  const savingsEnabled = settingsRaw?.savingsEnabled !== false;

  const [showDisburse,  setShowDisburse]  = useState(false);
  const [disburseStaff, setDisburseStaff] = useState(null);
  const [dForm,         setDForm]         = useState({ amount: "", cashbookAccount: "", notes: "" });
  const [disbursing,    setDisbursing]    = useState(false);
  const [reverseTarget, setReverseTarget] = useState(null);
  const [reverseNotes,  setReverseNotes]  = useState("");
  const [reversing,     setReversing]     = useState(false);
  const [resetConfirm,  setResetConfirm]  = useState(false);
  const [resetting,     setResetting]     = useState(false);
  const [printing,      setPrinting]      = useState(false);
  const [initializing,    setInitializing]    = useState(false);
  const [showInitModal,   setShowInitModal]   = useState(false);
  const [initStartDate,   setInitStartDate]   = useState(todayISO());


  const syncSelected = useCallback((newBals) => {
    setSelectedStaff(prev => {
      if (!prev || !newBals?.length) return prev;
      return newBals.find(b => String(b.staffId) === String(prev.staffId)) ?? prev;
    });
  }, []);

  const loadBalances = useCallback(async () => {
    setBalancesLoading(true);
    try {
      const r = await carWashApi.listSavingsBalances();
      const newBals = r?.balances || [];
      setBalances(newBals);
      syncSelected(newBals);
    } catch { /* best-effort */ }
    finally { setBalancesLoading(false); }
  }, [syncSelected]);

  const loadRecords = useCallback(async (staffId, from, to, page, limit) => {
    const req = ++recordsReqRef.current;
    setRecordsLoading(true);
    try {
      const res = await carWashApi.listSavings({ staff: staffId, dateFrom: from || undefined, dateTo: to, page, limit });
      if (req !== recordsReqRef.current) return;
      setRecords(normalizeListPayload(res, "records"));
      setRecordsTotal(res?.pagination?.total ?? 0);
    } catch { if (req === recordsReqRef.current) { setRecords([]); setRecordsTotal(0); } }
    finally { if (req === recordsReqRef.current) setRecordsLoading(false); }
  }, []);

  useEffect(() => { loadBalances(); }, [loadBalances]);
  useEffect(() => {
    if (!selectedStaff) return;
    loadRecords(selectedStaff.staffId, detailFrom, detailTo, detailPage, detailPageSize);
  }, [selectedStaff, detailFrom, detailTo, detailPage, detailPageSize, loadRecords]);
  useEffect(() => {
    prevStaffId.current = selectedStaff?.staffId ?? null;
  }, [selectedStaff]);

  const initializeSavings = async () => {
    setInitializing(true);
    try {
      const r = await carWashApi.initializeSavings(initStartDate);
      toast.success(r?.initialized > 0
        ? `Savings tracking started for ${r.initialized} staff member${r.initialized !== 1 ? "s" : ""} — accruing from ${fmtDate(initStartDate)}`
        : "All staff already have savings tracking active");
      setShowInitModal(false);
      await loadBalances();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to initialize savings");
    } finally {
      setInitializing(false);
    }
  };

  const handleToggleStaff = useCallback((b) => {
    setSelectedStaff((prev) => {
      if (prev?.staffId === b.staffId) return null;
      return b;
    });
    setDetailPage(1);
  }, [setDetailPage, setSelectedStaff]);
  const handleDetailDateChange = (field, val) => {
    if (field === "from") setDetailFrom(val); else setDetailTo(val);
    setDetailPage(1);
  };

  const openDisburse = useCallback((b) => {
    const preferred = cashbooks.find((cb) =>
      /cash|hand|safe/.test(`${cb?.name || ""} ${cb?.code || ""}`.toLowerCase())
    )?._id ?? cashbooks[0]?._id ?? "";
    setDisburseStaff(b);
    setDForm({ amount: String(b.balance), cashbookAccount: preferred, notes: "" });
    setShowDisburse(true);
  }, [cashbooks]);

  const confirmReset = async () => {
    setResetConfirm(false); setResetting(true);
    try {
      const r = await carWashApi.resetSavings();
      toast.success(`Deleted ${r?.deleted ?? 0} savings records`);
      setBalances([]); setSelectedStaff(null);
    } catch (err) { toast.error(err?.response?.data?.message || "Reset failed"); }
    finally { setResetting(false); }
  };

  const printStatement = async () => {
    if (!selectedStaff) return;
    const win = openPrintWindow();
    if (!win) { toast.error("Pop-up blocked — allow pop-ups for this site to print"); return; }
    setPrinting(true);
    try {
      const [savingsRes, payoutsRes] = await Promise.all([
        carWashApi.listSavings({ staff: selectedStaff.staffId, dateFrom: detailFrom || undefined, dateTo: detailTo, limit: 200, page: 1 }),
        carWashApi.listCommissionPayouts({ staff: selectedStaff.staffId, dateFrom: detailFrom || undefined, dateTo: detailTo, limit: 200 }),
      ]);
      const savings  = normalizeListPayload(savingsRes,  "records");
      const payouts  = normalizeListPayload(payoutsRes,  "payouts");
      const fmt  = (v) => `KES ${formatMoney(v)}`;
      const period = detailFrom ? `${fmtDate(detailFrom)} – ${fmtDate(detailTo)}` : `Up to ${fmtDate(detailTo)}`;
      const totalDeducted  = savings.filter((r) => r.type === "deduction" && !r.isReversed).reduce((s, r) => s + Number(r.amount || 0), 0);
      const totalDisbursed = savings.filter((r) => r.type === "disbursement").reduce((s, r) => s + Number(r.amount || 0), 0);
      const printed = printTabularList({
        win,
        title: "Staff Savings & Commissions Statement",
        subtitle: `${selectedStaff.staffName} · ${period}`,
        company: currentCompany,
        orientation: "portrait",
        summaryItems: [["Total deducted", fmt(totalDeducted)], ["Paid out", fmt(totalDisbursed)], ["In savings pot", fmt(selectedStaff.balance)]],
        columns: [],
        sections: [
          {
            heading: "Savings transactions",
            columns: [
              { label: "Date", value: (r) => fmtDate(r.savingsDate || r.date) },
              { label: "Type", value: (r) => (r.isReversed ? "REVERSED" : r.type.toUpperCase()) },
              { label: "Amount", align: "right", value: (r) => `${r.type === "disbursement" ? "−" : "+"}${fmt(r.amount)}`, tone: (r) => (r.type === "disbursement" ? "neg" : "pos") },
              { label: "Period / Notes", value: (r) => (r.type === "deduction" && r.coveredFrom && r.coveredTo ? `${fmtDate(r.coveredFrom)} – ${fmtDate(r.coveredTo)}${r.daysCount ? ` · ${r.daysCount}d` : ""}` : (r.savingsPayoutNumber || r.notes || "—")) },
              { label: "Recorded on", value: (r) => fmtDate(r.date) },
            ],
            rows: savings,
            totalsRow: false,
          },
          {
            heading: "Commission payouts",
            columns: [
              { label: "Payout #", value: (p) => p.payoutNumber || "—" },
              { label: "Date", value: (p) => fmtDate(p.payoutDate) },
              { label: "Gross", align: "right", value: (p) => fmt(p.amount) },
              { label: "Savings", align: "right", value: (p) => `−${fmt(p.savingsHeld || 0)}`, tone: () => "neg" },
              { label: "Net cash", align: "right", value: (p) => fmt(p.netCash ?? p.amount), tone: () => "pos" },
              { label: "Method", value: (p) => (p.method || "cash").toUpperCase() },
            ],
            rows: payouts,
            totalsRow: false,
          },
        ],
      });
      if (!printed) win.close();
    } catch { win.close(); toast.error("Failed to generate statement"); }
    finally { setPrinting(false); }
  };

  const saveDisbursement = async (e) => {
    e.preventDefault();
    if (!disburseStaff || !dForm.amount || !dForm.cashbookAccount) return;
    setDisbursing(true);
    try {
      await carWashApi.createSavingsPayout({ staff: disburseStaff.staffId, cashbookAccount: dForm.cashbookAccount, amount: Number(dForm.amount), notes: dForm.notes });
      toast.success(`Savings disbursed to ${disburseStaff.staffName}`);
      setShowDisburse(false);
      loadBalances();
      if (selectedStaff?.staffId === disburseStaff.staffId) loadRecords(selectedStaff.staffId, detailFrom, detailTo, detailPage, detailPageSize);
    } catch (err) { toast.error(err?.response?.data?.message || "Disbursement failed"); }
    finally { setDisbursing(false); }
  };

  const confirmReverse = async () => {
    if (!reverseTarget) return;
    setReversing(true);
    try {
      await carWashApi.reverseSavingsPayout(reverseTarget._id, reverseNotes);
      toast.success("Savings payout reversed");
      setReverseTarget(null); setReverseNotes("");
      loadBalances();
      loadRecords(selectedStaff.staffId, detailFrom, detailTo, detailPage, detailPageSize);
    } catch (err) { toast.error(err?.response?.data?.message || "Reversal failed"); }
    finally { setReversing(false); }
  };

  const totalPages = Math.max(Math.ceil(recordsTotal / detailPageSize), 1);
  const { displayRows: shownRecords, stale: recordsStale, showSpinner: recordsSpinner, spinnerVisible: recordsSpinnerVisible } = useStaleRows(records, recordsLoading);

  const renderBalanceRow = useCallback((b) => {
    const palette    = avatarPalette(b.staffName);
    const hasBalance = b.balance > 0;
    return (
      <>
        <td className="px-3 py-2.5">
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[10px] font-black"
              style={{ backgroundColor: palette.bg, color: palette.fg }}
            >
              {getInitials(b.staffName)}
            </div>
            <div className="min-w-0">
              <p className="font-extrabold text-slate-900 truncate">{b.staffName}</p>
              {b.lastCoveredTo
                ? <p className="text-[9px] text-slate-400">Last deduction: {fmtDate(b.lastCoveredTo)}</p>
                : <p className="text-[9px] text-slate-300 italic">No deductions yet</p>}
              <div className="mt-1 w-28">
                <SavingsBar deducted={b.deducted} pending={b.pending} disbursed={b.disbursed} />
              </div>
            </div>
          </div>
        </td>
        <td className="px-3 py-2.5 text-right">
          <span className="font-bold tabular-nums text-[#F85A00]">
            {b.totalAccrued > 0 ? formatMoney(b.totalAccrued) : <span className="text-slate-300">—</span>}
          </span>
        </td>
        <td className="px-3 py-2.5 text-right">
          <span className="font-semibold tabular-nums text-[#0B3B2E]">
            {b.deducted > 0 ? formatMoney(b.deducted) : <span className="text-slate-300">—</span>}
          </span>
        </td>
        <td className="px-3 py-2.5 text-right">
          {(b.pending || 0) > 0
            ? <span className="inline-flex items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 font-bold tabular-nums text-amber-700 border border-amber-200">
                <FaClock size={7} />{formatMoney(b.pending)}
              </span>
            : <span className="text-slate-300">—</span>}
        </td>
        <td className="px-3 py-2.5 text-right">
          <span className="font-semibold tabular-nums text-emerald-600">
            {b.disbursed > 0 ? formatMoney(b.disbursed) : <span className="text-slate-300">—</span>}
          </span>
        </td>
        <td className="px-3 py-2.5 text-right">
          <span className={`font-extrabold tabular-nums text-base ${hasBalance ? "text-slate-900" : "text-slate-300"}`}>
            {formatMoney(b.balance)}
          </span>
        </td>
      </>
    );
  }, []);

  const renderBalanceActions = useCallback((b) => {
    const isOpen     = selectedStaff?.staffId === b.staffId;
    const hasBalance = b.balance > 0;
    return (
      <div className="inline-flex items-center gap-1.5">
        {hasBalance && canPay && (
          <button
            type="button"
            onClick={() => openDisburse(b)}
            className="inline-flex items-center gap-1 bg-[#F85A00] px-2.5 py-1 text-[10px] font-bold text-white hover:bg-[#b04616] transition-colors"
          >
            <FaHandHoldingUsd size={8} /> Pay Out
          </button>
        )}
        <button
          type="button"
          onClick={() => handleToggleStaff(b)}
          className={`inline-flex items-center gap-1 border px-2 py-1 text-[10px] font-bold transition-colors ${
            isOpen
              ? "border-[#0B3B2E] bg-[#0B3B2E] text-white"
              : "border-slate-200 text-slate-500 hover:border-[#0B3B2E] hover:text-[#0B3B2E]"
          }`}
        >
          {isOpen ? <FaChevronUp size={7} /> : <FaChevronDown size={7} />}
          {isOpen ? "Hide" : "History"}
        </button>
      </div>
    );
  }, [selectedStaff, canPay, openDisburse, handleToggleStaff]);

  const openQueueDisplay = () => {
    const activeId = localStorage.getItem("milik_active_company_id");
    if (!activeId) return;
    window.open(`/display/carwash/${activeId}`, "_blank", "noopener,noreferrer");
  };

  return (
    <CarWashShell showToolbar={false}>
      <ListToolbar className="mb-2">
        <span className="shrink-0 text-sm font-extrabold text-slate-900">Staff Savings</span>
        <ListToolbar.Divider />
        <ListToolbar.Button variant="outline" onClick={loadBalances} disabled={balancesLoading}>
          <FaRedoAlt size={9} className={balancesLoading ? "animate-spin" : ""} /> Refresh
        </ListToolbar.Button>
        <ListToolbar.Button icon={FaTv} variant="outline" onClick={openQueueDisplay} title="Open customer queue display screen">Queue Display</ListToolbar.Button>
        {savingsEnabled && canManage && (
          <ListToolbar.Button
            icon={FaFlag}
            variant="accent"
            onClick={() => { setInitStartDate(todayISO()); setShowInitModal(true); }}
            title="Set a savings start date for all staff with no prior deduction history"
          >
            Set Savings Start Date
          </ListToolbar.Button>
        )}
      </ListToolbar>

      <div className="flex flex-col min-h-0 h-full gap-2">

        {/* ── Savings disabled banner ────────────────────────────────────────── */}
        {!savingsEnabled && (
          <div className="flex-shrink-0 flex items-center gap-2 border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-semibold text-amber-700">
            <FaClock size={10} />
            Savings are disabled. Enable them in Car Wash Settings to resume deductions at commission payouts.
          </div>
        )}

        {/* ── Staff Balances Table ──────────────────────────────────────────── */}
        <div className={`flex flex-col min-h-0 overflow-hidden border border-slate-200 bg-white shadow-sm transition-all duration-200 ${selectedStaff ? "flex-[0_0_42%]" : "flex-1"}`}>

          {/* Section header */}
          <div className="flex-shrink-0 flex items-center justify-between gap-2 border-b border-slate-200 bg-[#0B3B2E] px-3 py-2">
            <div className="flex items-center gap-2">
              <FaPiggyBank size={11} className="text-white/70" />
              <h2 className="text-[10px] font-black uppercase tracking-widest text-white">Staff Savings Balances</h2>
            </div>
            <div className="flex items-center gap-2 text-white/50">
              <FaUsers size={10} />
              <span className="text-[10px] font-semibold">{balances.length} staff</span>
            </div>
          </div>

          {/* Legend */}
          <div className="flex-shrink-0 flex items-center gap-4 border-b border-slate-100 bg-slate-50 px-3 py-1.5">
            <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Legend:</span>
            <span className="flex items-center gap-1 text-[9px] text-slate-500"><span className="inline-block h-2 w-3 rounded-sm bg-[#0B3B2E]" /> Deducted from payouts</span>
            <span className="flex items-center gap-1 text-[9px] text-slate-500"><span className="inline-block h-2 w-3 rounded-sm bg-amber-400" /> Pending deduction</span>
            <span className="flex items-center gap-1 text-[9px] text-slate-500"><span className="inline-block h-2 w-3 rounded-sm bg-emerald-400" /> Paid out to staff</span>
          </div>

          <MilikTable
            columns={STAFF_SAVINGS_COLUMNS}
            rows={balances}
            rowKey="staffId"
            loading={balancesLoading}
            empty="No savings data yet"
            minWidth="720px"
            isSelected={(b) => selectedStaff?.staffId === b.staffId}
            renderRow={renderBalanceRow}
            renderActions={renderBalanceActions}
          />

          {canManage && (
            <div className="flex-shrink-0 flex items-center justify-between border-t border-slate-100 bg-slate-50/80 px-4 py-1.5">
              <button
                type="button"
                onClick={async () => {
                  try {
                    const r = await carWashApi.cleanupLegacySavings();
                    toast.success(r?.message || "Legacy records removed");
                    loadBalances();
                    if (selectedStaff) loadRecords(selectedStaff.staffId, detailFrom, detailTo, detailPage, detailPageSize);
                  } catch (err) {
                    toast.error(err?.response?.data?.message || "Cleanup failed");
                  }
                }}
                className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-300 hover:text-amber-600 transition-colors"
                title="Delete all legacy 'daily' records from the old cron system — keeps deductions and disbursements"
              >
                <FaTrash size={8} /> Remove legacy records
              </button>
              <button
                type="button"
                onClick={() => setResetConfirm(true)}
                disabled={resetting}
                className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-300 hover:text-red-500 disabled:opacity-50 transition-colors"
              >
                <FaTrash size={8} />
                {resetting ? "Resetting…" : "Reset all savings data"}
              </button>
            </div>
          )}
        </div>

        {/* ── Detail Panel ──────────────────────────────────────────────────── */}
        {selectedStaff && (
          <div ref={detailRef} className="flex flex-col min-h-0 flex-1 border border-slate-200 bg-white shadow-lg overflow-hidden animate-fade-in">

            {/* Header */}
            <div className="flex-shrink-0 bg-[#0B3B2E] px-4 py-2.5">
              <div className="flex items-center justify-between gap-3">
                {/* Identity */}
                <div className="flex items-center gap-2.5">
                  <div
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[10px] font-black"
                    style={{ backgroundColor: avatarPalette(selectedStaff.staffName).bg, color: avatarPalette(selectedStaff.staffName).fg }}
                  >
                    {getInitials(selectedStaff.staffName)}
                  </div>
                  <div>
                    <p className="text-[8px] font-semibold uppercase tracking-widest text-white/40">Savings History</p>
                    <p className="text-xs font-extrabold text-white leading-tight">{selectedStaff.staffName}</p>
                  </div>
                </div>

                {/* Stat chips — inline row */}
                <div className="flex items-center gap-px flex-1 mx-4">
                  <div className="flex flex-col px-3 py-1.5 bg-white/5 border-r border-white/10 min-w-[80px]">
                    <span className="text-[7px] font-bold uppercase tracking-wider text-white/40">In Pot</span>
                    <span className="text-sm font-black text-white tabular-nums">{formatMoney(selectedStaff.balance)}</span>
                  </div>
                  <div className="flex flex-col px-3 py-1.5 bg-[#F85A00]/15 border-r border-white/10 min-w-[80px]">
                    <span className="text-[7px] font-bold uppercase tracking-wider text-[#F85A00]/70">Deducted</span>
                    <span className="text-sm font-black text-[#F85A00] tabular-nums">{formatMoney(selectedStaff.deducted)}</span>
                  </div>
                  <div className="flex flex-col px-3 py-1.5 bg-amber-400/10 border-r border-white/10 min-w-[80px]">
                    <span className="text-[7px] font-bold uppercase tracking-wider text-amber-300/70">Pending</span>
                    <span className="text-sm font-black text-amber-300 tabular-nums">{formatMoney(selectedStaff.pending || 0)}</span>
                  </div>
                  <div className="flex flex-col px-3 py-1.5 bg-emerald-400/10 min-w-[80px]">
                    <span className="text-[7px] font-bold uppercase tracking-wider text-emerald-300/70">Paid Out</span>
                    <span className="text-sm font-black text-emerald-300 tabular-nums">{formatMoney(selectedStaff.disbursed || 0)}</span>
                  </div>
                  <div className="flex-1 px-3 py-1.5">
                    <SavingsBar deducted={selectedStaff.deducted} pending={selectedStaff.pending} disbursed={selectedStaff.disbursed} />
                    <p className="mt-1 text-[7px] text-white/30">{formatMoney(selectedStaff.totalAccrued)} total accrued</p>
                  </div>
                </div>

                {/* Actions */}
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={printStatement}
                    disabled={printing}
                    className="inline-flex items-center gap-1.5 border border-white/20 bg-white/10 px-2.5 py-1.5 text-[10px] font-bold text-white hover:bg-white/20 disabled:opacity-50 transition-colors"
                  >
                    <FaPrint size={9} /> {printing ? "…" : "Print"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedStaff(null)}
                    className="p-1.5 text-white/40 hover:bg-white/10 hover:text-white transition-colors"
                  >
                    <FaTimes size={12} />
                  </button>
                </div>
              </div>
            </div>

            {/* Date filter bar */}
            <ListToolbar>
              <span className="shrink-0 text-[9px] font-extrabold uppercase tracking-wider text-slate-400">From</span>
              <ListToolbar.Input type="date" value={detailFrom} onChange={(e) => handleDetailDateChange("from", e.target.value)} />
              <span className="shrink-0 text-[9px] font-extrabold uppercase tracking-wider text-slate-400">To</span>
              <ListToolbar.Input type="date" value={detailTo} onChange={(e) => handleDetailDateChange("to", e.target.value)} />
              {detailFrom && (
                <ListToolbar.Button variant="outline" onClick={() => { setDetailFrom(""); setDetailPage(1); }}>
                  Clear filter
                </ListToolbar.Button>
              )}
              <span className="ml-auto shrink-0 pl-2 text-[9px] text-slate-400">{recordsTotal} record{recordsTotal !== 1 ? "s" : ""}</span>
            </ListToolbar>

            {/* Records table */}
            <div className="flex-1 min-h-0 overflow-auto">
              <table className="w-full min-w-[600px] text-xs">
                <thead>
                  <tr className="bg-slate-100 text-slate-500">
                    <th className="px-3 py-2 text-left text-[9px] font-extrabold uppercase tracking-wider">Date</th>
                    <th className="px-3 py-2 text-left text-[9px] font-extrabold uppercase tracking-wider">Type</th>
                    <th className="px-3 py-2 text-right text-[9px] font-extrabold uppercase tracking-wider">Amount</th>
                    <th className="px-3 py-2 text-left text-[9px] font-extrabold uppercase tracking-wider">Period / Notes</th>
                    <th className="px-3 py-2 text-left text-[9px] font-extrabold uppercase tracking-wider">Recorded On</th>
                    {canPay && <th className="px-3 py-2 text-center text-[9px] font-extrabold uppercase tracking-wider">Action</th>}
                  </tr>
                  {recordsStale && <TableProgressBar colSpan={canPay ? 6 : 5} />}
                </thead>
                <tbody className={recordsStale ? STALE_BODY_CLASS : undefined}>
                  {recordsSpinner ? (
                    [...Array(4)].map((_, i) => (
                      <tr key={i} className={`border-b border-slate-100 ${recordsSpinnerVisible ? "" : "invisible"}`}>
                        {[...Array(canPay ? 6 : 5)].map((_, j) => (
                          <td key={j} className="px-3 py-2.5">
                            <div className="h-3 animate-pulse rounded bg-slate-100" />
                          </td>
                        ))}
                      </tr>
                    ))
                  ) : shownRecords.length === 0 ? (
                    <tr>
                      <td colSpan={canPay ? 6 : 5} className="px-3 py-10 text-center text-[10px] text-slate-400">
                        No records{detailFrom ? " in this date range" : " yet"}.
                      </td>
                    </tr>
                  ) : shownRecords.map((r) => (
                    <tr key={r._id} className={`border-b border-slate-100 transition-colors hover:bg-slate-50 ${r.isReversed ? "opacity-40" : ""}`}>
                      <td className="px-3 py-2 font-semibold text-slate-700">
                        {fmtDate(r.savingsDate || r.date)}
                      </td>
                      <td className="px-3 py-2">
                        <span className={`border px-2 py-0.5 text-[8px] font-extrabold uppercase tracking-wider ${r.isReversed ? "border-red-200 bg-red-50 text-red-400" : typePillClass(r.type)}`}>
                          {r.isReversed ? "REVERSED" : r.type === "deduction" ? "DEDUCTION" : r.type === "disbursement" ? "PAYOUT" : "LEGACY"}
                        </span>
                      </td>
                      <td className={`px-3 py-2 text-right font-extrabold tabular-nums ${r.isReversed ? "text-slate-300 line-through" : r.type === "disbursement" ? "text-emerald-600" : "text-[#F85A00]"}`}>
                        {r.type === "disbursement" ? "−" : "+"}{formatMoney(r.amount)}
                      </td>
                      <td className="px-3 py-2 text-slate-600">
                        {r.type === "deduction" ? (
                          <span>
                            {r.coveredFrom && r.coveredTo
                              ? <span className="font-semibold">{fmtDate(r.coveredFrom)} – {fmtDate(r.coveredTo)}</span>
                              : r.notes || "—"}
                            {r.daysCount && r.dailyRate
                              ? <span className="ml-1.5 text-[9px] text-slate-400">{r.daysCount}d × {formatMoney(r.dailyRate)}</span>
                              : null}
                          </span>
                        ) : (
                          <span className="truncate text-slate-500">{r.savingsPayoutNumber || r.notes || "—"}</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-[10px] text-slate-400">{fmtDate(r.date)}</td>
                      {canPay && (
                        <td className="px-3 py-2 text-center">
                          {r.type === "disbursement" && !r.isReversed ? (
                            <button
                              type="button"
                              onClick={() => { setReverseTarget(r); setReverseNotes(""); }}
                              className="inline-flex items-center gap-1 border border-rose-200 bg-rose-50 px-2 py-0.5 text-[9px] font-bold text-rose-600 hover:bg-rose-100 transition-colors"
                            >
                              <FaUndo size={7} /> Reverse
                            </button>
                          ) : <span className="text-slate-200">—</span>}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <PaginationBar
              page={detailPage}
              pages={totalPages}
              total={recordsTotal}
              pageSize={detailPageSize}
              onPageChange={setDetailPage}
              onPageSizeChange={(n) => { setDetailPageSize(n); setDetailPage(1); }}
              loading={recordsLoading}
              label="records"
            />
          </div>
        )}
      </div>

      {/* ── Pay Out Modal ──────────────────────────────────────────────────────── */}
      {showDisburse && disburseStaff && (
        <div className="fixed inset-0 z-[130] flex items-start justify-center overflow-y-auto bg-slate-950/50 px-4 py-8 backdrop-blur-[2px] sm:items-center">
          <form onSubmit={saveDisbursement} className="w-full max-w-md border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between gap-3 bg-[#0B3B2E] px-4 py-3 text-white">
              <div className="flex items-center gap-3">
                <div
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[10px] font-black"
                  style={{ backgroundColor: avatarPalette(disburseStaff.staffName).bg, color: avatarPalette(disburseStaff.staffName).fg }}
                >
                  {getInitials(disburseStaff.staffName)}
                </div>
                <div>
                  <p className="text-[9px] font-semibold uppercase tracking-widest text-white/50">Pay Out Savings</p>
                  <h2 className="text-sm font-extrabold">{disburseStaff.staffName}</h2>
                </div>
              </div>
              <button type="button" onClick={() => setShowDisburse(false)} className="p-1.5 text-white/50 hover:bg-white/10 hover:text-white">
                <FaTimes size={13} />
              </button>
            </div>

            <div className="p-4 space-y-4">
              {/* Balance breakdown */}
              <div className="grid grid-cols-2 gap-2">
                <div className="border border-[#B7C9C0] bg-[#EDF5F1] px-3 py-3">
                  <p className="text-[9px] font-extrabold uppercase tracking-wider text-[#0B3B2E]/50">In Savings Pot</p>
                  <p className="mt-1 text-2xl font-black text-[#0B3B2E]">{formatMoney(disburseStaff.balance)}</p>
                </div>
                <div className={`border px-3 py-3 ${(disburseStaff.pending || 0) > 0 ? "border-amber-200 bg-amber-50" : "border-slate-100 bg-slate-50"}`}>
                  <p className="text-[9px] font-extrabold uppercase tracking-wider text-amber-700/60">Pending (not yet in pot)</p>
                  <p className="mt-1 text-2xl font-black text-amber-700">{formatMoney(disburseStaff.pending || 0)}</p>
                </div>
              </div>
              <div className="px-0.5">
                <SavingsBar deducted={disburseStaff.deducted} pending={disburseStaff.pending} disbursed={disburseStaff.disbursed} />
                <p className="mt-1 text-[9px] text-slate-400">{formatMoney(disburseStaff.totalAccrued)} total accrued · {formatMoney(disburseStaff.disbursed || 0)} previously paid out</p>
              </div>

              <div>
                <label className={lc}>Amount to Pay Out (KES) *</label>
                <input
                  type="number" min={1} max={disburseStaff.balance} step="any" required
                  className={icc}
                  value={dForm.amount}
                  onChange={(e) => setDForm((p) => ({ ...p, amount: e.target.value }))}
                />
              </div>
              <div>
                <AppSelect
                  label="Cashbook / Account *"
                  value={dForm.cashbookAccount}
                  onChange={(v) => setDForm((p) => ({ ...p, cashbookAccount: v ?? "" }))}
                  options={cashbooks.map((cb) => ({ value: cb._id, label: `${cb.name}${cb.code ? ` — ${cb.code}` : ""}` }))}
                  placeholder="Select cashbook…"
                  searchable
                  size="md"
                />
              </div>
              <div>
                <label className={lc}>Notes (optional)</label>
                <TextArea placeholder="e.g. Annual savings payout June 2026"
                  value={dForm.notes} onChange={(e) => setDForm((p) => ({ ...p, notes: e.target.value }))} />
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3">
              <button type="button" onClick={() => setShowDisburse(false)}
                className="h-8 border border-slate-300 px-4 text-xs font-bold text-slate-600 hover:bg-slate-100">Cancel</button>
              <button type="submit" disabled={disbursing}
                className="h-8 bg-[#F85A00] px-5 text-xs font-bold text-white hover:bg-[#b04616] disabled:opacity-50">
                {disbursing ? "Processing…" : `Pay Out ${dForm.amount ? formatMoney(Number(dForm.amount)) : ""}`}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ── Reverse Payout Confirmation ──────────────────────────────────────── */}
      {reverseTarget && (
        <div className="fixed inset-0 z-[140] flex items-center justify-center bg-slate-950/50 px-4 backdrop-blur-[2px]">
          <div className="w-full max-w-sm border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-start justify-between gap-3 bg-rose-700 px-4 py-3 text-white">
              <div>
                <h2 className="text-sm font-extrabold uppercase tracking-wide">Reverse Savings Payout</h2>
                <p className="mt-0.5 text-xs text-rose-200">{formatMoney(reverseTarget.amount)}</p>
              </div>
              <button type="button" onClick={() => setReverseTarget(null)} className="p-1 text-white/70 hover:bg-white/10"><FaTimes size={12} /></button>
            </div>
            <div className="p-4 space-y-3">
              <p className="text-xs text-slate-600">
                This will reverse the savings payout of <strong>{formatMoney(reverseTarget.amount)}</strong>
                {reverseTarget.savingsPayoutNumber ? ` (${reverseTarget.savingsPayoutNumber})` : ""} and unwind the accounting entries.
              </p>
              <div>
                <label className={lc}>Reason (optional)</label>
                <input type="text" className={icc} placeholder="Reason for reversal…" value={reverseNotes}
                  onChange={(e) => setReverseNotes(e.target.value)} autoFocus />
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3">
              <button type="button" onClick={() => setReverseTarget(null)}
                className="h-8 border border-slate-300 px-4 text-xs font-bold text-slate-600 hover:bg-slate-100">Cancel</button>
              <button type="button" onClick={confirmReverse} disabled={reversing}
                className="h-8 bg-rose-600 px-4 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50">
                {reversing ? "Reversing…" : "Confirm Reverse"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Initialize Savings Modal ─────────────────────────────────────────── */}
      {showInitModal && (
        <div className="fixed inset-0 z-[130] flex items-center justify-center bg-slate-950/50 px-4 backdrop-blur-[2px]">
          <div className="w-full max-w-sm border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-start justify-between gap-3 bg-[#0B3B2E] px-4 py-3 text-white">
              <div>
                <h2 className="text-sm font-extrabold uppercase tracking-wide">Set Savings Start Date</h2>
                <p className="mt-0.5 text-xs text-white/50">Applies to staff with no prior deductions</p>
              </div>
              <button type="button" onClick={() => setShowInitModal(false)} className="p-1 text-white/50 hover:bg-white/10 hover:text-white">
                <FaTimes size={12} />
              </button>
            </div>

            <div className="p-4 space-y-4">
              <div className="rounded border border-[#B7C9C0] bg-[#EDF5F1] px-3 py-2.5 text-xs text-[#0B3B2E]">
                <p className="font-bold">How this works</p>
                <p className="mt-1 text-[#0B3B2E]/70 leading-relaxed">
                  Each staff member with no savings history gets a zero-amount anchor on the chosen date.
                  Pending deductions immediately begin accruing from that date — and are captured in full at their next commission payout.
                  Staff who already have deductions are unaffected.
                </p>
              </div>

              <div>
                <label className={lc}>Start Date *</label>
                <input
                  type="date"
                  className={icc}
                  value={initStartDate}
                  max={todayISO()}
                  onChange={(e) => setInitStartDate(e.target.value)}
                />
                <p className="mt-1 text-[10px] text-slate-400">
                  {initStartDate
                    ? initStartDate === todayISO()
                      ? "Savings accrue from today"
                      : `Savings accrue from ${fmtDate(initStartDate)} — all missed days will be captured at first payout`
                    : "Pick a date"}
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3">
              <button type="button" onClick={() => setShowInitModal(false)}
                className="h-8 border border-slate-300 px-4 text-xs font-bold text-slate-600 hover:bg-slate-100">
                Cancel
              </button>
              <button
                type="button"
                onClick={initializeSavings}
                disabled={!initStartDate || initializing}
                className="inline-flex h-8 items-center gap-1.5 bg-[#0B3B2E] px-5 text-xs font-bold text-white hover:bg-[#0a3127] disabled:opacity-50"
              >
                <FaFlag size={9} /> {initializing ? "Initializing…" : "Set Start Date"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Reset Confirmation ─────────────────────────────────────────────── */}
      {resetConfirm && (
        <div className="fixed inset-0 z-[140] flex items-center justify-center bg-slate-950/50 px-4 backdrop-blur-[2px]">
          <div className="w-full max-w-sm border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-start justify-between gap-3 bg-red-700 px-4 py-3 text-white">
              <h2 className="text-sm font-extrabold uppercase tracking-wide">Reset All Savings Data</h2>
              <button type="button" onClick={() => setResetConfirm(false)} className="p-1 text-white/70 hover:bg-white/10"><FaTimes size={12} /></button>
            </div>
            <div className="p-4">
              <p className="text-xs text-slate-700">
                This will permanently delete <strong>ALL savings records</strong> for this business. This action <strong>cannot be undone</strong>.
              </p>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3">
              <button type="button" onClick={() => setResetConfirm(false)}
                className="h-8 border border-slate-300 px-4 text-xs font-bold text-slate-600 hover:bg-slate-100">Cancel</button>
              <button type="button" onClick={confirmReset} disabled={resetting}
                className="h-8 bg-red-600 px-4 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-50">
                {resetting ? "Deleting…" : "Yes, Delete All"}
              </button>
            </div>
          </div>
        </div>
      )}
    </CarWashShell>
  );
};

export default CarWashStaffSavings;
