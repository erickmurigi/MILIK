import React, { useCallback, useMemo, useState } from "react";
import { useSelector } from "react-redux";
import { FaPlus, FaPrint, FaRedoAlt } from "react-icons/fa";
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
import { inventoryPages, toPage } from "../../services/inventoryApi";
import { NS_PAGE_SIZE, Pill, cell, cellLast } from "./invUi";
import { activeBusinessId, fmtAmt, fmtQty, fmtDateShort, fmtTime, personName } from "./invHelpers";
import { printInvList, fetchAllForPrint } from "./invPrint";
import InvStockEntryModal from "./InvStockEntryModal";
import { useStockPickers } from "./invStockPickers";

const NS = "/inventory/stock-movements";
const TYPES = {
  purchase:     { label: "Purchase", tone: "green" },
  sale:         { label: "Sale", tone: "blue" },
  return:       { label: "Return", tone: "blue" },
  transfer_out: { label: "Transfer out", tone: "slate" },
  transfer_in:  { label: "Transfer in", tone: "slate" },
  adjustment:   { label: "Count correction", tone: "amber" },
  writeoff:     { label: "Write-off", tone: "red" },
  opening:      { label: "Opening", tone: "slate" },
};
const TYPE_OPTIONS = [
  { value: "purchase,return,transfer_in,opening", label: "All stock in" },
  { value: "sale,transfer_out,writeoff", label: "All stock out" },
  ...Object.entries(TYPES).map(([value, t]) => ({ value, label: t.label })),
];
const defaultFilters = () => ({ search: "", location: "", type: "", from: "", to: "" });

const COLUMNS = [
  { label: "Date", width: "11%" },
  { label: "Product" },
  { label: "Location", width: "12%" },
  { label: "Type", width: "11%" },
  { label: "Qty", align: "right", width: "9%" },
  { label: "Unit cost", align: "right", width: "9%" },
  { label: "Value", align: "right", width: "10%" },
  { label: "Reference", width: "16%" },
];

