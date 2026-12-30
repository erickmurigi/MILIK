import React, { useCallback, useMemo, useRef, useState } from "react";
import { useSelector } from "react-redux";
import { useLocation, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FaBarcode, FaChartLine, FaChevronDown, FaEdit, FaFileImport, FaPlus, FaPrint, FaRedoAlt, FaToggleOff, FaToggleOn, FaTrashAlt } from "react-icons/fa";
import { toast } from "react-toastify";
import { selectCurrentCompany } from "../../redux/selectors";
import InventoryShell from "./InventoryShell";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import PaginationBar from "../../components/PaginationBar";
import AppSelect from "../../components/common/AppSelect";
import Modal from "../../components/common/Modal";
import ProductImportModal from "./ProductImportModal";
import { useConfirm } from "../../context/ConfirmContext";
import { useArrivalFilters, useTabState } from "../../hooks/useTabState";
import { usePagedList } from "../../hooks/usePagedList";
import { useChangeEffect } from "../../hooks/useChangeEffect";
import useDebounce from "../../hooks/useDebounce";
import { inventoryApi, inventoryPages, toPage } from "../../services/inventoryApi";
import {
  NS_PAGE_SIZE, Pill, ActivePill, cell, cellLast, actionBtn, actionBtnDanger,
} from "./invUi";
import { apiError, activeBusinessId, fmtAmt, fmtQty, batchText, lotText, itemTypeOf, isSerialProduct, ITEM_TYPES } from "./invHelpers";
import { useInvCategories } from "./invStockPickers";
import { printInvList, fetchAllForPrint } from "./invPrint";

const NS = "/inventory/products";
const STATUS_OPTIONS = [{ value: "active", label: "Active" }, { value: "inactive", label: "Inactive" }];
const TRACK_OPTIONS = [{ value: "tracked", label: "Stock items" }, { value: "untracked", label: "Services" }];
// the item type tag beside the name (plain stock items need none)
const TYPE_TAG = { batch: "blue", serial: "blue", service: "slate" };
const unitWord = (p, n) => (isSerialProduct(p) ? (Number(n) === 1 ? "unit" : "units") : p.unitOfMeasure || "");
const openSerials = (navigate, p) => navigate("/inventory/serials", { state: { product: p._id, productName: p.name } });
const VAT_FILTER_OPTIONS = [{ value: "0", label: "VAT 0%" }, { value: "8", label: "VAT 8%" }, { value: "16", label: "VAT 16%" }];

const defaultFilters = () => ({ search: "", category: "", status: "", track: "", vat: "", margin: "" });
// margin alerts (Settings → POS → "Warn when margin is below"): below cost, or under the company's target
const MARGIN_OPTIONS = [{ value: "alert", label: "Any margin alert" }, { value: "below_cost", label: "Below cost" }, { value: "low", label: "Low margin" }];
const MARGIN_TAG = { below_cost: ["red", "Below cost"], low: ["amber", "Low margin"] };
const marginPct = (p, incl) => {
  const cost = Number(p.costPrice || 0); const price = Number(p.sellingPrice || 0);
  if (!(cost > 0) || !(price > 0)) return null;
  const net = incl ? price / (1 + Number(p.vatRate || 0) / 100) : price;
  return ((net - cost) / net) * 100;
};

// ── Stock card: every movement of one product with the true running balance ────
const TYPE_LABELS = {
  purchase: "Purchase", sale: "Sale", return: "Return", transfer_out: "Transfer out", transfer_in: "Transfer in",
  adjustment: "Adjustment", writeoff: "Write-off", opening: "Opening", pos_void: "Sale void",
};
const CARD_COLUMNS = [
  { label: "Date", width: "13%" },
  { label: "Type", width: "12%" },
  { label: "Location", width: "15%" },
  { label: "Reference" },
  { label: "In", align: "right", width: "9%" },
  { label: "Out", align: "right", width: "9%" },
  { label: "Balance", align: "right", width: "10%" },
];

