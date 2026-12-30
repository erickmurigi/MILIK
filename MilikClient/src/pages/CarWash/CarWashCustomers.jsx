import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSelector } from "react-redux";
import {
  FaCar, FaCarSide, FaClock, FaCommentDots, FaEdit,
  FaExclamationTriangle, FaIdCard, FaMobileAlt, FaMoneyBillWave,
  FaPhone, FaPrint, FaRedoAlt, FaTimes, FaUser, FaPiggyBank,
  FaDownload, FaFilter, FaCheckSquare, FaSquare, FaCodeBranch,
  FaSortUp, FaSortDown, FaSort, FaChevronDown, FaChevronUp, FaTv,
} from "react-icons/fa";
import { toast } from "react-toastify";
import { useNavigate } from "react-router-dom";
import { FaBalanceScale } from "react-icons/fa";
import { carWashApi, formatMoney, normalizeListPayload, todayISO } from "../../services/carWashApi";
import CarWashShell from "./CarWashShell";
import ListToolbar from "../../components/common/ListToolbar";
import { fmtDate } from "../../utils/dates";
import { printDocument } from "../../utils/printKit";
import { printJobReceipt } from "./carWashPrintReceipt";
import { selectCurrentCompany } from "../../redux/selectors";
import { inputClass, labelClass } from "../../utils/formStyles";
import Modal from "../../components/common/Modal";
import CwSmsModal from "./CwSmsModal";
import useCarWashPermission from "../../hooks/useCarWashPermission";
import { useTabState } from "../../hooks/useTabState";
import { useStaleRows, STALE_BODY_CLASS } from "../../hooks/useStaleRows";
import TableProgressBar from "../../components/common/TableProgressBar";
import AppSelect from "../../components/common/AppSelect";
import PaginationBar from "../../components/PaginationBar";
import MilikTable from "../../components/common/MilikTable";
import MilikLoader from "../../components/common/MilikLoader";
import TextArea from "../../components/common/TextArea";
import useFormModal from "../../hooks/useFormModal";
import DraftNotice from "../../components/common/DraftNotice";

const GRN = "#0B3B2E";
const fmt = formatMoney;

const EMPTY_CUSTOMER_EDIT = { name: "", phone: "" };

const CUSTOMER_COLUMNS = [
  { label: "Customer", sortKey: "name" },
  { label: "Plates", className: "hidden md:table-cell" },
  { label: "Visits", sortKey: "visits", className: "hidden md:table-cell" },
  { label: "Last Visit", sortKey: "lastVisit", className: "hidden lg:table-cell" },
  { label: "Lifetime Spend", sortKey: "spend", className: "hidden xl:table-cell" },
  { label: "Outstanding", sortKey: "outstanding" },
  { label: "Loyalty", className: "hidden xl:table-cell" },
  { label: "Account", className: "hidden xl:table-cell" },
];

const acctTypePill = {
  credit:  "bg-teal-100 text-teal-700 border-teal-200",
  monthly: "bg-blue-100 text-blue-700 border-blue-200",
};

const creditStatusPill = {
  active:      "bg-emerald-100 text-emerald-700 border-emerald-200",
  applied:     "bg-slate-100 text-slate-600 border-slate-200",
  written_off: "bg-red-100 text-red-700 border-red-200",
  refunded:    "bg-blue-100 text-blue-700 border-blue-200",
};
const creditStatusLabel = {
  active: "Available", applied: "Applied", written_off: "Written off", refunded: "Refunded",
};

// ── Last visit recency colour ──────────────────────────────────────────────────
const lastVisitClass = (lastVisit) => {
  if (!lastVisit) return "text-slate-300";
  const days = (Date.now() - new Date(lastVisit).getTime()) / 86_400_000;
  if (days < 14)  return "text-emerald-600 font-semibold";
  if (days < 60)  return "text-amber-600";
  return "text-red-500";
};
const lastVisitDot = (lastVisit) => {
  if (!lastVisit) return "bg-slate-200";
  const days = (Date.now() - new Date(lastVisit).getTime()) / 86_400_000;
  if (days < 14)  return "bg-emerald-400";
  if (days < 60)  return "bg-amber-400";
  return "bg-red-400";
};

