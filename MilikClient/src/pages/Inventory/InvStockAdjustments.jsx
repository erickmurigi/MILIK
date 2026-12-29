import React, { useCallback, useMemo, useState } from "react";
import { useSelector } from "react-redux";
import { FaPlus, FaRedoAlt } from "react-icons/fa";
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
import { activeBusinessId, fmtAmt, fmtQty, fmtDateShort, personName } from "./invHelpers";
import InvStockEntryModal from "./InvStockEntryModal";
import { ENTRY_TYPES, ENTRY_TYPE_OPTIONS, MANUAL_TYPE_CSV, useStockPickers } from "./invStockPickers";

const NS = "/inventory/adjustments";
const TYPE_TONES = { adjustment: "amber", writeoff: "red", opening: "slate", return: "blue" };
const defaultFilters = () => ({ search: "", location: "", type: "", from: "", to: "" });

const COLUMNS = [
  { label: "Date", width: "9%" },
  { label: "Product" },
  { label: "Location", width: "13%" },
  { label: "Type", width: "12%" },
  { label: "Qty", align: "right", width: "9%" },
  { label: "Value", align: "right", width: "10%" },
  { label: "Reason", width: "24%" },
];

const InvStockAdjustments = () => {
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
    type: filters.type || MANUAL_TYPE_CSV,
    location: filters.location || undefined,
    search: search || undefined,
    from: filters.from || undefined,
    to: filters.to || undefined,
    summary: "1",
    page,
    limit: pageSize,
  } : null), [business, filters.type, filters.location, search, filters.from, filters.to, page, pageSize]);
  const fetchPage = useCallback(({ business: _b, ...p }, opts) => inventoryPages.movements(p, opts).then(toPage), []);
  const onError = useCallback(() => toast.error("Could not load stock adjustments"), []);
  const { rows, total, pages, meta: summary, loading, reload, prefetchPage } = usePagedList(NS, params, fetchPage, { onError });

  const renderRow = useCallback((e) => {
    const qty = Number(e.qty || 0);
    const by = personName(e.createdBy);
    return (
      <>
        <td className={`${cell} truncate text-slate-700`} title={new Date(e.createdAt).toLocaleString("en-GB")}>{fmtDateShort(e.createdAt)}</td>
        <td className={`${cell} truncate normal-case`} title={[e.product?.name, e.product?.sku].filter(Boolean).join(" · ")}>
          <span className="font-semibold text-slate-900">{e.product?.name || "-"}</span>
          {e.product?.sku && <span className="ml-1.5 font-normal text-slate-500">· {e.product.sku}</span>}
        </td>
        <td className={`${cell} truncate normal-case text-slate-700`}>{e.location?.name || "-"}</td>
        <td className={cell}><Pill tone={TYPE_TONES[e.type]}>{ENTRY_TYPES[e.type]?.label || e.type}</Pill></td>
        <td className={`${cell} text-right font-bold tabular-nums ${qty < 0 ? "text-red-600" : "text-emerald-700"}`}>
          {qty > 0 ? "+" : ""}{fmtQty(qty)}<span className="ml-1 font-normal normal-case text-slate-500">{e.product?.unitOfMeasure}</span>
        </td>
        <td className={`${cell} text-right tabular-nums text-slate-900`} title={`Unit cost ${fmtAmt(e.unitCost)}`}>{fmtAmt(e.totalCost)}</td>
        <td className={`${cellLast} truncate normal-case`} title={[e.notes, e.reference, by].filter(Boolean).join(" · ")}>
          <span className="text-slate-800">{e.notes || "-"}</span>
          {by !== "-" && <span className="ml-1.5 text-slate-500">· {by}</span>}
        </td>
      </>
    );
  }, []);

  const hasFilters = Object.values(filters).some(Boolean);

  return (
    <InventoryShell>
      <ListToolbar className="mb-1">
        <ListToolbar.Stat label="Entries" value={total.toLocaleString()} />
        {summary && <ListToolbar.Stat label="Added" value={`KES ${fmtAmt(summary.valueIn)}`} title="Value of stock added (at cost) in this filter" />}
        {summary && <ListToolbar.Stat label="Removed" value={`KES ${fmtAmt(summary.valueOut)}`} title="Value of stock taken out (at cost) in this filter" />}
        <ListToolbar.Divider />
        <ListToolbar.Input width="w-[170px]" placeholder="Product, reason, ref…" value={filters.search} onChange={(e) => setF("search", e.target.value)} />
        <AppSelect value={filters.location} onChange={(v) => setF("location", v ?? "")} options={locationOptions} placeholder="All locations" searchable clearable compact />
        <AppSelect value={filters.type} onChange={(v) => setF("type", v ?? "")} options={ENTRY_TYPE_OPTIONS} placeholder="All types" clearable compact />
        <ListToolbar.DateRange from={filters.from} to={filters.to} onChange={({ from, to }) => setFilters((p) => ({ ...p, from, to }))} />
        {hasFilters && <ListToolbar.Button onClick={() => setFilters(defaultFilters())} icon={FaRedoAlt} variant="dark">Reset</ListToolbar.Button>}
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={reload} icon={FaRedoAlt} variant="outline" iconClassName={loading ? "animate-spin" : ""}>Refresh</ListToolbar.Button>
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={() => setShowNew(true)} icon={FaPlus}>New Adjustment</ListToolbar.Button>
      </ListToolbar>

      <div className="flex min-h-0 flex-1 flex-col border border-slate-200 bg-white shadow-sm">
        <MilikTable
          columns={COLUMNS}
          rows={rows}
          loading={loading && rows.length === 0}
          refreshing={loading && rows.length > 0}
          tableFixed
          minWidth="900px"
          empty={hasFilters ? "No adjustments match these filters." : "No adjustments yet. Count corrections, write-offs, opening stock and returns show here."}
          renderRow={renderRow}
        />
        <PaginationBar
          page={page}
          pages={pages}
          total={total}
          label="entries"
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

export default InvStockAdjustments;
