import React, { useCallback, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSelector } from "react-redux";
import { toast } from "react-toastify";
import { FaBan, FaChevronDown, FaFilter, FaMoneyBillWave, FaRedoAlt } from "react-icons/fa";
import PropertySaleShell from "./PropertySaleShell";
import SaleFilterBar, { FilterSearch, FilterDateRange } from "./SaleFilterBar";
import ListToolbar from "../../components/common/ListToolbar";
import PaginationBar from "../../components/PaginationBar";
import Modal from "../../components/common/Modal";
import { fmtKES, saleApi, todayISO } from "../../services/propertySaleApi";
import useDebounce from "../../hooks/useDebounce";
import { useTabState } from "../../hooks/useTabState";
import { useTerms } from "../../hooks/useTerm";
import AppSelect from "../../components/common/AppSelect";
import SalePrintButton from "./SalePrintButton";
import SaleExportButton from "./SaleExportButton";
import { exportAfterFetch, fetchAllPages, money, printAfterFetch } from "./salePrint";
import { fmtDate } from "../../utils/dates";
import MilikTable from "../../components/common/MilikTable";
import { inputClass, labelClass } from "../../utils/formStyles";
import CurrencyInput from "../../components/common/CurrencyInput";
import { CollectionStatusChip, ReasonModal } from "./SaleDepositOnly";
import { COLLECTION_STATUS_LABEL, commissionOutstanding, isDepositOnlyCommission } from "./SaleProjectShared";

// The company's own agency commission for selling on an owner's behalf — structurally parallel to
// Broker Commissions but simpler: no WHT, and no manual approve/pay/reverse action exists, since this
// is the company's own recognized revenue, never disbursed to a third party (SaleOwnerCommission has no
// "paid" status at all). Immediate (non-staged) commissions are auto-recognized in full at deal
// creation; staged ones accrue tier-by-tier automatically as the buyer pays. A later edit to the
// company's agency rate (Settings > Commission Defaults) resyncs every still-open commission here
// automatically — no manual action needed, nothing to do on this page but watch the numbers update.
const STATUS_BADGE = {
  pending:   "border-amber-200 bg-amber-50 text-amber-700",
  approved:  "border-blue-200 bg-blue-50 text-blue-700",
  cancelled: "border-rose-200 bg-rose-50 text-rose-600",
};
// There is no manual approval step for an agency commission — "pending"/"approved" here only ever mean
// "still accruing" vs "fully recognized," flipped automatically as the buyer pays (or instantly, for an
// immediate/non-staged one). Displaying the raw enum words would wrongly suggest someone has to click
// something, the way they do on the Broker Commissions page — so this page shows its own wording instead.
const AGENCY_STATUS_LABEL = { pending: "Accruing", approved: "Recognized", cancelled: "Cancelled" };
const PAGE_SIZE = 50;
const fmtLabel = (s) => (s || "").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const AGENCY_STATUS_OPTIONS = ["pending", "approved", "cancelled"].map((s) => ({ value: s, label: AGENCY_STATUS_LABEL[s] }));
// Deposit-only collection filter ("earned,partly_paid" = everything still owed by the payer)
const COLLECTION_FILTER_OPTIONS = [
  { value: "earned,partly_paid", label: "Still owed" },
  ...["not_earned", "earned", "partly_paid", "paid", "written_off"].map((s) => ({ value: s, label: COLLECTION_STATUS_LABEL[s] })),
];

const tierProgress = (c) => {
  if (!c.releaseSchedule?.length) return null;
  const totalTiers = c.releaseSchedule.length;
  const releasedCount = c.tierReleases?.length || 0;
  const commissionAmount = Number(c.commissionAmount || 0);
  const releasedAmount = Number(c.releasedAmount || 0);
  const pct = commissionAmount > 0 ? Math.round((releasedAmount / commissionAmount) * 100) : 0;
  return { totalTiers, releasedCount, pct };
};

const agencyCols = (T) => [
  { label: "Comm. No.", width: "10%" },
  { label: T.saleOwner, width: "13%" },
  { label: T.saleDeal, width: "8%" },
  { label: "Property", width: "12%" },
  { label: "Rate", width: "6%" },
  { label: "Amount", align: "right", width: "11%" },
  { label: "Status", width: "13%" },
  { label: "Collection", width: "14%" },
  { label: "Advocate Payout", width: "11%" },
];

