// Customer returns & refunds — every return, what came back, how the money went back, who did it.
import React, { useCallback, useMemo, useState } from "react";
import { useSelector } from "react-redux";
import { useQuery } from "@tanstack/react-query";
import { FaPrint, FaRedoAlt } from "react-icons/fa";
import { toast } from "react-toastify";
import { selectCurrentCompany } from "../../redux/selectors";
import InventoryShell from "./InventoryShell";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import PaginationBar from "../../components/PaginationBar";
import AppSelect from "../../components/common/AppSelect";
import { useTabState } from "../../hooks/useTabState";
import { usePagedList } from "../../hooks/usePagedList";
import { useChangeEffect } from "../../hooks/useChangeEffect";
import useDebounce from "../../hooks/useDebounce";
import { todayISO } from "../../utils/dates";
import { inventoryApi, inventoryPages, toPage, normalizeList } from "../../services/inventoryApi";
import { NS_PAGE_SIZE, Pill, cell, cellLast } from "./invUi";
import { activeBusinessId, fmtAmt, fmtQty, personName, payLabel, fmtDateShort, fmtTime } from "./invHelpers";
import { printInvList, fetchAllForPrint } from "./invPrint";

const NS = "/pos/returns";
const defaultFilters = () => ({ search: "", location: "", from: todayISO(), to: todayISO() });

const COLUMNS = [
  { label: "Date", width: "11%" },
  { label: "Return", width: "10%" },
  { label: "Receipt", width: "10%" },
  { label: "Customer · items" },
  { label: "Refunded by", width: "13%" },
  { label: "Reason", width: "15%" },
  { label: "By", width: "11%" },
  { label: "Refund", align: "right", width: "10%" },
];

const refundText = (r) => (r.refunds || []).map((p) => payLabel(p.method)).join(" + ") || "-";
const itemsText = (r) => (r.lines || []).map((l) => `${l.productName} ×${fmtQty(l.qty)}`).join(", ");

const ReturnDetails = ({ ret }) => (
  <div className="grid gap-3 text-[11px] normal-case text-slate-700 lg:grid-cols-[1fr_260px]">
    <table className="w-full border border-slate-200 bg-white">
      <thead className="bg-slate-50 text-[10px] font-black uppercase tracking-wide text-slate-600">
        <tr>
          <th className="px-2 py-1 text-left">Item</th>
          <th className="px-2 py-1 text-right">Qty</th>
          <th className="px-2 py-1 text-left">Stock</th>
          <th className="px-2 py-1 text-right">VAT</th>
          <th className="px-2 py-1 text-right">Refund</th>
        </tr>
      </thead>
      <tbody>
        {(ret.lines || []).map((l, i) => (
          <tr key={l._id || i} className="border-t border-slate-100">
            <td className="px-2 py-1 font-semibold text-slate-900">{l.productName}{l.sku && <span className="ml-1.5 font-normal text-slate-500">· {l.sku}</span>}</td>
            <td className="px-2 py-1 text-right tabular-nums">{fmtQty(l.qty)}</td>
            <td className="px-2 py-1">{l.restock ? <Pill tone="green">Back on shelf</Pill> : <Pill tone="amber">Damaged</Pill>}</td>
            <td className="px-2 py-1 text-right tabular-nums">{fmtAmt(l.vatAmount)}</td>
            <td className="px-2 py-1 text-right font-bold tabular-nums text-slate-900">{fmtAmt(l.lineTotal)}</td>
          </tr>
        ))}
      </tbody>
    </table>
    <div className="space-y-1 border border-slate-200 bg-white p-2">
      {(ret.refunds || []).map((p, i) => (
        <div key={i} className="flex justify-between">
          <span>{payLabel(p.method)}{p.ref && <span className="ml-1 text-slate-500">· {p.ref}</span>}</span>
          <span className="tabular-nums">{fmtAmt(p.amount)}</span>
        </div>
      ))}
      <div className="flex justify-between border-t border-slate-200 pt-1 font-black text-slate-900"><span>Refunded</span><span className="tabular-nums">{fmtAmt(ret.totalRefund)}</span></div>
      {ret.session?.sessionNumber && <p className="text-slate-500">Cash from till session {ret.session.sessionNumber}</p>}
      {ret.approvedBy && <p className="text-slate-500">Approved by {personName(ret.approvedBy)}</p>}
      {ret.reason && <p className="border-t border-slate-200 pt-1 text-slate-600">{ret.reason}</p>}
    </div>
  </div>
);

