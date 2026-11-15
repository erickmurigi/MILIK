import React, { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSelector } from "react-redux";
import { FaRedoAlt } from "react-icons/fa";
import PropertySaleShell from "./PropertySaleShell";
import SaleFilterBar, { FilterDate } from "./SaleFilterBar";
import ListToolbar from "../../components/common/ListToolbar";
import AppSelect from "../../components/common/AppSelect";
import MilikTable from "../../components/common/MilikTable";
import SaleExportButton from "./SaleExportButton";
import { exportToExcel, money, shortDate } from "./salePrint";
import { fmtKES, saleApi, todayISO } from "../../services/propertySaleApi";
import { useTabState } from "../../hooks/useTabState";
import { useTerms } from "../../hooks/useTerm";
import { fmtDate } from "../../utils/dates";

// Agency commission earned on deposit-only deals that the payer (programme / developer owner) still
// owes, as of a date. Aging buckets only mean something when the payer has day terms — a payer with
// no terms just shows what's owed and for how long, never "overdue".
const R = "/sale/reports/commission-receivable";
const BUCKETS = [
  { key: "current", label: "Current" },
  { key: "d1_30", label: "1–30" },
  { key: "d31_60", label: "31–60" },
  { key: "d61_90", label: "61–90" },
  { key: "d90plus", label: "90+" },
];
const BUCKET_TONE = {
  current: "border-emerald-200 bg-emerald-50 text-emerald-700",
  d1_30: "border-amber-200 bg-amber-50 text-amber-700",
  d31_60: "border-orange-200 bg-orange-50 text-orange-700",
  d61_90: "border-rose-200 bg-rose-50 text-rose-600",
  d90plus: "border-rose-300 bg-rose-100 text-rose-700",
};
const termsLabel = (p) =>
  p.expectedPayment === "days" ? `${p.expectedPaymentDays} days`
    : p.expectedPayment === "on_buyer_completion" ? "On buyer completion" : "No terms";
const fmtLabel = (s) => (s || "").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

const cell = "px-3 py-1.5 border-r border-gray-100";
const moneyCell = `${cell} text-right font-mono tabular-nums`;

const COLUMNS = [
  { label: "Payer", width: "18%" },
  { label: "Terms", width: "10%" },
  { label: "Owed", align: "right", width: "10%" },
  { label: "On Account", align: "right", width: "9%" },
  { label: "Net", align: "right", width: "10%" },
  { label: "Oldest", width: "8%" },
  ...BUCKETS.map((b) => ({ label: b.label, align: "right", width: "7%" })),
];

const renderRow = (p) => {
  const days = p.expectedPayment === "days";
  return (
    <>
      <td className={`${cell} normal-case font-semibold text-slate-900`}>
        {p.owner?.fullName || "—"}
        {p.owner?.ownerNumber && <span className="ml-1.5 font-normal text-slate-500">· {p.owner.ownerNumber}</span>}
        <span className="ml-1.5 font-normal text-slate-500">· {p.commissions?.length || 0}</span>
      </td>
      <td className={`${cell} normal-case text-slate-600`}>{termsLabel(p)}</td>
      <td className={`${moneyCell} text-slate-800`}>{fmtKES(p.outstanding)}</td>
      <td className={`${moneyCell} text-slate-500`}>{fmtKES(p.onAccount)}</td>
      <td className={`${moneyCell} font-black text-slate-900`}>{fmtKES(p.net)}</td>
      <td className={`${cell} font-mono tabular-nums text-slate-500`}>{p.oldestEarnedAt ? fmtDate(p.oldestEarnedAt) : "—"}</td>
      {BUCKETS.map((b, i) => (
        <td key={b.key} className={`${i === BUCKETS.length - 1 ? "px-3 py-1.5" : cell} text-right font-mono tabular-nums ${days && b.key !== "current" && p.buckets?.[b.key] > 0 ? "font-bold text-rose-700" : "text-slate-600"}`}>
          {days ? (p.buckets?.[b.key] > 0 ? fmtKES(p.buckets[b.key]) : "—") : <span className="text-slate-300">—</span>}
        </td>
      ))}
    </>
  );
};

