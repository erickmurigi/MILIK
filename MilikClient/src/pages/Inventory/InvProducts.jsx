import React, { useCallback, useMemo, useRef, useState } from "react";
import { useSelector } from "react-redux";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FaChartLine, FaChevronDown, FaEdit, FaFileImport, FaPlus, FaPrint, FaRedoAlt, FaToggleOff, FaToggleOn, FaTrashAlt } from "react-icons/fa";
import { toast } from "react-toastify";
import { selectCurrentCompany } from "../../redux/selectors";
import InventoryShell from "./InventoryShell";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import PaginationBar from "../../components/PaginationBar";
import AppSelect from "../../components/common/AppSelect";
import CurrencyInput from "../../components/common/CurrencyInput";
import Modal from "../../components/common/Modal";
import ImportModal from "../../components/Modals/ImportModal";
import { useConfirm } from "../../context/ConfirmContext";
import { useTabState } from "../../hooks/useTabState";
import { usePagedList } from "../../hooks/usePagedList";
import { useChangeEffect } from "../../hooks/useChangeEffect";
import useDebounce from "../../hooks/useDebounce";
import { parseProductsExcel, downloadProductsTemplate } from "../../utils/excelTemplates";
import { inventoryApi, inventoryPages, toPage } from "../../services/inventoryApi";
import {
  NS_PAGE_SIZE, Section, Field, Toggle, Pill, ActivePill, inputClass, cell, cellLast,
  actionBtn, actionBtnDanger, footerBtn, footerPrimary,
} from "./invUi";
import { apiError, activeBusinessId, fmtAmt, fmtQty } from "./invHelpers";
import { printInvList, fetchAllForPrint } from "./invPrint";

const NS = "/inventory/products";
const UOM_OPTIONS = ["pcs", "units", "kg", "g", "ltr", "ml", "m", "cm", "box", "pack", "dozen", "bag", "roll", "sheet", "pair", "set"];
const VAT_OPTIONS = [{ value: "0", label: "0% (Exempt)" }, { value: "8", label: "8% (Reduced)" }, { value: "16", label: "16% (Standard)" }];
const STATUS_OPTIONS = [{ value: "active", label: "Active" }, { value: "inactive", label: "Inactive" }];
const TRACK_OPTIONS = [{ value: "tracked", label: "Stock tracked" }, { value: "untracked", label: "Not tracked" }];
const VAT_FILTER_OPTIONS = [{ value: "0", label: "VAT 0%" }, { value: "8", label: "VAT 8%" }, { value: "16", label: "VAT 16%" }];