const StockCardModal = ({ product, onClose }) => {
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(NS_PAGE_SIZE);
  const { data, isFetching } = useQuery({
    queryKey: ["inv-stock-card", product._id, page, pageSize],
    queryFn: ({ signal }) => inventoryPages.movements({ product: product._id, page, limit: pageSize }, { signal }),
    placeholderData: (prev) => prev,
    staleTime: 30_000,
  });
  const { data: detail } = useQuery({
    queryKey: ["inv-product-detail", product._id],
    queryFn: () => inventoryApi.getProduct(product._id, { withStock: "true" }),
    staleTime: 30_000,
  });
  const { data: batchRows } = useQuery({
    queryKey: ["inv-product-batches", product._id],
    queryFn: ({ signal }) => inventoryApi.listBatches({ product: product._id }, { signal }),
    enabled: product.trackBatches === true,
    staleTime: 30_000,
  });
  const rows = data?.data || [];
  const byLocation = (detail?.stockByLocation || []).filter((l) => l.balance !== 0);
  const lots = Array.isArray(batchRows) ? batchRows : [];
  const onHand = data?.summary?.balance ?? detail?.stockBalance;
  const uom = unitWord(product, onHand);

  const renderRow = useCallback((e) => {
    const qty = Number(e.qty || 0);
    return (
      <>
        <td className={`${cell} truncate text-slate-600`}>{new Date(e.createdAt).toLocaleDateString("en-GB")}</td>
        <td className={`${cell} truncate font-semibold normal-case text-slate-800`}>{TYPE_LABELS[e.type] || e.type}</td>
        <td className={`${cell} truncate normal-case text-slate-700`}>{e.location?.name || "-"}</td>
        <td className={`${cell} truncate normal-case text-slate-600`} title={[e.reference, batchText(e), e.notes].filter(Boolean).join(" · ")}>
          {e.reference || "-"}
          {batchText(e) && <span className="ml-1.5 text-slate-700">· {batchText(e)}</span>}
          {e.notes && <span className="ml-1.5 text-slate-500">· {e.notes}</span>}
        </td>
        <td className={`${cell} text-right tabular-nums text-slate-900`}>{qty > 0 ? fmtQty(qty) : ""}</td>
        <td className={`${cell} text-right tabular-nums text-slate-900`}>{qty < 0 ? fmtQty(-qty) : ""}</td>
        <td className={`${cellLast} text-right font-bold tabular-nums ${Number(e.balanceAfter) < 0 ? "text-red-600" : "text-slate-900"}`}>{fmtQty(e.balanceAfter)}</td>
      </>
    );
  }, []);

  return (
    <Modal title={`Stock card · ${product.name}`} onClose={onClose} extraWide>
      <div className="-m-4 flex flex-col">
        <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 bg-white px-2 py-1">
          <ListToolbar.Stat label="On hand" value={`${fmtQty(onHand)} ${uom}`} />
          <ListToolbar.Stat label="Avg cost" value={`KES ${fmtAmt(product.costPrice)}`} />
          {byLocation.length > 1 && <ListToolbar.Divider />}
          {byLocation.length > 1 && byLocation.map((l) => (
            <ListToolbar.Stat key={l.location} label={l.locationName} value={fmtQty(l.balance)} />
          ))}
          {isSerialProduct(product) && (
            <span className="ml-auto"><ListToolbar.Button onClick={() => { onClose(); openSerials(navigate, product); }} icon={FaBarcode} variant="outline">Serial numbers</ListToolbar.Button></span>
          )}
        </div>
        {lots.length > 0 && (
          <div className="truncate border-b border-slate-200 bg-slate-50 px-3 py-1 text-xs text-slate-700" title={lots.map(lotText).join(" | ")}>
            <span className="font-bold text-slate-900">Batches:</span> {lots.slice(0, 8).map(lotText).join(" | ")}{lots.length > 8 ? ` | +${lots.length - 8} more` : ""}
          </div>
        )}
        <div className="flex h-[55vh] min-h-0 flex-col">
          <MilikTable
            columns={CARD_COLUMNS}
            rows={rows}
            loading={isFetching && !rows.length}
            refreshing={isFetching && rows.length > 0}
            tableFixed
            minWidth="760px"
            empty="No stock movements for this product yet."
            renderRow={renderRow}
          />
        </div>
        <PaginationBar
          page={page}
          pages={data?.pages || 1}
          total={data?.total || 0}
          label="movements"
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(s) => { setPageSize(s); setPage(1); }}
          loading={isFetching}
        />
      </div>
    </Modal>
  );
};