const commissionStatus = (p, c) => {
  if (p.expectedPayment === "on_buyer_completion") return <span className="border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[9px] font-black uppercase text-slate-600">Waiting on buyer</span>;
  if (p.expectedPayment === "days" && c.bucket) {
    const label = c.bucket === "current" ? "Not yet due" : `${BUCKETS.find((b) => b.key === c.bucket)?.label} days late`;
    return <span className={`border px-1.5 py-0.5 text-[9px] font-black uppercase ${BUCKET_TONE[c.bucket]}`}>{label}</span>;
  }
  return <span className="text-slate-500">{fmtLabel(c.collectionStatus)}</span>;
};

const renderExpanded = (p) => (
  <table className="w-full text-[10px] normal-case">
    <thead>
      <tr className="text-left text-slate-400">
        {["Commission", "Deal", "Buyer · Unit", "Earned", "Days Owed", p.expectedPayment === "days" ? "Due" : null, "Status"].filter(Boolean).map((h) => (
          <th key={h} className="pb-1 pr-4 font-black uppercase">{h}</th>
        ))}
        {["Receivable", "Received", "Outstanding"].map((h) => <th key={h} className="pb-1 pr-4 text-right font-black uppercase">{h}</th>)}
      </tr>
    </thead>
    <tbody>
      {(p.commissions || []).map((c) => (
        <tr key={c.commissionNumber} className="border-t border-slate-200">
          <td className="py-1 pr-4 font-mono text-slate-600">{c.commissionNumber}</td>
          <td className="py-1 pr-4">
            <span className="font-mono font-bold text-slate-800">{c.deal?.dealNumber || "—"}</span>
            {c.deal?.programmeReference && <span className="ml-1 text-slate-500">· {c.deal.programmeReference}</span>}
          </td>
          <td className="py-1 pr-4 text-slate-700">{c.buyer?.fullName || "—"}<span className="ml-1 text-slate-500">· {c.listing?.unitNumber || c.listing?.title || "—"}</span></td>
          <td className="py-1 pr-4 text-slate-500">{c.earnedAt ? fmtDate(c.earnedAt) : "—"}</td>
          <td className="py-1 pr-4 tabular-nums text-slate-700">{c.daysOwed}</td>
          {p.expectedPayment === "days" && <td className="py-1 pr-4 text-slate-500">{c.dueDate ? fmtDate(c.dueDate) : "—"}</td>}
          <td className="py-1 pr-4">{commissionStatus(p, c)}</td>
          <td className="py-1 pr-4 text-right font-mono tabular-nums text-slate-600">{fmtKES(c.receivableAmount)}</td>
          <td className="py-1 pr-4 text-right font-mono tabular-nums text-slate-600">{fmtKES(c.receivedAmount)}</td>
          <td className="py-1 pr-4 text-right font-mono font-bold tabular-nums text-slate-900">{fmtKES(c.outstanding)}</td>
        </tr>
      ))}
    </tbody>
  </table>
);

