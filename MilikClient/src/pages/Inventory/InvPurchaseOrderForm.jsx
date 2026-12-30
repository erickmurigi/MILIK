// New / edit purchase order — full page. Supplier (their terms + delivery time fill the dates), where it
// is delivered, the items (with the supplier's own codes), one click to add everything that's low from
// this supplier, and a running total.
import React, { useMemo, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { FaPlus, FaTimes } from "react-icons/fa";
import { toast } from "react-toastify";
import InventoryShell from "./InventoryShell";
import FormPage from "../../components/common/FormPage";
import AppSelect from "../../components/common/AppSelect";
import CurrencyInput from "../../components/common/CurrencyInput";
import { inventoryApi, normalizeList, todayISO } from "../../services/inventoryApi";
import { Section, Field, inputClass, tableInputClass, actionBtnDanger, footerBtn, footerPrimary } from "./invUi";
import { apiError, fmtAmt, fmtQty, fmtDateShort, poLineMoney, PO_VAT_MODES, lineVatFrom, DEFAULT_VAT_RATE } from "./invHelpers";
import { useSupplierList, useStockPickers, suggestQty } from "./invStockPickers";
import { useInvQuickCreate } from "./invQuickCreate";
import TextArea from "../../components/common/TextArea";

const LIST = "/inventory/purchase-orders";
const EDITABLE = ["draft", "sent"];
const emptyLine = () => ({ product: "", qty: "", unitCost: "", vat: false, vatRate: String(DEFAULT_VAT_RATE) });
const addDays = (iso, days) => {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + Number(days || 0));
  return d.toISOString().slice(0, 10);
};

const Row = ({ label, children, strong }) => (
  <div className="flex items-baseline justify-between gap-2 py-0.5 text-xs">
    <span className="text-slate-600">{label}</span>
    <span className={`text-right tabular-nums ${strong ? "font-black text-slate-900" : "font-semibold text-slate-800"}`}>{children}</span>
  </div>
);