// Deposit-only: an earned commission the programme still owes something on — the only kind that can be written off
const canWriteOff = (c) => isDepositOnlyCommission(c) && ["earned", "partly_paid"].includes(c.collectionStatus) && commissionOutstanding(c) > 0.01;

const renderAgencyRow = (c) => (
  <>
    <td className="px-3 py-1.5 font-mono font-black text-[#0B3B2E] border-r border-gray-100">{c.commissionNumber}</td>
    <td className="px-3 py-1.5 font-bold text-slate-800 border-r border-gray-100">{c.owner?.fullName || "—"}</td>
    <td className="px-3 py-1.5 font-mono font-black text-slate-700 border-r border-gray-100">{c.deal?.dealNumber || "—"}</td>
    <td className="max-w-[160px] truncate px-3 py-1.5 text-slate-500 border-r border-gray-100">{c.listing?.title || c.listing?.listingNumber || "—"}</td>
    <td className="px-3 py-1.5 font-black text-[#0B3B2E] border-r border-gray-100">
      {c.commissionRate}{c.commissionType === "percentage" ? "%" : " KES"}
    </td>
    <td className="px-3 py-1.5 border-r border-gray-100 text-right font-mono font-black tabular-nums text-slate-900">{fmtKES(c.commissionAmount)}</td>
    <td className="px-3 py-1.5 border-r border-gray-100">
      <div className="inline-flex flex-nowrap items-center gap-1">
        <span className={`inline-block border px-1.5 py-0.5 text-[9px] font-black uppercase ${STATUS_BADGE[c.status] || "border-slate-200 bg-slate-50 text-slate-600"}`}>
          {AGENCY_STATUS_LABEL[c.status] || c.status}
        </span>
        {(() => {
          const tp = tierProgress(c);
          if (!tp) return null;
          return (
            <span className="inline-block whitespace-nowrap border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[9px] font-black uppercase text-slate-500">
              {tp.releasedCount}/{tp.totalTiers} tiers · {tp.pct}%
            </span>
          );
        })()}
      </div>
    </td>
    <td className="px-3 py-1.5 border-r border-gray-100">
      {isDepositOnlyCommission(c) ? (
        <div className="inline-flex flex-nowrap items-center gap-1">
          <CollectionStatusChip status={c.collectionStatus} />
          {["earned", "partly_paid"].includes(c.collectionStatus) && (
            <span className="whitespace-nowrap font-mono text-[10px] font-bold tabular-nums text-rose-700">{fmtKES(commissionOutstanding(c))}</span>
          )}
        </div>
      ) : (
        <span className="text-[10px] text-slate-300">—</span>
      )}
    </td>
    <td className="px-3 py-1.5">
      {/* Only a deal funded via advocate trust ever gets here (deferredAmount === 0 otherwise) — the
          company's own income recognition on it waits for the advocate to actually hand the cash over. */}
      {Number(c.deferredAmount || 0) > 0 ? (
        c.agencyOutstanding > 0.01 ? (
          <span className="inline-block whitespace-nowrap border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[9px] font-black uppercase text-rose-600">
            {fmtKES(c.agencyOutstanding)} owed
          </span>
        ) : (
          <span className="inline-block whitespace-nowrap border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[9px] font-black uppercase text-emerald-700">
            Paid by Advocate
          </span>
        )
      ) : (
        <span className="text-[10px] text-slate-300">—</span>
      )}
    </td>
  </>
);