const defaultFilters = () => ({ search: "", category: "", status: "", track: "", vat: "" });
const emptyForm = () => ({
  name: "", sku: "", barcode: "", category: "", unitOfMeasure: "pcs",
  costPrice: "", sellingPrice: "", vatRate: "16",
  trackStock: true, serialized: false, reorderLevel: "0", description: "",
});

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
  const rows = data?.data || [];
  const byLocation = (detail?.stockByLocation || []).filter((l) => l.balance !== 0);
  const uom = product.unitOfMeasure || "";

  const renderRow = useCallback((e) => {
    const qty = Number(e.qty || 0);
    return (
      <>
        <td className={`${cell} truncate text-slate-600`}>{new Date(e.createdAt).toLocaleDateString("en-GB")}</td>
        <td className={`${cell} truncate font-semibold normal-case text-slate-800`}>{TYPE_LABELS[e.type] || e.type}</td>
        <td className={`${cell} truncate normal-case text-slate-700`}>{e.location?.name || "-"}</td>
        <td className={`${cell} truncate normal-case text-slate-600`} title={[e.reference, e.notes].filter(Boolean).join(" · ")}>
          {e.reference || "-"}{e.notes && <span className="ml-1.5 text-slate-500">· {e.notes}</span>}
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
          <ListToolbar.Stat label="On hand" value={`${fmtQty(data?.summary?.balance ?? detail?.stockBalance)} ${uom}`} />
          <ListToolbar.Stat label="Avg cost" value={`KES ${fmtAmt(product.costPrice)}`} />
          {byLocation.length > 1 && <ListToolbar.Divider />}
          {byLocation.length > 1 && byLocation.map((l) => (
            <ListToolbar.Stat key={l.location} label={l.locationName} value={fmtQty(l.balance)} />
          ))}
        </div>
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

// ── Product form ──────────────────────────────────────────────────────────────
const ProductFormModal = ({ editing, categories, defaultMarkupPercent, onClose, onSaved }) => {
  const [form, setForm] = useState(() => (editing ? {
    name: editing.name, sku: editing.sku || "", barcode: editing.barcode || "",
    category: editing.category?._id || editing.category || "",
    unitOfMeasure: editing.unitOfMeasure || "pcs",
    costPrice: String(editing.costPrice ?? ""), sellingPrice: String(editing.sellingPrice ?? ""),
    vatRate: String(editing.vatRate ?? "16"),
    trackStock: editing.trackStock !== false, serialized: editing.serialized === true,
    reorderLevel: String(editing.reorderLevel ?? "0"), description: editing.description || "",
  } : emptyForm()));
  const [saving, setSaving] = useState(false);
  // once the price is typed by hand, changing the cost stops overwriting it
  const [priceTouched, setPriceTouched] = useState(!!editing);
  const customUom = !UOM_OPTIONS.includes(form.unitOfMeasure);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const setVal = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const categoryOptions = useMemo(() => [{ value: "", label: "None" }, ...categories.map((c) => ({ value: c._id, label: c.name }))], [categories]);
  const uomOptions = useMemo(() => [
    ...UOM_OPTIONS.map((u) => ({ value: u, label: u })),
    { value: "__custom", label: customUom && form.unitOfMeasure ? `${form.unitOfMeasure} (custom)` : "Other…" },
  ], [customUom, form.unitOfMeasure]);

  const cost = Number(form.costPrice || 0);
  const price = Number(form.sellingPrice || 0);
  const margin = price > 0 ? ((price - cost) / price) * 100 : null;

  const setCost = (e) => {
    const value = e.target.value;
    setForm((f) => {
      const next = { ...f, costPrice: value };
      if (!priceTouched && defaultMarkupPercent > 0 && value !== "") {
        const suggested = Number(value) * (1 + defaultMarkupPercent / 100);
        if (Number.isFinite(suggested)) next.sellingPrice = suggested.toFixed(2);
      }
      return next;
    });
  };

  const save = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!form.name.trim()) { toast.error("Enter the product name"); return; }
    if (form.sellingPrice === "" || price < 0) { toast.error("Enter the selling price"); return; }
    if (cost < 0) { toast.error("Cost price cannot be negative"); return; }
    if (!form.unitOfMeasure.trim()) { toast.error("Enter the unit of measure"); return; }
    setSaving(true);
    try {
      const payload = {
        ...form,
        name: form.name.trim(),
        costPrice: cost,
        sellingPrice: price,
        vatRate: Number(form.vatRate || 0),
        reorderLevel: Number(form.reorderLevel || 0),
        category: form.category || null,
        serialized: form.trackStock ? form.serialized : false,
      };
      if (editing) await inventoryApi.updateProduct(editing._id, payload);
      else await inventoryApi.createProduct(payload);
      toast.success(editing ? "Product updated" : "Product created");
      onSaved();
    } catch (err) {
      toast.error(apiError(err, "Could not save the product"));
      setSaving(false);
    }
  };

  return (
    <Modal
      title={editing ? `Edit product · ${editing.name}` : "New product"}
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" onClick={onClose} className={footerBtn}>Cancel</button>
          {!editing && <button type="button" onClick={() => { setForm(emptyForm()); setPriceTouched(false); }} className={footerBtn}>Reset</button>}
          <button type="submit" form="inv-product-form" disabled={saving} className={footerPrimary}>{saving ? "Saving…" : "Save product"}</button>
        </>
      }
    >
      <form id="inv-product-form" onSubmit={save} className="space-y-2">
        <Section title="Product">
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
            <Field label="Product name" required className="col-span-2">
              <input autoFocus className={inputClass} value={form.name} onChange={set("name")} placeholder="e.g. Fresh Milk 500ml" />
            </Field>
            <Field label="SKU">
              <input className={`${inputClass} uppercase`} value={form.sku} onChange={set("sku")} placeholder="Optional" />
            </Field>
            <Field label="Barcode / IMEI">
              <input className={inputClass} value={form.barcode} onChange={set("barcode")} placeholder="Scan or type" />
            </Field>
            <Field label="Category">
              <AppSelect value={form.category} onChange={(v) => setVal("category", v ?? "")} options={categoryOptions} placeholder="None" searchable size="sm" />
            </Field>
            <Field label="Unit of measure" required>
              <AppSelect
                value={customUom ? "__custom" : form.unitOfMeasure}
                onChange={(v) => setVal("unitOfMeasure", v === "__custom" ? (customUom ? form.unitOfMeasure : "") : (v || "pcs"))}
                options={uomOptions}
                size="sm"
              />
            </Field>
            {customUom ? (
              <Field label="Custom unit" required>
                <input className={inputClass} value={form.unitOfMeasure} onChange={set("unitOfMeasure")} placeholder="e.g. crate" />
              </Field>
            ) : <div className="hidden md:block" />}
            <Field label="Description" className={customUom ? "" : "md:col-span-1"}>
              <input className={inputClass} value={form.description} onChange={set("description")} placeholder="Optional" />
            </Field>
          </div>
        </Section>

        <Section title="Pricing and tax">
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
            <Field label="Cost price" hint={editing ? "Changing it with stock on hand revalues that stock." : "Average cost updates as you receive stock."}>
              <CurrencyInput value={form.costPrice} onChange={setCost} />
            </Field>
            <Field label="Selling price" required hint={!priceTouched && defaultMarkupPercent > 0 ? `Suggested from your ${defaultMarkupPercent}% markup.` : ""}>
              <CurrencyInput value={form.sellingPrice} onChange={(e) => { setPriceTouched(true); setVal("sellingPrice", e.target.value); }} />
            </Field>
            <Field label="VAT rate">
              <AppSelect value={form.vatRate} onChange={(v) => setVal("vatRate", v ?? "16")} options={VAT_OPTIONS} size="sm" />
            </Field>
            <Field label="Margin">
              <div className={`flex h-7 items-center border border-slate-200 bg-slate-50 px-2.5 text-sm font-bold tabular-nums ${margin !== null && margin < 0 ? "text-red-600" : "text-slate-800"}`}>
                {margin === null ? "-" : `${margin.toFixed(1)}% · KES ${fmtAmt(price - cost)}`}
              </div>
            </Field>
          </div>
        </Section>

        <Section
          title={
            <div className="flex items-center gap-4">
              <h3 className="text-[11px] font-black uppercase tracking-wide text-slate-800">Stock</h3>
              <Toggle checked={form.trackStock} onChange={(v) => setVal("trackStock", v)} label="Track stock" title="Turn off for services and other items you don't count" />
              {form.trackStock && <Toggle checked={form.serialized} onChange={(v) => setVal("serialized", v)} label="Serial / IMEI per unit" />}
            </div>
          }
        >
          {form.trackStock ? (
            <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
              <Field label="Reorder level" hint="Shows in Low Stock at or below this.">
                <input type="number" min="0" step="1" className={inputClass} value={form.reorderLevel} onChange={set("reorderLevel")} />
              </Field>
              <div className="col-span-1 text-[11px] text-slate-600 md:col-span-3 md:pt-6">
                Opening stock is entered under <span className="font-semibold">Stock Adjustments → Opening</span>, or received on a purchase order.
              </div>
            </div>
          ) : (
            <p className="text-[11px] text-slate-600">Not counted: sales of this item never touch stock.</p>
          )}
        </Section>
      </form>
    </Modal>
  );
};