const InvPurchaseOrderForm = () => {
  const { id } = useParams();
  const isEdit = !!id;
  const navigate = useNavigate();
  const routeState = useLocation().state;
  const quick = useInvQuickCreate();
  const suppliers = useSupplierList();
  const { products, locationOptions } = useStockPickers();
  const productById = useMemo(() => new Map(products.map((p) => [p._id, p])), [products]);
  const supplierOptions = useMemo(() => suppliers.map((s) => ({ value: s._id, label: s.name })), [suppliers]);

  // from Low Stock: the lines (and the supplier when they all come from one)
  const blank = () => {
    const lines = Array.isArray(routeState?.newPoLines) && routeState.newPoLines.length
      ? routeState.newPoLines.map((l) => ({ product: l.product, qty: l.qty ? String(l.qty) : "", unitCost: l.unitCost != null ? String(l.unitCost) : "", vat: null, vatRate: "" }))
      : [emptyLine()];
    const supplier = routeState?.newPoSupplier || "";
    const lead = suppliers.find((s) => s._id === supplier)?.leadTimeDays;
    return {
      supplier,
      location: locationOptions.length === 1 ? locationOptions[0].value : "",
      orderDate: todayISO(),
      expectedDate: Number(lead) > 0 ? addDays(todayISO(), lead) : "",
      notes: "",
      // supplier quotes are usually before VAT; each line takes its product's VAT rate
      vatMode: "exclusive",
      lines,
    };
  };
  const [form, setForm] = useState(blank);
  const [saving, setSaving] = useState(false);
  const [addingLow, setAddingLow] = useState(false);

  const { data: po, isLoading, error } = useQuery({
    queryKey: ["inv-po", id],
    queryFn: () => inventoryApi.getPurchaseOrder(id),
    enabled: isEdit,
    staleTime: 0,
  });
  const [filledFrom, setFilledFrom] = useState(null);
  if (po && po !== filledFrom) {
    setFilledFrom(po);
    setForm({
      supplier: po.supplier?._id || po.supplier || "",
      location: po.location?._id || po.location || "",
      orderDate: po.orderDate ? String(po.orderDate).slice(0, 10) : todayISO(),
      expectedDate: po.expectedDate ? String(po.expectedDate).slice(0, 10) : "",
      notes: po.notes || "",
      vatMode: po.vatMode === "inclusive" ? "inclusive" : "exclusive",
      lines: (po.lines || []).map((l) => {
        const on = po.vatMode !== "none" && Number(l.vatRate) > 0;
        return { product: l.product?._id || l.product, qty: String(l.qtyOrdered), unitCost: String(l.unitCost ?? ""), vat: on, vatRate: String(on ? l.vatRate : DEFAULT_VAT_RATE) };
      }),
    });
  }
  // a lone location appears after the first render: pick it
  if (!isEdit && !form.location && locationOptions.length === 1) setForm((f) => ({ ...f, location: locationOptions[0].value }));

  const supplier = suppliers.find((s) => s._id === form.supplier) || null;
  // services keep no stock, so they are never received on an order
  const productOptions = useMemo(() => products.filter((p) => p.trackStock !== false).map((p) => {
    const mine = form.supplier && String(p.preferredSupplier || "") === form.supplier;
    return { value: p._id, label: `${p.name}${p.sku ? ` · ${p.sku}` : ""}${mine ? " ★" : ""}` };
  }), [products, form.supplier]);

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  // s: the supplier record when it's known already (one just added from the dropdown)
  const pickSupplier = (v, known = null) => setForm((f) => {
    const s = known || suppliers.find((x) => x._id === v);
    const next = { ...f, supplier: v ?? "" };
    // their usual delivery time fills the expected date (only if it's empty)
    if (s && Number(s.leadTimeDays) > 0 && !f.expectedDate) next.expectedDate = addDays(f.orderDate || todayISO(), s.leadTimeDays);
    return next;
  });
  const setLine = (i, k, v) => setForm((f) => ({
    ...f,
    lines: f.lines.map((l, j) => {
      if (j !== i) return l;
      if (k === "product") {
        const p = productById.get(v);
        return { ...l, product: v ?? "", unitCost: l.unitCost === "" && p ? String(p.costPrice ?? "") : l.unitCost, ...(p ? lineVatFrom(p) : {}) };
      }
      if (k === "vatRate") return { ...l, vat: true, vatRate: v }; // the box only shows on a ticked line
      return { ...l, [k]: v };
    }),
  }));
  const removeLine = (i) => setForm((f) => ({ ...f, lines: f.lines.length > 1 ? f.lines.filter((_, j) => j !== i) : [emptyLine()] }));

  const addLowStock = async () => {
    if (!form.supplier) { toast.error("Pick the supplier first"); return; }
    setAddingLow(true);
    try {
      const items = normalizeList(await inventoryApi.getLowStock(), "data")
        .filter((i) => String(i.product?.preferredSupplier?._id || i.product?.preferredSupplier || "") === form.supplier);
      const have = new Set(form.lines.map((l) => l.product).filter(Boolean));
      const add = items.filter((i) => !have.has(String(i.product._id)));
      if (!add.length) { toast.info(items.length ? "Everything low from this supplier is already on the order" : "Nothing from this supplier is low"); return; }
      setForm((f) => ({
        ...f,
        lines: [
          ...f.lines.filter((l) => l.product || l.qty),
          ...add.map((i) => ({ product: String(i.product._id), qty: String(suggestQty(i)), unitCost: String(i.product.costPrice ?? ""), ...lineVatFrom(productById.get(String(i.product._id)) || i.product) })),
        ],
      }));
      toast.success(`${add.length} low item(s) added`);
    } catch (err) {
      toast.error(apiError(err, "Could not load the low stock list"));
    } finally {
      setAddingLow(false);
    }
  };

  const filled = form.lines.filter((l) => l.product || l.qty);
  // VAT is a tick per line; the order is "excl./incl." only once a line carries VAT, else "none"
  // vat null = a Low Stock line still to take its product's VAT (the products may load after the form)
  const vatOf = (l) => (l.vat === null ? lineVatFrom(productById.get(l.product)) : l);
  const withVat = filled.some((l) => vatOf(l).vat);
  const mode = withVat ? form.vatMode : "none";
  const rateOf = (l) => (vatOf(l).vat ? Number(vatOf(l).vatRate) : 0);
  const moneyOf = (l) => poLineMoney(l.qty || 0, l.unitCost || 0, rateOf(l), mode);
  const sums = form.lines.reduce((s, l) => { const m = moneyOf(l); return { net: s.net + m.net, vat: s.vat + m.vat, gross: s.gross + m.gross }; }, { net: 0, vat: 0, gross: 0 });
  const total = sums.gross;
  const units = filled.reduce((s, l) => s + Number(l.qty || 0), 0);
  const locked = isEdit && po && !EDITABLE.includes(po.status);

  const save = async (e) => {
    e.preventDefault();
    if (saving || locked) return;
    if (!form.supplier) { toast.error("Pick the supplier"); return; }
    if (!form.location) { toast.error("Pick where it is delivered"); return; }
    if (!filled.length) { toast.error("Add at least one item"); return; }
    if (!filled.every((l) => l.product && Number(l.qty) > 0)) { toast.error("Each line needs a product and a quantity above zero"); return; }
    if (filled.some((l) => Number(l.unitCost || 0) < 0)) { toast.error("Unit cost cannot be negative"); return; }
    if (filled.some((l) => vatOf(l).vat && !(vatOf(l).vatRate !== "" && rateOf(l) > 0 && rateOf(l) <= 100))) { toast.error("Enter a VAT % between 0 and 100 on each ticked line, or untick it"); return; }
    if (new Set(filled.map((l) => l.product)).size !== filled.length) { toast.error("A product is listed twice: combine the quantities"); return; }
    if (form.expectedDate && form.orderDate && form.expectedDate < form.orderDate) { toast.error("Delivery can't be before the order date"); return; }
    setSaving(true);
    const payload = {
      supplier: form.supplier,
      location: form.location,
      orderDate: form.orderDate || undefined,
      expectedDate: form.expectedDate || (isEdit ? null : undefined),
      notes: form.notes.trim(),
      vatMode: mode,
      lines: filled.map((l) => ({ product: l.product, qtyOrdered: Number(l.qty), unitCost: Number(l.unitCost || 0), vatRate: rateOf(l) })),
    };
    try {
      if (isEdit) await inventoryApi.updatePurchaseOrder(id, payload);
      else await inventoryApi.createPurchaseOrder(payload);
      toast.success(isEdit ? "Purchase order updated" : "Purchase order saved as draft");
      navigate(LIST, { replace: true });
    } catch (err) {
      toast.error(apiError(err, "Could not save the purchase order"));
      setSaving(false);
    }
  };

  if (isEdit && (isLoading || error)) {
    return (
      <InventoryShell>
        <div className="flex flex-1 items-center justify-center border border-slate-200 bg-white text-sm text-slate-600">
          {error ? apiError(error, "Could not load the purchase order") : "Loading…"}
        </div>
      </InventoryShell>
    );
  }

  const side = (
    <>
      <Section title="Order">
        {isEdit && <Row label="PO number" strong>{po?.poNumber}</Row>}
        <Row label="Supplier">{supplier?.name || "-"}</Row>
        <Row label="Terms">{supplier ? (Number(supplier.paymentTermsDays) > 0 ? `${supplier.paymentTermsDays} days credit` : "Pay on delivery") : "-"}</Row>
        <Row label="Deliver by">{form.expectedDate ? fmtDateShort(form.expectedDate) : "-"}</Row>
        <div className="my-1 border-t border-slate-200" />
        <Row label="Items">{filled.length}</Row>
        <Row label="Units">{fmtQty(units)}</Row>
        {withVat && <Row label="Before VAT">KES {fmtAmt(sums.net)}</Row>}
        {withVat && <Row label="VAT you can claim">KES {fmtAmt(sums.vat)}</Row>}
        <Row label="Order total" strong>KES {fmtAmt(total)}</Row>
      </Section>
      {supplier && (supplier.phone || supplier.email || supplier.contactName) && (
        <Section title="Contact">
          {supplier.contactName && <p className="text-xs font-semibold text-slate-900">{supplier.contactName}</p>}
          {supplier.phone && <p className="text-xs text-slate-700">{supplier.phone}</p>}
          {supplier.email && <p className="truncate text-xs text-slate-700">{supplier.email}</p>}
        </Section>
      )}
      <p className="border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-600">
        Saved as a draft. Nothing reaches stock or the books until you receive the goods against it. ★ marks this supplier's products.
      </p>
    </>
  );

  return (
    <InventoryShell>
      <FormPage
        formId="inv-po-form"
        onSubmit={save}
        side={side}
        footerLeft={locked ? "This order has deliveries or is closed: it can no longer be edited." : isEdit ? `Editing ${po?.poNumber || ""}` : "New purchase order"}
        footer={
          <>
            <button type="button" onClick={() => navigate(LIST, { replace: true })} className={footerBtn} disabled={saving}>Cancel</button>
            {!isEdit && <button type="button" onClick={() => setForm(blank())} className={footerBtn} disabled={saving}>Reset</button>}
            <button type="submit" form="inv-po-form" disabled={saving || locked} className={footerPrimary}>{saving ? "Saving…" : isEdit ? "Save changes" : "Save order"}</button>
          </>
        }
      >
        <Section title="Order details">
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
            <Field label="Supplier" required className="col-span-2">
              <AppSelect value={form.supplier} onChange={(v) => pickSupplier(v)} options={supplierOptions} placeholder="Select…" searchable size="sm"
                createLabel="Add new supplier" onCreate={() => quick.open("supplier", { onCreated: (s) => pickSupplier(s._id, s) })} />
            </Field>
            <Field label="Deliver to" required className="col-span-2">
              <AppSelect value={form.location} onChange={(v) => set("location", v ?? "")} options={locationOptions} placeholder="Select…" searchable size="sm"
                createLabel="Add new location" onCreate={() => quick.open("location", { onCreated: (l) => set("location", l._id) })} />
            </Field>
            <Field label="Order date">
              <input type="date" className={inputClass} value={form.orderDate} onChange={(e) => set("orderDate", e.target.value)} />
            </Field>
            <Field label="Expected delivery" hint={supplier && Number(supplier.leadTimeDays) > 0 ? `They usually deliver in ${supplier.leadTimeDays} days.` : undefined}>
              <input type="date" className={inputClass} value={form.expectedDate} min={form.orderDate || undefined} onChange={(e) => set("expectedDate", e.target.value)} />
            </Field>
            {withVat && (
              <Field label="Prices typed are" hint="VAT on goods is claimed back, so stock is valued without it." className="col-span-2">
                <AppSelect value={form.vatMode} onChange={(v) => set("vatMode", v || "exclusive")} options={PO_VAT_MODES} size="sm" disabled={locked} />
              </Field>
            )}
            <Field label="Notes for the supplier" className="col-span-2">
              <TextArea minRows={2} maxLength={1000} value={form.notes} onChange={(e) => set("notes", e.target.value)} placeholder="Printed on the order, e.g. deliver before noon" />
            </Field>
          </div>
        </Section>

        <Section
          title="Items"
          bodyClass="p-0"
          right={
            <button type="button" onClick={addLowStock} disabled={addingLow || !form.supplier} className="text-[11px] font-bold text-[#0B3B2E] hover:underline disabled:text-slate-400 disabled:no-underline" title="Add every low-stock product whose preferred supplier is this one">
              {addingLow ? "Checking…" : "+ Add this supplier's low stock"}
            </button>
          }
        >
          <table className="w-full table-fixed text-xs">
            <thead className="bg-white text-[10px] font-black uppercase tracking-wide text-slate-500">
              <tr className="border-b border-slate-200">
                <th className="w-8 px-2 py-1.5 text-left">#</th>
                <th className="px-2 py-1.5 text-left">Product</th>
                <th className="w-[14%] px-2 py-1.5 text-left">Their code</th>
                <th className="w-[11%] px-2 py-1.5 text-right">Qty</th>
                <th className="w-[13%] px-2 py-1.5 text-right">{mode === "inclusive" ? "Unit cost incl. VAT" : withVat ? "Unit cost excl. VAT" : "Unit cost"}</th>
                <th className="w-[11%] px-2 py-1.5 text-left" title="Tick when the supplier charges VAT on this item">VAT</th>
                <th className="w-[13%] px-2 py-1.5 text-right">Line total</th>
                <th className="w-9" />
              </tr>
            </thead>
            <tbody>
              {form.lines.map((l, i) => {
                const p = productById.get(l.product);
                return (
                  <tr key={i} className="border-b border-slate-100">
                    <td className="px-2 py-1 text-slate-500">{i + 1}</td>
                    <td className="px-2 py-1">
                      <AppSelect value={l.product} onChange={(v) => setLine(i, "product", v)} options={productOptions} placeholder="Search products…" searchable size="sm" disabled={locked}
                        createLabel="Add new product"
                        onCreate={() => quick.open("product", { onCreated: (p) => setForm((f) => ({ ...f, lines: f.lines.map((x, j) => (j === i ? { ...x, product: p._id, unitCost: x.unitCost === "" ? String(p.costPrice ?? "") : x.unitCost } : x)) })) })} />
                    </td>
                    <td className="truncate px-2 py-1 text-slate-600" title={p?.supplierCode || ""}>{p?.supplierCode || "-"}</td>
                    <td className="px-2 py-1">
                      <div className="flex items-center gap-1">
                        <input type="number" min="0" step="any" className={`${tableInputClass} text-right tabular-nums`} value={l.qty} onChange={(e) => setLine(i, "qty", e.target.value)} placeholder="0" disabled={locked} />
                        {p?.unitOfMeasure && <span className="shrink-0 text-[10px] text-slate-500">{p.unitOfMeasure}</span>}
                      </div>
                    </td>
                    <td className="px-2 py-1">
                      <CurrencyInput prefix={null} value={l.unitCost} onChange={(e) => setLine(i, "unitCost", e.target.value)} inputClassName={`${tableInputClass} text-right tabular-nums`} disabled={locked} />
                    </td>
                    <td className="px-2 py-1">
                      <div className="flex h-7 items-center gap-1.5">
                        <input type="checkbox" className="h-3.5 w-3.5 shrink-0 accent-[#0B3B2E]" checked={!!vatOf(l).vat} onChange={(e) => setForm((f) => ({ ...f, lines: f.lines.map((x, j) => (j === i ? { ...x, ...vatOf(x), vat: e.target.checked } : x)) }))} disabled={locked}
                          title={vatOf(l).vat ? "VAT charged on this item" : "No VAT on this item (exempt or zero-rated)"} aria-label="VAT charged" />
                        {vatOf(l).vat && (
                          <div className="flex min-w-0 items-center gap-0.5">
                            <input type="number" min="0" max="100" step="any" className={`${tableInputClass} w-12 text-right tabular-nums`} value={vatOf(l).vatRate}
                              onChange={(e) => setLine(i, "vatRate", e.target.value)} disabled={locked} aria-label="VAT %" />
                            <span className="text-[10px] text-slate-500">%</span>
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="px-2 py-1 text-right font-semibold tabular-nums text-slate-900">{fmtAmt(moneyOf(l).gross)}</td>
                    <td className="px-1 py-1 text-center">
                      {!locked && <button type="button" title="Remove line" onClick={() => removeLine(i)} className={actionBtnDanger}><FaTimes size={11} /></button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="flex items-center justify-between px-2 py-1.5">
            {!locked ? (
              <button type="button" onClick={() => set("lines", [...form.lines, emptyLine()])} className="inline-flex items-center gap-1 text-xs font-bold text-[#0B3B2E] hover:underline">
                <FaPlus size={9} /> Add line
              </button>
            ) : <span />}
            <span className="text-xs text-slate-700">
              {withVat && <>Before VAT <span className="ml-1 mr-3 font-bold tabular-nums text-slate-900">{fmtAmt(sums.net)}</span>VAT <span className="ml-1 mr-3 font-bold tabular-nums text-slate-900">{fmtAmt(sums.vat)}</span></>}
              Order total <span className="ml-2 text-sm font-black tabular-nums text-slate-900">KES {fmtAmt(total)}</span>
            </span>
          </div>
        </Section>
      </FormPage>
      {quick.element}
    </InventoryShell>
  );
};

export default InvPurchaseOrderForm;