export default function SaleCommissionReceivable() {
  const T = useTerms("saleOwners");
  const biz = useSelector((s) => s.company?.currentCompany?._id);
  const [asOf, setAsOf] = useTabState(`${R}:asOf`, todayISO);
  const [owner, setOwner] = useTabState(`${R}:owner`, "");
  const [exporting, setExporting] = useState(false);

  const { data: ownersData } = useQuery({
    queryKey: ["sale-owners-ref", biz, "all"],
    queryFn: () => saleApi.listOwners({ business: biz, limit: 200 }),
    enabled: !!biz,
    staleTime: 5 * 60_000,
  });
  const ownerOptions = useMemo(() => (ownersData?.data ?? []).map((o) => ({ value: o._id, label: `${o.fullName}${o.ownerNumber ? ` (${o.ownerNumber})` : ""}` })), [ownersData]);

  const { data, isLoading, isFetching, isPlaceholderData, refetch } = useQuery({
    queryKey: ["sale-commission-receivable", biz, asOf, owner],
    queryFn: () => saleApi.getCommissionReceivable({ business: biz, ...(asOf && { asOf }), ...(owner && { owner }) }),
    enabled: !!biz,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey?.[1] === biz ? prev : undefined),
    staleTime: 60_000,
  });
  const rows = useMemo(() => (data?.payers ?? []).map((p) => ({ ...p, _id: p.owner?._id })), [data]);
  const totals = data?.totals ?? {};

  const exportReport = async () => {
    setExporting(true);
    const flat = rows.flatMap((p) => (p.commissions || []).map((c) => ({ p, c })));
    await exportToExcel([
      { label: "Payer", value: (r) => r.p.owner?.fullName || "" },
      { label: "Terms", value: (r) => termsLabel(r.p) },
      { label: "Commission", value: (r) => r.c.commissionNumber },
      { label: "Deal", value: (r) => r.c.deal?.dealNumber || "" },
      { label: "Programme Ref", value: (r) => r.c.deal?.programmeReference || "" },
      { label: "Buyer", value: (r) => r.c.buyer?.fullName || "" },
      { label: "Unit", value: (r) => r.c.listing?.unitNumber || r.c.listing?.title || "" },
      { label: "Earned", value: (r) => shortDate(r.c.earnedAt) },
      { label: "Days Owed", value: (r) => r.c.daysOwed },
      { label: "Due", value: (r) => (r.c.dueDate ? shortDate(r.c.dueDate) : "") },
      { label: "Receivable (KES)", value: (r) => money(r.c.receivableAmount) },
      { label: "Received (KES)", value: (r) => money(r.c.receivedAmount) },
      { label: "Outstanding (KES)", value: (r) => money(r.c.outstanding) },
    ], flat, `commission-owed-${asOf || todayISO()}`);
    setExporting(false);
  };

  return (
    <PropertySaleShell>
      <div className="flex h-full flex-col gap-1.5">
        <SaleFilterBar
          onReset={owner || asOf !== todayISO() ? () => { setOwner(""); setAsOf(todayISO()); } : undefined}
          trailing={
            <>
              <SaleExportButton onClick={exportReport} busy={exporting} disabled={isLoading || !rows.length} />
              <ListToolbar.Button variant="outline" onClick={() => refetch()}>
                <FaRedoAlt size={7} className={isFetching ? "animate-spin" : ""} /> Refresh
              </ListToolbar.Button>
            </>
          }
        >
          <span className="shrink-0 text-[10px] font-bold text-slate-500">As of</span>
          <FilterDate value={asOf} onChange={(e) => setAsOf(e.target.value)} title="As of" />
          <AppSelect value={owner} onChange={(v) => setOwner(v ?? "")} options={ownerOptions} placeholder={`All ${T.saleOwners}`} clearable compact searchable />
        </SaleFilterBar>

        <div className="grid shrink-0 grid-cols-3 gap-px border border-slate-200 bg-slate-200">
          {[["Total owed", totals.outstanding], ["On account (unmatched)", totals.onAccount], ["Net owed", totals.net]].map(([k, v]) => (
            <div key={k} className="bg-white px-3 py-2">
              <div className="text-[9px] font-black uppercase tracking-wider text-slate-400">{k}</div>
              <div className="font-mono text-base font-black tabular-nums text-slate-900">{fmtKES(v)}</div>
            </div>
          ))}
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden border border-slate-200 bg-white">
          <MilikTable
            columns={COLUMNS}
            rows={rows}
            loading={isLoading}
            refreshing={isPlaceholderData}
            empty="Nothing owed — no earned commissions are waiting for payment."
            minWidth={1100}
            renderRow={renderRow}
            renderExpanded={renderExpanded}
            renderFooter={() => (
              <>
                <td className="px-3 py-1.5 border-r border-slate-200 text-[10px] uppercase tracking-wide text-slate-500">Total</td>
                <td className="px-3 py-1.5 border-r border-slate-200" />
                <td className="px-3 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums">{fmtKES(totals.outstanding)}</td>
                <td className="px-3 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums">{fmtKES(totals.onAccount)}</td>
                <td className="px-3 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums">{fmtKES(totals.net)}</td>
                <td colSpan={1 + BUCKETS.length} className="px-3 py-1.5" />
              </>
            )}
          />
        </div>
      </div>
    </PropertySaleShell>
  );
}
