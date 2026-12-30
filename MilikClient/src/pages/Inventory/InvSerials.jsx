// Serial Numbers: every unit of the serial-tracked products (phones, laptops, TVs) — where it is, what
// happened to it, and for a sold one the receipt and customer. Click a unit for its full history (the
// warranty lookup: when it came in, who sold it, to whom).
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router-dom";
import { useSelector } from "react-redux";
import { useQuery } from "@tanstack/react-query";
import { toast } from "react-toastify";
import { FaRedoAlt } from "react-icons/fa";
import { selectCurrentCompany } from "../../redux/selectors";
import InventoryShell from "./InventoryShell";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import PaginationBar from "../../components/PaginationBar";
import AppSelect from "../../components/common/AppSelect";
import Modal from "../../components/common/Modal";
import MilikLoader from "../../components/common/MilikLoader";
import { useTabState } from "../../hooks/useTabState";
import { usePagedList } from "../../hooks/usePagedList";
import { useChangeEffect } from "../../hooks/useChangeEffect";
import useDebounce from "../../hooks/useDebounce";
import { inventoryApi, inventoryPages, toPage } from "../../services/inventoryApi";
import { NS_PAGE_SIZE, Pill, cell, cellLast } from "./invUi";
import { activeBusinessId, apiError, fmtDateShort, fmtTime, personName, isSerialProduct } from "./invHelpers";
import { useStockPickers } from "./invStockPickers";

const NS = "/inventory/serials";
const STATUS = {
  in_stock:   { label: "In stock", tone: "green" },
  sold:       { label: "Sold", tone: "blue" },
  in_transit: { label: "In transit", tone: "amber" },
  returned:   { label: "Returned", tone: "slate" },
  removed:    { label: "Removed", tone: "red" },
};
const STATUS_OPTIONS = Object.entries(STATUS).map(([value, s]) => ({ value, label: s.label }));
const MOVE_LABELS = {
  purchase: "Received (purchase)", sale: "Sold", return: "Returned by customer", transfer_out: "Sent on transfer",
  transfer_in: "Arrived on transfer", adjustment: "Count correction", writeoff: "Written off", opening: "Opening stock", pos_void: "Sale voided",
};
const COLUMNS = [
  { label: "Serial / IMEI", width: "17%" },
  { label: "Product" },
  { label: "Status", width: "10%" },
  { label: "Where", width: "14%" },
  { label: "Sale", width: "22%" },
  { label: "Last moved", width: "13%" },
];
const defaultFilters = () => ({ search: "", product: "", location: "", status: "", from: "", to: "" });
const saleText = (s) => (s ? [s.receiptNumber, s.customerName || "Walk-in", s.customerPhone].filter(Boolean).join(" · ") : "");

