/**
 * ReceiptAllocationWorkspace — the one place a receipt's allocation is edited. Used by the
 * Receipts page and, in place (no navigation), by the Tenant Statement's trace drawer.
 *
 * Behaviour is the same as the original inline workspace in Receipts.jsx (load options, locked /
 * append-only rules, admin override, auto-allocate, move to prepayment, prepayment labels,
 * unsaved-changes guard). Added: unpaid invoices are offered first, a "What changes" preview of
 * old → new per invoice, and on save a one-line summary (also used as the audit note when none
 * was typed, so it lands in the receipt's allocation history).
 *
 * Props:
 *  receipt              – the receipt (needs _id, amount, isConfirmed, postingStatus, paymentDate,
 *                          paymentMethod, referenceNumber, receiptNumber); null = closed
 *  onClose()            – called after the workspace closes (cancel or after save)
 *  onSaved(updated)     – called with the updated receipt after a successful save
 *  tenantName, locationLabel – shown in the header line
 *  unitLookup           – Map(unitId → unit) for unit labels (optional)
 *  canReallocate, canMoveToPrepayment – the user's rights
 *  startWithOverride    – open with the admin override already on (Milik Admin's Statement Allocations page)
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDispatch } from "react-redux";
import { toast } from "react-toastify";
import { FaTimes, FaMagic, FaPlus, FaTrash, FaExclamationTriangle, FaInfoCircle, FaLock } from "react-icons/fa";
import { useConfirm } from "../../context/ConfirmContext";
import { getReceiptAllocationOptions, updateReceiptAllocations } from "../../redux/apiCalls";
import { buildInvoiceNarration } from "../../utils/invoiceNarrationUtils";
import { getUnitLabel } from "../../utils/tenantUtils";
import { fmtDate } from "../../utils/dates";
import AppSelect from "../common/AppSelect";

const EMPTY_RULES = { appendOnlyUnappliedForConfirmed: false, lockedUnappliedForConfirmed: false, lockedAllocatedTotal: 0, currentUnapplied: 0 };
const DEFAULT_PREPAY = [{ billItemKey: "rent", label: "Rent Prepayment" }];
const EMPTY_LINE = { invoiceId: "", appliedAmount: 0 };

const money = (n) => `KES ${Math.abs(Number(n || 0)).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
// The labelled money that counts: a label with no amount yet is not a change
const prepayKey = (rows) => JSON.stringify(rows.filter((r) => Number(r.amount) > 0).map((r) => [r.billItemKey, Number(r.amount)]));
const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;

const getInvoiceChargeType = (invoice = {}) => {
  const category = String(invoice?.category || "").toUpperCase();
  const metadata = invoice?.metadata && typeof invoice.metadata === "object" ? invoice.metadata : {};
  if (category === "RENT_CHARGE" && String(metadata?.billItemKey || "").trim().toLowerCase() === "rent_utility:combined") return "combined";
  if (category === "UTILITY_CHARGE") return "utility";
  if (category === "DEPOSIT_CHARGE") return "deposit";
  if (category === "LATE_PENALTY_CHARGE") return "late_fee";
  return "rent";
};

const groupLabel = (value = "") => {
  const normalized = String(value || "").toLowerCase();
  if (normalized === "late_penalty") return "Late penalty";
  if (normalized === "debit_note") return "Debit note";
  const text = normalized.split("_").filter(Boolean).join(" ");
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : "Other";
};

const optionAmount = (invoice = {}) => {
  const maxAllocatable = Number(invoice?.maxAllocatable || 0);
  const currentAllocation = Number(invoice?.currentAllocation || 0);
  const amount = Number(invoice?.amount || invoice?.netAmount || invoice?.adjustedAmount || 0);
  return maxAllocatable > 0 ? maxAllocatable : currentAllocation > 0 ? currentAllocation : amount;
};

const Chip = ({ label, value, cls = "border-slate-200 bg-white text-slate-800" }) => (
  <span className={`flex shrink-0 items-baseline gap-1.5 border px-1.5 py-0.5 ${cls}`}>
    <span className="text-[9px] font-bold uppercase tracking-wide text-slate-500">{label}</span>
    <span className="text-[11px] font-black tabular-nums">{value}</span>
  </span>
);

const Notice = ({ tone, children, action }) => {
  const cls = {
    amber: "border-amber-200 bg-amber-50 text-amber-900",
    red: "border-red-200 bg-red-50 text-red-800",
    blue: "border-sky-200 bg-sky-50 text-sky-900",
    green: "border-emerald-200 bg-emerald-50 text-emerald-900",
  }[tone];
  return (
    <div className={`flex items-start justify-between gap-3 border px-3 py-2 text-[11px] ${cls}`}>
      <div className="flex items-start gap-2">
        {tone === "red" ? <FaExclamationTriangle size={10} className="mt-0.5 shrink-0" /> : <FaInfoCircle size={11} className="mt-0.5 shrink-0" />}
        <p>{children}</p>
      </div>
      {action}
    </div>
  );
};

export default function ReceiptAllocationWorkspace({
  receipt,
  onClose,
  onSaved,
  tenantName = "",
  locationLabel = "",
  unitLookup,
  canReallocate = false,
  canMoveToPrepayment = false,
  startWithOverride = false,
}) {
  const dispatch = useDispatch();
  const confirm = useConfirm();

  const [target, setTarget] = useState(null);
  const [adminOverride, setAdminOverride] = useState(false);
  const [canAdminOverride, setCanAdminOverride] = useState(false);
  const [options, setOptions] = useState([]);
  const [lines, setLines] = useState([EMPTY_LINE]);
  const [initialLines, setInitialLines] = useState([]);
  const [initialPrepayKey, setInitialPrepayKey] = useState("[]");
  const [searchTerms, setSearchTerms] = useState({});
  const [dropdownOpen, setDropdownOpen] = useState({});
  const [dropdownPos, setDropdownPos] = useState({});
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [rules, setRules] = useState(EMPTY_RULES);
  const [prepayTypes, setPrepayTypes] = useState(DEFAULT_PREPAY);
  const [prepayLines, setPrepayLines] = useState([]);
  const [lastChange, setLastChange] = useState(null);
  const snapshotRef = useRef("");
  const confirmingRef = useRef(false);

  const unitLabelOf = useCallback((unitId) => getUnitLabel(unitLookup?.get?.(String(unitId || ""))), [unitLookup]);

  const load = useCallback(async (rcpt, { override = false } = {}) => {
    if (!rcpt?._id) return;
    setTarget(rcpt);
    setAdminOverride(override);
    setLoading(true);
    try {
      const workspace = await getReceiptAllocationOptions(rcpt._id, { adminOverride: override });
      const opts = Array.isArray(workspace?.invoiceOptions) ? workspace.invoiceOptions : [];
      const current = Array.isArray(workspace?.currentAllocations) ? workspace.currentAllocations : [];
      setOptions(opts);
      setPrepayTypes(Array.isArray(workspace?.prepaymentTypeOptions) && workspace.prepaymentTypeOptions.length > 0 ? workspace.prepaymentTypeOptions : DEFAULT_PREPAY);
      setCanAdminOverride(workspace?.canAdminOverride === true);
      setRules(workspace?.rules || EMPTY_RULES);

      const invoiceRows = current.filter((r) => r?.invoice || r?.invoiceId);
      const nextLines = invoiceRows.length > 0
        ? invoiceRows.map((row) => ({
            invoiceId: String(row?.invoice || row?.invoiceId || ""),
            appliedAmount: Number(row?.appliedAmount || 0),
            invoiceNumber: row?.invoiceNumber || "",
            priorityGroup: row?.priorityGroup || row?.category || "",
            utilityType: row?.utilityType || "",
            description: row?.description || "",
          }))
        : [{ ...EMPTY_LINE }];
      setLines(nextLines);
      setInitialLines(nextLines.filter((l) => l.invoiceId && Number(l.appliedAmount) > 0));

      const existingPrepay = Array.isArray(workspace?.currentPrepaymentAllocations) ? workspace.currentPrepaymentAllocations : [];
      const nextPrepay = existingPrepay.map((r) => ({ billItemKey: r.billItemKey || "rent", label: r.prepaymentLabel || r.description || "Rent Prepayment", amount: Number(r.appliedAmount || 0) }));
      setPrepayLines(nextPrepay);
      setInitialPrepayKey(prepayKey(nextPrepay));

      setSearchTerms({});
      setDropdownOpen({});
      setReason("");
      setLastChange(workspace?.lastAllocationChange || null);
      snapshotRef.current = JSON.stringify({ lines: nextLines, prepay: nextPrepay, reason: "" });
    } catch (error) {
      toast.error(error?.response?.data?.message || "Couldn't open the allocation workspace");
      onClose?.();
    } finally {
      setLoading(false);
    }
  }, [onClose]);

  useEffect(() => {
    if (receipt?._id) load(receipt, { override: startWithOverride });
  // only when a different receipt is opened
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [receipt?._id]);

  const isDirty = useCallback(
    () => JSON.stringify({ lines, prepay: prepayLines, reason }) !== snapshotRef.current,
    [lines, prepayLines, reason]
  );

  const requestClose = useCallback(async () => {
    if (confirmingRef.current) return;
    if (isDirty()) {
      confirmingRef.current = true;
      const proceed = await confirm({
        title: "Discard unsaved changes?",
        message: "This allocation has unsaved changes. Closing now discards them.",
        confirmText: "Discard changes",
        cancelText: "Keep editing",
        isDangerous: true,
      }).finally(() => { confirmingRef.current = false; });
      if (!proceed) return;
    }
    onClose?.();
  }, [isDirty, confirm, onClose]);

  useEffect(() => {
    if (!receipt?._id) return undefined;
    const onKey = (e) => { if (e.key === "Escape" && !Object.values(dropdownOpen).some(Boolean)) requestClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [receipt?._id, requestClose, dropdownOpen]);

  const optionMap = useMemo(() => new Map(options.map((o) => [String(o.invoiceId || ""), o])), [options]);
  const selectedIds = useMemo(() => lines.map((l) => String(l?.invoiceId || "")).filter(Boolean), [lines]);
  const isAppendOnly = rules?.appendOnlyUnappliedForConfirmed === true;

  // Unpaid invoices first (oldest due first), then everything else that can still take money.
  const sortedOptions = useMemo(() => [...options].sort((a, b) => {
    const aOpen = Number(a?.maxAllocatable || 0) > 0 ? 0 : 1;
    const bOpen = Number(b?.maxAllocatable || 0) > 0 ? 0 : 1;
    if (aOpen !== bOpen) return aOpen - bOpen;
    const aDue = a?.dueDate ? new Date(a.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
    const bDue = b?.dueDate ? new Date(b.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
    return aDue - bDue;
  }), [options]);

  const filteredOptions = useCallback((term = "", currentId = "") => {
    const normalized = String(term || "").trim().toLowerCase();
    return sortedOptions.filter((invoice) => {
      const id = String(invoice?.invoiceId || "");
      if (!id) return false;
      if (selectedIds.includes(id) && id !== String(currentId || "")) return false;
      if (Number(invoice?.maxAllocatable || 0) <= 0 && Number(invoice?.currentAllocation || 0) <= 0) return false;
      if (!normalized) return true;
      const haystack = [
        invoice?.invoiceNumber, invoice?.description, invoice?.priorityGroup, invoice?.chargeType, invoice?.category,
        invoice?.utilityType, invoice?.period, unitLabelOf(invoice?.unit),
        groupLabel(invoice?.priorityGroup || invoice?.chargeType || getInvoiceChargeType(invoice)), buildInvoiceNarration(invoice),
      ].filter(Boolean).join(" ").toLowerCase();
      return normalized.split(/\s+/).filter(Boolean).every((token) => haystack.includes(token));
    });
  }, [sortedOptions, selectedIds, unitLabelOf]);

  const computed = useMemo(() => {
    const rows = lines
      .map((line, index) => {
        const amount = Number(line?.appliedAmount || 0);
        return { index, invoiceId: String(line?.invoiceId || ""), appliedAmount: Number.isFinite(amount) ? amount : 0, option: optionMap.get(String(line?.invoiceId || "")) || null };
      })
      .filter((row) => row.invoiceId && row.appliedAmount > 0);
    const totalAllocated = rows.reduce((s, row) => s + row.appliedAmount, 0);
    const receiptAmount = Math.abs(Number(target?.amount || 0));
    const lockedBaseTotal = isAppendOnly ? Number(rules?.lockedAllocatedTotal || 0) : 0;
    const editableCap = isAppendOnly
      ? Number(rules?.currentUnapplied || 0)
      : rules?.lockedUnappliedForConfirmed ? Number(rules?.lockedAllocatedTotal || 0) : receiptAmount;
    const totalAdded = isAppendOnly ? Math.max(0, totalAllocated - lockedBaseTotal) : totalAllocated;
    // not clamped at 0: an over-allocation must stay visible as a negative number
    const remaining = r2(editableCap - totalAdded);
    return { rows, receiptAmount, totalAllocated, lockedBaseTotal, totalAdded, editableCap, remaining, isOverAllocated: remaining < -0.009 };
  }, [lines, optionMap, target, rules, isAppendOnly]);

  const lockedTotalChanged =
    rules?.lockedUnappliedForConfirmed && !isAppendOnly &&
    Math.abs(computed.totalAllocated - Number(rules?.lockedAllocatedTotal || 0)) > 0.009;

  const saveBlockReason = computed.isOverAllocated
    ? `Over-allocated by ${money(computed.remaining)}. Reduce a line first.`
    : lockedTotalChanged && !adminOverride
      ? "This would change the total on a locked receipt. Keep the total the same to move money between invoices, or use Admin override."
      : "";

  // What changes, invoice by invoice: old amount → new amount (only rows that differ).
  const changes = useMemo(() => {
    const before = new Map();
    initialLines.forEach((l) => before.set(String(l.invoiceId), r2(Number(before.get(String(l.invoiceId)) || 0) + Number(l.appliedAmount || 0))));
    const after = new Map();
    computed.rows.forEach((row) => after.set(row.invoiceId, r2(Number(after.get(row.invoiceId) || 0) + row.appliedAmount)));
    const ids = new Set([...before.keys(), ...after.keys()]);
    return [...ids].map((id) => {
      const option = optionMap.get(id);
      const initial = initialLines.find((l) => String(l.invoiceId) === id);
      const label = option?.invoiceNumber || initial?.invoiceNumber || `#${id.slice(-6)}`;
      const kind = groupLabel(option?.priorityGroup || initial?.priorityGroup || "");
      return { id, label, kind, from: before.get(id) || 0, to: after.get(id) || 0 };
    }).filter((c) => Math.abs(c.from - c.to) > 0.004);
  }, [initialLines, computed.rows, optionMap]);

  const changeSummary = useMemo(() => {
    if (!changes.length) return "";
    const reduced = changes.filter((c) => c.to < c.from);
    const increased = changes.filter((c) => c.to > c.from);
    const moved = r2(increased.reduce((s, c) => s + (c.to - c.from), 0));
    if (reduced.length && increased.length) {
      return `Moved ${money(moved)} from ${reduced.map((c) => c.label).join(", ")} to ${increased.map((c) => c.label).join(", ")}`;
    }
    if (increased.length) return `Applied ${money(moved)} to ${increased.map((c) => c.label).join(", ")}`;
    return `Released ${money(reduced.reduce((s, c) => s + (c.from - c.to), 0))} from ${reduced.map((c) => c.label).join(", ")}`;
  }, [changes]);

  // What saving does to the money held in advance: above 0 it is used on bills, below 0 it goes back
  const ledgerMove = Boolean(target?.isConfirmed) && String(target?.postingStatus || "").toLowerCase() === "posted" && !computed.isOverAllocated
    ? r2(changes.reduce((s, c) => s + c.to - c.from, 0))
    : 0;

  const addLine = useCallback(() => setLines((prev) => [...prev, { ...EMPTY_LINE }]), []);

  const removeLine = useCallback((index) => {
    setLines((prev) => {
      const option = optionMap.get(String(prev[index]?.invoiceId || ""));
      const lockedFloor = Math.max(0, Number(option?.currentAllocation || 0));
      if (isAppendOnly && lockedFloor > 0 && !adminOverride) {
        toast.error("Lines already applied on a confirmed receipt are locked. Use Admin override to remove them.");
        return prev;
      }
      const next = prev.filter((_, i) => i !== index);
      const reindex = (obj) => {
        const cleaned = {};
        next.forEach((_, i) => { const old = i >= index ? i + 1 : i; if (obj[old] !== undefined) cleaned[i] = obj[old]; });
        return cleaned;
      };
      setSearchTerms(reindex);
      setDropdownOpen(reindex);
      return next.length > 0 ? next : [{ ...EMPTY_LINE }];
    });
  }, [optionMap, isAppendOnly, adminOverride]);

  const updateLine = useCallback((index, key, value) => {
    setLines((prev) => prev.map((line, i) => {
      if (i !== index) return line;
      if (key === "invoiceId") {
        const currentOption = optionMap.get(String(line?.invoiceId || ""));
        if (isAppendOnly && Math.max(0, Number(currentOption?.currentAllocation || 0)) > 0 && !adminOverride) return line;
        const option = optionMap.get(String(value || ""));
        // fill no more than what is still unapplied on the receipt, counting every other line
        const otherAllocated = prev.reduce((s, l, j) => (j !== index && String(l?.invoiceId || "") && Number(l?.appliedAmount || 0) > 0 ? s + Number(l.appliedAmount) : s), 0);
        const otherAdded = isAppendOnly ? Math.max(0, otherAllocated - computed.lockedBaseTotal) : otherAllocated;
        const leftOnReceipt = Math.max(0, r2(computed.editableCap - otherAdded));
        const suggested = option
          ? Math.min(Number(option.currentAllocation || 0) || Number(option.maxAllocatable || 0) || 0, Number(option.maxAllocatable || 0) || 0, leftOnReceipt)
          : 0;
        return { ...line, invoiceId: String(value || ""), appliedAmount: option ? suggested : 0 };
      }
      const currentOption = optionMap.get(String(line?.invoiceId || ""));
      const lockedFloor = isAppendOnly ? Math.max(0, Number(currentOption?.currentAllocation || 0)) : 0;
      const cappedMax = currentOption ? Math.max(lockedFloor, Number(currentOption.maxAllocatable || 0)) : Infinity;
      const numeric = Math.min(cappedMax, Math.max(lockedFloor, Number(value || 0)));
      return { ...line, [key]: Number.isFinite(numeric) ? numeric : lockedFloor };
    }));
  }, [optionMap, isAppendOnly, adminOverride, computed.editableCap, computed.lockedBaseTotal]);

  const confirmReplace = useCallback(async () => {
    const meaningful = lines.some((l) => String(l?.invoiceId || "").trim() && Number(l?.appliedAmount || 0) > 0);
    if (!meaningful) return true;
    return confirm({
      title: "Replace the current lines?",
      message: "This replaces the allocation lines you've set up.",
      confirmText: "Replace",
      cancelText: "Cancel",
      isDangerous: true,
    });
  }, [lines, confirm]);

  const moveToPrepayment = useCallback(async () => {
    if (isAppendOnly) {
      toast.error("This confirmed receipt only lets you apply its remaining unapplied balance; its existing allocations stay locked.");
      return;
    }
    if (rules?.lockedUnappliedForConfirmed && Number(rules?.lockedAllocatedTotal || 0) > 0) {
      toast.error("This posted receipt can't move its locked amount into prepayment from here.");
      return;
    }
    if (!(await confirmReplace())) return;
    setLines([{ ...EMPTY_LINE }]);
    setReason((prev) => prev || "Moved receipt allocation to prepayment / unapplied balance.");
    toast.info("The receipt is staged as unapplied / prepayment. Save to confirm.");
  }, [rules, isAppendOnly, confirmReplace]);

  const autoAllocate = useCallback(async () => {
    if (!(await confirmReplace())) return;
    const ordered = [...options].sort((a, b) => {
      const aDue = a?.dueDate ? new Date(a.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
      const bDue = b?.dueDate ? new Date(b.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
      if (aDue !== bDue) return aDue - bDue;
      const aInv = a?.invoiceDate ? new Date(a.invoiceDate).getTime() : Number.MAX_SAFE_INTEGER;
      const bInv = b?.invoiceDate ? new Date(b.invoiceDate).getTime() : Number.MAX_SAFE_INTEGER;
      if (aInv !== bInv) return aInv - bInv;
      return String(a?.invoiceNumber || "").localeCompare(String(b?.invoiceNumber || ""));
    });

    if (isAppendOnly) {
      let remaining = Math.max(0, Number(rules?.currentUnapplied || 0));
      const next = new Map();
      ordered.forEach((o) => {
        const id = String(o?.invoiceId || "");
        const cur = Math.max(0, Number(o?.currentAllocation || 0));
        if (id && cur > 0) next.set(id, { invoiceId: id, appliedAmount: cur });
      });
      ordered.forEach((o) => {
        if (remaining <= 0) return;
        const id = String(o?.invoiceId || "");
        if (!id) return;
        const cur = Math.max(0, Number(o?.currentAllocation || 0));
        const extra = Math.min(Math.max(0, Number(o?.maxAllocatable || 0) - cur), remaining);
        if (extra <= 0) return;
        next.set(id, { invoiceId: id, appliedAmount: cur + extra });
        remaining -= extra;
      });
      const nextLines = ordered.map((o) => next.get(String(o?.invoiceId || ""))).filter((l) => l && Number(l.appliedAmount || 0) > 0);
      setLines(nextLines.length ? nextLines : [{ ...EMPTY_LINE }]);
      return;
    }

    let remaining = Math.max(0, Math.abs(Number(target?.amount || 0)));
    const nextLines = [];
    ordered.forEach((o) => {
      if (remaining <= 0) return;
      const applied = Math.min(Math.max(0, Number(o?.maxAllocatable || 0)), remaining);
      if (applied <= 0) return;
      nextLines.push({ invoiceId: String(o.invoiceId || ""), appliedAmount: applied });
      remaining -= applied;
    });
    setLines(nextLines.length ? nextLines : [{ ...EMPTY_LINE }]);
  }, [options, rules, target, isAppendOnly, confirmReplace]);

  const save = useCallback(async () => {
    if (!target?._id) return;
    if (computed.isOverAllocated) {
      toast.error(`Allocated amount is ${money(computed.remaining)} more than available. Reduce a line first.`);
      return;
    }
    const merged = new Map();
    lines.forEach((l) => {
      const id = String(l?.invoiceId || "").trim();
      const amount = Math.max(0, Number(l?.appliedAmount || 0));
      if (id && amount > 0) merged.set(id, Number(merged.get(id) || 0) + amount);
    });
    const payloadRows = [...merged.entries()].map(([invoiceId, appliedAmount]) => ({ invoiceId, appliedAmount }));
    if (payloadRows.length === 0 && Number(rules?.lockedAllocatedTotal || 0) > 0 && !adminOverride) {
      toast.error("Allocate the locked receipt amount before saving.");
      return;
    }
    const remaining = r2(Math.max(0, computed.editableCap - computed.totalAdded));
    const cleanedPrepay = prepayLines.filter((l) => l.billItemKey && Number(l.amount) > 0).map((l) => ({ billItemKey: l.billItemKey, label: l.label, amount: r2(l.amount) }));
    const prepayTotal = r2(cleanedPrepay.reduce((s, l) => s + l.amount, 0));
    if (remaining > 0.005 && cleanedPrepay.length > 0 && Math.abs(prepayTotal - remaining) > 0.01) {
      toast.error(`Prepayment labels add up to ${money(prepayTotal)} but ${money(remaining)} is left. Make them match.`);
      return;
    }
    setSaving(true);
    try {
      const updated = await updateReceiptAllocations(dispatch, target._id, {
        allocations: payloadRows,
        prepaymentLines: cleanedPrepay,
        // no note typed: record what changed, so the receipt's history explains itself
        reason: reason.trim() || changeSummary,
        ...(adminOverride ? { adminOverride: true } : {}),
      });
      toast.success(changeSummary ? `${changeSummary}.` : "Receipt allocation saved.");
      onSaved?.(updated);
      onClose?.();
    } catch (error) {
      toast.error(error?.response?.data?.message || "Couldn't save the allocation");
    } finally {
      setSaving(false);
    }
  }, [target, computed, lines, rules, adminOverride, prepayLines, reason, changeSummary, dispatch, onSaved, onClose]);

  if (!receipt?._id) return null;

  const statusChip = target?.isConfirmed
    ? { label: `Confirmed${target?.postingStatus ? ` · ${String(target.postingStatus).toLowerCase()}` : ""}`, cls: "border-emerald-200 bg-emerald-50 text-emerald-700" }
    : { label: "Pending confirmation", cls: "border-amber-200 bg-amber-50 text-amber-700" };
  const remainingCls = computed.isOverAllocated
    ? "border-red-200 bg-red-50 text-red-700"
    : computed.remaining > 0.009 ? "border-amber-200 bg-amber-50 text-amber-800" : "border-emerald-200 bg-emerald-50 text-emerald-700";
  const prepayTotal = prepayLines.reduce((s, l) => s + Number(l.amount || 0), 0);
  const thCls = "px-3 py-1.5 text-[10px] font-black uppercase tracking-widest";

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/45 p-4" role="dialog" aria-modal="true" aria-label="Allocate receipt">
      <div className="flex max-h-[92vh] w-full max-w-[1280px] flex-col overflow-hidden border border-slate-300 bg-white shadow-2xl">

        {/* ── Header: what this receipt is ── */}
        <div className="flex flex-shrink-0 items-center gap-3 border-b border-slate-200 px-4 py-2.5">
          <div className="min-w-0 flex-1">
            <h3 className="text-[14px] font-black text-slate-900">
              Allocate receipt {target?.receiptNumber || target?.referenceNumber || ""}
            </h3>
            <p className="truncate text-[11px] text-slate-500">
              {[tenantName, locationLabel, target?.paymentDate ? fmtDate(target.paymentDate) : "", String(target?.paymentMethod || "").replaceAll("_", " "), target?.referenceNumber ? `Ref ${target.referenceNumber}` : ""].filter(Boolean).join(" · ")}
            </p>
          </div>
          <span className={`shrink-0 border px-1.5 py-0.5 text-[10px] font-bold ${statusChip.cls}`}>{statusChip.label}</span>
          <button type="button" onClick={requestClose} aria-label="Close" className="flex h-7 w-7 shrink-0 items-center justify-center border border-slate-300 bg-white text-slate-600 hover:bg-slate-100">
            <FaTimes size={11} />
          </button>
        </div>

        {loading ? (
          <div className="flex min-h-[280px] items-center justify-center text-sm font-semibold text-slate-500">Loading allocation…</div>
        ) : (
          <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[minmax(0,1fr)_340px]">

            {/* ── Left: lines ── */}
            <div className="flex min-h-0 flex-col overflow-y-auto border-r border-slate-200">
              {/* toolbar: figures → actions */}
              <div className="flex flex-shrink-0 flex-nowrap items-center gap-1.5 overflow-x-auto overflow-y-hidden border-b border-slate-200 px-3 py-1.5">
                <Chip label="Receipt" value={money(computed.receiptAmount)} />
                <Chip label="Allocated" value={money(computed.totalAllocated)} />
                <Chip
                  label={isAppendOnly ? "Unapplied left" : "Left to allocate"}
                  value={computed.isOverAllocated ? `−${money(computed.remaining)}` : money(computed.remaining)}
                  cls={remainingCls}
                />
                {canReallocate && (
                  <div className="ml-auto flex shrink-0 items-center gap-1.5">
                    <button type="button" onClick={autoAllocate} className="inline-flex h-7 items-center gap-1.5 border border-slate-300 bg-white px-2.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50">
                      <FaMagic size={10} /> Auto allocate
                    </button>
                    {canMoveToPrepayment && (
                      <button type="button" onClick={moveToPrepayment} className="inline-flex h-7 items-center gap-1.5 border border-slate-300 bg-white px-2.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50">
                        Move to prepayment
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="space-y-2 p-3">
                {computed.isOverAllocated && (
                  <Notice tone="red">Over-allocated by <b>{money(computed.remaining)}</b>. Reduce a line before saving.</Notice>
                )}
                {isAppendOnly && (
                  <Notice
                    tone="blue"
                    action={canAdminOverride && !adminOverride && (
                      <button type="button" onClick={() => load(target, { override: true })} className="h-7 shrink-0 border border-red-300 bg-white px-2 text-[10px] font-bold text-red-700 hover:bg-red-50">Admin override</button>
                    )}
                  >
                    <b>{money(rules?.lockedAllocatedTotal || 0)}</b> already applied stays locked. You can apply the remaining <b>{money(rules?.currentUnapplied || 0)}</b> to open bills.
                  </Notice>
                )}
                {rules?.lockedUnappliedForConfirmed && !isAppendOnly && !adminOverride && (
                  <Notice
                    tone="amber"
                    action={canAdminOverride && (
                      <button type="button" onClick={() => load(target, { override: true })} className="h-7 shrink-0 border border-red-300 bg-white px-2 text-[10px] font-bold text-red-700 hover:bg-red-50">Admin override</button>
                    )}
                  >
                    <b>Posted receipt.</b> Its total of <b>{money(rules?.lockedAllocatedTotal || 0)}</b> can be moved between invoices as long as the total stays the same. Use Admin override only if the total itself must change.
                  </Notice>
                )}
                {adminOverride && (
                  <Notice tone="red"><b>Admin override is on.</b> Lock rules are bypassed; changes directly modify a confirmed receipt.</Notice>
                )}
                {!canReallocate && (
                  <p className="text-[11px] text-slate-500">You can view this allocation but don't have the right to change it.</p>
                )}

                {/* lines table */}
                <div className="border border-slate-200">
                  <table className="w-full border-collapse text-[11px]">
                    <colgroup>
                      <col />
                      <col style={{ width: 160 }} />
                      <col style={{ width: 120 }} />
                      <col style={{ width: 130 }} />
                      <col style={{ width: 40 }} />
                    </colgroup>
                    <thead className="sticky top-0 z-10 bg-[#0B3B2E] text-white">
                      <tr>
                        <th className={`${thCls} text-left`}>Invoice</th>
                        <th className={`${thCls} text-left`}>Due</th>
                        <th className={`${thCls} text-right`}>Available</th>
                        <th className={`${thCls} text-right`}>Amount</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map((line, index) => {
                        const lineId = String(line?.invoiceId || "");
                        const option = optionMap.get(lineId);
                        const maxForLine = Number(option?.maxAllocatable || 0);
                        const lockedFloor = Math.max(0, Number(option?.currentAllocation || 0));
                        const isLockedBase = isAppendOnly && lockedFloor > 0;
                        const isOrphan = !!lineId && !option;
                        const isAnyLocked = isLockedBase || isOrphan;
                        const canEdit = !isAnyLocked && canReallocate;
                        const ref = line?.invoiceNumber || (lineId ? `#${lineId.slice(-6)}` : "");
                        const unitLabel = unitLabelOf(option?.unit);
                        const kind = groupLabel(option?.priorityGroup || line?.priorityGroup || (option ? getInvoiceChargeType(option) : ""));
                        const narration = option ? buildInvoiceNarration(option) : line?.description || "";
                        const isOverdue = Boolean(option?.dueDate && String(option?.status || "").toLowerCase() !== "paid" && new Date(option.dueDate).getTime() < Date.now());
                        const isOpen = dropdownOpen[index] === true;
                        const term = searchTerms[index];
                        const opts = isOpen ? filteredOptions(term || "", lineId) : [];

                        const openPicker = (el) => {
                          if (!canEdit) return;
                          const rect = el.getBoundingClientRect();
                          setDropdownPos((p) => ({ ...p, [index]: { top: rect.bottom + 2, left: rect.left, width: rect.width } }));
                          setSearchTerms((p) => ({ ...p, [index]: p[index] !== undefined ? p[index] : "" }));
                          setDropdownOpen((p) => ({ ...p, [index]: true }));
                        };

                        return (
                          <tr key={`${lineId || "line"}-${index}`} className={`border-b border-slate-100 ${isOrphan ? "bg-red-50/40" : isLockedBase ? "bg-slate-50" : "bg-white"}`}>
                            <td className="px-3 py-1.5 align-middle">
                              {option && !isOpen ? (
                                <button
                                  type="button"
                                  disabled={!canEdit}
                                  onClick={(e) => openPicker(e.currentTarget)}
                                  title={canEdit ? "Change invoice" : undefined}
                                  className={`flex h-7 w-full items-center gap-1.5 truncate border px-2 text-left ${canEdit ? "border-slate-300 bg-white hover:border-slate-400" : "border-slate-200 bg-slate-50"}`}
                                >
                                  {isLockedBase && <FaLock size={9} className="shrink-0 text-slate-400" />}
                                  <span className="shrink-0 font-bold text-slate-900">{option.invoiceNumber || ref}</span>
                                  <span className="truncate text-slate-500">· {kind}{option.utilityType ? ` (${option.utilityType})` : ""}{narration ? ` · ${narration}` : ""}{unitLabel ? ` · ${unitLabel}` : ""}</span>
                                </button>
                              ) : (
                                <input
                                  type="text"
                                  autoFocus={isOpen && Boolean(option)}
                                  value={isOrphan ? ref : (isOpen ? term ?? "" : "")}
                                  disabled={!canEdit}
                                  onFocus={(e) => openPicker(e.target)}
                                  onChange={(e) => {
                                    const value = e.target.value;
                                    setSearchTerms((p) => ({ ...p, [index]: value }));
                                    setDropdownOpen((p) => ({ ...p, [index]: true }));
                                  }}
                                  onBlur={() => window.setTimeout(() => {
                                    setDropdownOpen((p) => ({ ...p, [index]: false }));
                                    setSearchTerms((p) => { const n = { ...p }; delete n[index]; return n; });
                                  }, 140)}
                                  placeholder="Search invoice no., rent, water, deposit…"
                                  className="h-7 w-full border border-slate-300 bg-white px-2 text-[11px] font-semibold text-slate-800 placeholder:font-normal placeholder:text-slate-400 focus:border-[#0B3B2E] focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500"
                                />
                              )}
                              {isOrphan && <p className="mt-0.5 text-[10px] font-semibold text-red-600">This invoice can no longer take this receipt. Remove the line.</p>}

                              {isOpen && canEdit && dropdownPos[index] && (
                                <div
                                  style={{ position: "fixed", top: dropdownPos[index].top, left: dropdownPos[index].left, minWidth: Math.max(dropdownPos[index].width, 460) }}
                                  className="z-[1100] max-h-[320px] max-w-[90vw] overflow-auto border border-slate-200 bg-white shadow-xl"
                                  onMouseDown={(e) => e.preventDefault()}
                                >
                                  {opts.length > 0 ? opts.map((invoice) => {
                                    const id = String(invoice?.invoiceId || "");
                                    const open = Number(invoice?.maxAllocatable || 0) > 0;
                                    return (
                                      <button
                                        key={id}
                                        type="button"
                                        onClick={() => {
                                          updateLine(index, "invoiceId", id);
                                          setSearchTerms((p) => { const n = { ...p }; delete n[index]; return n; });
                                          setDropdownOpen((p) => ({ ...p, [index]: false }));
                                        }}
                                        className="flex w-full items-center gap-3 border-b border-slate-100 px-3 py-1.5 text-left last:border-0 hover:bg-[#EBF5EF]"
                                      >
                                        <span className="min-w-0 flex-1 truncate">
                                          <span className="font-bold text-slate-900">{invoice?.invoiceNumber || "Invoice"}</span>
                                          <span className="text-slate-500"> · {groupLabel(invoice?.priorityGroup || invoice?.chargeType || getInvoiceChargeType(invoice))}{invoice?.utilityType ? ` (${invoice.utilityType})` : ""} · {buildInvoiceNarration(invoice)}{invoice?.dueDate ? ` · due ${fmtDate(invoice.dueDate)}` : ""}</span>
                                        </span>
                                        <span className={`shrink-0 text-[10px] font-bold ${open ? "text-slate-500" : "text-slate-400"}`}>{open ? "Unpaid" : "Paid"}</span>
                                        <span className="w-28 shrink-0 text-right font-black tabular-nums text-slate-900">{money(optionAmount(invoice))}</span>
                                      </button>
                                    );
                                  }) : (
                                    <p className="px-3 py-2.5 text-[11px] text-slate-500">No invoice matches. Try the invoice number or the charge type.</p>
                                  )}
                                </div>
                              )}
                            </td>
                            <td className="whitespace-nowrap px-3 py-1.5 align-middle">
                              {option?.dueDate ? (
                                <span className={isOverdue ? "font-bold text-red-700" : "text-slate-600"}>{isOverdue ? "Overdue · " : ""}{fmtDate(option.dueDate)}</span>
                              ) : <span className="text-slate-300">—</span>}
                            </td>
                            <td className="whitespace-nowrap px-3 py-1.5 text-right align-middle tabular-nums text-slate-700">
                              {option ? money(maxForLine) : <span className="text-slate-300">—</span>}
                            </td>
                            <td className="px-3 py-1.5 align-middle">
                              <input
                                type="number"
                                min={isLockedBase ? lockedFloor : 0}
                                max={option ? maxForLine : undefined}
                                step="0.01"
                                value={line?.appliedAmount || ""}
                                onChange={(e) => updateLine(index, "appliedAmount", e.target.value)}
                                disabled={isAnyLocked || !canReallocate}
                                aria-label={`Amount for ${option?.invoiceNumber || "line " + (index + 1)}`}
                                placeholder="0.00"
                                className="h-7 w-full border border-slate-300 bg-white px-2 text-right text-[11px] font-semibold tabular-nums text-slate-900 focus:border-[#0B3B2E] focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500"
                              />
                            </td>
                            <td className="px-1 py-1.5 text-center align-middle">
                              {canReallocate && (
                                <button
                                  type="button"
                                  onClick={() => removeLine(index)}
                                  disabled={isLockedBase}
                                  title={isLockedBase ? "Locked" : "Remove line"}
                                  aria-label="Remove line"
                                  className="p-1 text-red-600 hover:bg-red-50 hover:text-red-800 disabled:cursor-not-allowed disabled:opacity-30"
                                >
                                  <FaTrash size={11} />
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {canReallocate && (
                    <button type="button" onClick={addLine} className="flex w-full items-center gap-1.5 border-t border-slate-200 px-3 py-1.5 text-[11px] font-bold text-[#0B3B2E] hover:bg-slate-50">
                      <FaPlus size={9} /> Add line
                    </button>
                  )}
                </div>

                {/* label the unallocated balance */}
                {computed.remaining > 0.005 && (
                  <div className="border border-slate-200">
                    <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-1.5">
                      <h4 className="text-[11px] font-black uppercase tracking-wide text-slate-800">
                        Unallocated balance <span className="ml-1 normal-case tracking-normal text-slate-500">· {money(computed.remaining)} left</span>
                      </h4>
                    </div>
                    <div className="space-y-2 p-3">
                      <p className="text-[11px] text-slate-500">Label what this money is for, so it applies itself to the right future invoice. Unlabelled money is kept as rent prepayment.</p>
                      {prepayLines.map((line, idx) => (
                        <div key={idx} className="flex items-center gap-2">
                          <div className="w-56">
                            <AppSelect
                              value={line.billItemKey}
                              onChange={(v) => {
                                const opt = prepayTypes.find((o) => o.billItemKey === (v ?? ""));
                                setPrepayLines((prev) => prev.map((l, i) => (i !== idx ? l : { ...l, billItemKey: v ?? "", label: opt?.label || v || "" })));
                              }}
                              options={prepayTypes.map((o) => ({ value: o.billItemKey, label: o.label }))}
                              size="sm"
                              disabled={!(canReallocate && canMoveToPrepayment)}
                            />
                          </div>
                          <input
                            type="number" min={0} step="0.01" value={line.amount || ""}
                            onChange={(e) => setPrepayLines((prev) => prev.map((l, i) => (i !== idx ? l : { ...l, amount: e.target.value })))}
                            disabled={!(canReallocate && canMoveToPrepayment)}
                            placeholder="0.00"
                            aria-label="Prepayment amount"
                            className="h-7 w-32 border border-slate-300 bg-white px-2 text-right text-xs tabular-nums text-slate-800 focus:border-[#0B3B2E] focus:outline-none disabled:bg-slate-50"
                          />
                          {canReallocate && canMoveToPrepayment && (
                            <button type="button" onClick={() => setPrepayLines((prev) => prev.filter((_, i) => i !== idx))} aria-label="Remove label" className="p-1 text-red-600 hover:bg-red-50">
                              <FaTrash size={11} />
                            </button>
                          )}
                        </div>
                      ))}
                      {prepayLines.length > 0 && (
                        <p className={`text-[11px] font-bold ${Math.abs(prepayTotal - computed.remaining) > 0.01 ? "text-red-700" : "text-emerald-700"}`}>
                          Labels {money(prepayTotal)} of {money(computed.remaining)}
                        </p>
                      )}
                      {canReallocate && canMoveToPrepayment && (
                        <button
                          type="button"
                          onClick={() => setPrepayLines((prev) => [...prev, { billItemKey: "rent", label: "Rent Prepayment", amount: prev.length === 0 ? computed.remaining : 0 }])}
                          className="inline-flex h-7 items-center gap-1.5 border border-slate-300 bg-white px-2.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
                        >
                          <FaPlus size={9} /> Add label
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* ── Right: what changes, note, history ── */}
            <div className="min-h-0 space-y-3 overflow-y-auto bg-slate-50 p-3">
              <div className="border border-slate-200 bg-white">
                <div className="border-b border-slate-200 bg-slate-50 px-3 py-1.5">
                  <h4 className="text-[11px] font-black uppercase tracking-wide text-slate-800">What changes</h4>
                </div>
                {changes.length === 0 ? (
                  <p className="px-3 py-3 text-[11px] text-slate-500">No changes yet.</p>
                ) : (
                  <table className="w-full text-[11px]">
                    <tbody>
                      {changes.map((c) => (
                        <tr key={c.id} className="border-b border-slate-100 last:border-0">
                          <td className="px-3 py-1.5">
                            <span className="font-semibold text-slate-900">{c.label}</span>
                            {c.kind && c.kind !== "Other" ? <span className="text-slate-500"> · {c.kind}</span> : null}
                          </td>
                          <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">
                            <span className="text-slate-500">{c.from ? c.from.toLocaleString("en-KE", { minimumFractionDigits: 2 }) : "0"}</span>
                            <span className="mx-1 text-slate-400">→</span>
                            <span className={`font-bold ${c.to > c.from ? "text-emerald-700" : "text-slate-900"}`}>{c.to ? c.to.toLocaleString("en-KE", { minimumFractionDigits: 2 }) : "0"}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {changeSummary && <p className="border-t border-slate-100 px-3 py-1.5 text-[11px] font-semibold text-slate-700">{changeSummary}</p>}
              </div>

              {Math.abs(ledgerMove) > 0.009 && (
                <Notice tone="blue">Saving posts a journal entry moving <b>{money(ledgerMove)}</b> {ledgerMove > 0 ? "from Unallocated Receipts to these bills" : "off these bills and back to Unallocated Receipts"}.</Notice>
              )}

              <div className="border border-slate-200 bg-white p-3">
                <label htmlFor="allocation-reason" className="mb-1 block text-xs font-bold text-slate-900">Reason <span className="font-normal text-slate-500">(optional)</span></label>
                <textarea
                  id="allocation-reason"
                  rows={3}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="w-full border border-slate-300 bg-white px-2.5 py-2 text-[11px] text-slate-800 outline-none focus:border-[#0B3B2E]"
                  placeholder={changeSummary || "Why is this allocation changing?"}
                />
                <p className="mt-1 text-[10px] text-slate-500">Left empty, the change summary is saved to the receipt's history.</p>
              </div>

              {lastChange && (
                <div className="border border-slate-200 bg-white p-3 text-[11px] text-slate-600">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Last change</p>
                  <p className="mt-1">{fmtDate(lastChange.at)}{lastChange.by ? ` · ${lastChange.by}` : ""}</p>
                  {lastChange.reason && <p className="mt-0.5 text-slate-500">"{lastChange.reason}"</p>}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── Footer ── */}
        <div className="flex flex-shrink-0 items-center justify-end gap-2 border-t border-slate-200 bg-white px-4 py-2">
          {saveBlockReason && <span className="mr-auto text-[11px] font-semibold text-red-700">{saveBlockReason}</span>}
          <button type="button" onClick={requestClose} className="h-8 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
          {canReallocate && (
            <button
              type="button"
              onClick={save}
              disabled={loading || saving || Boolean(saveBlockReason) || (changes.length === 0 && prepayKey(prepayLines) === initialPrepayKey)}
              title={saveBlockReason || undefined}
              className="inline-flex h-8 items-center gap-1.5 bg-[#0B3B2E] px-4 text-xs font-black text-white hover:bg-[#0A3127] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {saving ? "Saving…" : "Save allocation"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
