// New / edit product — full page. Details, price & tax (markup ⇄ price), till rules (lowest price,
// discounts, sold at the till), buying (preferred supplier, reorder level / quantity) and stock options.
// Editing also shows stock at each branch, batches on hand and the latest movements.
import React, { useMemo, useState } from "react";
import { useSelector } from "react-redux";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { toast } from "react-toastify";
import { selectCurrentCompany } from "../../redux/selectors";
import InventoryShell from "./InventoryShell";
import FormPage from "../../components/common/FormPage";
import AppSelect from "../../components/common/AppSelect";
import CurrencyInput from "../../components/common/CurrencyInput";
import { inventoryApi, inventoryPages } from "../../services/inventoryApi";
import { useSuppliers } from "./invStockPickers";
import { Section, Field, Toggle, Pill, inputClass, footerBtn, footerPrimary } from "./invUi";
import { apiError, activeBusinessId, fmtAmt, fmtQty, fmtDateShort, batchText, lotText } from "./invHelpers";

const LIST = "/inventory/products";
const UOM_OPTIONS = ["pcs", "units", "kg", "g", "ltr", "ml", "m", "cm", "box", "pack", "dozen", "bag", "roll", "sheet", "pair", "set"];
// "0z" = 0% zero-rated (vatType zero_rated); "0" = 0% exempt. Matters for KRA eTIMS tax categories (C / A).
const VAT_OPTIONS = [{ value: "16", label: "16% (Standard)" }, { value: "8", label: "8% (Reduced)" }, { value: "0z", label: "0% (Zero-rated)" }, { value: "0", label: "0% (Exempt)" }];
const TYPE_LABELS = {
  purchase: "Purchase", sale: "Sale", return: "Return", transfer_out: "Transfer out", transfer_in: "Transfer in",
  adjustment: "Adjustment", writeoff: "Write-off", opening: "Opening", pos_void: "Sale void",
};

const emptyForm = () => ({
  name: "", brand: "", sku: "", barcode: "", category: "", unitOfMeasure: "pcs", description: "",
  costPrice: "", sellingPrice: "", markup: "", vatRate: "16", minPrice: "", allowDiscount: true, sellOnPos: true,
  preferredSupplier: "", supplierCode: "", reorderLevel: "0", reorderQty: "0",
  trackStock: true, serialized: false, trackBatches: false,
});
const markupOf = (cost, price) => (Number(cost) > 0 && price !== "" ? (((Number(price) - Number(cost)) / Number(cost)) * 100).toFixed(1) : "");
const toForm = (p) => ({
  name: p.name || "", brand: p.brand || "", sku: p.sku || "", barcode: p.barcode || "",
  category: p.category?._id || p.category || "", unitOfMeasure: p.unitOfMeasure || "pcs", description: p.description || "",
  costPrice: String(p.costPrice ?? ""), sellingPrice: String(p.sellingPrice ?? ""), markup: markupOf(p.costPrice, p.sellingPrice ?? ""),
  vatRate: Number(p.vatRate) === 0 && p.vatType === "zero_rated" ? "0z" : String(p.vatRate ?? "16"),
  minPrice: Number(p.minPrice) > 0 ? String(p.minPrice) : "", allowDiscount: p.allowDiscount !== false, sellOnPos: p.sellOnPos !== false,
  preferredSupplier: p.preferredSupplier?._id || p.preferredSupplier || "", supplierCode: p.supplierCode || "",
  reorderLevel: String(p.reorderLevel ?? "0"), reorderQty: String(p.reorderQty ?? "0"),
  trackStock: p.trackStock !== false, serialized: p.serialized === true, trackBatches: p.trackBatches === true,
});

const Row = ({ label, children, strong, tone = "" }) => (
  <div className="flex items-baseline justify-between gap-2 py-0.5 text-xs">
    <span className="text-slate-600">{label}</span>
    <span className={`text-right tabular-nums ${strong ? "font-black" : "font-semibold"} ${tone || "text-slate-900"}`}>{children}</span>
  </div>
);

