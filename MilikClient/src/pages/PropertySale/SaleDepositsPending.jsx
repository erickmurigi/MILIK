import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSelector } from "react-redux";
import { FaRedoAlt } from "react-icons/fa";
import PropertySaleShell from "./PropertySaleShell";
import SaleFilterBar from "./SaleFilterBar";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import SaleExportButton from "./SaleExportButton";
import { exportToExcel, money, shortDate } from "./salePrint";
import { fmtKES, saleApi } from "../../services/propertySaleApi";
import { useTerms } from "../../hooks/useTerm";
import { fmtDate } from "../../utils/dates";

// Deposit-only deals whose buyer deposit (paid to the programme) isn't fully confirmed yet — the
// commission on each is earned only once its deposit completes.
const cell = "px-3 py-1.5 border-r border-gray-100";
const moneyCell = `${cell} text-right font-mono tabular-nums`;
const ft = "px-3 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums";

export default function SaleDepositsPending() {
  const T = useTerms("saleDeal", "saleBuyer", "saleListing");
  const biz = useSelector((s) => s.company?.currentCompany?._id);
  const [exporting, setExporting] = useState(false);

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["sale-deposits-pending", biz],
    queryFn: () => saleApi.getDepositsPending({ business: biz }),
    enabled: !!biz,
    staleTime: 60_000,
  });
  const rows = data?.data ?? [];
  const totals = data?.totals ?? {};

  const columns = [
    { label: T.saleDeal, width: "12%" },
    { label: T.saleBuyer, width: "15%" },
    { label: T.saleListing, width: "17%" },
    { label: "Price", align: "right", width: "11%" },
    { label: "Deposit", align: "right", width: "11%" },
    { label: "Confirmed", align: "right", width: "10%" },
    { label: "Remaining", align: "right", width: "10%" },
    { label: "Deal Date", width: "8%" },
    { label: "Days Open", align: "right", width: "6%" },
  ];

  const exportReport = async () => {
    setExporting(true);
    await exportToExcel([
      { label: T.saleDeal, value: (r) => r.dealNumber },
      { label: "Programme Ref", value: (r) => r.programmeReference || "" },
      { label: T.saleBuyer, value: (r) => r.buyer?.fullName || "" },
      { label: "Phone", value: (r) => r.buyer?.phone || "" },
      { label: "Project", value: (r) => r.listing?.project?.name || "" },
      { label: T.saleListing, value: (r) => r.listing?.unitNumber || r.listing?.title || "" },
      { label: "Price (KES)", value: (r) => money(r.agreedPrice) },
      { label: "Deposit %", value: (r) => r.depositPct ?? "" },
      { label: "Deposit (KES)", value: (r) => money(r.depositAmount) },
      { label: "Confirmed (KES)", value: (r) => money(r.confirmed) },
      { label: "Remaining (KES)", value: (r) => money(r.remaining) },
      { label: "Deal Date", value: (r) => shortDate(r.dealDate) },
      { label: "Days Open", value: (r) => r.daysOpen },
    ], rows, "deposits-pending");
    setExporting(false);
  };

  return (
    <PropertySaleShell>
      <div className="flex h-full flex-col gap-1.5">
        <SaleFilterBar
          leading={<span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Remaining: {fmtKES(totals.remaining)} · {data?.count ?? 0} {T.saleDeal.toLowerCase()}s</span>}
          trailing={
            <>
              <SaleExportButton onClick={exportReport} busy={exporting} disabled={isLoading || !rows.length} />
              <ListToolbar.Button variant="outline" onClick={() => refetch()}>
                <FaRedoAlt size={7} className={isFetching ? "animate-spin" : ""} /> Refresh
              </ListToolbar.Button>
            </>
          }
        />
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden border border-slate-200 bg-white">
          <MilikTable
            columns={columns}
            rows={rows}
            loading={isLoading}
            empty="No deposits pending — every deposit-only deal's deposit is confirmed."
            minWidth={1000}
            renderRow={(r) => (
              <>
                <td className={cell}>
                  <span className="font-mono font-black text-[#0B3B2E]">{r.dealNumber}</span>
                  {r.programmeReference && <span className="block text-[10px] normal-case text-slate-500">{r.programmeReference}</span>}
                </td>
                <td className={`${cell} normal-case font-semibold text-slate-900`}>
                  {r.buyer?.fullName || "—"}
                  {r.buyer?.phone && <span className="block text-[10px] font-normal text-slate-500">{r.buyer.phone}</span>}
                </td>
                <td className={`${cell} normal-case text-slate-700`}>
                  {r.listing?.unitNumber || r.listing?.title || "—"}
                  {r.listing?.project?.name && <span className="ml-1.5 text-slate-500">· {r.listing.project.name}</span>}
                </td>
                <td className={`${moneyCell} text-slate-600`}>{fmtKES(r.agreedPrice)}</td>
                <td className={`${moneyCell} text-slate-800`}>
                  {fmtKES(r.depositAmount)}
                  {r.depositPct != null && <span className="block text-[10px] text-slate-500">{r.depositPct}%</span>}
                </td>
                <td className={`${moneyCell} text-slate-600`}>{fmtKES(r.confirmed)}</td>
                <td className={`${moneyCell} font-black text-slate-900`}>{fmtKES(r.remaining)}</td>
                <td className={`${cell} font-mono tabular-nums text-slate-500`}>{r.dealDate ? fmtDate(r.dealDate) : "—"}</td>
                <td className="px-3 py-1.5 text-right tabular-nums text-slate-700">{r.daysOpen}</td>
              </>
            )}
            renderFooter={() => (
              <>
                <td className="px-3 py-1.5 border-r border-slate-200 text-[10px] uppercase tracking-wide text-slate-500">Total</td>
                <td className="px-3 py-1.5 border-r border-slate-200" />
                <td className="px-3 py-1.5 border-r border-slate-200" />
                <td className="px-3 py-1.5 border-r border-slate-200" />
                <td className={ft}>{fmtKES(totals.deposit)}</td>
                <td className={ft}>{fmtKES(totals.confirmed)}</td>
                <td className={ft}>{fmtKES(totals.remaining)}</td>
                <td colSpan={2} className="px-3 py-1.5" />
              </>
            )}
          />
        </div>
      </div>
    </PropertySaleShell>
  );
}
