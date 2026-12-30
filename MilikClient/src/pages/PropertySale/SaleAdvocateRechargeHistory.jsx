import React, { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSelector } from "react-redux";
import { Link } from "react-router-dom";
import { FaRedoAlt, FaArrowLeft } from "react-icons/fa";
import PropertySaleShell from "./PropertySaleShell";
import SaleFilterBar, { FilterDateRange } from "./SaleFilterBar";
import PaginationBar from "../../components/PaginationBar";
import { saleApi, fmtKES } from "../../services/propertySaleApi";
import { useTabState } from "../../hooks/useTabState";
import AppSelect from "../../components/common/AppSelect";
import MilikTable from "../../components/common/MilikTable";
import { useTerms } from "../../hooks/useTerm";

const PAGE_SIZE = 50;

const rechargeRemittanceColumns = [
  { label: "Remittance No." }, { label: "Date" }, { label: "Owner" }, { label: "Amount", align: "right" }, { label: "Cashbook" }, { label: "Reference" },
];

const renderRechargeRemittanceRow = (row) => (
  <>
    <td className="px-3 py-1.5 border-r border-gray-100 font-mono font-black text-[#0B3B2E]">
      {row.remittanceNumber}
      {row.allocations?.length > 1 ? <span className="ml-1 text-[10px] font-normal normal-case text-slate-400">({row.allocations.length} vouchers)</span> : null}
    </td>
    <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">{row.date ? new Date(row.date).toLocaleDateString() : "—"}</td>
    <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">{row.owner?.fullName || "—"}</td>
    <td className="px-3 py-1.5 border-r border-gray-100 text-right font-black text-slate-700 tabular-nums">{fmtKES(row.amount)}</td>
    <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">{row.cashbook?.name || "—"}</td>
    <td className="px-3 py-1.5 text-slate-600">{row.reference || "—"}</td>
  </>
);

// Which voucher(s) this remittance actually settled, and how much of each — a remittance's own `amount`
// is just the total; the useful detail (what was it FOR) only lives in `allocations`, one row per
// voucher it covered. allocation.amount is what THIS remittance put against that voucher, which can be
// less than the voucher's own full amount (see RemitMultipleModal's partial-allocation case).
const renderRemittanceDetail = (row) => (
  <div className="max-w-xl">
    <div className="mb-1 text-[9px] font-black uppercase tracking-wider text-slate-400">Vouchers covered by this remittance</div>
    <div className="border border-slate-200 bg-white">
      {(row.allocations ?? []).map((a, i) => (
        <div key={a.voucher?._id || i} className="flex items-center justify-between border-b border-slate-100 px-2 py-1 text-xs last:border-b-0">
          <span className="font-mono text-slate-600">{a.voucher?.voucherNo || "—"}</span>
          <span className="text-slate-500">{a.voucher?.narration || (a.voucher?.payeeName ? `Paid to ${a.voucher.payeeName}` : "")}</span>
          <span className="font-black text-slate-800">
            {fmtKES(a.amount)}
            {a.voucher?.amount != null && a.amount < a.voucher.amount ? <span className="ml-1 font-normal text-amber-600">(partial of {fmtKES(a.voucher.amount)})</span> : null}
          </span>
        </div>
      ))}
    </div>
    {row.notes ? <div className="mt-1.5 text-[11px] italic text-slate-500">{row.notes}</div> : null}
  </div>
);