const POSReturns = () => {
  const company = useSelector(selectCurrentCompany);
  const business = activeBusinessId(company);
  const [filters, setFilters] = useTabState(`${NS}:filters`, defaultFilters);
  const [page, setPage] = useTabState(`${NS}:page`, 1);
  const [pageSize, setPageSize] = useTabState(`${NS}:pageSize`, NS_PAGE_SIZE);
  const [printing, setPrinting] = useState(false);

  const search = useDebounce(filters.search, 350);
  const setF = useCallback((k, v) => setFilters((p) => ({ ...p, [k]: v })), [setFilters]);
  useChangeEffect(() => setPage(1), [search, filters.location, filters.from, filters.to, pageSize]);

  const params = useMemo(() => (business ? {
    business,
    search: search || undefined,
    location: filters.location || undefined,
    from: filters.from || undefined,
    to: filters.to || undefined,
    page,
    limit: pageSize,
  } : null), [business, search, filters.location, filters.from, filters.to, page, pageSize]);
  const fetchPage = useCallback(({ business: _b, ...p }, opts) => inventoryPages.returns(p, opts).then(toPage), []);
  const onError = useCallback(() => toast.error("Could not load returns"), []);
  const { rows, total, pages, meta: summary, loading, reload, prefetchPage } = usePagedList(NS, params, fetchPage, { onError });

  const { data: locations = [] } = useQuery({
    queryKey: ["inv-locations-ref", business],
    queryFn: async () => normalizeList(await inventoryApi.listLocations({ active: true }), "data"),
    enabled: !!business,
    staleTime: 5 * 60_000,
  });
  const locationOptions = useMemo(() => locations.map((l) => ({ value: l._id, label: l.name })), [locations]);

  const renderRow = useCallback((r) => (
    <>
      <td className={`${cell} truncate text-slate-600`}>{fmtDateShort(r.createdAt)}<span className="ml-1.5 text-slate-500">{fmtTime(r.createdAt)}</span></td>
      <td className={`${cell} truncate font-bold text-slate-900`}>{r.returnNumber}</td>
      <td className={`${cell} truncate text-slate-700`}>{r.receiptNumber}</td>
      <td className={`${cell} truncate normal-case`} title={itemsText(r)}>
        <span className={r.customerName ? "font-semibold text-slate-900" : "text-slate-500"}>{r.customerName || "Walk-in"}</span>
        {r.customerPhone && <span className="ml-1.5 text-slate-500">{r.customerPhone}</span>}
        <span className="ml-1.5 text-slate-500">· {itemsText(r)}</span>
      </td>
      <td className={`${cell} truncate normal-case text-slate-700`}>{refundText(r)}</td>
      <td className={`${cell} truncate normal-case text-slate-600`} title={r.reason}>{r.reason || "-"}</td>
      <td className={`${cell} truncate normal-case text-slate-700`}>{personName(r.createdBy)}</td>
      <td className={`${cellLast} text-right font-bold tabular-nums text-slate-900`}>{fmtAmt(r.totalRefund)}</td>
    </>
  ), []);
  const renderExpanded = useCallback((r) => <ReturnDetails ret={r} />, []);

  const hasFilters = !!(filters.search || filters.location);
  const print = async () => {
    setPrinting(true);
    const pg = await fetchAllForPrint(inventoryPages.returns, params);
    setPrinting(false);
    if (!pg) return;
    const dates = filters.from === filters.to ? fmtDateShort(filters.from) : `${filters.from ? fmtDateShort(filters.from) : "Start"} to ${filters.to ? fmtDateShort(filters.to) : "today"}`;
    printInvList({
      title: "Returns & Refunds",
      subtitle: dates,
      kicker: "Point of Sale",
      company,
      filters: [["Location", locationOptions.find((o) => o.value === filters.location)?.label || "All locations"], ["Search", search]],
      summaryItems: [["Returns", String(total)], ["Refunded", `KES ${fmtAmt(summary?.refunded)}`], ["VAT reversed", `KES ${fmtAmt(summary?.vat)}`]],
      columns: [
        { label: "Date", value: (r) => `${fmtDateShort(r.createdAt)} ${fmtTime(r.createdAt)}` },
        { label: "Return", bold: true, value: (r) => r.returnNumber },
        { label: "Receipt", value: (r) => r.receiptNumber },
        { label: "Customer", value: (r) => [r.customerName || "Walk-in", r.customerPhone].filter(Boolean).join(" · ") },
        { label: "Items", value: itemsText },
        { label: "Refunded by", value: refundText },
        { label: "Reason", value: (r) => r.reason || "" },
        { label: "By", value: (r) => personName(r.createdBy) },
        { label: "Refund (KES)", align: "right", bold: true, value: (r) => fmtAmt(r.totalRefund), sum: (r) => Number(r.totalRefund || 0), format: fmtAmt },
      ],
      rows: pg.data,
      noun: ["return", "returns"],
    });
  };

  return (
    <InventoryShell>
      <ListToolbar className="mb-1">
        <ListToolbar.Stat label="Returns" value={total} />
        <ListToolbar.Stat label="Refunded" value={`KES ${fmtAmt(summary?.refunded)}`} />
        <ListToolbar.Stat label="VAT reversed" value={`KES ${fmtAmt(summary?.vat)}`} />
        <ListToolbar.Divider />
        <ListToolbar.Input width="w-[190px]" placeholder="Return, receipt, customer, phone…" value={filters.search} onChange={(e) => setF("search", e.target.value)} />
        <AppSelect value={filters.location} onChange={(v) => setF("location", v ?? "")} options={locationOptions} placeholder="All locations" clearable compact />
        <ListToolbar.DateRange from={filters.from} to={filters.to} onChange={({ from, to }) => setFilters((p) => ({ ...p, from, to }))} />
        {(hasFilters || filters.from !== todayISO() || filters.to !== todayISO()) && (
          <ListToolbar.Button onClick={() => setFilters(defaultFilters())} icon={FaRedoAlt} variant="dark">Reset</ListToolbar.Button>
        )}
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={reload} icon={FaRedoAlt} variant="outline" iconClassName={loading ? "animate-spin" : ""}>Refresh</ListToolbar.Button>
        <ListToolbar.Button onClick={print} icon={FaPrint} variant="outline" disabled={printing || !total}>{printing ? "Preparing…" : "Print"}</ListToolbar.Button>
      </ListToolbar>

      <div className="flex min-h-0 flex-1 flex-col border border-slate-200 bg-white shadow-sm">
        <MilikTable
          columns={COLUMNS}
          rows={rows}
          loading={loading && rows.length === 0}
          refreshing={loading && rows.length > 0}
          tableFixed
          minWidth="1040px"
          empty={hasFilters ? "No returns match these filters." : "No returns for these dates."}
          renderRow={renderRow}
          renderExpanded={renderExpanded}
        />
        <PaginationBar
          page={page}
          pages={pages}
          total={total}
          label="returns"
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          loading={loading}
          onPrefetch={prefetchPage}
        />
      </div>
    </InventoryShell>
  );
};

export default POSReturns;