// ── Page ──────────────────────────────────────────────────────────────────────
const InvProducts = () => {
  const currentCompany = useSelector(selectCurrentCompany);
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const business = activeBusinessId(currentCompany);

  // the dashboard's "Selling below cost" / "Low margin" links open this list already filtered
  useArrivalFilters(NS, useLocation().state?.listFilters, (f) => ({ filters: { ...defaultFilters(), ...f }, page: 1 }));
  const [filters, setFilters] = useTabState(`${NS}:filters`, defaultFilters);
  const [page, setPage] = useTabState(`${NS}:page`, 1);
  const [pageSize, setPageSize] = useTabState(`${NS}:pageSize`, NS_PAGE_SIZE);
  const [selected, setSelected] = useState(() => new Set());
  const navigate = useNavigate();
  const [stockCard, setStockCard] = useState(null);
  const [showImport, setShowImport] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [working, setWorking] = useState(false);
  const bulkRef = useRef(null);

  const search = useDebounce(filters.search, 350);
  const setF = useCallback((k, v) => setFilters((p) => ({ ...p, [k]: v })), [setFilters]);
  useChangeEffect(() => { setPage(1); setSelected(new Set()); }, [search, filters.category, filters.status, filters.track, filters.vat, filters.margin, pageSize]);

  const params = useMemo(() => (business ? {
    business,
    search: search || undefined,
    category: filters.category || undefined,
    active: filters.status === "active" ? true : filters.status === "inactive" ? false : undefined,
    trackStock: filters.track === "tracked" ? true : filters.track === "untracked" ? false : undefined,
    vatRate: filters.vat || undefined,
    margin: filters.margin || undefined,
    withStock: "true",
    summary: "1",
    page,
    limit: pageSize,
  } : null), [business, search, filters.category, filters.status, filters.track, filters.vat, filters.margin, page, pageSize]);
  const fetchPage = useCallback(({ business: _b, ...p }, opts) => inventoryPages.products(p, opts).then(toPage), []);
  const onError = useCallback(() => toast.error("Could not load products"), []);
  const { rows, total, pages, meta: summary, loading, reload, prefetchPage } = usePagedList(NS, params, fetchPage, { onError });
  const alerts = summary?.marginAlerts;
  const pricesIncludeVat = summary?.pricesIncludeVat !== false;

  const categories = useInvCategories();
  const categoryOptions = useMemo(() => categories.map((c) => ({ value: c._id, label: c.name })), [categories]);
  const [printing, setPrinting] = useState(false);
  const print = async () => {
    setPrinting(true);
    const pg = await fetchAllForPrint(inventoryPages.products, params);
    setPrinting(false);
    if (!pg) return;
    printInvList({
      title: "Stock List",
      subtitle: "Products, prices and stock on hand",
      company: currentCompany,
      filters: [["Search", search], ["Category", categoryOptions.find((o) => o.value === filters.category)?.label], ["Status", filters.status], ["VAT", filters.vat ? `${filters.vat}%` : ""], ["Margin", MARGIN_OPTIONS.find((o) => o.value === filters.margin)?.label]],
      summaryItems: [["Products", String(pg.total)], ...(pg.meta ? [["Stock value", `KES ${fmtAmt(pg.meta.stockValue)}`], ["Low stock", String(pg.meta.lowStock), pg.meta.lowStock ? "neg" : ""]] : [])],
      columns: [
        { label: "Product", value: (p) => p.name },
        { label: "SKU", value: (p) => p.sku || "" },
        { label: "Category", value: (p) => p.category?.name || "" },
        { label: "Price", align: "right", value: (p) => fmtAmt(p.sellingPrice) },
        { label: "Avg cost", align: "right", value: (p) => fmtAmt(p.costPrice) },
        { label: "VAT", align: "right", value: (p) => `${Number(p.vatRate || 0)}%` },
        { label: "On hand", align: "right", bold: true, value: (p) => (p.trackStock ? `${fmtQty(p.stockBalance)} ${unitWord(p, p.stockBalance)}`.trim() : "Service"), tone: (p) => (p.trackStock && Number(p.stockBalance) <= Number(p.reorderLevel || 0) ? "neg" : "") },
        { label: "Value (KES)", align: "right", value: (p) => (p.trackStock ? fmtAmt(Number(p.stockBalance || 0) * Number(p.costPrice || 0)) : ""), sum: (p) => (p.trackStock ? Number(p.stockBalance || 0) * Number(p.costPrice || 0) : 0), format: fmtAmt },
      ],
      rows: pg.data,
      noun: ["product", "products"],
    });
  };

  const afterWrite = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["inv-products-ref"] });
    return reload();
  }, [queryClient, reload]);

  // ── selection ──
  const allChecked = rows.length > 0 && rows.every((r) => selected.has(r._id));
  const someChecked = rows.some((r) => selected.has(r._id));
  const toggleRow = useCallback((row) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(row._id)) next.delete(row._id); else next.add(row._id);
    return next;
  }), []);
  const toggleAll = useCallback(() => setSelected((prev) => {
    const next = new Set(prev);
    if (rows.every((r) => next.has(r._id))) rows.forEach((r) => next.delete(r._id));
    else rows.forEach((r) => next.add(r._id));
    return next;
  }), [rows]);

  // ── actions ──
  const setActive = useCallback(async (row) => {
    try {
      await inventoryApi.updateProduct(row._id, { active: row.active === false });
      toast.success(row.active === false ? "Product activated" : "Product deactivated");
      afterWrite();
    } catch (err) { toast.error(apiError(err, "Could not update the product")); }
  }, [afterWrite]);

  const deleteOne = useCallback(async (row) => {
    if (!(await confirm(`Delete ${row.name}? Products that have stock movements can only be deactivated.`))) return;
    try {
      await inventoryApi.deleteProduct(row._id);
      toast.success("Product deleted");
      afterWrite();
    } catch (err) { toast.error(apiError(err, "Could not delete the product")); }
  }, [confirm, afterWrite]);

  const runBulk = async (kind) => {
    setBulkOpen(false);
    const ids = [...selected];
    if (!ids.length) return;
    if (kind === "delete" && !(await confirm(`Delete ${ids.length} product(s)? Any with stock movements will be skipped.`))) return;
    setWorking(true);
    const results = await Promise.allSettled(ids.map((id) => (kind === "delete"
      ? inventoryApi.deleteProduct(id)
      : inventoryApi.updateProduct(id, { active: kind === "activate" }))));
    const failed = results.filter((r) => r.status === "rejected").length;
    const done = ids.length - failed;
    const verb = kind === "delete" ? "deleted" : kind === "activate" ? "activated" : "deactivated";
    if (done) toast.success(`${done} product(s) ${verb}`);
    if (failed) toast.error(`${failed} product(s) could not be ${verb}${kind === "delete" ? " (they have stock movements)" : ""}`);
    setSelected(new Set());
    setWorking(false);
    afterWrite();
  };

  // ── table ──
  const columns = useMemo(() => [
    { label: "Product" },
    { label: "Category", width: "13%" },
    { label: "Price", align: "right", width: "10%" },
    { label: "Avg cost", align: "right", width: "10%" },
    { label: "VAT", align: "right", width: "6%" },
    { label: "On hand", align: "right", width: "12%" },
    { label: "Status", width: "8%" },
  ], []);

  const renderRow = useCallback((p) => {
    const tracked = p.trackStock !== false;
    const onHand = Number(p.stockBalance || 0);
    const low = tracked && p.active !== false && Number(p.reorderLevel) > 0 && onHand <= Number(p.reorderLevel);
    const codes = [p.brand, p.sku, p.barcode].filter(Boolean).join(" · ");
    const type = itemTypeOf(p);
    return (
      <>
        <td className={`${cell} truncate normal-case`} title={[p.name, codes, p.description].filter(Boolean).join(" · ")}>
          <span className="font-semibold text-slate-900">{p.name}</span>
          {codes && <span className="ml-1.5 font-normal text-slate-500">· {codes}</span>}
          {TYPE_TAG[type] && <span className="ml-1.5"><Pill tone={TYPE_TAG[type]}>{ITEM_TYPES[type].short}</Pill></span>}
          {p.sellOnPos === false && <span className="ml-1.5"><Pill tone="slate" title="Not offered at the till">Not at till</Pill></span>}
        </td>
        <td className={`${cell} truncate normal-case text-slate-700`}>{p.category?.name || "-"}</td>
        <td className={`${cell} text-right font-bold tabular-nums text-slate-900`}>
          {MARGIN_TAG[p.marginFlag] && (() => { const m = marginPct(p, pricesIncludeVat); return (
            <span className="mr-1.5"><Pill tone={MARGIN_TAG[p.marginFlag][0]} title={m === null ? undefined : `Margin ${m.toFixed(1)}% (price before VAT vs average cost)`}>{MARGIN_TAG[p.marginFlag][1]}</Pill></span>
          ); })()}
          {fmtAmt(p.sellingPrice)}
        </td>
        <td className={`${cell} text-right tabular-nums text-slate-700`}>{fmtAmt(p.costPrice)}</td>
        <td className={`${cell} text-right tabular-nums text-slate-700`}>{Number(p.vatRate || 0)}%</td>
        <td className={`${cell} text-right tabular-nums`} title={tracked && Number(p.reorderLevel) > 0 ? `Reorder level ${fmtQty(p.reorderLevel)}` : undefined}>
          {tracked ? (
            <>
              {low && <span className="mr-1.5"><Pill tone="amber">Low</Pill></span>}
              <span className={`font-semibold ${onHand < 0 ? "text-red-600" : "text-slate-900"}`}>{fmtQty(onHand)}</span>
              <span className="ml-1 normal-case text-slate-500">{unitWord(p, onHand)}</span>
            </>
          ) : <span className="normal-case text-slate-500">No stock</span>}
        </td>
        <td className={`${cellLast}`}><ActivePill active={p.active !== false} /></td>
      </>
    );
  }, [pricesIncludeVat]);

  const renderActions = useCallback((p) => (
    <div className="flex items-center justify-end gap-0.5">
      {isSerialProduct(p) && <button type="button" title="Serial numbers" onClick={() => openSerials(navigate, p)} className={actionBtn}><FaBarcode size={12} /></button>}
      {p.trackStock !== false && <button type="button" title="Stock card" onClick={() => setStockCard(p)} className={actionBtn}><FaChartLine size={12} /></button>}
      <button type="button" title="Edit" onClick={() => navigate(`${NS}/${p._id}/edit`, { state: { tabTitle: p.name } })} className={actionBtn}><FaEdit size={12} /></button>
      <button type="button" title={p.active === false ? "Activate" : "Deactivate"} onClick={() => setActive(p)} className={actionBtn}>
        {p.active === false ? <FaToggleOff size={12} /> : <FaToggleOn size={12} />}
      </button>
      <button type="button" title="Delete" onClick={() => deleteOne(p)} className={actionBtnDanger}><FaTrashAlt size={11} /></button>
    </div>
  ), [setActive, deleteOne, navigate]);

  const hasFilters = Object.entries(filters).some(([, v]) => v);
  const selCount = selected.size;

  return (
    <InventoryShell>
      <ListToolbar className="mb-1">
        <ListToolbar.Stat label="Products" value={total.toLocaleString()} />
        {summary && <ListToolbar.Stat label="Stock value" value={`KES ${fmtAmt(summary.stockValue)}`} title="On hand × average cost, for the products in this filter" />}
        {summary && <ListToolbar.Stat label="Low stock" value={summary.lowStock} tone={summary.lowStock > 0 ? "warn" : "neutral"} title="Tracked products at or below their reorder level" />}
        {alerts?.belowCost > 0 && (
          <ListToolbar.Stat label="Below cost" value={alerts.belowCost} tone="bad" active={filters.margin === "below_cost"}
            onClick={() => setF("margin", filters.margin === "below_cost" ? "" : "below_cost")} title="Active products whose price before VAT is less than their average cost. Click to show them." />
        )}
        {alerts?.low > 0 && (
          <ListToolbar.Stat label="Low margin" value={alerts.low} tone="warn" active={filters.margin === "low"}
            onClick={() => setF("margin", filters.margin === "low" ? "" : "low")} title={`Active products under your ${alerts.target}% target margin. Click to show them.`} />
        )}
        <ListToolbar.Divider />
        <ListToolbar.Input width="w-[190px]" placeholder="Name, SKU, barcode…" value={filters.search} onChange={(e) => setF("search", e.target.value)} />
        <AppSelect value={filters.category} onChange={(v) => setF("category", v ?? "")} options={categoryOptions} placeholder="All categories" searchable clearable compact />
        <AppSelect value={filters.status} onChange={(v) => setF("status", v ?? "")} options={STATUS_OPTIONS} placeholder="All statuses" clearable compact />
        <AppSelect value={filters.track} onChange={(v) => setF("track", v ?? "")} options={TRACK_OPTIONS} placeholder="Stock or service" clearable compact />
        <AppSelect value={filters.vat} onChange={(v) => setF("vat", v ?? "")} options={VAT_FILTER_OPTIONS} placeholder="Any VAT" clearable compact />
        <AppSelect value={filters.margin} onChange={(v) => setF("margin", v ?? "")} options={MARGIN_OPTIONS} placeholder="Any margin" clearable compact />
        {hasFilters && <ListToolbar.Button onClick={() => setFilters(defaultFilters())} icon={FaRedoAlt} variant="dark">Reset</ListToolbar.Button>}
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={reload} icon={FaRedoAlt} variant="outline" iconClassName={loading ? "animate-spin" : ""}>Refresh</ListToolbar.Button>
        <ListToolbar.Button onClick={print} icon={FaPrint} variant="outline" disabled={printing || !total}>{printing ? "Preparing…" : "Print"}</ListToolbar.Button>
        <ListToolbar.Button onClick={() => setShowImport(true)} icon={FaFileImport} variant="outline">Import</ListToolbar.Button>
        <ListToolbar.Button ref={bulkRef} onClick={() => setBulkOpen((o) => !o)} icon={FaChevronDown} variant="outline" disabled={!selCount || working}>Actions</ListToolbar.Button>
        <ListToolbar.Menu open={bulkOpen} onClose={() => setBulkOpen(false)} anchorRef={bulkRef}>
          <ListToolbar.MenuItem icon={FaToggleOn} onClick={() => runBulk("activate")}>Activate</ListToolbar.MenuItem>
          <ListToolbar.MenuItem icon={FaToggleOff} onClick={() => runBulk("deactivate")}>Deactivate</ListToolbar.MenuItem>
          <ListToolbar.MenuItem icon={FaTrashAlt} className="text-red-700" onClick={() => runBulk("delete")}>Delete</ListToolbar.MenuItem>
        </ListToolbar.Menu>
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={() => navigate(`${NS}/new`)} icon={FaPlus}>New Product</ListToolbar.Button>
      </ListToolbar>

      <div className="flex min-h-0 flex-1 flex-col border border-slate-200 bg-white shadow-sm">
        <MilikTable
          columns={columns}
          rows={rows}
          loading={loading && rows.length === 0}
          refreshing={loading && rows.length > 0}
          tableFixed
          minWidth="980px"
          actionsWidth="160px"
          empty={hasFilters ? "No products match these filters." : "No products yet. Click New Product to start your catalogue."}
          renderRow={renderRow}
          renderActions={renderActions}
          checkboxes
          allChecked={allChecked}
          someChecked={someChecked && !allChecked}
          onCheckAll={toggleAll}
          isChecked={(r) => selected.has(r._id)}
          onCheckRow={toggleRow}
          onRowClick={toggleRow}
          isSelected={(r) => selected.has(r._id)}
        />
        <PaginationBar
          page={page}
          pages={pages}
          total={total}
          label="products"
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          loading={loading}
          onPrefetch={prefetchPage}
          leftExtra={selCount ? <ListToolbar.Stat label="Selected" value={selCount} /> : null}
        />
      </div>

      {stockCard && <StockCardModal product={stockCard} onClose={() => setStockCard(null)} />}

      <ProductImportModal isOpen={showImport} onClose={() => setShowImport(false)} onImported={afterWrite} />
    </InventoryShell>
  );
};

export default InvProducts;