// Deposit-only: what the programme owes (commission + VAT), what it has paid, and any write-off
const DepositOnlyCollectionDetail = ({ c }) => (
  <div className="mb-2 grid max-w-3xl grid-cols-2 gap-x-6 gap-y-0.5 text-[10px] sm:grid-cols-4">
    <div><span className="text-slate-400">Commission: </span><span className="font-bold text-slate-700">{fmtKES(c.commissionAmount)}</span></div>
    <div><span className="text-slate-400">VAT{c.vatRate ? ` ${c.vatRate}%` : ""}: </span><span className="font-bold text-slate-700">{fmtKES(c.vatAmount || 0)}</span></div>
    <div><span className="text-slate-400">Receivable: </span><span className="font-bold text-slate-900">{fmtKES(c.receivableAmount || 0)}</span></div>
    <div><span className="text-slate-400">Received: </span><span className="font-bold text-emerald-700">{fmtKES(c.receivedAmount || 0)}</span></div>
    {Number(c.writtenOffAmount || 0) > 0 && (
      <div><span className="text-slate-400">Written off: </span><span className="font-bold text-rose-600">{fmtKES(c.writtenOffAmount)}</span></div>
    )}
    <div><span className="text-slate-400">Outstanding: </span><span className="font-bold text-slate-900">{fmtKES(commissionOutstanding(c))}</span></div>
    <div><span className="text-slate-400">Earned: </span><span className="font-bold text-slate-700">{c.earnedAt ? fmtDate(c.earnedAt) : "Not yet — deposit not complete"}</span></div>
    {c.writeOff?.reason && (
      <div className="col-span-2 sm:col-span-4"><span className="text-slate-400">Won't be paid{c.writeOff.at ? ` (${fmtDate(c.writeOff.at)})` : ""}: </span><span className="text-slate-700">{c.writeOff.reason}</span></div>
    )}
  </div>
);