const InvStockMovements = () => {
  const currentCompany = useSelector(selectCurrentCompany);
  const business = activeBusinessId(currentCompany);
  const { locationOptions } = useStockPickers();

  const [filters, setFilters] = useTabState(`${NS}:filters`, defaultFilters);
  const [page, setPage] = useTabState(`${NS}:page`, 1);
  const [pageSize, setPageSize] = useTabState(`${NS}:pageSize`, NS_PAGE_SIZE);
  const [showNew, setShowNew] = useState(false);

  const search = useDebounce(filters.search, 350);
  const setF = useCallback((k, v) => setFilters((p) => ({ ...p, [k]: v })), [setFilters]);
  useChangeEffect(() => { setPage(1); }, [search, filters.location, filters.type, filters.from, filters.to, pageSize]);

  const params = useMemo(() => (business ? {
    business,
    location: filters.location || undefined,
    type: filters.type || undefined,
    search: search || undefined,
    from: filters.from || undefined,
    to: filters.to || undefined,
    summary: "1",
    page,
    limit: pageSize,
  } : null), [business, filters.location, filters.type, search, filters.from, filters.to, page, pageSize]);
  const fetchPage = useCallback(({ business: _b, ...p }, opts) => inventoryPages.movements(p, opts).then(toPage), []);
  const onError = useCallback(() => toast.error("Could not load stock movements"), []);
  const { rows, total, pages, meta: summary, loading, reload, prefetchPage } = usePagedList(NS, params, fetchPage, { onError });

  const renderRow = useCallback((e) => {
    const qty = Number(e.qty || 0);
    const t = TYPES[e.type] || { label: e.type, tone: "slate" };
    const by = personName(e.createdBy);
    return (
      <>
        <td className={`${cell} truncate text-slate-700`}>
          {fmtDateShort(e.createdAt)}<span className="ml-1.5 text-slate-500">{fmtTime(e.createdAt)}</span>
        </td>
        <td className={`${cell} truncate normal-case`} title={[e.product?.name, e.product?.sku].filter(Boolean).join(" · ")}>
          <span className="font-semibold text-slate-900">{e.product?.name || "-"}</span>
          {e.product?.sku && <span className="ml-1.5 font-normal text-slate-500">· {e.product.sku}</span>}
        </td>
        <td className={`${cell} truncate normal-case text-slate-700`}>{e.location?.name || "-"}</td>
        <td className={cell}><Pill tone={t.tone}>{t.label}</Pill></td>
        <td className={`${cell} text-right font-bold tabular-nums ${qty < 0 ? "text-red-600" : "text-emerald-700"}`}>
          {qty > 0 ? "+" : ""}{fmtQty(qty)}<span className="ml-1 font-normal normal-case text-slate-500">{e.product?.unitOfMeasure}</span>
        </td>
        <td className={`${cell} text-right tabular-nums text-slate-700`}>{fmtAmt(e.unitCost)}</td>
        <td className={`${cell} text-right font-semibold tabular-nums text-slate-900`}>{fmtAmt(e.totalCost)}</td>
        <td className={`${cellLast} truncate normal-case`} title={[e.reference, e.notes, by].filter(Boolean).join(" · ")}>
          <span className="text-slate-800">{e.reference || "-"}</span>
          {by !== "-" && <span className="ml-1.5 text-slate-500">· {by}</span>}
        </td>
      </>
    );
  }, []);

  const hasFilters = Object.values(filters).some(Boolean);

  const [printing, setPrinting] = useState(false);
  const print = async () => {
    setPrinting(true);
    const pg = await fetchAllForPrint(inventoryPages.movements, params);
    setPrinting(false);
    if (!pg) return;
    printInvList({
      title: "Stock Movements",
      subtitle: filters.from || filters.to ? `${filters.from ? fmtDateShort(filters.from) : "Start"} to ${filters.to ? fmtDateShort(filters.to) : "today"}` : "All dates",
      company: currentCompany,
      filters: [["Location", locationOptions.find((o) => o.value === filters.location)?.label || "All locations"], ["Type", TYPE_OPTIONS.find((o) => o.value === filters.type)?.label], ["Search", filters.search]],
      summaryItems: [["Movements", String(pg.total)], ...(pg.meta ? [["Value in", `KES ${fmtAmt(pg.meta.valueIn)}`], ["Value out", `KES ${fmtAmt(pg.meta.valueOut)}`]] : [])],
      columns: [
        { label: "Date", value: (e) => `${fmtDateShort(e.createdAt)} ${fmtTime(e.createdAt)}` },
        { label: "Product", value: (e) => [e.product?.name, e.product?.sku].filter(Boolean).join(" · ") },
        { label: "Location", value: (e) => e.location?.name || "" },
        { label: "Type", value: (e) => (TYPES[e.type]?.label || e.type) },
        { label: "Qty", align: "right", bold: true, value: (e) => `${Number(e.qty) > 0 ? "+" : ""}${fmtQty(e.qty)}`, tone: (e) => (Number(e.qty) < 0 ? "neg" : "pos") },
        { label: "Unit cost", align: "right", value: (e) => fmtAmt(e.unitCost) },
        { label: "Value (KES)", align: "right", value: (e) => fmtAmt(e.totalCost) },
        { label: "Reference", value: (e) => [e.reference, personName(e.createdBy)].filter((x) => x && x !== "-").join(" · ") },
      ],
      rows: pg.data,
      noun: ["movement", "movements"],
      signatures: [{ label: "Checked by" }],
    });
  };

  return (
    <InventoryShell>
      <ListToolbar className="mb-1">
        <ListToolbar.Stat label="Movements" value={total.toLocaleString()} />
        {summary && <ListToolbar.Stat label="In" value={`KES ${fmtAmt(summary.valueIn)}`} title="Value of stock in (at cost) in this filter" />}
        {summary && <ListToolbar.Stat label="Out" value={`KES ${fmtAmt(summary.valueOut)}`} title="Value of stock out (at cost) in this filter" />}
        <ListToolbar.Divider />
        <ListToolbar.Input width="w-[170px]" placeholder="Product, reference, notes…" value={filters.search} onChange={(e) => setF("search", e.target.value)} />
        <AppSelect value={filters.location} onChange={(v) => setF("location", v ?? "")} options={locationOptions} placeholder="All locations" searchable clearable compact />
        <AppSelect value={filters.type} onChange={(v) => setF("type", v ?? "")} options={TYPE_OPTIONS} placeholder="All types" clearable compact />
        <ListToolbar.DateRange from={filters.from} to={filters.to} onChange={({ from, to }) => setFilters((p) => ({ ...p, from, to }))} />
        {hasFilters && <ListToolbar.Button onClick={() => setFilters(defaultFilters())} icon={FaRedoAlt} variant="dark">Reset</ListToolbar.Button>}
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={reload} icon={FaRedoAlt} variant="outline" iconClassName={loading ? "animate-spin" : ""}>Refresh</ListToolbar.Button>
        <ListToolbar.Button onClick={print} icon={FaPrint} variant="outline" disabled={printing || !total}>{printing ? "Preparing…" : "Print"}</ListToolbar.Button>
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={() => setShowNew(true)} icon={FaPlus}>New Entry</ListToolbar.Button>
      </ListToolbar>

      <div className="flex min-h-0 flex-1 flex-col border border-slate-200 bg-white shadow-sm">
        <MilikTable
          columns={COLUMNS}
          rows={rows}
          loading={loading && rows.length === 0}
          refreshing={loading && rows.length > 0}
          tableFixed
          minWidth="960px"
          empty={hasFilters ? "No movements match these filters." : "No stock movements yet. Purchases, sales, transfers and adjustments all show here."}
          renderRow={renderRow}
        />
        <PaginationBar
          page={page}
          pages={pages}
          total={total}
          label="movements"
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          loading={loading}
          onPrefetch={prefetchPage}
        />
      </div>

      {showNew && <InvStockEntryModal onClose={() => setShowNew(false)} onSaved={() => { setShowNew(false); reload(); }} />}
    </InventoryShell>
  );
};

export default InvStockMovements;
