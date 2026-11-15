import React, { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSelector } from "react-redux";
import { FaRedoAlt } from "react-icons/fa";
import PropertySaleShell from "./PropertySaleShell";
import SaleFilterBar from "./SaleFilterBar";
import ListToolbar from "../../components/common/ListToolbar";
import AppSelect from "../../components/common/AppSelect";
import MilikTable from "../../components/common/MilikTable";
import SaleExportButton from "./SaleExportButton";
import { exportToExcel, money } from "./salePrint";
import { fmtKES, SALE_MONTHS, saleApi } from "../../services/propertySaleApi";
import { useTabState } from "../../hooks/useTabState";
import { useTerms } from "../../hooks/useTerm";

// Per month: agency commission earned on deposit-only deals (when the deposit completed) against what
// payers actually settled (received + tax they withheld), plus write-offs. The bar column is a plain
// CSS comparison — earned+VAT (green) vs settled (orange), scaled to the year's busiest month.
const R = "/sale/reports/commission-earned-vs-received";
const currentYear = new Date().getFullYear();
const YEAR_OPTS = Array.from({ length: 6 }, (_, i) => String(currentYear - i)).map((y) => ({ value: y, label: y }));

const cell = "px-3 py-1.5 border-r border-gray-100 text-right font-mono tabular-nums";
const ft = "px-3 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums";
const COLUMNS = [
  { label: "Month", width: "11%" },
  { label: "Deals", align: "right", width: "6%" },
  { label: "Earned", align: "right", width: "12%" },
  { label: "VAT", align: "right", width: "10%" },
  { label: "Received", align: "right", width: "12%" },
  { label: "WHT", align: "right", width: "10%" },
  { label: "Written Off", align: "right", width: "10%" },
  { label: "Earned vs Settled", width: "29%" },
];
const dash = (v) => (Number(v) ? fmtKES(v) : "—");

export default function SaleCommissionEarnedVsReceived() {
  const T = useTerms("saleOwners");
  const biz = useSelector((s) => s.company?.currentCompany?._id);
  const [year, setYear] = useTabState(`${R}:year`, String(currentYear));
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
    queryKey: ["sale-commission-earned-vs-received", biz, year, owner],
    queryFn: () => saleApi.getCommissionEarnedVsReceived({ business: biz, year, ...(owner && { owner }) }),
    enabled: !!biz,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey?.[1] === biz ? prev : undefined),
    staleTime: 60_000,
  });
  const totals = data?.totals ?? {};
  const rows = useMemo(() => {
    const byMonth = new Map((data?.months ?? []).map((m) => [Number(m.month), m]));
    return SALE_MONTHS.map((label, i) => ({ ...(byMonth.get(i + 1) || {}), _id: i + 1, label }));
  }, [data]);
  const scale = useMemo(
    () => Math.max(1, ...rows.map((m) => Math.max(Number(m.commissionEarned || 0) + Number(m.vat || 0), Number(m.cleared || 0)))),
    [rows]
  );

  const exportReport = async () => {
    setExporting(true);
    await exportToExcel([
      { label: "Month", value: (m) => m.label },
      { label: "Deals", value: (m) => m.deals ?? 0 },
      { label: "Earned (KES)", value: (m) => money(m.commissionEarned) },
      { label: "VAT (KES)", value: (m) => money(m.vat) },
      { label: "Received (KES)", value: (m) => money(m.received) },
      { label: "WHT (KES)", value: (m) => money(m.wht) },
      { label: "Settled (KES)", value: (m) => money(m.cleared) },
      { label: "Written Off (KES)", value: (m) => money(m.writtenOff) },
    ], rows, `commission-earned-vs-received-${year}`);
    setExporting(false);
  };

  return (
    <PropertySaleShell>
      <div className="flex h-full flex-col gap-1.5">
        <SaleFilterBar
          leading={
            <>
              {[["Earned", Number(totals.commissionEarned || 0) + Number(totals.vat || 0)], ["Settled", totals.cleared]].map(([k, v]) => (
                <span key={k} className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">{k}: {fmtKES(v)}</span>
              ))}
            </>
          }
          trailing={
            <>
              <SaleExportButton onClick={exportReport} busy={exporting} disabled={isLoading || !data} />
              <ListToolbar.Button variant="outline" onClick={() => refetch()}>
                <FaRedoAlt size={7} className={isFetching ? "animate-spin" : ""} /> Refresh
              </ListToolbar.Button>
            </>
          }
        >
          <AppSelect value={year} onChange={(v) => setYear(v ?? String(currentYear))} options={YEAR_OPTS} compact />
          <AppSelect value={owner} onChange={(v) => setOwner(v ?? "")} options={ownerOptions} placeholder={`All ${T.saleOwners}`} clearable compact searchable />
        </SaleFilterBar>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden border border-slate-200 bg-white">
          <MilikTable
            columns={COLUMNS}
            rows={rows}
            loading={isLoading}
            refreshing={isPlaceholderData}
            minWidth={900}
            rowClassName={(m) => (Number(m.commissionEarned || 0) + Number(m.received || 0) + Number(m.writtenOff || 0) > 0 ? "" : "text-slate-400")}
            renderRow={(m) => {
              const earned = Number(m.commissionEarned || 0) + Number(m.vat || 0);
              const settled = Number(m.cleared || 0);
              return (
                <>
                  <td className="px-3 py-1.5 border-r border-gray-100 normal-case font-semibold text-slate-900">{m.label}</td>
                  <td className={cell}>{m.deals || "—"}</td>
                  <td className={`${cell} font-black text-slate-900`}>{dash(m.commissionEarned)}</td>
                  <td className={`${cell} text-slate-500`}>{dash(m.vat)}</td>
                  <td className={`${cell} font-bold text-slate-800`}>{dash(m.received)}</td>
                  <td className={`${cell} text-slate-500`}>{dash(m.wht)}</td>
                  <td className={`${cell} text-slate-500`}>{dash(m.writtenOff)}</td>
                  <td className="px-3 py-1.5">
                    <div className="space-y-0.5" title={`Earned incl. VAT ${fmtKES(earned)} · Settled ${fmtKES(settled)}`}>
                      <div className="h-1.5 bg-[#0B3B2E]" style={{ width: `${(earned / scale) * 100}%` }} />
                      <div className="h-1.5 bg-[#FF8C00]" style={{ width: `${(settled / scale) * 100}%` }} />
                    </div>
                  </td>
                </>
              );
            }}
            renderFooter={() => (
              <>
                <td className="px-3 py-1.5 border-r border-slate-200 text-[10px] uppercase tracking-wide text-slate-500">Totals — {year}</td>
                <td className={ft}>{totals.deals ?? 0}</td>
                <td className={ft}>{fmtKES(totals.commissionEarned)}</td>
                <td className={ft}>{fmtKES(totals.vat)}</td>
                <td className={ft}>{fmtKES(totals.received)}</td>
                <td className={ft}>{fmtKES(totals.wht)}</td>
                <td className={ft}>{fmtKES(totals.writtenOff)}</td>
                <td className="px-3 py-1.5 text-[10px] font-semibold normal-case text-slate-500">
                  <span className="mr-1 inline-block h-1.5 w-3 bg-[#0B3B2E]" />Earned incl. VAT
                  <span className="ml-3 mr-1 inline-block h-1.5 w-3 bg-[#FF8C00]" />Settled (received + WHT)
                </td>
              </>
            )}
          />
        </div>
      </div>
    </PropertySaleShell>
  );
}