// ─── Compact stamp dots ────────────────────────────────────────────────────────
const StampBar = React.memo(({ card, program }) => {
  if (!card) return <span className="text-slate-300 text-[10px]">—</span>;
  const required = program?.stampsRequired || card?.program?.stampsRequired || 10;
  const current = card.currentStamps || 0;
  const pending = card.pendingRewards || 0;
  if (required > 12) {
    const pct = Math.min(100, Math.round((current / required) * 100));
    return (
      <div className="flex items-center gap-1.5">
        <div className="relative h-1.5 w-14 flex-shrink-0 overflow-hidden rounded-full bg-slate-200">
          <div className="h-full rounded-full bg-amber-400 transition-all" style={{ width: `${pct}%` }} />
        </div>
        <span className="text-[9px] font-bold tabular-nums text-slate-500">{current}/{required}</span>
        {pending > 0 && <span className="rounded-full bg-amber-100 px-1 py-0.5 text-[8px] font-bold text-amber-700 border border-amber-200">{pending}×</span>}
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-0.5">
      {Array.from({ length: required }, (_, i) => (
        <div key={i} className={`flex h-3 w-3 items-center justify-center rounded-full border-[1.5px] transition-all ${i < current ? "border-amber-500 bg-amber-500" : "border-slate-200 bg-white"}`}>
          {i < current && <div className="h-1 w-1 rounded-full bg-white" />}
        </div>
      ))}
      <span className="ml-0.5 text-[9px] font-bold tabular-nums text-slate-500">{current}/{required}</span>
      {pending > 0 && <span className="ml-0.5 rounded-full bg-amber-100 px-1 py-0.5 text-[8px] font-bold text-amber-700 border border-amber-200">{pending}×</span>}
    </div>
  );
});

// ─── Print statement ───────────────────────────────────────────────────────────
const printStatement = (company, customer, jobs, totals) => {
  const fa = (v) => `KES ${fmt(v)}`;
  const printed = printDocument({
    company,
    docType: "Customer Statement",
    docNumber: "",
    meta: [["Generated", fmtDate(new Date())]],
    parties: [{ heading: "Customer", name: customer.name, lines: [customer.phone || "", (customer.plates || []).length ? `Plates: ${customer.plates.join(", ")}` : ""] }],
    table: {
      columns: [
        { label: "Date", value: (j) => fmtDate(j.date) },
        { label: "Job #", value: (j) => j.jobNumber },
        { label: "Plate", value: (j) => j.plateNumber },
        { label: "Service", value: (j) => j.serviceName },
        { label: "Charge", align: "right", value: (j) => fmt(j.charge) },
        { label: "Paid", align: "right", value: (j) => fmt(j.paid) },
        { label: "Balance", align: "right", value: (j) => fmt(j.balance) },
      ],
      rows: jobs,
      empty: "No jobs on record",
    },
    totals: [
      { label: "Total invoiced", value: fa(totals.invoiced) },
      { label: "Total paid", value: fa(totals.paid), tone: "pos" },
      { label: "Outstanding", value: fa(totals.outstanding), hero: true },
    ],
  });
  if (!printed) toast.error("Pop-up blocked — allow pop-ups for this site to print");
};

const STMT_TH = "px-3 py-1.5 text-left text-[9px] font-bold uppercase tracking-widest text-white/80";
const STMT_TD = "px-3 py-1.5 text-[11px] text-slate-700";
const FMT_DATE_OPTS = { day: "2-digit", month: "short", year: "numeric" };

// ─── Expanded detail row ───────────────────────────────────────────────────────
const CustomerDetail = React.memo(({ customer, program }) => {
  const currentCompany = useSelector(selectCurrentCompany);
  const { data: stmtData, isLoading: loading, isError } = useQuery({
    queryKey: ["cw-customer-stmt", String(customer._id)],
    queryFn: () => carWashApi.getCustomerStatement(customer._id),
    staleTime: 60_000,
  });
  const card   = customer.loyaltyCard;
  const acc    = customer.creditAccount;
  const totals = stmtData?.totals || { invoiced: 0, paid: 0, outstanding: 0 };
  const jobs = useMemo(() =>
    (stmtData?.jobs || []).map((j) => ({ ...j, dateFmt: j.date ? new Date(j.date).toLocaleDateString("en-KE", FMT_DATE_OPTS) : "—" })),
  [stmtData]);
  const credits = useMemo(() =>
    (stmtData?.credits || []).map((c) => ({ ...c, dateFmt: c.date ? new Date(c.date).toLocaleDateString("en-KE", FMT_DATE_OPTS) : "—" })),
  [stmtData]);
  return (
    <>
      <div className="mb-3 flex items-center justify-between">
          <div className="flex flex-wrap items-center gap-3 text-[11px]">
            <span className="flex items-center gap-1 text-slate-500"><FaPhone size={9} className="text-slate-300" />{customer.phone || "No phone"}</span>
            <span className="flex flex-wrap gap-1">
              {(customer.plates || []).map((p) => (
                <span key={p} className="border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-mono font-bold text-slate-700">{p}</span>
              ))}
            </span>
            {card && <StampBar card={card} program={program} />}
            {acc && (
              <span className={`inline-flex items-center gap-1 border px-1.5 py-0.5 text-[9px] font-semibold ${acctTypePill[acc.accountType] || "bg-slate-100 text-slate-600 border-slate-200"}`}>
                <FaIdCard size={8} />{acc.accountNumber} · {acc.accountType}
              </span>
            )}
          </div>
          <button onClick={() => printStatement(currentCompany, customer, jobs, totals)} disabled={loading || !jobs.length}
            className="flex items-center gap-1.5 border border-slate-300 bg-white px-2.5 py-1 text-[10px] font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-40">
            <FaPrint size={9} /> Print
          </button>
        </div>
        {loading ? (
          <div className="py-4 text-center text-[11px] text-slate-400">Loading statement…</div>
        ) : isError ? (
          <div className="py-4 text-center text-[11px] text-red-400">Failed to load statement</div>
        ) : !jobs.length ? (
          <div className="py-4 text-center text-[11px] text-slate-400">No job history on record</div>
        ) : (
          <div className="overflow-x-auto border border-slate-200">
            <table className="w-full min-w-[520px] border-collapse text-xs">
              <thead>
                <tr className="bg-[#0B3B2E]">
                  <th className={STMT_TH}>Date</th><th className={STMT_TH}>Job #</th><th className={STMT_TH}>Plate</th>
                  <th className={STMT_TH}>Service</th><th className={`${STMT_TH} text-right`}>Charge</th>
                  <th className={`${STMT_TH} text-right`}>Paid</th><th className={`${STMT_TH} text-right`}>Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {jobs.map((j, i) => (
                  <tr key={String(j._id)} className={i % 2 === 0 ? "bg-white" : "bg-slate-50/60"}>
                    <td className={STMT_TD}>{j.dateFmt}</td>
                    <td className={`${STMT_TD} font-mono text-[10px] text-slate-500`}>{j.jobNumber}</td>
                    <td className={STMT_TD}><span className="border border-slate-200 bg-white px-1.5 py-0.5 font-mono font-bold text-slate-700 text-[10px]">{j.plateNumber}</span></td>
                    <td className={`${STMT_TD} max-w-[160px] truncate`}>{j.serviceName}</td>
                    <td className={`${STMT_TD} text-right tabular-nums`}>{fmt(j.charge)}</td>
                    <td className={`${STMT_TD} text-right tabular-nums text-emerald-700`}>{j.paid > 0 ? fmt(j.paid) : <span className="text-slate-300">—</span>}</td>
                    <td className={`${STMT_TD} text-right tabular-nums font-bold ${j.balance > 0.005 ? "text-red-600" : "text-slate-400"}`}>{fmt(j.balance)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-100 border-t-2 border-slate-300">
                  <td colSpan={4} className="px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-widest text-slate-500">Totals</td>
                  <td className="px-3 py-1.5 text-right text-[11px] font-bold tabular-nums text-slate-700">{fmt(totals.invoiced)}</td>
                  <td className="px-3 py-1.5 text-right text-[11px] font-bold tabular-nums text-emerald-700">{fmt(totals.paid)}</td>
                  <td className={`px-3 py-1.5 text-right text-[11px] font-extrabold tabular-nums ${totals.outstanding > 0.005 ? "text-red-600" : "text-slate-400"}`}>{fmt(totals.outstanding)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        {credits.length > 0 && (
          <div className="mt-3">
            <div className="mb-1.5 text-[10px] font-extrabold uppercase tracking-widest text-slate-500">Credit History</div>
            <div className="divide-y divide-slate-100 border border-slate-200">
              {credits.map((c) => (
                <div key={String(c._id)} className="flex flex-wrap items-center justify-between gap-2 bg-white px-3 py-1.5 text-[11px]">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold text-slate-700">{c.dateFmt}</span>
                      <span className={`inline-flex border px-1.5 py-0.5 text-[9px] font-bold uppercase ${creditStatusPill[c.status] || creditStatusPill.applied}`}>
                        {creditStatusLabel[c.status] || c.status}
                      </span>
                      {c.sourceJobNumber && <span className="text-slate-400">from {c.sourceJobNumber}</span>}
                      {c.appliedToJobNumber && <span className="text-slate-400">→ applied to {c.appliedToJobNumber}</span>}
                    </div>
                    {c.notes && <div className="mt-0.5 text-[10px] text-slate-400">{c.notes}</div>}
                  </div>
                  <span className="font-bold tabular-nums text-slate-700">{fmt(c.amount)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
    </>
  );
});

// ─── Row action icon button — plain icon-only convention, red reserved for destructive ──
const ACTN_COLORS = {
  slate: "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
  red:   "text-red-600 hover:bg-red-50 hover:text-red-800",
};
const ActionBtn = React.memo(({ icon: Icon, title, onClick, color = "slate", disabled = false }) => (
  <button type="button" title={title} onClick={onClick} disabled={disabled}
    className={`p-1 flex-shrink-0 transition-colors ${disabled ? "text-slate-300 cursor-not-allowed" : ACTN_COLORS[color] || ACTN_COLORS.slate}`}>
    <Icon size={12} />
  </button>
));

// ─── Sort header button ────────────────────────────────────────────────────────
const SortTh = React.memo(({ label, field, sortBy, sortDir, onSort, className = "" }) => {
  const active = sortBy === field;
  return (
    <th className={`px-4 py-1.5 text-left font-bold uppercase tracking-wide cursor-pointer select-none group whitespace-nowrap ${className}`}
      onClick={() => onSort(field)}>
      <div className="flex items-center gap-1">
        {label}
        <span className={`transition-opacity ${active ? "opacity-100" : "opacity-0 group-hover:opacity-50"}`}>
          {active ? (sortDir === "asc" ? <FaSortUp size={9} /> : <FaSortDown size={9} />) : <FaSort size={9} />}
        </span>
      </div>
    </th>
  );
});

// ─── Merge duplicates modal ────────────────────────────────────────────────────
const MergeDuplicatesModal = ({ onClose, onDone }) => {
  const [groups, setGroups]     = useState([]);
  const [loading, setLoading]   = useState(true);
  const [merging, setMerging]   = useState(false);
  const [keepIds, setKeepIds]   = useState({});   // plate → keepId

  useEffect(() => {
    carWashApi.findDuplicateCustomers()
      .then((r) => {
        setGroups(r?.data || []);
        const defaults = {};
        for (const g of (r?.data || [])) {
          if (g.customers?.[0]) defaults[g.plate] = String(g.customers[0]._id);
        }
        setKeepIds(defaults);
      })
      .catch((e) => toast.error(e?.message || "Failed to load duplicates"))
      .finally(() => setLoading(false));
  }, []);

  const handleMerge = async (group) => {
    const keepId = keepIds[group.plate];
    if (!keepId) return;
    const mergeIds = group.customers.map((c) => String(c._id)).filter((id) => id !== keepId);
    if (!mergeIds.length) return;
    setMerging(true);
    try {
      const r = await carWashApi.mergeCustomers({ keepId, mergeIds });
      toast.success(r?.message || "Merged");
      setGroups((prev) => prev.filter((g) => g.plate !== group.plate));
      onDone?.();
    } catch (e) {
      toast.error(e?.message || "Merge failed");
    } finally {
      setMerging(false);
    }
  };

  return (
    <Modal title="Merge Duplicate Customers" onClose={onClose} wide>
      {loading ? (
        <p className="py-8 text-center text-sm text-slate-400">Scanning for duplicates…</p>
      ) : !groups.length ? (
        <div className="py-8 text-center">
          <FaCodeBranch className="mx-auto mb-2 text-emerald-400" size={28} />
          <p className="text-sm font-semibold text-slate-600">No duplicates found</p>
          <p className="text-xs text-slate-400 mt-1">All plates are linked to a unique customer</p>
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-xs text-slate-500">{groups.length} plate{groups.length !== 1 ? "s" : ""} appear in more than one customer record. Select which record to keep — the other(s) will be merged into it.</p>
          {groups.map((group) => (
            <div key={group.plate} className="border border-amber-200 bg-amber-50 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="border border-slate-200 bg-white px-2 py-0.5 font-mono text-xs font-bold text-slate-700">{group.plate}</span>
                <button
                  type="button"
                  onClick={() => handleMerge(group)}
                  disabled={merging}
                  className="border border-[#0B3B2E] bg-[#0B3B2E] px-3 py-1 text-[10px] font-bold text-white hover:bg-[#0A3127] disabled:opacity-50"
                >
                  {merging ? "Merging…" : "Merge"}
                </button>
              </div>
              <div className="space-y-1">
                {group.customers.map((c) => (
                  <label key={String(c._id)} className={`flex items-center gap-2 border p-2 cursor-pointer text-xs transition-colors ${keepIds[group.plate] === String(c._id) ? "border-[#0B3B2E] bg-white" : "border-slate-200 bg-white hover:border-slate-300"}`}>
                    <input type="radio" name={`keep-${group.plate}`} value={String(c._id)}
                      checked={keepIds[group.plate] === String(c._id)}
                      onChange={() => setKeepIds((prev) => ({ ...prev, [group.plate]: String(c._id) }))}
                      className="accent-[#0B3B2E]"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-slate-800 truncate">{c.name || <span className="italic text-slate-400">Unnamed</span>}</p>
                      <p className="text-[10px] text-slate-400">{c.phone || "No phone"} · Plates: {(c.plates || []).join(", ")}</p>
                    </div>
                    {keepIds[group.plate] === String(c._id) && (
                      <span className="bg-[#0B3B2E] px-1.5 py-0.5 text-[9px] font-bold text-white">KEEP</span>
                    )}
                  </label>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
};

// ─── Main component ────────────────────────────────────────────────────────────
export default function CarWashCustomers() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const canManage = useCarWashPermission("carwash-loyalty", "manage");
  const currentCompany = useSelector(selectCurrentCompany);

  // ── Pagination / search ──
  const [page, setPage]           = useTabState("/carwash/customers:page", 1);
  const [limit, setLimit]         = useTabState("/carwash/customers:limit", 50);
  const [search, setSearch]       = useTabState("/carwash/customers:search", "");
  const [debouncedSearch, setDebouncedSearch] = useState(search) // starts at the remembered search: a pending debounce dies with the page, so a revisit must not query a stale term;
  const searchRef  = useRef(null);
  const debounceRef = useRef(null);

  // ── Basic filters ──
  const [filterOutstanding, setFilterOutstanding] = useTabState("/carwash/customers:filterOutstanding", false);
  const [filterCredit, setFilterCredit]           = useTabState("/carwash/customers:filterCredit", false);

  // ── Advanced filters ──
  const [filtersOpen, setFiltersOpen]   = useState(false);
  const [dormantDays, setDormantDays]   = useTabState("/carwash/customers:dormantDays", 0);
  const [loyaltyFilter, setLoyaltyFilter] = useTabState("/carwash/customers:loyaltyFilter", "");
  const [minSpend, setMinSpend]         = useTabState("/carwash/customers:minSpend", "");
  const [maxSpend, setMaxSpend]         = useTabState("/carwash/customers:maxSpend", "");

  // ── Sort ──
  const [sortBy, setSortBy]   = useTabState("/carwash/customers:sortBy", "name");
  const [sortDir, setSortDir] = useTabState("/carwash/customers:sortDir", "asc");

  const handleSort = useCallback((field) => {
    setSortBy((prev) => {
      if (prev === field) {
        setSortDir((d) => d === "asc" ? "desc" : "asc");
        return field;
      }
      setSortDir(field === "name" ? "asc" : "desc");
      return field;
    });
    setPage(1);
  }, []);

  // ── Bulk selection ──
  // kept with the tab so the bulk SMS form, if open, still knows who it is for
  const [selectedIds, setSelectedIds] = useTabState("/carwash/customers:selectedIds", () => new Set());
  const toggleSelect = useCallback((id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }, []);
  const toggleSelectAll = useCallback((ids) => {
    setSelectedIds((prev) => {
      const allSelected = ids.every((id) => prev.has(id));
      if (allSelected) return new Set();
      return new Set(ids);
    });
  }, []);
  const clearSelection = useCallback(() => setSelectedIds(new Set()), []);

  // ── Misc UI state ──
  const [syncing, setSyncing]       = useState(false);
  const [exporting, setExporting]   = useState(false);
  const [expandedId, setExpandedId] = useTabState("/carwash/customers:expandedId", null);

  // ── Edit modal ──
  // pop-up forms keep what was typed across tab switches and refreshes (hooks/useFormModal)
  const editModal = useFormModal("/carwash/customers", "edit", EMPTY_CUSTOMER_EDIT);
  const { record: editTarget, form: editForm, setForm: setEditForm } = editModal;
  const [editSaving, setEditSaving] = useState(false);

  // ── SMS modal (single) ──
  const [smsTarget, setSmsTarget]   = useState(null);
  const [smsSending, setSmsSending] = useState(false);

  // ── Bulk SMS modal ──
  const bulkSms = useFormModal("/carwash/customers", "bulkSms", "");
  const { isOpen: bulkSmsOpen, form: bulkSmsBody, setForm: setBulkSmsBody } = bulkSms;
  const [bulkSmsSending, setBulkSmsSending] = useState(false);

  // ── Merge duplicates modal ──
  const [showMerge, setShowMerge] = useState(false);

  // ── Settle / payment modal ──
  const [payTarget, setPayTarget]           = useState(null);
  const [payJobs, setPayJobs]               = useState([]);
  const [payJobsLoading, setPayJobsLoading] = useState(false);
  const [payForm, setPayForm]               = useState({ job: "", amount: "", method: "cash", cashbookAccount: "", paymentDate: todayISO(), reference: "", phone: "" });
  const [paying, setPaying]                 = useState(false);
  const [stkPushing, setStkPushing]         = useState(false);

  // ── Derived filter state ──
  const hasAdvancedFilters = dormantDays > 0 || loyaltyFilter || minSpend || maxSpend;
  const activeFilterCount  = [filterOutstanding, filterCredit, dormantDays > 0, !!loyaltyFilter, !!minSpend, !!maxSpend].filter(Boolean).length;

  const customerQueryKey = [
    "cw-customers", page, limit, debouncedSearch,
    filterOutstanding, filterCredit, dormantDays, loyaltyFilter,
    minSpend, maxSpend, sortBy, sortDir,
  ];

  const { data: customersData, isLoading: loading, error, isPlaceholderData } = useQuery({
    queryKey: customerQueryKey,
    queryFn: () => carWashApi.listCustomersEnriched({
      page, limit,
      search: debouncedSearch,
      ...(filterOutstanding && { hasOutstanding: "true" }),
      ...(filterCredit      && { hasCredit: "true" }),
      ...(dormantDays > 0   && { dormantDays }),
      ...(loyaltyFilter     && { loyaltyFilter }),
      ...(minSpend          && { minSpend }),
      ...(maxSpend          && { maxSpend }),
      sortBy,
      sortDir,
    }),
    placeholderData: (prev) => prev,
    staleTime: 30_000,
  });
  useEffect(() => { if (error) toast.error(error?.message || "Failed to load customers"); }, [error]);

  const customers       = useMemo(() => Array.isArray(customersData) ? customersData : (customersData?.data ?? []), [customersData]);
  const total           = Array.isArray(customersData) ? customersData.length : (customersData?.total ?? customers.length);
  const loyaltyProgram  = Array.isArray(customersData) ? null : (customersData?.loyaltyProgram ?? null);
  const globalStats     = !Array.isArray(customersData) ? (customersData?.globalStats ?? null) : null;

  const { data: cashbooksRaw } = useQuery({
    queryKey: ["cw-customer-cashbooks"],
    queryFn: () => carWashApi.listCashbooks(),
    staleTime: 5 * 60_000,
  });
  const cashbooks = cashbooksRaw ?? [];

  const displayed = customers;
  // mobile cards follow the table's loading-without-blanking rule (MilikTable handles the desktop table)
  const { displayRows: mobileRows, stale: mobileStale, showSpinner: mobileSpinner, spinnerVisible: mobileSpinnerVisible } = useStaleRows(displayed, loading, isPlaceholderData);
  const displayedIds = useMemo(() => displayed.map((c) => String(c._id)), [displayed]);

  // Clear stale selections whenever the page/filter result set changes
  useEffect(() => { setSelectedIds(new Set()); }, [customersData]);

  const summaryStats = useMemo(() => {
    let withOutstanding = 0, withCredit = 0, withLoyalty = 0, pageOutstanding = 0, pageCredit = 0;
    for (const c of displayed) {
      if (c.outstanding > 0.01) { withOutstanding++; pageOutstanding += c.outstanding; }
      if (c.creditBalance > 0.01) { withCredit++; pageCredit += c.creditBalance; }
      if (c.loyaltyCard) withLoyalty++;
    }
    return {
      withOutstanding,
      totalOutstanding: globalStats?.totalOutstanding ?? pageOutstanding,
      withCredit,
      totalCredit:      globalStats?.totalCreditBalance ?? pageCredit,
      creditCount:      globalStats?.creditCount ?? withCredit,
      withLoyalty,
      isGlobal: globalStats != null,
    };
  }, [displayed, globalStats]);

  const pages = Math.max(Math.ceil(total / limit), 1);

  const handleSearch = (val) => {
    setSearch(val);
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => { setPage(1); setDebouncedSearch(val); }, 350);
  };

  const resetFilters = () => {
    setFilterOutstanding(false);
    setFilterCredit(false);
    setDormantDays(0);
    setLoyaltyFilter("");
    setMinSpend("");
    setMaxSpend("");
    setPage(1);
  };

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const res = await carWashApi.exportCustomersCsv({
        search: debouncedSearch,
        ...(filterOutstanding && { hasOutstanding: "true" }),
        ...(filterCredit      && { hasCredit: "true" }),
        ...(dormantDays > 0   && { dormantDays }),
        ...(loyaltyFilter     && { loyaltyFilter }),
        ...(minSpend          && { minSpend }),
        ...(maxSpend          && { maxSpend }),
        sortBy, sortDir,
      });
      const url  = URL.createObjectURL(new Blob([res.data], { type: "text/csv" }));
      const link = document.createElement("a");
      link.href  = url;
      link.download = `customers-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast.error(e?.message || "Export failed");
    } finally {
      setExporting(false);
    }
  };

  // ── Edit save ──
  const saveEdit = async (e) => {
    e.preventDefault();
    if (!editTarget) return;
    setEditSaving(true);
    try {
      await carWashApi.updateLoyaltyCustomer(editTarget._id, { name: editForm.name.trim(), phone: editForm.phone.trim() });
      queryClient.invalidateQueries({ queryKey: ["cw-customers"] });
      toast.success("Customer updated");
      editModal.close();
    } catch (err) { toast.error(err?.message || "Failed to update customer"); }
    finally { setEditSaving(false); }
  };

  // ── SMS send ──
  const sendSms = async (payload) => {
    if (!smsTarget) return;
    setSmsSending(true);
    try {
      await carWashApi.sendCustomerSms(smsTarget._id, payload);
      toast.success("SMS sent");
      setSmsTarget(null);
    } catch (err) { toast.error(err?.message || "Failed to send SMS"); }
    finally { setSmsSending(false); }
  };

  // ── Bulk SMS send ──
  const sendBulkSms = async () => {
    if (!bulkSmsBody.trim()) { toast.error("Enter a message"); return; }
    setBulkSmsSending(true);
    try {
      const r = await carWashApi.bulkSendCustomerSms({ customerIds: [...selectedIds], body: bulkSmsBody });
      toast.success(r?.message || "SMS sent");
      bulkSms.close();
      clearSelection();
    } catch (e) { toast.error(e?.message || "Failed to send bulk SMS"); }
    finally { setBulkSmsSending(false); }
  };

  const sendStkPush = async () => {
    const phone = payForm.phone?.trim();
    const amount = Number(payForm.amount || 0);
    if (!phone)           { toast.error("Enter customer phone number first"); return; }
    if (amount <= 0)      { toast.error("Enter payment amount first"); return; }
    if (!payForm.job)     { toast.error("Select a job first"); return; }
    setStkPushing(true);
    try {
      const job = payJobs.find((j) => j._id === payForm.job);
      await carWashApi.initiateStkPush({ phone, amount, jobId: payForm.job, accountRef: job?.plateNumber || job?.jobNumber || "CarWash" });
      toast.success(`M-Pesa prompt sent to ${phone} — ask customer to check their phone`);
    } catch (err) { toast.error(err?.response?.data?.message || "M-Pesa push failed"); }
    finally { setStkPushing(false); }
  };

  const openEditModal = editModal.open;
  const openEdit   = useCallback((e, c) => { e.stopPropagation(); openEditModal(c, { name: c.name || "", phone: c.phone || "" }); }, [openEditModal]);
  const openSms    = useCallback((e, c) => { e.stopPropagation(); setSmsTarget(c); }, []);
  const viewJobs   = useCallback((e, c) => { e.stopPropagation(); const plate = (c.plates || [])[0] || c.name || ""; navigate(plate ? `/carwash/jobs?search=${encodeURIComponent(plate)}` : "/carwash/jobs"); }, [navigate]);
  const toggleExpand = useCallback((id) => setExpandedId((prev) => prev === id ? null : id), []);

  const openSettle = useCallback(async (e, c) => {
    e.stopPropagation();
    setPayTarget(c);
    setPayJobs([]);
    setPayForm({ job: "", amount: "", method: "cash", cashbookAccount: cashbooks[0]?._id || "", paymentDate: todayISO(), reference: "", phone: c.phone || "" });
    if (!(c.plates || []).length) return;
    setPayJobsLoading(true);
    try {
      const searches = await Promise.all(
        (c.plates || []).map((plate) => carWashApi.listJobs({ search: plate, limit: 50 }).then((r) => normalizeListPayload(r, "jobs")).catch(() => []))
      );
      const seen = new Set();
      const all = searches.flat().filter((j) => { if (seen.has(j._id)) return false; seen.add(j._id); return true; });
      const unpaid = all.filter((j) => j.paymentStatus !== "paid");
      setPayJobs(unpaid);
      if (unpaid.length === 1) {
        const j = unpaid[0];
        const charged = Math.max(0, Number(j.price || 0) - Number(j.discountAmount || 0));
        let outstanding = charged;
        if (j.paymentStatus === "partial") {
          try {
            const pmtsRes = await carWashApi.listPayments({ job: j._id, limit: 50 });
            const pmtList = normalizeListPayload(pmtsRes, "payments");
            const paid = pmtList.reduce((s, p) => s + Number(p.amount || 0) + Number(p.discountAmount || 0), 0);
            outstanding = Math.max(0, charged - paid);
          } catch { /* leave as full price */ }
        }
        setPayForm((f) => ({ ...f, job: j._id, amount: String(outstanding) }));
      }
    } catch { toast.error("Could not load unpaid jobs"); }
    finally { setPayJobsLoading(false); }
  }, [cashbooks]);

  // ── MilikTable props (memoized so the memo'd table doesn't re-diff on every keystroke) ──
  const isChecked = useCallback((c) => selectedIds.has(String(c._id)), [selectedIds]);
  const isSelected = useCallback((c) => selectedIds.has(String(c._id)), [selectedIds]);
  const onCheckRow = useCallback((c) => toggleSelect(String(c._id)), [toggleSelect]);
  const onCheckAll = useCallback(() => toggleSelectAll(displayedIds), [toggleSelectAll, displayedIds]);

  const renderExpanded = useCallback((c) => <CustomerDetail customer={c} program={loyaltyProgram} />, [loyaltyProgram]);

  const renderRow = useCallback((c) => {
    const hasOutstanding = c.outstanding > 0.01;
    const hasCreditBal   = (c.creditBalance || 0) > 0.01;
    const card = c.loyaltyCard;
    const acc  = c.creditAccount;
    return (
      <>
        {/* Customer */}
        <td className="px-3 py-1.5 border-r border-gray-100">
          <div className="flex items-center gap-1.5">
            {c.lastVisit && <div className={`h-1.5 w-1.5 rounded-full flex-shrink-0 ${lastVisitDot(c.lastVisit)}`} title={`Last visit: ${fmtDate(c.lastVisit)}`} />}
            <div className="font-bold text-slate-900 truncate max-w-[180px]">
              {c.name || <span className="italic text-slate-400 font-normal">Unnamed</span>}
            </div>
          </div>
          {c.phone && (
            <div className="text-[10px] text-slate-500 mt-0.5 flex items-center gap-1">
              <FaPhone size={8} className="text-slate-300" /> {c.phone}
            </div>
          )}
        </td>

        {/* Plates */}
        <td className="hidden md:table-cell px-3 py-1.5 border-r border-gray-100">
          <div className="flex flex-wrap gap-1">
            {(c.plates || []).slice(0, 2).map((p) => (
              <span key={p} className="border border-slate-200 bg-white px-1.5 py-0.5 text-[9px] font-mono font-bold text-slate-700">{p}</span>
            ))}
            {(c.plates || []).length > 2 && (
              <span className="border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[9px] font-bold text-slate-500" title={(c.plates || []).slice(2).join(", ")}>+{c.plates.length - 2}</span>
            )}
          </div>
        </td>

        {/* Visits */}
        <td className="hidden md:table-cell px-3 py-1.5 border-r border-gray-100 text-center">
          <div className="flex items-center justify-center gap-1">
            <FaCarSide size={9} className="text-slate-300" />
            <span className="font-semibold tabular-nums text-slate-700">{c.totalJobs || 0}</span>
          </div>
        </td>

        {/* Last visit */}
        <td className="hidden lg:table-cell px-3 py-1.5 border-r border-gray-100 text-right">
          <div className={`flex items-center justify-end gap-1 text-[11px] ${lastVisitClass(c.lastVisit)}`}>
            <FaClock size={8} className="opacity-60 flex-shrink-0" />
            <span className="tabular-nums">{fmtDate(c.lastVisit)}</span>
          </div>
        </td>

        {/* Lifetime spend */}
        <td className="hidden xl:table-cell px-3 py-1.5 border-r border-gray-100 text-right tabular-nums font-medium text-slate-700 text-[11px]">
          {c.totalPaid > 0 ? fmt(c.totalPaid) : <span className="text-slate-300">—</span>}
        </td>

        {/* Outstanding / Credit */}
        <td className="px-3 py-1.5 border-r border-gray-100 text-right tabular-nums text-[11px]">
          <div className="flex flex-col items-end gap-0.5">
            {hasOutstanding
              ? <span className="font-bold text-red-600">{fmt(c.outstanding)}</span>
              : <span className="text-slate-200">—</span>}
            {hasCreditBal && (
              <button type="button" onClick={(e) => { e.stopPropagation(); navigate("/carwash/customers/credit-balances"); }}
                className="inline-flex items-center gap-1 bg-emerald-100 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-700 hover:bg-emerald-200">
                <FaPiggyBank size={7} />{fmt(c.creditBalance)}
              </button>
            )}
          </div>
        </td>

        {/* Loyalty */}
        <td className="hidden xl:table-cell px-3 py-1.5 border-r border-gray-100">
          <StampBar card={card} program={loyaltyProgram} />
        </td>

        {/* Account */}
        <td className="hidden xl:table-cell px-3 py-1.5" onClick={(e) => e.stopPropagation()}>
          {acc ? (
            <button type="button" onClick={() => navigate("/carwash/customers/credit-accounts")}
              className={`inline-flex items-center gap-1 border px-1.5 py-0.5 text-[9px] font-semibold ${acctTypePill[acc.accountType] || "bg-slate-100 text-slate-600 border-slate-200"} hover:opacity-80`}>
              <FaIdCard size={8} />{acc.accountType}
            </button>
          ) : <span className="text-slate-200 text-[10px]">—</span>}
        </td>
      </>
    );
  }, [loyaltyProgram, navigate]);

  const renderActions = useCallback((c) => {
    const hasPlates      = (c.plates || []).length > 0;
    const hasOutstanding = c.outstanding > 0.01;
    return (
      <div className="flex items-center justify-end gap-1">
        <ActionBtn icon={FaCar} title="View jobs" onClick={(e) => viewJobs(e, c)} disabled={!hasPlates} />
        {canManage && <ActionBtn icon={FaEdit} title="Edit customer" onClick={(e) => openEdit(e, c)} />}
        {c.phone && <ActionBtn icon={FaCommentDots} title="Send SMS" onClick={(e) => openSms(e, c)} />}
        {hasOutstanding && canManage && hasPlates && (
          <ActionBtn icon={FaMoneyBillWave} title={`Settle ${fmt(c.outstanding)}`} onClick={(e) => openSettle(e, c)} />
        )}
      </div>
    );
  }, [viewJobs, canManage, openEdit, openSms, openSettle]);

  const submitPayment = async (e, print = true) => {
    e?.preventDefault?.();
    if (!payForm.job)           { toast.error("Select a job"); return; }
    if (!payForm.cashbookAccount) { toast.error("Select a cashbook"); return; }
    setPaying(true);
    try {
      const res = await carWashApi.recordPayment({ job: payForm.job, amount: Number(payForm.amount || 0), method: payForm.method, cashbookAccount: payForm.cashbookAccount, paymentDate: payForm.paymentDate, reference: payForm.reference, discountAmount: 0 });
      toast.success("Payment recorded successfully");
      setPayTarget(null);
      queryClient.invalidateQueries({ queryKey: ["cw-customers"] });
      if (print && res?.job) printJobReceipt(res.job, { currentCompany });
    } catch (err) { toast.error(err?.message || err?.response?.data?.message || "Failed to record payment"); }
    finally { setPaying(false); }
  };

  // CarWashShell no longer renders its own header strip (showToolbar={false} below), so the
  // "Queue Display" button it used to carry is duplicated here, same handler, inside our own toolbar.
  const openQueueDisplay = () => {
    const activeId = localStorage.getItem("milik_active_company_id");
    if (!activeId) return;
    window.open(`/display/carwash/${activeId}`, "_blank", "noopener,noreferrer");
  };

  return (
    <CarWashShell showToolbar={false}>
      <ListToolbar className="mb-1">
        {summaryStats.totalOutstanding > 0.01 && (
          <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">
            Outstanding: {fmt(summaryStats.totalOutstanding)}{summaryStats.isGlobal ? " (all)" : ""}
          </span>
        )}
        {summaryStats.totalCredit > 0.01 && (
          <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">
            Credit: {fmt(summaryStats.totalCredit)}{summaryStats.isGlobal ? " (all)" : ""}
          </span>
        )}
        <ListToolbar.Divider />
        <ListToolbar.Input
          ref={searchRef}
          width="w-[170px]"
          placeholder="Name / phone / plate"
          value={search}
          onChange={(e) => handleSearch(e.target.value)}
        />
        <ListToolbar.Button
          icon={FaExclamationTriangle}
          variant="outline"
          className={filterOutstanding ? "!border-red-300 !bg-red-50 !text-red-700" : ""}
          onClick={() => { setFilterOutstanding((v) => !v); setPage(1); }}
        >
          Outstanding
        </ListToolbar.Button>
        <ListToolbar.Button
          icon={FaPiggyBank}
          variant="outline"
          className={filterCredit ? "!border-emerald-500 !bg-emerald-50 !text-emerald-700" : ""}
          onClick={() => { setFilterCredit((v) => !v); setPage(1); }}
        >
          With Credit
        </ListToolbar.Button>
        <ListToolbar.Button
          icon={FaFilter}
          variant="outline"
          className={hasAdvancedFilters ? "!border-[#F85A00] !bg-orange-50 !text-[#F85A00]" : ""}
          onClick={() => setFiltersOpen((v) => !v)}
        >
          Filters
          {activeFilterCount > 0 && <span className="bg-[#F85A00] text-white text-[8px] font-bold px-1 leading-none py-0.5">{activeFilterCount}</span>}
          {filtersOpen ? <FaChevronUp size={7} /> : <FaChevronDown size={7} />}
        </ListToolbar.Button>
        <ListToolbar.Divider />
        <ListToolbar.Button variant="outline" onClick={handleExportCsv} disabled={exporting || loading}>
          <FaDownload size={7} className={exporting ? "animate-bounce" : ""} /> {exporting ? "Exporting…" : "Export"}
        </ListToolbar.Button>
        <ListToolbar.Button
          icon={FaBalanceScale}
          variant="outline"
          className="!border-amber-300 !bg-amber-50 !text-amber-700 hover:!bg-amber-100"
          onClick={() => navigate("/carwash/customers/opening-balances")}
        >
          Opening Balances
        </ListToolbar.Button>
        {canManage && (
          <ListToolbar.Button
            icon={FaCodeBranch}
            variant="outline"
            onClick={() => setShowMerge(true)}
            title="Find and merge duplicate customer records"
          >
            Duplicates
          </ListToolbar.Button>
        )}
        {canManage && (
          <ListToolbar.Button
            variant="outline"
            className="!border-emerald-300 !bg-emerald-50 !text-emerald-700 hover:!bg-emerald-100"
            disabled={syncing || loading}
            onClick={async () => {
              setSyncing(true);
              try {
                const r = await carWashApi.backfillCustomersAndStamps();
                toast.success(`Sync done — ${r?.customersCreated ?? 0} created, ${r?.stampsAwarded ?? 0} stamps`);
                queryClient.invalidateQueries({ queryKey: ["cw-customers"] });
              } catch (err) { toast.error(err?.message || "Sync failed"); }
              finally { setSyncing(false); }
            }}
          >
            <FaRedoAlt size={7} className={syncing ? "animate-spin" : ""} /> {syncing ? "Syncing..." : "Sync Jobs"}
          </ListToolbar.Button>
        )}
        <ListToolbar.Button
          variant="outline"
          onClick={() => queryClient.invalidateQueries({ queryKey: ["cw-customers"] })}
          disabled={loading}
        >
          <FaRedoAlt size={7} className={loading ? "animate-spin" : ""} /> Refresh
        </ListToolbar.Button>
        <ListToolbar.Button icon={FaTv} variant="outline" onClick={openQueueDisplay} title="Open customer queue display screen">
          Queue Display
        </ListToolbar.Button>
        <ListToolbar.Divider />
        {canManage && (
          <ListToolbar.Button icon={FaCommentDots} variant="accent" disabled={selectedIds.size === 0} onClick={() => bulkSms.open()}>
            SMS Selected{selectedIds.size > 0 ? ` (${selectedIds.size})` : ""}
          </ListToolbar.Button>
        )}
        {selectedIds.size > 0 && (
          <ListToolbar.Button icon={FaTimes} variant="outline" onClick={clearSelection}>
            Clear
          </ListToolbar.Button>
        )}
      </ListToolbar>

      {/* ── Advanced filter panel ──────────────────────────────────────── */}
      {filtersOpen && (
        <div className="mb-1 border border-[#F85A00]/40 bg-orange-50/40 p-2.5">
          <div className="flex flex-wrap gap-3">
            {/* Dormant */}
            <div className="min-w-[140px]">
              <label className="mb-1 block text-[9px] font-bold uppercase tracking-widest text-orange-600">Not visited in</label>
              <AppSelect
                value={dormantDays || ""}
                onChange={(v) => { setDormantDays(Number(v ?? 0)); setPage(1); }}
                options={[
                  { value: 30, label: "30+ days" },
                  { value: 60, label: "60+ days" },
                  { value: 90, label: "90+ days" },
                  { value: 180, label: "180+ days" },
                  { value: 365, label: "1+ year" },
                ]}
                placeholder="Any time"
                size="sm"
                clearable
              />
            </div>

            {/* Loyalty */}
            <div className="min-w-[160px]">
              <label className="mb-1 block text-[9px] font-bold uppercase tracking-widest text-orange-600">Loyalty</label>
              <AppSelect
                value={loyaltyFilter}
                onChange={(v) => { setLoyaltyFilter(v ?? ""); setPage(1); }}
                options={[
                  { value: "member", label: "Loyalty members" },
                  { value: "near_reward", label: "Near reward (≤2 stamps away)" },
                  { value: "has_reward", label: "Has pending reward" },
                  { value: "no_stamps", label: "No stamps yet" },
                ]}
                placeholder="All customers"
                size="sm"
                clearable
              />
            </div>

            {/* Spend range */}
            <div className="flex items-end gap-1">
              <div>
                <label className="mb-1 block text-[9px] font-bold uppercase tracking-widest text-orange-600">Min spend</label>
                <input type="number" value={minSpend} onChange={(e) => { setMinSpend(e.target.value); setPage(1); }} placeholder="0"
                  className="h-7 w-24 border border-slate-300 bg-white px-2 text-xs focus:border-[#F85A00] focus:outline-none" />
              </div>
              <span className="pb-1 text-slate-400 text-xs">–</span>
              <div>
                <label className="mb-1 block text-[9px] font-bold uppercase tracking-widest text-orange-600">Max spend</label>
                <input type="number" value={maxSpend} onChange={(e) => { setMaxSpend(e.target.value); setPage(1); }} placeholder="∞"
                  className="h-7 w-24 border border-slate-300 bg-white px-2 text-xs focus:border-[#F85A00] focus:outline-none" />
              </div>
            </div>

            {/* Clear */}
            {hasAdvancedFilters && (
              <div className="flex items-end">
                <button type="button" onClick={resetFilters}
                  className="h-7 flex items-center gap-1 border border-red-200 bg-red-50 px-2 text-[11px] font-semibold text-red-600 hover:bg-red-100">
                  <FaTimes size={8} /> Clear all
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="flex flex-col flex-1 min-h-0 border border-slate-200 bg-white shadow-sm">

          {/* Mobile cards */}
          <div className="sm:hidden flex-1 min-h-0 overflow-y-auto">
            {mobileStale && <TableProgressBar />}
            <div className={`divide-y divide-slate-100 ${mobileStale ? STALE_BODY_CLASS : ""}`}>
            {mobileSpinner ? (
              <p className={`py-16 text-center text-sm text-slate-400 ${mobileSpinnerVisible ? "" : "invisible"}`}><MilikLoader size="md" /></p>
            ) : !mobileRows.length ? (
              <div className="py-16 text-center px-6">
                <FaUser className="mx-auto mb-2 text-slate-300" size={28} />
                <p className="text-sm font-semibold text-slate-500">{search ? "No customers match" : "No customers yet"}</p>
                <p className="text-xs text-slate-400 mt-1">Customers are created automatically when jobs are opened</p>
              </div>
            ) : mobileRows.map((c) => {
              const isExpanded = expandedId === String(c._id);
              const hasOutstanding = c.outstanding > 0.01;
              const hasCreditBal   = (c.creditBalance || 0) > 0.01;
              const hasPlates      = (c.plates || []).length > 0;
              const card = c.loyaltyCard;
              const acc  = c.creditAccount;
              const isSelected = selectedIds.has(String(c._id));
              return (
                <div key={String(c._id)} className={`p-3 space-y-2 ${hasOutstanding ? "border-l-[3px] border-red-400" : hasCreditBal ? "border-l-[3px] border-emerald-400" : ""} ${isSelected ? "bg-[#C8E6D4]" : ""}`}>
                  <div className="flex items-start justify-between gap-2 cursor-pointer" onClick={() => toggleExpand(String(c._id))}>
                    <div className="flex items-start gap-2 min-w-0">
                      <button type="button" onClick={(e) => { e.stopPropagation(); toggleSelect(String(c._id)); }} className="mt-0.5 flex-shrink-0 text-slate-300 hover:text-[#0B3B2E]">
                        {isSelected ? <FaCheckSquare size={14} /> : <FaSquare size={14} className="text-slate-300" />}
                      </button>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-800 truncate">{c.name || <span className="text-slate-400 italic">Unnamed</span>}</p>
                        <p className="text-[10px] text-slate-400">{c.phone || "—"}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      {hasOutstanding && <span className="text-xs font-bold text-red-600">{fmt(c.outstanding)}</span>}
                      {hasCreditBal && (
                        <button type="button" onClick={(e) => { e.stopPropagation(); navigate("/carwash/customers/credit-balances"); }}
                          className="inline-flex items-center gap-1 bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 hover:bg-emerald-200">
                          <FaPiggyBank size={8} />{fmt(c.creditBalance)}
                        </button>
                      )}
                      <span className="text-slate-400 text-[10px]">{isExpanded ? "▾" : "▸"}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {(c.plates || []).map((p) => <span key={p} className="border border-slate-200 bg-white px-1.5 py-0.5 text-[9px] font-mono font-bold text-slate-700">{p}</span>)}
                    {!hasPlates && <span className="text-[9px] italic text-slate-400">No plates</span>}
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[10px] text-slate-500">
                    <span className="flex items-center gap-1"><FaCarSide size={9} className="text-slate-400" />{c.totalJobs || 0} visits</span>
                    {c.lastVisit && <span className={`flex items-center gap-1 ${lastVisitClass(c.lastVisit)}`}><FaClock size={9} />{fmtDate(c.lastVisit)}</span>}
                    {card && <StampBar card={card} program={loyaltyProgram} />}
                    {acc && (
                      <button type="button" onClick={(e) => { e.stopPropagation(); navigate("/carwash/customers/credit-accounts"); }}
                        className={`inline-flex items-center gap-1 border px-1.5 py-0.5 text-[9px] font-semibold ${acctTypePill[acc.accountType] || "bg-slate-100 text-slate-600 border-slate-200"} hover:opacity-80`}>
                        <FaIdCard size={8} />{acc.accountType}
                      </button>
                    )}
                  </div>
                  {isExpanded && (
                    <div className="border border-slate-200 bg-slate-50 p-3 space-y-3 text-xs">
                      <div className="space-y-1">
                        {[
                          { label: "Total Invoiced", val: fmt(c.totalInvoiced), cls: "text-slate-700" },
                          { label: "Total Paid", val: fmt(c.totalPaid), cls: "text-emerald-700 font-semibold" },
                          { label: "Outstanding", val: fmt(c.outstanding), cls: c.outstanding > 0 ? "text-red-600 font-bold" : "text-slate-400" },
                          ...(hasCreditBal ? [{ label: "Credit Balance", val: fmt(c.creditBalance), cls: "text-emerald-700 font-semibold" }] : []),
                        ].map(({ label, val, cls }) => (
                          <div key={label} className="flex items-center justify-between">
                            <span className="text-[10px] text-slate-500">{label}</span>
                            <span className={`tabular-nums ${cls}`}>{val}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="flex items-center gap-1.5 pt-1">
                    <ActionBtn icon={FaCar} title="View Jobs" onClick={(e) => viewJobs(e, c)} disabled={!hasPlates} />
                    {canManage && <ActionBtn icon={FaEdit} title="Edit customer" onClick={(e) => openEdit(e, c)} />}
                    {c.phone && <ActionBtn icon={FaCommentDots} title="Send SMS" onClick={(e) => openSms(e, c)} />}
                    {hasOutstanding && canManage && hasPlates && <ActionBtn icon={FaMoneyBillWave} title="Settle outstanding" onClick={(e) => openSettle(e, c)} />}
                  </div>
                </div>
              );
            })}
            </div>
          </div>

          {/* Desktop table */}
          <div className="hidden sm:flex sm:flex-col sm:flex-1 sm:min-h-0 sm:overflow-hidden">
            <MilikTable
              columns={CUSTOMER_COLUMNS}
              rows={displayed}
              loading={loading && !customers.length}
              refreshing={isPlaceholderData}
              empty={search ? "No customers match your search." : "No customers yet."}
              minWidth="900px"
              checkboxes
              allChecked={displayedIds.length > 0 && displayedIds.every((id) => selectedIds.has(id))}
              someChecked={displayedIds.some((id) => selectedIds.has(id)) && !displayedIds.every((id) => selectedIds.has(id))}
              onCheckAll={onCheckAll}
              isChecked={isChecked}
              onCheckRow={onCheckRow}
              isSelected={isSelected}
              sortKey={sortBy}
              sortDir={sortDir}
              onSort={handleSort}
              renderExpanded={renderExpanded}
              renderRow={renderRow}
              renderActions={renderActions}
            />
          </div>

        {/* ── Pagination ─────────────────────────────────────────────────────── */}
        <PaginationBar
          page={page}
          pages={pages}
          total={total}
          pageSize={limit}
          onPageChange={setPage}
          onPageSizeChange={(n) => { setLimit(Number(n)); setPage(1); }}
          loading={loading}
          label="customers"
          leftExtra={selectedIds.size > 0 && (
            <span className="shrink-0 border border-[#0B3B2E] bg-[#F1F6F3] px-1.5 py-0.5 text-[10px] font-bold text-[#0B3B2E]">Selected {selectedIds.size}</span>
          )}
        />
      </div>

      {/* ── Bulk SMS modal ─────────────────────────────────────────────────── */}
      {bulkSmsOpen && (
        <Modal title={`SMS to ${selectedIds.size} customer${selectedIds.size !== 1 ? "s" : ""}`} onClose={bulkSms.close}
          footer={
            <>
              <button type="button" onClick={bulkSms.close} className="border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
              <button type="button" onClick={sendBulkSms} disabled={bulkSmsSending || !bulkSmsBody.trim()}
                className="bg-[#0B3B2E] px-4 py-2 text-xs font-bold text-white hover:bg-[#0A3127] disabled:opacity-50">
                {bulkSmsSending ? "Sending…" : `Send to ${selectedIds.size}`}
              </button>
            </>
          }>
          <div className="space-y-3">
            <DraftNotice draft={bulkSms.draft} />
            <div className="border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
              This will send an SMS to {selectedIds.size} selected customer{selectedIds.size !== 1 ? "s" : ""} who have a phone number. Customers without a phone are skipped automatically.
            </div>
            <div>
              <label className={labelClass}>Message</label>
              <TextArea minRows={4} maxRows={12} value={bulkSmsBody} onChange={(e) => setBulkSmsBody(e.target.value)}
                placeholder="Type your message here…" />
              <p className="mt-1 text-right text-[10px] text-slate-400">{bulkSmsBody.length} chars</p>
            </div>
          </div>
        </Modal>
      )}

      {/* ── Settle / payment modal ─────────────────────────────────────────── */}
      {payTarget && (() => {
        const selectedJob  = payJobs.find((j) => j._id === payForm.job);
        const outstanding  = selectedJob ? Math.max(0, Number(selectedJob.price || 0) - Number(selectedJob.discountAmount || 0)) : 0;
        const paying_amt   = Number(payForm.amount || 0);
        const remaining    = Math.max(0, outstanding - paying_amt);
        const overPay      = paying_amt > outstanding + 0.01 && outstanding > 0;
        return (
          <Modal title={`Record Payment — ${payTarget.name || "Customer"}`} onClose={() => setPayTarget(null)}
            footer={
              <>
                <button type="button" onClick={() => setPayTarget(null)} className="border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
                <button type="button" onClick={() => submitPayment(undefined, false)} disabled={paying || payJobsLoading || !payForm.job || !payForm.cashbookAccount}
                  className="border border-[#0B3B2E] bg-white px-4 py-2 text-xs font-bold text-[#0B3B2E] hover:bg-[#F1F6F3] disabled:opacity-50">
                  {paying ? "Recording…" : "Record Only"}
                </button>
                <button type="submit" form="cw-settle-form" disabled={paying || payJobsLoading || !payForm.job || !payForm.cashbookAccount}
                  className="bg-[#0B3B2E] px-4 py-2 text-xs font-bold text-white hover:bg-[#0A3127] disabled:opacity-50">
                  {paying ? "Recording…" : "Record & Print Receipt"}
                </button>
              </>
            }>
            <div className="mb-4 flex items-start gap-3 border border-slate-200 bg-slate-50 p-3">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-slate-800">{payTarget.name || "Unknown Customer"}</p>
                <p className="text-[10px] text-slate-400">{payTarget.phone || "No phone"}</p>
              </div>
              {payTarget.outstanding > 0 && (
                <div className="flex-shrink-0 text-right">
                  <p className="text-[9px] font-bold uppercase tracking-widest text-slate-400">Total Outstanding</p>
                  <p className="text-sm font-black text-red-600">{fmt(payTarget.outstanding)}</p>
                </div>
              )}
            </div>
            {payJobsLoading ? (
              <p className="py-6 text-center text-xs text-slate-400">Loading unpaid jobs…</p>
            ) : payJobs.length === 0 ? (
              <div className="py-6 text-center">
                <p className="text-sm font-semibold text-slate-500">No unpaid jobs found</p>
                <p className="mt-1 text-xs text-slate-400">All jobs for this customer are marked as paid</p>
              </div>
            ) : (
              <form id="cw-settle-form" onSubmit={submitPayment} className="space-y-3">
                <div>
                  <AppSelect
                    label="Select Job"
                    required
                    value={payForm.job}
                    onChange={(v) => {
                      const j = payJobs.find((x) => x._id === (v ?? ""));
                      const amt = j ? Math.max(0, Number(j.price || 0) - Number(j.discountAmount || 0)) : 0;
                      setPayForm((f) => ({ ...f, job: v ?? "", amount: String(amt) }));
                    }}
                    options={payJobs.map((j) => ({
                      value: j._id,
                      label: `${j.jobNumber} · ${j.plateNumber || j.itemDescription || "—"} · ${fmt(j.price)}${j.paymentStatus === "partial" ? " (partial)" : ""}`,
                    }))}
                    placeholder="— Select unpaid job —"
                    size="sm"
                    searchable
                  />
                </div>
                {selectedJob && (
                  <div className="flex flex-wrap gap-3 border border-emerald-200 bg-emerald-50 px-3 py-2 text-[10px]">
                    <div><span className="text-slate-500">Price: </span><strong className="text-slate-700">{fmt(selectedJob.price)}</strong></div>
                    {selectedJob.discountAmount > 0 && <div><span className="text-slate-500">Discount: </span><strong className="text-slate-700">{fmt(selectedJob.discountAmount)}</strong></div>}
                    <div><span className="text-slate-500">Outstanding: </span><strong className="text-red-600">{fmt(outstanding)}</strong></div>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="mb-1 flex items-center justify-between">
                      <label className={labelClass} style={{ marginBottom: 0 }}>Amount *</label>
                      {outstanding > 0 && (
                        <button type="button" onClick={() => setPayForm((f) => ({ ...f, amount: String(outstanding) }))}
                          className="text-[9px] font-black text-[#0B3B2E] underline hover:text-orange-500">Pay in full</button>
                      )}
                    </div>
                    <input className={inputClass} type="number" min="1" step="1" value={payForm.amount}
                      onChange={(e) => setPayForm((f) => ({ ...f, amount: e.target.value }))} required />
                    {selectedJob && paying_amt > 0 && (
                      overPay
                        ? <p className="mt-0.5 text-[10px] font-bold text-red-600">Exceeds outstanding by {fmt(paying_amt - outstanding)}</p>
                        : remaining === 0
                          ? <p className="mt-0.5 text-[10px] font-bold text-emerald-700">Job will be fully settled ✓</p>
                          : <p className="mt-0.5 text-[10px] text-slate-500">Remaining: <strong>{fmt(remaining)}</strong></p>
                    )}
                  </div>
                  <div>
                    <AppSelect
                      label="Method"
                      value={payForm.method}
                      onChange={(v) => setPayForm((f) => ({ ...f, method: v ?? "cash" }))}
                      options={["cash", "mpesa", "bank", "card", "other"].map((m) => ({ value: m, label: m.toUpperCase() }))}
                      size="sm"
                    />
                  </div>
                  <div>
                    <AppSelect
                      label="Cashbook"
                      required
                      value={payForm.cashbookAccount}
                      onChange={(v) => setPayForm((f) => ({ ...f, cashbookAccount: v ?? "" }))}
                      options={cashbooks.map((cb) => ({ value: cb._id, label: `${cb.code ? `${cb.code} - ` : ""}${cb.name}` }))}
                      placeholder="— Select —"
                      size="sm"
                      searchable
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Payment Date *</label>
                    <input className={inputClass} type="date" value={payForm.paymentDate} onChange={(e) => setPayForm((f) => ({ ...f, paymentDate: e.target.value }))} required />
                  </div>
                </div>
                {payForm.method === "mpesa" ? (
                  <div className="space-y-3">
                    <div>
                      <div className="mb-1 flex items-center justify-between">
                        <label className={labelClass} style={{ marginBottom: 0 }}>Customer Phone <span className="ml-1 font-normal normal-case text-emerald-700">(STK push)</span></label>
                        {payTarget?.phone && payForm.phone === payTarget.phone && (
                          <span className="text-[9px] font-semibold text-emerald-600 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5">From customer</span>
                        )}
                      </div>
                      <div className="flex gap-2">
                        <input className={`${inputClass} flex-1`} type="tel" value={payForm.phone}
                          onChange={(e) => setPayForm((f) => ({ ...f, phone: e.target.value }))} placeholder="e.g. 0712345678" />
                        <button type="button" onClick={sendStkPush}
                          disabled={stkPushing || !payForm.phone?.trim() || !Number(payForm.amount) || !payForm.job}
                          className="inline-flex shrink-0 items-center gap-1.5 border border-emerald-300 bg-emerald-50 px-3 text-xs font-bold text-emerald-700 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50">
                          <FaMobileAlt size={11} />{stkPushing ? "Sending…" : "Push"}
                        </button>
                      </div>
                      <p className="mt-0.5 text-[10px] text-slate-400">
                        {payForm.phone?.trim()
                          ? `Sends a KES ${Number(payForm.amount || 0).toLocaleString()} M-Pesa prompt to ${payForm.phone.trim()} — customer pays on their phone.`
                          : "Enter phone to enable STK push — customer gets a payment prompt instantly."}
                      </p>
                    </div>
                    <div>
                      <label className={labelClass}>M-Pesa Transaction Code</label>
                      <input className={inputClass} value={payForm.reference} onChange={(e) => setPayForm((f) => ({ ...f, reference: e.target.value }))} placeholder="e.g. QJK1234ABC — enter after customer pays" />
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className={labelClass}>Reference</label>
                    <input className={inputClass} value={payForm.reference} onChange={(e) => setPayForm((f) => ({ ...f, reference: e.target.value }))}
                      placeholder={payForm.method === "cash" ? "Receipt note (optional)" : "Bank / card reference"} />
                  </div>
                )}
              </form>
            )}
          </Modal>
        );
      })()}

      {/* ── Edit customer modal ─────────────────────────────────────────────── */}
      {editTarget && (
        <Modal title="Edit Customer" onClose={editModal.close}
          footer={
            <>
              <button type="button" onClick={editModal.close} className="border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
              <button type="submit" form="cw-edit-customer-form" disabled={editSaving}
                className="bg-[#0B3B2E] px-4 py-2 text-xs font-bold text-white hover:bg-[#0A3127] disabled:opacity-50">
                {editSaving ? "Saving…" : "Save Changes"}
              </button>
            </>
          }>
          <form id="cw-edit-customer-form" onSubmit={saveEdit} className="space-y-4">
            <DraftNotice draft={editModal.draft} />
            {(editTarget.plates || []).length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {editTarget.plates.map((p) => (
                  <span key={p} className="border border-slate-200 bg-[#F4F7F5] px-2.5 py-1 text-[10px] font-mono font-bold text-slate-700">{p}</span>
                ))}
              </div>
            )}
            <div>
              <label className={labelClass}>Full Name</label>
              <input className={inputClass} value={editForm.name} onChange={(e) => setEditForm((p) => ({ ...p, name: e.target.value }))} placeholder="e.g. John Kamau" autoFocus />
            </div>
            <div>
              <label className={labelClass}>Phone Number</label>
              <input className={inputClass} value={editForm.phone} onChange={(e) => setEditForm((p) => ({ ...p, phone: e.target.value }))} placeholder="e.g. 0712345678" type="tel" />
              <p className="mt-1 text-[10px] text-slate-400">Used for SMS notifications and customer lookup</p>
            </div>
          </form>
        </Modal>
      )}

      {/* ── SMS modal (single) ──────────────────────────────────────────────── */}
      {smsTarget && (
        <CwSmsModal
          target={{ _id: smsTarget._id, name: smsTarget.name, phone: smsTarget.phone || "" }}
          context="customer" onSend={sendSms} onClose={() => setSmsTarget(null)} sending={smsSending}
        />
      )}

      {/* ── Merge duplicates modal ──────────────────────────────────────────── */}
      {showMerge && (
        <MergeDuplicatesModal
          onClose={() => setShowMerge(false)}
          onDone={() => queryClient.invalidateQueries({ queryKey: ["cw-customers"] })}
        />
      )}
    </CarWashShell>
  );
}