// ── One unit's history ───────────────────────────────────────────────────────
const SerialHistoryModal = ({ unit, onClose }) => {
  const productId = unit.product?._id || unit.product;
  const { data, isLoading, error } = useQuery({
    queryKey: ["inv-serial-history", unit.serial, productId],
    queryFn: () => inventoryApi.serialHistory(unit.serial, { product: productId }),
    staleTime: 30_000,
  });
  const u = (Array.isArray(data) ? data : [])[0] || unit;
  const st = STATUS[u.status] || { label: u.status, tone: "slate" };
  const history = u.history || [];
  return (
    <Modal title={`Serial ${unit.serial}`} onClose={onClose} wide>
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-700">
          <span className="font-semibold text-slate-900">{u.product?.name || "-"}</span>
          {u.product?.sku && <span className="text-slate-500">· {u.product.sku}</span>}
          <Pill tone={st.tone}>{st.label}</Pill>
          {u.location?.name && <span className="text-slate-500">· {u.status === "in_stock" ? "at" : "last at"} {u.location.name}</span>}
          {u.receivedAt && <span className="text-slate-500">· first in {fmtDateShort(u.receivedAt)}</span>}
        </div>
        {u.posSale && (
          <div className="border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs text-slate-800">
            <span className="font-bold">Sold</span> {fmtDateShort(u.soldAt || u.posSale.createdAt)} on <span className="font-bold">{u.posSale.receiptNumber}</span>
            {" "}to {u.posSale.customerName || "a walk-in customer"}{u.posSale.customerPhone ? ` · ${u.posSale.customerPhone}` : ""}
          </div>
        )}
        <div className="border border-slate-200">
          <table className="w-full table-fixed text-xs">
            <thead className="bg-slate-50 text-[10px] font-black uppercase tracking-wide text-slate-600">
              <tr>
                <th className="w-[19%] px-2 py-1.5 text-left">When</th>
                <th className="w-[22%] px-2 py-1.5 text-left">What</th>
                <th className="w-[17%] px-2 py-1.5 text-left">Where</th>
                <th className="px-2 py-1.5 text-left">Reference</th>
                <th className="w-[17%] px-2 py-1.5 text-left">By</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr><td colSpan={5} className="py-6 text-center"><MilikLoader size="sm" /></td></tr>
              ) : error ? (
                <tr><td colSpan={5} className="px-2 py-4 text-center text-red-600">{apiError(error, "Could not load the history")}</td></tr>
              ) : !history.length ? (
                <tr><td colSpan={5} className="px-2 py-4 text-center text-slate-500">No moves recorded.</td></tr>
              ) : history.map((h) => (
                <tr key={h._id} className="border-t border-slate-100">
                  <td className="truncate px-2 py-1 tabular-nums text-slate-700">{fmtDateShort(h.createdAt)} <span className="text-slate-500">{fmtTime(h.createdAt)}</span></td>
                  <td className={`truncate px-2 py-1 font-semibold ${h.qty < 0 ? "text-red-700" : "text-emerald-700"}`}>{MOVE_LABELS[h.type] || h.type}</td>
                  <td className="truncate px-2 py-1 text-slate-700">{h.location?.name || "-"}</td>
                  <td className="truncate px-2 py-1 text-slate-700" title={[h.reference, saleText(h.sale), h.notes].filter(Boolean).join(" · ")}>
                    {h.reference || "-"}
                    {h.sale && <span className="ml-1.5 text-slate-500">· {h.sale.customerName || "Walk-in"}{h.sale.customerPhone ? ` · ${h.sale.customerPhone}` : ""}</span>}
                  </td>
                  <td className="truncate px-2 py-1 text-slate-600">{personName(h.createdBy)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Modal>
  );
};

// ── Page ─────────────────────────────────────────────────────────────────────
const InvSerials = () => {
  const business = activeBusinessId(useSelector(selectCurrentCompany));
  const { products, locationOptions } = useStockPickers();
  const productOptions = useMemo(() => products.filter(isSerialProduct)
    .map((p) => ({ value: p._id, label: p.sku ? `${p.name} · ${p.sku}` : p.name })), [products]);

  const [filters, setFilters] = useTabState(`${NS}:filters`, defaultFilters);
  const [page, setPage] = useTabState(`${NS}:page`, 1);
  const [pageSize, setPageSize] = useTabState(`${NS}:pageSize`, NS_PAGE_SIZE);
  const [open, setOpen] = useState(null);
  const setF = useCallback((k, v) => setFilters((p) => ({ ...p, [k]: v })), [setFilters]);

  // opened from a product ("See its serial numbers"): show that product's units
  const nav = useLocation();
  const presetProduct = nav.state?.product;
  const [appliedKey, setAppliedKey] = useTabState(`${NS}:preset`, "");
  useEffect(() => {
    if (!presetProduct || appliedKey === nav.key) return;
    setAppliedKey(nav.key);
    setFilters({ ...defaultFilters(), product: String(presetProduct) });
  }, [presetProduct, nav.key, appliedKey, setAppliedKey, setFilters]);

  const search = useDebounce(filters.search, 350);
  useChangeEffect(() => { setPage(1); }, [search, filters.product, filters.location, filters.status, filters.from, filters.to, pageSize]);

  const params = useMemo(() => (business ? {
    business,
    search: search.trim() || undefined,
    product: filters.product || undefined,
    location: filters.location || undefined,
    status: filters.status || undefined,
    from: filters.from || undefined,
    to: filters.to || undefined,
    page,
    limit: pageSize,
  } : null), [business, search, filters.product, filters.location, filters.status, filters.from, filters.to, page, pageSize]);
  const fetchPage = useCallback(({ business: _b, ...p }, opts) => inventoryPages.serials(p, opts).then(toPage), []);
  const onError = useCallback(() => toast.error("Could not load serial numbers"), []);
  const { rows, total, pages, loading, reload, prefetchPage } = usePagedList(NS, params, fetchPage, { onError });

  const renderRow = useCallback((u) => {
    const st = STATUS[u.status] || { label: u.status, tone: "slate" };
    return (
      <>
        <td className={`${cell} truncate font-bold tabular-nums text-slate-900`} title={u.serial}>{u.serial}</td>
        <td className={`${cell} truncate normal-case`} title={[u.product?.name, u.product?.sku].filter(Boolean).join(" · ")}>
          <span className="font-semibold text-slate-900">{u.product?.name || "-"}</span>
          {u.product?.sku && <span className="ml-1.5 text-slate-500">· {u.product.sku}</span>}
        </td>
        <td className={cell}><Pill tone={st.tone}>{st.label}</Pill></td>
        <td className={`${cell} truncate normal-case text-slate-700`}>{u.location?.name || "-"}</td>
        <td className={`${cell} truncate normal-case text-slate-700`} title={saleText(u.posSale)}>
          {u.posSale ? <><span className="font-semibold text-slate-900">{u.posSale.receiptNumber}</span><span className="ml-1.5 text-slate-500">· {u.posSale.customerName || "Walk-in"}{u.posSale.customerPhone ? ` · ${u.posSale.customerPhone}` : ""}</span></> : "-"}
        </td>
        <td className={`${cellLast} truncate tabular-nums text-slate-700`} title={u.lastRef || undefined}>
          {fmtDateShort(u.updatedAt)}{u.lastRef && <span className="ml-1.5 normal-case text-slate-500">· {u.lastRef}</span>}
        </td>
      </>
    );
  }, []);

  const hasFilters = Object.values(filters).some(Boolean);
  return (
    <InventoryShell>
      <ListToolbar className="mb-1">
        <ListToolbar.Stat label="Units" value={total.toLocaleString()} />
        <ListToolbar.Divider />
        <ListToolbar.Input width="w-[200px]" placeholder="Serial or IMEI…" value={filters.search} onChange={(e) => setF("search", e.target.value)} />
        <AppSelect value={filters.product} onChange={(v) => setF("product", v ?? "")} options={productOptions} placeholder="All products" searchable clearable compact />
        <AppSelect value={filters.location} onChange={(v) => setF("location", v ?? "")} options={locationOptions} placeholder="All locations" clearable compact />
        <AppSelect value={filters.status} onChange={(v) => setF("status", v ?? "")} options={STATUS_OPTIONS} placeholder="Any status" clearable compact />
        <ListToolbar.DateRange from={filters.from} to={filters.to} onChange={({ from, to }) => setFilters((p) => ({ ...p, from, to }))} />
        {hasFilters && <ListToolbar.Button onClick={() => setFilters(defaultFilters())} icon={FaRedoAlt} variant="dark">Reset</ListToolbar.Button>}
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={() => reload()} icon={FaRedoAlt} variant="outline" iconClassName={loading ? "animate-spin" : ""}>Refresh</ListToolbar.Button>
      </ListToolbar>
      <div className="flex min-h-0 flex-1 flex-col border border-slate-200 bg-white shadow-sm">
        <MilikTable
          columns={COLUMNS}
          rows={rows}
          loading={loading && rows.length === 0}
          refreshing={loading && rows.length > 0}
          tableFixed
          minWidth="900px"
          empty={hasFilters ? "No units match these filters." : "No serial numbers yet. Set a product's item type to Serial numbers, then receive it with its serials."}
          renderRow={renderRow}
          onRowClick={setOpen}
        />
        <PaginationBar
          page={page}
          pages={pages}
          total={total}
          label="units"
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          loading={loading}
          onPrefetch={prefetchPage}
        />
      </div>
      {open && <SerialHistoryModal unit={open} onClose={() => setOpen(null)} />}
    </InventoryShell>
  );
};

export default InvSerials;