const renderAgencyExpanded = (c) => {
  if (isDepositOnlyCommission(c)) return <DepositOnlyCollectionDetail c={c} />;
  if (!c.releaseSchedule?.length) {
    return <div className="text-[10px] text-slate-400">Single release — this commission has no staged tiers.</div>;
  }
  return (
    <table className="w-full max-w-xl text-[10px]">
      <thead>
        <tr className="text-left text-slate-400">
          <th className="pb-1 pr-4 font-black uppercase">Threshold</th>
          <th className="pb-1 pr-4 font-black uppercase">Release %</th>
          <th className="pb-1 pr-4 text-right font-black uppercase">Amount</th>
          <th className="pb-1 pr-4 font-black uppercase">Status</th>
          <th className="pb-1 font-black uppercase">Released</th>
        </tr>
      </thead>
      <tbody>
        {c.releaseSchedule.map((tier, i) => {
          const released = (c.tierReleases || []).find((tr) => tr.thresholdPct === tier.thresholdPct);
          return (
            <tr key={i} className="border-t border-slate-200">
              <td className="py-1 pr-4 font-bold text-slate-700">{tier.thresholdPct}% paid</td>
              <td className="py-1 pr-4 text-slate-600">{tier.releasePct}%</td>
              <td className="py-1 pr-4 text-right font-mono font-bold text-slate-700">{released ? fmtKES(released.amount) : "—"}</td>
              <td className="py-1 pr-4">
                {/* "Status" here is the TIER's own, not the commission's pending/approved/cancelled
                    lifecycle — never the word "pending" again for an unreached tier, to avoid reading
                    as if the commission itself were unapproved. */}
                {released ? (
                  <span className="border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[9px] font-black text-emerald-700">RELEASED</span>
                ) : (
                  <span className="border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[9px] font-black text-slate-400">UPCOMING</span>
                )}
              </td>
              <td className="py-1 text-slate-500">{released?.accruedAt ? fmtDate(released.accruedAt) : "—"}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
};

// Settles how much of this commission's deferred (trust-funded) income the advocate has actually paid
// over — recognizes 4430 income and clears the matching slice of the deal's trust receivable in one
// posting (propertySaleAccountingService.postAgencyCommissionPayout). One commission at a time, same
// deliberately-simple pattern as the broker Payout modal.
function AgencyPayoutModal({ commission, cashbookOptions, saving, onClose, onSubmit }) {
  const [form, setForm] = useState({ amount: String(commission.agencyOutstanding), date: todayISO(), cashbook: "", reference: "", notes: "" });
  return (
    <Modal
      title={`Advocate Payout — ${commission.commissionNumber}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="border border-slate-200 bg-white px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
          <button type="button" onClick={() => onSubmit(form)} disabled={saving} className="bg-[#0B3B2E] px-4 py-1.5 text-xs font-black text-white hover:bg-[#0A3127] disabled:opacity-60">
            {saving ? "Saving…" : "Confirm Payout"}
          </button>
        </>
      }
    >
      <div className="mb-3 grid grid-cols-2 gap-px border border-slate-200 bg-slate-200 text-center">
        <div className="bg-slate-50 px-3 py-2">
          <div className="text-[9px] font-black uppercase tracking-wider text-slate-400">Owner</div>
          <div className="text-sm font-black text-slate-800">{commission.owner?.fullName || "—"}</div>
        </div>
        <div className="bg-emerald-50 px-3 py-2">
          <div className="text-[9px] font-black uppercase tracking-wider text-emerald-600">Outstanding</div>
          <div className="text-sm font-black text-emerald-800">{fmtKES(commission.agencyOutstanding)}</div>
        </div>
      </div>
      <div className="flex flex-col gap-3">
        <div>
          <label className={labelClass}>Amount Received Now</label>
          <CurrencyInput value={form.amount} onChange={(e) => setForm((p) => ({ ...p, amount: e.target.value }))} inputClassName={inputClass.replace("px-3", "pl-10 pr-3")} />
        </div>
        <div>
          <label className={labelClass}>Date</label>
          <input type="date" value={form.date} onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))} className={inputClass} />
        </div>
        <div>
          <AppSelect label="Received Into" value={form.cashbook} onChange={(v) => setForm((p) => ({ ...p, cashbook: v ?? "" }))} options={cashbookOptions} placeholder="Cashbook…" size="md" clearable />
        </div>
        <div>
          <label className={labelClass}>Reference</label>
          <input value={form.reference} onChange={(e) => setForm((p) => ({ ...p, reference: e.target.value }))} className={inputClass} placeholder="e.g. M-Pesa ref, EFT reference…" />
        </div>
        <div>
          <label className={labelClass}>Notes</label>
          <input value={form.notes} onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))} className={inputClass} />
        </div>
      </div>
    </Modal>
  );
}

const SaleAgencyCommissions = () => {
  const T = useTerms("saleOwner", "saleOwners", "saleDeal", "saleDeals");
  const agencyColumns = useMemo(() => agencyCols(T), [T]);
  const queryClient    = useQueryClient();
  const currentCompany = useSelector((s) => s.company?.currentCompany);
  const biz            = currentCompany?._id;

  const [statusFilter, setStatusFilter] = useTabState("/sale/agency-commissions:statusFilter", "");
  const [search,       setSearch]       = useTabState("/sale/agency-commissions:search", "");
  const debouncedSearch = useDebounce(search, 400);
  const [ownerFilt,    setOwnerFilt]    = useTabState("/sale/agency-commissions:ownerFilt", "");
  const [dealFilt,     setDealFilt]     = useTabState("/sale/agency-commissions:dealFilt", "");
  // deposit-only collection status ("" = all, including full-price commissions)
  const [collectionFilt, setCollectionFilt] = useTabState("/sale/agency-commissions:collectionFilt", "");
  const [dateFrom,     setDateFrom]     = useTabState("/sale/agency-commissions:dateFrom", "");
  const [dateTo,       setDateTo]       = useTabState("/sale/agency-commissions:dateTo", "");
  const [page,         setPage]         = useTabState("/sale/agency-commissions:page", 1);
  const [pageSize,     setPageSize]     = useTabState("/sale/agency-commissions:pageSize", PAGE_SIZE);
  const [showStatusMenu, setShowStatusMenu] = useState(false);
  const statusBtnRef = useRef(null);
  const [showPayout, setShowPayout] = useState(null);
  const [paySaving, setPaySaving] = useState(false);
  const [writingOff, setWritingOff] = useState(null);
  const [writeOffSaving, setWriteOffSaving] = useState(false);

  const { data: ownersData } = useQuery({
    queryKey: ["sale-owners-ref", biz, "all"],
    queryFn:  () => saleApi.listOwners({ business: biz, limit: 200 }),
    enabled:  !!biz,
    staleTime: 5 * 60_000,
  });
  const { data: dealsData } = useQuery({
    queryKey: ["sale-deals-ref", biz],
    queryFn:  () => saleApi.listDeals({ business: biz, limit: 200 }),
    enabled:  !!biz,
    staleTime: 5 * 60_000,
  });
  const { data: cashbookAccounts = [] } = useQuery({
    queryKey: ["sale-cashbook-accounts", biz],
    queryFn:  () => saleApi.listCashbookAccounts({ business: biz }),
    enabled:  !!biz,
    staleTime: 10 * 60_000,
  });
  const cashbookOptions = useMemo(() => cashbookAccounts.map((a) => ({ value: a._id, label: `${a.code ? `${a.code} — ` : ""}${a.name}` })), [cashbookAccounts]);
  const ownersRef = useMemo(() => ownersData?.data ?? [], [ownersData]);
  const dealsRef  = useMemo(() => dealsData?.data  ?? [], [dealsData]);

  const { data, isLoading: loading, isFetching, isPlaceholderData } = useQuery({
    queryKey: ["sale-owner-commissions", biz, statusFilter, debouncedSearch, ownerFilt, dealFilt, collectionFilt, dateFrom, dateTo, page, pageSize],
    queryFn:  () => saleApi.listOwnerCommissions({
      business: biz, limit: pageSize, page,
      ...(statusFilter && { status:  statusFilter }),
      ...(collectionFilt && { collectionStatus: collectionFilt }),
      ...(debouncedSearch && { search: debouncedSearch }),
      ...(ownerFilt    && { ownerId: ownerFilt }),
      ...(dealFilt     && { dealId:  dealFilt }),
      ...(dateFrom     && { dateFrom }),
      ...(dateTo       && { dateTo }),
    }),
    enabled:  !!biz,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey?.[1] === biz ? prev : undefined),
    staleTime: 30_000,
  });

  const commissions = useMemo(() => data?.data ?? [], [data]);
  const total       = data?.total  ?? 0;
  const commStats   = data?.stats  ?? null;
  const totalPages  = Math.max(1, Math.ceil(total / pageSize));

  const invalidate = useCallback(() => queryClient.invalidateQueries({ queryKey: ["sale-owner-commissions", biz] }), [queryClient, biz]);

  const handlePayout = async (payForm) => {
    const amount = Number(payForm.amount);
    if (!Number.isFinite(amount) || amount <= 0) return toast.warning("Enter an amount greater than 0");
    if (amount > showPayout.agencyOutstanding) return toast.warning(`Amount cannot exceed the outstanding balance of ${fmtKES(showPayout.agencyOutstanding)}`);
    setPaySaving(true);
    try {
      await saleApi.createAgencyCommissionPayout({
        business: biz, advocate: showPayout.trustAdvocate,
        allocations: [{ ownerCommission: showPayout._id, amount }],
        date: payForm.date, cashbook: payForm.cashbook || undefined,
        reference: payForm.reference, notes: payForm.notes,
      });
      invalidate();
      setShowPayout(null);
      toast.success("Advocate payout recorded");
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to record payout");
    } finally {
      setPaySaving(false);
    }
  };

  const handleWriteOff = async (reason, date) => {
    if (!writingOff) return;
    setWriteOffSaving(true);
    try {
      await saleApi.writeOffOwnerCommission(writingOff._id, { reason, date });
      await Promise.all([
        invalidate(),
        queryClient.invalidateQueries({ queryKey: ["deal-detail-owner-commission"] }),
        queryClient.invalidateQueries({ queryKey: ["sale-dashboard"] }),
      ]);
      setWritingOff(null);
      toast.success("Commission marked as won't be paid");
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to write off commission");
    } finally {
      setWriteOffSaving(false);
    }
  };

  const renderAgencyActions = useCallback((c) => {
    const payout = Number(c.deferredAmount || 0) > 0 && c.agencyOutstanding > 0.01;
    const writeOff = canWriteOff(c);
    if (!payout && !writeOff) return null;
    return (
      <div className="inline-flex items-center gap-1">
        {payout && (
          <button type="button" onClick={() => setShowPayout(c)} title="Record what the advocate has paid over" className="border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-emerald-700 hover:bg-emerald-100">
            <FaMoneyBillWave className="text-[8px]" />
          </button>
        )}
        {writeOff && (
          <button type="button" onClick={() => setWritingOff(c)} title="Won't be paid — write off the unpaid balance" className="p-1 text-red-600 hover:bg-red-50 hover:text-red-800">
            <FaBan size={11} />
          </button>
        )}
      </div>
    );
  }, []);

  const buildReportFilters = () => ({
    business: biz,
    ...(statusFilter && { status: statusFilter }),
    ...(collectionFilt && { collectionStatus: collectionFilt }),
    ...(debouncedSearch && { search: debouncedSearch }),
    ...(ownerFilt && { ownerId: ownerFilt }),
    ...(dealFilt && { dealId: dealFilt }),
    ...(dateFrom && { dateFrom }),
    ...(dateTo && { dateTo }),
  });
  const reportColumns = [
    { label: "Comm. No.", value: (c) => c.commissionNumber },
    { label: T.saleOwner, value: (c) => c.owner?.fullName || "—" },
    { label: T.saleDeal, value: (c) => c.deal?.dealNumber || "—" },
    { label: "Property", value: (c) => c.listing?.title || c.listing?.listingNumber || "—" },
    { label: "Rate", value: (c) => `${c.commissionRate}${c.commissionType === "percentage" ? "%" : " KES"}` },
    { label: "Amount (KES)", align: "right", value: (c) => money(c.commissionAmount) },
    { label: "Status", value: (c) => AGENCY_STATUS_LABEL[c.status] || c.status },
    { label: "Collection", value: (c) => (isDepositOnlyCommission(c) ? `${COLLECTION_STATUS_LABEL[c.collectionStatus] || c.collectionStatus}${["earned", "partly_paid"].includes(c.collectionStatus) ? ` · ${money(commissionOutstanding(c))} due` : ""}` : "—") },
  ];

  const ownerFilterOptions = useMemo(() => ownersRef.map((o) => ({ value: o._id, label: `${o.fullName}${o.ownerNumber ? ` (${o.ownerNumber})` : ""}` })), [ownersRef]);
  const dealFilterOptions  = useMemo(() => dealsRef.map((d) => ({ value: d._id, label: `${d.dealNumber}${d.listing?.title ? ` — ${d.listing.title}` : ""}` })), [dealsRef]);

  const [printing, setPrinting] = useState(false);
  const printReport = async () => {
    setPrinting(true);
    const described = [
      statusFilter && `Status: ${AGENCY_STATUS_LABEL[statusFilter] || fmtLabel(statusFilter)}`,
      ownerFilt && ownerFilterOptions.find((o) => o.value === ownerFilt)?.label,
      dealFilt && dealFilterOptions.find((o) => o.value === dealFilt)?.label,
      (dateFrom || dateTo) && `${dateFrom ? fmtDate(dateFrom) : "…"} – ${dateTo ? fmtDate(dateTo) : "…"}`,
      debouncedSearch && `Search: ${debouncedSearch}`,
    ].filter(Boolean);
    await printAfterFetch(() => fetchAllPages(saleApi.listOwnerCommissions, buildReportFilters()), ({ rows }) => ({
      title: "Agency Commissions",
      subtitle: described.join(" · ") || "All agency commissions",
      company: currentCompany,
      summaryItems: ["pending", "approved", "cancelled"].map((k) => [AGENCY_STATUS_LABEL[k], `${money(commStats?.[k]?.amount)} (${commStats?.[k]?.count ?? 0})`]),
      columns: reportColumns,
      rows,
      totalsRow: ["TOTAL", `${rows.length} commissions`, "", "", "", money(rows.reduce((s, c) => s + Number(c.commissionAmount || 0), 0)), "", ""],
    }));
    setPrinting(false);
  };

  const [exporting, setExporting] = useState(false);
  const exportReport = async () => {
    setExporting(true);
    await exportAfterFetch(() => fetchAllPages(saleApi.listOwnerCommissions, buildReportFilters()), ({ rows }) => ({
      filename: "agency-commissions",
      columns: reportColumns,
      rows,
    }));
    setExporting(false);
  };

  const resetFilters = () => { setSearch(""); setStatusFilter(""); setOwnerFilt(""); setDealFilt(""); setCollectionFilt(""); setDateFrom(""); setDateTo(""); setPage(1); };
  const activeFilterCount = [search, statusFilter, ownerFilt, dealFilt, collectionFilt, dateFrom, dateTo].filter(Boolean).length;

  return (
    <PropertySaleShell>
      <div className="flex h-full flex-col gap-1.5">

        {/* Filter bar */}
        <SaleFilterBar
          onReset={resetFilters}
          activeCount={activeFilterCount}
          trailing={
            <>
              <SalePrintButton onClick={printReport} busy={printing} disabled={loading || total === 0} />
              <SaleExportButton onClick={exportReport} busy={exporting} disabled={loading || total === 0} />
              <ListToolbar.Button variant="outline" onClick={invalidate}>
                <FaRedoAlt size={7} className={isFetching ? "animate-spin" : ""} /> Refresh
              </ListToolbar.Button>
            </>
          }
        >
          <FilterSearch
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            placeholder={`${T.saleOwner}, ${T.saleDeal.toLowerCase()}, comm. no.`}
          />
          <div className="relative">
            <ListToolbar.Button
              ref={statusBtnRef}
              icon={FaFilter}
              variant={statusFilter ? "dark" : "outline"}
              onClick={() => setShowStatusMenu((o) => !o)}
            >
              {statusFilter ? `${AGENCY_STATUS_LABEL[statusFilter] || fmtLabel(statusFilter)}: ${commStats?.[statusFilter]?.count ?? 0}` : "All Statuses"}
              <FaChevronDown size={7} />
            </ListToolbar.Button>
            <ListToolbar.Menu open={showStatusMenu} onClose={() => setShowStatusMenu(false)} anchorRef={statusBtnRef} width="w-56">
              <ListToolbar.MenuItem onClick={() => { setStatusFilter(""); setPage(1); setShowStatusMenu(false); }} className={!statusFilter ? "bg-[#F1F6F3] font-bold text-[#0B3B2E]" : ""}>
                All Statuses
              </ListToolbar.MenuItem>
              {AGENCY_STATUS_OPTIONS.map(({ value: s, label }) => {
                const stat = commStats?.[s];
                const active = statusFilter === s;
                return (
                  <ListToolbar.MenuItem
                    key={s}
                    onClick={() => { setStatusFilter(s); setPage(1); setShowStatusMenu(false); }}
                    className={`justify-between ${active ? "bg-[#F1F6F3] font-bold text-[#0B3B2E]" : ""}`}
                  >
                    <span>{label}</span>
                    <span className="font-mono text-slate-400">{stat ? `${fmtKES(stat.amount)} (${stat.count})` : "—"}</span>
                  </ListToolbar.MenuItem>
                );
              })}
            </ListToolbar.Menu>
          </div>
          <AppSelect
            value={ownerFilt}
            onChange={(v) => { setOwnerFilt(v ?? ""); setPage(1); }}
            options={ownerFilterOptions}
            placeholder={`All ${T.saleOwners}`} clearable compact searchable
          />
          <AppSelect
            value={dealFilt}
            onChange={(v) => { setDealFilt(v ?? ""); setPage(1); }}
            options={dealFilterOptions}
            placeholder={`All ${T.saleDeals}`} clearable compact searchable
          />
          <AppSelect
            value={collectionFilt}
            onChange={(v) => { setCollectionFilt(v ?? ""); setPage(1); }}
            options={COLLECTION_FILTER_OPTIONS}
            placeholder="All collection" clearable compact
          />
          <FilterDateRange
            from={dateFrom} to={dateTo}
            onFromChange={(e) => { setDateFrom(e.target.value); setPage(1); }}
            onToChange={(e) => { setDateTo(e.target.value); setPage(1); }}
          />
        </SaleFilterBar>

        {/* Table */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden border border-slate-200 bg-white">
          <MilikTable
            columns={agencyColumns}
            rows={commissions}
            loading={loading}
            refreshing={isPlaceholderData}
            empty="No agency commissions found."
            minWidth={900}
            renderRow={renderAgencyRow}
            renderExpanded={renderAgencyExpanded}
            renderActions={renderAgencyActions}
          />

          <PaginationBar
            page={page}
            pages={totalPages}
            total={total}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(s) => { setPageSize(s); setPage(1); }}
            loading={isFetching}
            label="agency commissions"
          />
        </div>
      </div>

      {writingOff && (
        <ReasonModal
          title={`Won't Be Paid — ${writingOff.commissionNumber}`}
          message={`Write off the ${fmtKES(commissionOutstanding(writingOff))} the ${T.saleOwner.toLowerCase()} still owes on this commission. Use this only when the programme will not pay it.`}
          confirmText="Write Off"
          dateLabel="Write-off date"
          placeholder="e.g. programme rejected the claim"
          saving={writeOffSaving}
          onClose={() => setWritingOff(null)}
          onConfirm={handleWriteOff}
        />
      )}

      {showPayout && (
        <AgencyPayoutModal commission={showPayout} cashbookOptions={cashbookOptions} saving={paySaving} onClose={() => setShowPayout(null)} onSubmit={handlePayout} />
      )}
    </PropertySaleShell>
  );
};

export default SaleAgencyCommissions;