const InvProductForm = () => {
  const { id } = useParams();
  const isEdit = !!id;
  const navigate = useNavigate();
  const business = activeBusinessId(useSelector(selectCurrentCompany));
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  // a new product's price follows the cost (default markup) until it is typed by hand
  const [priceTouched, setPriceTouched] = useState(isEdit);

  const { data: product, isLoading, error } = useQuery({
    queryKey: ["inv-product-detail", id],
    queryFn: () => inventoryApi.getProduct(id, { withStock: "true" }),
    enabled: isEdit,
    staleTime: 0,
  });
  const [filledFrom, setFilledFrom] = useState(null);
  if (product && product !== filledFrom) { setFilledFrom(product); setForm(toForm(product)); }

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
  const supplierOptions = useSuppliers();
  const { data: batches } = useQuery({
    queryKey: ["inv-product-batches", id],
    queryFn: ({ signal }) => inventoryApi.listBatches({ product: id }, { signal }),
    enabled: isEdit && product?.trackBatches === true,
    staleTime: 30_000,
  });
  const { data: moves } = useQuery({
    queryKey: ["inv-stock-card", id, 1, 8],
    queryFn: ({ signal }) => inventoryPages.movements({ product: id, page: 1, limit: 8 }, { signal }),
    enabled: isEdit && product?.trackStock !== false,
    staleTime: 30_000,
  });

  const defaultMarkup = Number(posSettings?.defaultMarkupPercent || 0);
  const pricesIncludeVat = Boolean(posSettings?.pricesIncludeVat);
  const categoryOptions = useMemo(() => [{ value: "", label: "None" }, ...categories.map((c) => ({ value: c._id, label: c.name }))], [categories]);
  const customUom = !UOM_OPTIONS.includes(form.unitOfMeasure);
  const uomOptions = useMemo(() => [
    ...UOM_OPTIONS.map((u) => ({ value: u, label: u })),
    { value: "__custom", label: customUom && form.unitOfMeasure ? `${form.unitOfMeasure} (custom)` : "Other…" },
  ], [customUom, form.unitOfMeasure]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const setVal = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  // price ⇄ markup: typing either one works the other out
  const setCost = (e) => {
    const value = e.target.value;
    setForm((f) => {
      const next = { ...f, costPrice: value };
      if (!priceTouched && defaultMarkup > 0 && value !== "") {
        const suggested = Number(value) * (1 + defaultMarkup / 100);
        if (Number.isFinite(suggested)) next.sellingPrice = suggested.toFixed(2);
      }
      next.markup = markupOf(next.costPrice, next.sellingPrice);
      return next;
    });
  };
  const setPrice = (e) => {
    setPriceTouched(true);
    const value = e.target.value;
    setForm((f) => ({ ...f, sellingPrice: value, markup: markupOf(f.costPrice, value) }));
  };
  const setMarkup = (e) => {
    setPriceTouched(true);
    const value = e.target.value;
    setForm((f) => {
      const c = Number(f.costPrice || 0);
      const m = Number(value);
      return { ...f, markup: value, sellingPrice: c > 0 && value !== "" && Number.isFinite(m) ? (c * (1 + m / 100)).toFixed(2) : f.sellingPrice };
    });
  };

  const cost = Number(form.costPrice || 0);
  const price = Number(form.sellingPrice || 0);
  const vatPct = form.vatRate === "0z" ? 0 : Number(form.vatRate || 0);
  const net = pricesIncludeVat ? price / (1 + vatPct / 100) : price; // what the business keeps per unit, before cost
  const gross = pricesIncludeVat ? price : price * (1 + vatPct / 100);
  const profit = net - cost;
  const margin = net > 0 ? (profit / net) * 100 : null;
  const minPrice = Number(form.minPrice || 0);
  const minAboveCost = minPrice > 0 && cost > 0 && (pricesIncludeVat ? minPrice / (1 + vatPct / 100) : minPrice) < cost;

  const save = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!form.name.trim()) { toast.error("Enter the product name"); return; }
    if (form.sellingPrice === "" || price < 0) { toast.error("Enter the selling price"); return; }
    if (cost < 0) { toast.error("Cost price cannot be negative"); return; }
    if (!form.unitOfMeasure.trim()) { toast.error("Enter the unit of measure"); return; }
    if (minPrice > price) { toast.error("The lowest price is above the selling price"); return; }
    setSaving(true);
    const { markup: _m, ...rest } = form;
    const payload = {
      ...rest,
      name: form.name.trim(),
      brand: form.brand.trim(),
      supplierCode: form.supplierCode.trim(),
      costPrice: cost,
      sellingPrice: price,
      vatRate: vatPct,
      vatType: form.vatRate === "0z" ? "zero_rated" : vatPct > 0 ? "standard" : "exempt",
      minPrice,
      reorderLevel: Number(form.reorderLevel || 0),
      reorderQty: Number(form.reorderQty || 0),
      category: form.category || null,
      preferredSupplier: form.preferredSupplier || null,
      serialized: form.trackStock ? form.serialized : false,
      trackBatches: form.trackStock ? form.trackBatches : false,
    };
    try {
      if (isEdit) await inventoryApi.updateProduct(id, payload);
      else await inventoryApi.createProduct(payload);
      toast.success(isEdit ? "Product updated" : "Product created");
      navigate(LIST, { replace: true });
    } catch (err) {
      toast.error(apiError(err, "Could not save the product"));
      setSaving(false);
    }
  };

  if (isEdit && (isLoading || error)) {
    return (
      <InventoryShell>
        <div className="flex flex-1 items-center justify-center border border-slate-200 bg-white text-sm text-slate-600">
          {error ? apiError(error, "Could not load the product") : "Loading…"}
        </div>
      </InventoryShell>
    );
  }

  const byBranch = (product?.stockByLocation || []).filter((l) => l.balance !== 0);
  const lots = Array.isArray(batches) ? batches : [];
  const recent = moves?.data || [];
  const uom = form.unitOfMeasure || "";

  const side = (
    <>
      <Section title="Per unit">
        <Row label={pricesIncludeVat ? "Customer pays (incl. VAT)" : "Selling price (excl. VAT)"} strong>KES {fmtAmt(price)}</Row>
        {vatPct > 0 && <Row label={`VAT ${vatPct}%`}>KES {fmtAmt(gross - net)}</Row>}
        {!pricesIncludeVat && vatPct > 0 && <Row label="Customer pays">KES {fmtAmt(gross)}</Row>}
        <Row label="Cost">KES {fmtAmt(cost)}</Row>
        <div className="my-1 border-t border-slate-200" />
        <Row label="Profit" strong tone={profit < 0 ? "text-red-600" : "text-emerald-700"}>KES {fmtAmt(profit)}</Row>
        <Row label="Margin" tone={margin !== null && margin < 0 ? "text-red-600" : ""}>{margin === null ? "-" : `${margin.toFixed(1)}%`}</Row>
        <Row label="Markup">{form.markup !== "" ? `${form.markup}%` : "-"}</Row>
        <p className="mt-1 text-[10px] text-slate-500">{pricesIncludeVat ? "Your till prices include VAT." : "Your till adds VAT on top of the price."} Change it in POS settings.</p>
      </Section>
      {isEdit && product?.trackStock !== false && (
        <Section title="Stock">
          <Row label="On hand" strong>{fmtQty(product?.stockBalance)} {uom}</Row>
          <Row label="Average cost">KES {fmtAmt(product?.costPrice)}</Row>
          <Row label="Stock value">KES {fmtAmt(Math.max(Number(product?.stockBalance || 0), 0) * Number(product?.costPrice || 0))}</Row>
          {byBranch.length > 0 && <div className="my-1 border-t border-slate-200" />}
          {byBranch.map((l) => <Row key={l.location} label={l.locationName}>{fmtQty(l.balance)}</Row>)}
          {Number(product?.reorderLevel) > 0 && Number(product?.stockBalance) <= Number(product?.reorderLevel) && (
            <p className="mt-1"><Pill tone="amber">Low: at or below {fmtQty(product.reorderLevel)}</Pill></p>
          )}
        </Section>
      )}
      {lots.length > 0 && (
        <Section title="Batches on hand">
          {lots.slice(0, 10).map((b) => <p key={b._id || lotText(b)} className="truncate py-0.5 text-xs text-slate-700">{lotText(b)}</p>)}
          {lots.length > 10 && <p className="text-[11px] text-slate-500">+{lots.length - 10} more</p>}
        </Section>
      )}
      {!isEdit && (
        <p className="border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-600">
          Opening stock is entered under Stock Adjustments → Opening, or received on a purchase order. Cost then becomes the average of what you paid.
        </p>
      )}
    </>
  );

  return (
    <InventoryShell>
      <FormPage
        formId="inv-product-form"
        onSubmit={save}
        side={side}
        footerLeft={isEdit ? `Editing ${product?.name || ""}` : "New product"}
        footer={
          <>
            <button type="button" onClick={() => navigate(LIST, { replace: true })} className={footerBtn} disabled={saving}>Cancel</button>
            {!isEdit && <button type="button" onClick={() => { setForm(emptyForm()); setPriceTouched(false); }} className={footerBtn} disabled={saving}>Reset</button>}
            <button type="submit" form="inv-product-form" disabled={saving} className={footerPrimary}>{saving ? "Saving…" : isEdit ? "Save changes" : "Save product"}</button>
          </>
        }
      >
        <Section title="Product">
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
            <Field label="Product name" required className="col-span-2">
              <input autoFocus className={inputClass} value={form.name} onChange={set("name")} placeholder="e.g. Fresh Milk 500ml" />
            </Field>
            <Field label="Brand">
              <input className={inputClass} value={form.brand} onChange={set("brand")} placeholder="e.g. Brookside" />
            </Field>
            <Field label="Category">
              <AppSelect value={form.category} onChange={(v) => setVal("category", v ?? "")} options={categoryOptions} placeholder="None" searchable size="sm" />
            </Field>
            <Field label="SKU / item code" hint="Your own code. Leave blank if you don't use one.">
              <input className={`${inputClass} uppercase placeholder:normal-case`} value={form.sku} onChange={set("sku")} placeholder="e.g. MLK-500" />
            </Field>
            <Field label="Barcode / IMEI" hint="Scan it in with the barcode reader.">
              <input className={inputClass} value={form.barcode} onChange={set("barcode")} placeholder="Scan or type" />
            </Field>
            <Field label="Unit of measure" required>
              <AppSelect
                value={customUom ? "__custom" : form.unitOfMeasure}
                onChange={(v) => setVal("unitOfMeasure", v === "__custom" ? (customUom ? form.unitOfMeasure : "") : (v || "pcs"))}
                options={uomOptions}
                size="sm"
              />
            </Field>
            {customUom && (
              <Field label="Custom unit" required>
                <input className={inputClass} value={form.unitOfMeasure} onChange={set("unitOfMeasure")} placeholder="e.g. crate" />
              </Field>
            )}
            <Field label="Description" className={customUom ? "col-span-2 md:col-span-4" : "col-span-2 md:col-span-1"}>
              <input className={inputClass} value={form.description} onChange={set("description")} placeholder="Size, colour, model… (searchable)" />
            </Field>
          </div>
        </Section>

        <Section title="Price and tax">
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
            <Field label="Cost price" hint={isEdit ? "Changing it with stock on hand revalues that stock." : "Average cost updates as you receive stock."}>
              <CurrencyInput value={form.costPrice} onChange={setCost} />
            </Field>
            <Field label="Markup %" hint="Type a markup or a price; the other follows.">
              <input type="number" step="0.1" className={inputClass} value={form.markup} onChange={setMarkup} placeholder={cost > 0 ? "e.g. 25" : "Enter cost first"} disabled={!(cost > 0)} />
            </Field>
            <Field label={pricesIncludeVat ? "Selling price (incl. VAT)" : "Selling price (excl. VAT)"} required hint={!priceTouched && defaultMarkup > 0 ? `Suggested from your ${defaultMarkup}% default markup.` : undefined}>
              <CurrencyInput value={form.sellingPrice} onChange={setPrice} />
            </Field>
            <Field label="VAT rate">
              <AppSelect value={form.vatRate} onChange={(v) => setVal("vatRate", v ?? "16")} options={VAT_OPTIONS} size="sm" />
            </Field>
          </div>
        </Section>

        <Section title="At the till">
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
            <Field label="Lowest price" hint={minAboveCost ? "This is below cost." : "Selling below it needs a manager. Blank = no limit."}>
              <CurrencyInput value={form.minPrice} onChange={set("minPrice")} />
            </Field>
            <div className="col-span-2 flex flex-wrap items-end gap-x-5 md:col-span-3">
              <Toggle checked={form.sellOnPos} onChange={(v) => setVal("sellOnPos", v)} label="Sell at the till" title="Turn off for raw materials and items you only use internally" />
              <Toggle checked={form.allowDiscount} onChange={(v) => setVal("allowDiscount", v)} label="Allow discounts" title="Off: any discount on this item needs a manager" />
            </div>
          </div>
        </Section>

        <Section title="Buying">
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
            <Field label="Preferred supplier" hint="Low Stock orders it from them.">
              <AppSelect value={form.preferredSupplier} onChange={(v) => setVal("preferredSupplier", v ?? "")} options={supplierOptions} placeholder="None" searchable clearable size="sm" />
            </Field>
            <Field label="Supplier's item code" hint="Shown on purchase orders.">
              <input className={inputClass} value={form.supplierCode} onChange={set("supplierCode")} placeholder="Their code for it" />
            </Field>
            {form.trackStock && (
              <>
                <Field label="Reorder level" hint="Shows in Low Stock at or below this.">
                  <input type="number" min="0" step="1" className={inputClass} value={form.reorderLevel} onChange={set("reorderLevel")} />
                </Field>
                <Field label="Reorder quantity" hint="How many to order. 0 = Low Stock suggests.">
                  <input type="number" min="0" step="1" className={inputClass} value={form.reorderQty} onChange={set("reorderQty")} />
                </Field>
              </>
            )}
          </div>
        </Section>

        <Section title="Stock">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            <Toggle checked={form.trackStock} onChange={(v) => setVal("trackStock", v)} label="Track stock" title="Turn off for services and other items you don't count" />
            {form.trackStock && <Toggle checked={form.serialized} onChange={(v) => setVal("serialized", v)} label="Serial / IMEI per unit" title="Each unit has its own serial or IMEI number" />}
            {form.trackStock && <Toggle checked={form.trackBatches} onChange={(v) => setVal("trackBatches", v)} label="Batches & expiry" title="Ask for a batch number and expiry date when stock arrives; the till sells the earliest expiry first and won't sell expired stock. Stock already on hand shows as Unbatched." />}
          </div>
          <p className="mt-1 text-[11px] text-slate-600">
            {!form.trackStock ? "Not counted: sales of this item never touch stock."
              : form.trackBatches ? "Deliveries ask for a batch number and expiry date. The till sells the earliest expiry first and refuses expired stock."
              : "Stock goes down with every sale and up with every delivery."}
          </p>
        </Section>

        {isEdit && recent.length > 0 && (
          <Section title="Latest stock movements" bodyClass="p-0">
            <table className="w-full table-fixed text-xs">
              <thead className="bg-white text-[10px] font-black uppercase tracking-wide text-slate-500">
                <tr className="border-b border-slate-200">
                  <th className="w-[13%] px-2 py-1 text-left">Date</th>
                  <th className="w-[14%] px-2 py-1 text-left">Type</th>
                  <th className="w-[18%] px-2 py-1 text-left">Location</th>
                  <th className="px-2 py-1 text-left">Reference</th>
                  <th className="w-[11%] px-2 py-1 text-right">In / out</th>
                  <th className="w-[11%] px-2 py-1 text-right">Balance</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((m) => (
                  <tr key={m._id} className="border-b border-slate-100">
                    <td className="truncate px-2 py-1 text-slate-600">{fmtDateShort(m.createdAt)}</td>
                    <td className="truncate px-2 py-1 font-semibold text-slate-800">{TYPE_LABELS[m.type] || m.type}</td>
                    <td className="truncate px-2 py-1 text-slate-700">{m.location?.name || "-"}</td>
                    <td className="truncate px-2 py-1 text-slate-600" title={[m.reference, batchText(m)].filter(Boolean).join(" · ")}>
                      {m.reference || "-"}{batchText(m) && <span className="ml-1.5">· {batchText(m)}</span>}
                    </td>
                    <td className={`px-2 py-1 text-right font-semibold tabular-nums ${Number(m.qty) < 0 ? "text-red-600" : "text-emerald-700"}`}>{Number(m.qty) > 0 ? "+" : ""}{fmtQty(m.qty)}</td>
                    <td className="px-2 py-1 text-right font-bold tabular-nums text-slate-900">{fmtQty(m.balanceAfter)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
        )}
      </FormPage>
    </InventoryShell>
  );
};

export default InvProductForm;