// ── Page ──────────────────────────────────────────────────────────────────────
const InvProducts = () => {
  const currentCompany = useSelector(selectCurrentCompany);
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const business = activeBusinessId(currentCompany);

  const [filters, setFilters] = useTabState(`${NS}:filters`, defaultFilters);
  const [page, setPage] = useTabState(`${NS}:page`, 1);
  const [pageSize, setPageSize] = useTabState(`${NS}:pageSize`, NS_PAGE_SIZE);
  const [selected, setSelected] = useState(() => new Set());
  const [modal, setModal] = useState(null); // null | { editing }
  const [stockCard, setStockCard] = useState(null);
  const [showImport, setShowImport] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [working, setWorking] = useState(false);
  const bulkRef = useRef(null);

  const search = useDebounce(filters.search, 350);
  const setF = useCallback((k, v) => setFilters((p) => ({ ...p, [k]: v })), [setFilters]);
  useChangeEffect(() => { setPage(1); setSelected(new Set()); }, [search, filters.category, filters.status, filters.track, filters.vat, pageSize]);

  const params = useMemo(() => (business ? {
    business,
    search: search || undefined,
    category: filters.category || undefined,
    active: filters.status === "active" ? true : filters.status === "inactive" ? false : undefined,
    trackStock: filters.track === "tracked" ? true : filters.track === "untracked" ? false : undefined,
    vatRate: filters.vat || undefined,
    withStock: "true",
    summary: "1",
    page,
    limit: pageSize,
  } : null), [business, search, filters.category, filters.status, filters.track, filters.vat, page, pageSize]);
  const fetchPage = useCallback(({ business: _b, ...p }, opts) => inventoryPages.products(p, opts).then(toPage), []);
  const onError = useCallback(() => toast.error("Could not load products"), []);
  const { rows, total, pages, meta: summary, loading, reload, prefetchPage } = usePagedList(NS, params, fetchPage, { onError });

  const { data: categories = [] } = useQuery({
    queryKey: ["inv-categories-ref", business],
    queryFn: async () => { const d = await inventoryApi.listCategories({ active: true }); return Array.isArray(d) ? d : d?.data ?? []; },
    staleTime: 5 * 60_000,
    enabled: !!business,
  });
  const { data: posSettings } = useQuery({
    queryKey: ["inv-pos-settings-ref", business],
    queryFn: () => inventoryApi.getPOSSettings(),
    staleTime: 5 * 60_000,
    enabled: !!business,
  });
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
      filters: [["Search", search], ["Category", categoryOptions.find((o) => o.value === filters.category)?.label], ["Status", filters.status], ["VAT", filters.vat ? `${filters.vat}%` : ""]],
      summaryItems: [["Products", String(pg.total)], ...(pg.meta ? [["Stock value", `KES ${fmtAmt(pg.meta.stockValue)}`], ["Low stock", String(pg.meta.lowStock), pg.meta.lowStock ? "neg" : ""]] : [])],
      columns: [
        { label: "Product", value: (p) => p.name },
        { label: "SKU", value: (p) => p.sku || "" },
        { label: "Category", value: (p) => p.category?.name || "" },
        { label: "Price", align: "right", value: (p) => fmtAmt(p.sellingPrice) },
        { label: "Avg cost", align: "right", value: (p) => fmtAmt(p.costPrice) },
        { label: "VAT", align: "right", value: (p) => `${Number(p.vatRate || 0)}%` },
        { label: "On hand", align: "right", bold: true, value: (p) => (p.trackStock ? `${fmtQty(p.stockBalance)} ${p.unitOfMeasure || ""}`.trim() : "Not tracked"), tone: (p) => (p.trackStock && Number(p.stockBalance) <= Number(p.reorderLevel || 0) ? "neg" : "") },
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

  const handleImport = async (importRows) => {
    const result = await inventoryApi.bulkImportProducts(importRows);
    afterWrite();
    const errors = Array.isArray(result?.errors) ? result.errors : [];
    return {
      successful: Array.from({ length: result?.created ?? 0 }),
      failed: errors.map((e) => ({ row: e.row, name: e.name, error: e.reason })),
    };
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
    const codes = [p.sku, p.barcode].filter(Boolean).join(" · ");
    return (
      <>
        <td className={`${cell} truncate normal-case`} title={[p.name, codes, p.description].filter(Boolean).join(" · ")}>
          <span className="font-semibold text-slate-900">{p.name}</span>
          {codes && <span className="ml-1.5 font-normal text-slate-500">· {codes}</span>}
          {p.serialized && <span className="ml-1.5"><Pill tone="blue">Serial</Pill></span>}
        </td>
        <td className={`${cell} truncate normal-case text-slate-700`}>{p.category?.name || "-"}</td>
        <td className={`${cell} text-right font-bold tabular-nums text-slate-900`}>{fmtAmt(p.sellingPrice)}</td>
        <td className={`${cell} text-right tabular-nums text-slate-700`}>{fmtAmt(p.costPrice)}</td>
        <td className={`${cell} text-right tabular-nums text-slate-700`}>{Number(p.vatRate || 0)}%</td>
        <td className={`${cell} text-right tabular-nums`} title={tracked && Number(p.reorderLevel) > 0 ? `Reorder level ${fmtQty(p.reorderLevel)}` : undefined}>
          {tracked ? (
            <>
              {low && <span className="mr-1.5"><Pill tone="amber">Low</Pill></span>}
              <span className={`font-semibold ${onHand < 0 ? "text-red-600" : "text-slate-900"}`}>{fmtQty(onHand)}</span>
              <span className="ml-1 normal-case text-slate-500">{p.unitOfMeasure}</span>
            </>
          ) : <span className="normal-case text-slate-500">Not tracked</span>}
        </td>
        <td className={`${cellLast}`}><ActivePill active={p.active !== false} /></td>
      </>
    );
  }, []);

  const renderActions = useCallback((p) => (
    <div className="flex items-center justify-end gap-0.5">
      {p.trackStock !== false && <button type="button" title="Stock card" onClick={() => setStockCard(p)} className={actionBtn}><FaChartLine size={12} /></button>}
      <button type="button" title="Edit" onClick={() => setModal({ editing: p })} className={actionBtn}><FaEdit size={12} /></button>
      <button type="button" title={p.active === false ? "Activate" : "Deactivate"} onClick={() => setActive(p)} className={actionBtn}>
        {p.active === false ? <FaToggleOff size={12} /> : <FaToggleOn size={12} />}
      </button>
      <button type="button" title="Delete" onClick={() => deleteOne(p)} className={actionBtnDanger}><FaTrashAlt size={11} /></button>
    </div>
  ), [setActive, deleteOne]);

  const hasFilters = Object.entries(filters).some(([, v]) => v);
  const selCount = selected.size;

  return (
    <InventoryShell>
      <ListToolbar className="mb-1">
        <ListToolbar.Stat label="Products" value={total.toLocaleString()} />
        {summary && <ListToolbar.Stat label="Stock value" value={`KES ${fmtAmt(summary.stockValue)}`} title="On hand × average cost, for the products in this filter" />}
        {summary && <ListToolbar.Stat label="Low stock" value={summary.lowStock} tone={summary.lowStock > 0 ? "warn" : "neutral"} title="Tracked products at or below their reorder level" />}
        <ListToolbar.Divider />
        <ListToolbar.Input width="w-[190px]" placeholder="Name, SKU, barcode…" value={filters.search} onChange={(e) => setF("search", e.target.value)} />
        <AppSelect value={filters.category} onChange={(v) => setF("category", v ?? "")} options={categoryOptions} placeholder="All categories" searchable clearable compact />
        <AppSelect value={filters.status} onChange={(v) => setF("status", v ?? "")} options={STATUS_OPTIONS} placeholder="All statuses" clearable compact />
        <AppSelect value={filters.track} onChange={(v) => setF("track", v ?? "")} options={TRACK_OPTIONS} placeholder="Tracked or not" clearable compact />
        <AppSelect value={filters.vat} onChange={(v) => setF("vat", v ?? "")} options={VAT_FILTER_OPTIONS} placeholder="Any VAT" clearable compact />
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
        <ListToolbar.Button onClick={() => setModal({ editing: null })} icon={FaPlus}>New Product</ListToolbar.Button>
      </ListToolbar>

      <div className="flex min-h-0 flex-1 flex-col border border-slate-200 bg-white shadow-sm">
        <MilikTable
          columns={columns}
          rows={rows}
          loading={loading && rows.length === 0}
          refreshing={loading && rows.length > 0}
          tableFixed
          minWidth="980px"
          actionsWidth="136px"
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

      {modal && (
        <ProductFormModal
          editing={modal.editing}
          categories={categories}
          defaultMarkupPercent={Number(posSettings?.defaultMarkupPercent || 0)}
          onClose={() => setModal(null)}
          onSaved={() => { setModal(null); afterWrite(); }}
        />
      )}
      {stockCard && <StockCardModal product={stockCard} onClose={() => setStockCard(null)} />}

      <ImportModal
        isOpen={showImport}
        onClose={() => setShowImport(false)}
        title="Import products from Excel / CSV"
        entityName="product"
        parseFile={parseProductsExcel}
        downloadTemplate={downloadProductsTemplate}
        onImport={handleImport}
        accept=".xlsx,.xls,.csv"
        maxWidthClass="max-w-4xl"
        zIndexClass="z-[130]"
        getErrorRowLabel={(e) => e.name}
        getFailureRowLabel={(f) => f.name}
        previewCols={[
          { header: "Name", render: (r) => <span className="font-semibold">{r.name}</span> },
          { header: "SKU", render: (r) => r.sku || "-" },
          { header: "Category", render: (r) => r.category || "-" },
          { header: "Selling price", render: (r) => <span className="tabular-nums">{fmtAmt(r.sellingPrice)}</span> },
          { header: "Cost", render: (r) => <span className="tabular-nums">{fmtAmt(r.costPrice)}</span> },
          { header: "VAT", render: (r) => `${r.vatRate}%` },
          { header: "Track stock", render: (r) => (r.trackStock ? "Yes" : "No") },
          { header: "Serial", render: (r) => (r.serialized ? "Yes" : "") },
        ]}
      />
    </InventoryShell>
  );
};

export default InvProducts;