// Companion to SaleAdvocateRemittances.jsx (the "what's still outstanding, go remit it" working page) —
// this is the read-only history of what's already been recorded. Split into its own page once the
// outstanding list grew into the hundreds of rows: the two no longer fit comfortably stacked on one
// screen, and this one is reference material you check occasionally, not a page you work from. Shares
// the same tab-state cache key for `advocate` as SaleAdvocateRemittances.jsx on purpose, so picking an
// advocate on either page carries over to the other.
const SaleAdvocateRechargeHistory = () => {
  const T              = useTerms("saleAdvocate", "saleAdvocates");
  const currentCompany = useSelector((s) => s.company?.currentCompany);
  const biz = currentCompany?._id;

  const [advocateId, setAdvocateId] = useTabState("/sale/advocate-remittances:advocate", "");
  const [page, setPage] = useTabState("/sale/advocate-remittances/history:page", 1);
  const [dateFrom, setDateFrom] = useTabState("/sale/advocate-remittances/history:dateFrom", "");
  const [dateTo, setDateTo] = useTabState("/sale/advocate-remittances/history:dateTo", "");

  const { data: advocatesData } = useQuery({
    queryKey: ["sale-advocates-ref", biz],
    queryFn:  () => saleApi.listAdvocates({ business: biz, status: "active", limit: 500 }),
    enabled:  !!biz,
    staleTime: 60_000,
  });
  const advocateOptions = useMemo(
    () => (advocatesData?.data ?? []).map((a) => ({ value: a._id, label: a.firm ? `${a.fullName} (${a.firm})` : a.fullName })),
    [advocatesData]
  );

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["sale-recharge-remittances", biz, advocateId, dateFrom, dateTo, page, PAGE_SIZE],
    queryFn:  () => saleApi.listRechargeRemittances({ business: biz, advocate: advocateId, ...(dateFrom && { dateFrom }), ...(dateTo && { dateTo }), page, limit: PAGE_SIZE }),
    enabled:  !!biz && !!advocateId,
    staleTime: 15_000,
  });
  const rows   = data?.data ?? [];
  const total  = data?.total ?? 0;
  const pages  = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <PropertySaleShell>
      <SaleFilterBar
        onReset={() => { setDateFrom(""); setDateTo(""); setPage(1); }}
        activeCount={[dateFrom, dateTo].filter(Boolean).length}
        trailing={
          <button type="button" onClick={refetch} className="inline-flex h-7 items-center gap-1 border border-[#B7C9C0] bg-white px-2.5 text-xs font-bold text-[#0B3B2E] hover:bg-[#F1F6F3]">
            <FaRedoAlt size={8} className={isFetching ? "animate-spin" : ""} /> Refresh
          </button>
        }
      >
        <Link to="/sale/advocate-remittances" className="inline-flex h-7 items-center gap-1 border border-[#B7C9C0] bg-white px-2.5 text-xs font-bold text-[#0B3B2E] hover:bg-[#F1F6F3]">
          <FaArrowLeft size={9} /> Outstanding — Not Yet Recovered
        </Link>
        {advocateOptions.length === 1 ? (
          <span className="inline-flex h-7 items-center border border-slate-200 bg-slate-50 px-2.5 text-xs font-bold text-slate-700">
            {advocateOptions[0].label}
          </span>
        ) : (
          <AppSelect
            value={advocateId}
            onChange={(v) => { setAdvocateId(v ?? ""); setPage(1); }}
            options={advocateOptions}
            placeholder={`Choose a ${T.saleAdvocate.toLowerCase()}…`}
            clearable
            size="sm"
          />
        )}
        <FilterDateRange from={dateFrom} to={dateTo} onChange={({ from, to }) => { setDateFrom(from); setDateTo(to); setPage(1); }} />
      </SaleFilterBar>

      {!advocateId ? (
        <div className="flex flex-1 items-center justify-center border border-slate-200 bg-white text-sm text-slate-400">
          Choose a {T.saleAdvocate.toLowerCase()} to see their recharge remittance history.
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col border border-slate-200 bg-white shadow-sm">
          <MilikTable
            columns={rechargeRemittanceColumns}
            rows={rows}
            rowKey="_id"
            loading={isLoading}
            empty="No recharge remittances recorded yet."
            minWidth={640}
            renderRow={renderRechargeRemittanceRow}
            renderExpanded={renderRemittanceDetail}
          />
          <PaginationBar page={page} pages={pages} pageSize={PAGE_SIZE} onPageChange={setPage} loading={isFetching} />
        </div>
      )}
    </PropertySaleShell>
  );
};

export default SaleAdvocateRechargeHistory;
