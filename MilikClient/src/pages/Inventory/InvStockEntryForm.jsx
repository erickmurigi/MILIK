// New stock entry — full page, many lines at once (count corrections, write-offs, opening stock,
// customer returns). Every line posts in one go on the server: all or nothing. Each line shows what is
// on hand at the location now and what it will be after. The server prices stock going out at the
// average cost, forces write-offs negative and refuses to take out more than is on hand.
import React, { useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { FaPlus, FaTimes } from "react-icons/fa";
import { toast } from "react-toastify";
import InventoryShell from "./InventoryShell";
import FormPage from "../../components/common/FormPage";
import AppSelect from "../../components/common/AppSelect";
import CurrencyInput from "../../components/common/CurrencyInput";
import { inventoryApi, normalizeList } from "../../services/inventoryApi";
import { useConfirm } from "../../context/ConfirmContext";
import { Section, Field, inputClass, tableInputClass, actionBtnDanger, footerBtn, footerPrimary } from "./invUi";
import { apiError, fmtAmt, fmtQty, isSerialProduct } from "./invHelpers";
import SerialsBox from "./SerialsBox";
import { useInvQuickCreate } from "./invQuickCreate";
import { ENTRY_TYPES, ENTRY_TYPE_OPTIONS, useStockPickers } from "./invStockPickers";
import TextArea from "../../components/common/TextArea";

const LIST = "/inventory/adjustments";
const round3 = (n) => Math.round(n * 1000) / 1000;
const emptyLine = () => ({ product: "", counted: "", qty: "", unitCost: "", batch: "", expiryDate: "", serials: [] });
const sign = (n) => (Number(n) > 0 ? 1 : Number(n) < 0 ? -1 : 0);

const Row = ({ label, children, strong, tone = "" }) => (
  <div className="flex items-baseline justify-between gap-2 py-0.5 text-xs">
    <span className="text-slate-600">{label}</span>
    <span className={`text-right tabular-nums ${strong ? "font-black" : "font-semibold"} ${tone || "text-slate-900"}`}>{children}</span>
  </div>
);

const InvStockEntryForm = () => {
  const navigate = useNavigate();
  const confirm = useConfirm();
  // from Expiring Stock (write off one batch) or anywhere else that pre-fills one line
  const initial = useLocation().state?.initial || null;
  const { products, locationOptions, trackedOptions } = useStockPickers();
  const quick = useInvQuickCreate();
  const productById = useMemo(() => new Map(products.map((p) => [p._id, p])), [products]);

  const blank = () => ({
    type: initial?.type || "adjustment",
    location: initial?.location || (locationOptions.length === 1 ? locationOptions[0].value : ""),
    reference: "",
    notes: initial?.notes || "",
    lines: initial?.product
      ? [{ ...emptyLine(), product: initial.product, qty: initial.qty || "", batch: initial.batch || "" }]
      : [emptyLine()],
  });
  const [form, setForm] = useState(blank);
  const [saving, setSaving] = useState(false);
  if (!form.location && locationOptions.length === 1) setForm((f) => ({ ...f, location: locationOptions[0].value }));

  // what every product holds at this location — one request for the whole list
  const { data: atLocation, isFetching: loadingStock } = useQuery({
    queryKey: ["inv-stock-at", form.location],
    queryFn: async () => normalizeList(await inventoryApi.listProducts({ location: form.location, trackStock: true, active: true, limit: 1000 }), "data"),
    enabled: !!form.location,
    staleTime: 0,
  });
  const onHand = useMemo(() => new Map((atLocation || []).map((p) => [p._id, Number(p.stockBalance || 0)])), [atLocation]);

  const isCount = form.type === "adjustment";
  const isOut = form.type === "writeoff";
  const changeOf = (l) => {
    const n = Number(l.qty || 0);
    return isOut ? -Math.abs(n) : n;
  };
  const balanceOf = (l) => (l.product && form.location && atLocation ? onHand.get(l.product) ?? 0 : null);
  // serial-tracked lines: which way the units move ("in" = type them, "out" = pick from the shelf)
  const isSer = (l) => isSerialProduct(productById.get(l.product));
  const serialDir = (l) => {
    if (form.type === "opening" || form.type === "return") return "in";
    if (isOut) return "out";
    const s = sign(l.qty);
    return s > 0 ? "in" : s < 0 ? "out" : "";
  };
  // the count follows the units listed (opening / return / write-off)
  const setSerials = (i, list) => setForm((f) => ({
    ...f,
    lines: f.lines.map((l, j) => (j !== i ? l : f.type === "adjustment" ? { ...l, serials: list } : { ...l, serials: list, qty: list.length ? String(list.length) : "" })),
  }));

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const setType = (v) => setForm((f) => ({ ...f, type: v || "adjustment", lines: f.lines.map((l) => ({ ...l, counted: "", qty: "", serials: [] })) }));
  const setLine = (i, patch) => setForm((f) => ({ ...f, lines: f.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
  const removeLine = (i) => setForm((f) => ({ ...f, lines: f.lines.length > 1 ? f.lines.filter((_, j) => j !== i) : [emptyLine()] }));
  // count correction: the counted figure works out the change, and the other way round
  const setCounted = (i, v) => setForm((f) => ({
    ...f,
    lines: f.lines.map((l, j) => {
      if (j !== i) return l;
      const bal = balanceOf(l);
      const qty = v === "" || bal === null ? l.qty : String(round3(Number(v) - bal));
      return { ...l, counted: v, qty, serials: sign(qty) === sign(l.qty) ? l.serials : [] };
    }),
  }));
  const setChange = (i, v) => setForm((f) => ({
    ...f,
    lines: f.lines.map((l, j) => {
      if (j !== i) return l;
      const bal = balanceOf(l);
      return { ...l, qty: v, counted: isCount && v !== "" && bal !== null ? String(round3(bal + Number(v))) : "", serials: sign(v) === sign(l.qty) ? l.serials : [] };
    }),
  }));

  const addAll = async () => {
    const have = new Set(form.lines.map((l) => l.product).filter(Boolean));
    const add = trackedOptions.filter((o) => !have.has(o.value));
    if (!add.length) { toast.info("Every stock-tracked product is already listed"); return; }
    if (add.length > 50 && !(await confirm({ title: "Add every product?", message: `Add ${add.length} products to this entry? Lines you leave at zero are skipped when you post.`, confirmText: "Add them" }))) return;
    setForm((f) => ({ ...f, lines: [...f.lines.filter((l) => l.product || l.qty), ...add.map((o) => ({ ...emptyLine(), product: o.value }))] }));
  };

  // only lines with a product and a quantity post; blank lines are ignored
  const posting = form.lines.filter((l) => l.product && Number(l.qty || 0) !== 0);
  const totals = posting.reduce((t, l) => {
    const c = changeOf(l);
    const p = productById.get(l.product);
    const cost = c > 0 && l.unitCost !== "" ? Number(l.unitCost) : Number(p?.costPrice || 0);
    if (c > 0) { t.inQty += c; t.inValue += c * cost; } else { t.outQty += -c; t.outValue += -c * cost; }
    return t;
  }, { inQty: 0, inValue: 0, outQty: 0, outValue: 0 });

  const save = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!form.location) { toast.error("Pick the location"); return; }
    if (!posting.length) { toast.error(isCount ? "Enter a count or a change on at least one line" : "Enter a quantity on at least one line"); return; }
    if ((form.type === "opening" || form.type === "return") && posting.some((l) => Number(l.qty) < 0)) { toast.error("Enter positive quantities"); return; }
    if (!form.notes.trim()) { toast.error("Enter the reason"); return; }
    const keys = posting.map((l) => `${l.product}|${l.batch.trim()}`);
    if (new Set(keys).size !== keys.length) { toast.error("A product is listed twice: combine the quantities"); return; }
    for (const l of posting) {
      const p = productById.get(l.product);
      if (p?.trackBatches && form.type === "opening" && !l.batch.trim()) { toast.error(`${p.name}: enter the batch number`); return; }
      const bal = balanceOf(l);
      const c = changeOf(l);
      if (bal !== null && c < 0 && bal + c < -1e-9) { toast.error(`${p?.name || "A product"}: only ${fmtQty(bal)} on hand here`); return; }
      if (isSer(l) && l.serials.length !== Math.abs(c)) { toast.error(`${p.name}: ${fmtQty(Math.abs(c))} unit(s), ${l.serials.length} serial number(s) ${c < 0 ? "picked" : "entered"}`); return; }
    }
    setSaving(true);
    try {
      await inventoryApi.createManualEntry({
        location: form.location,
        type: form.type,
        reference: form.reference.trim() || undefined,
        notes: form.notes.trim(),
        lines: posting.map((l) => {
          const c = changeOf(l);
          const batched = productById.get(l.product)?.trackBatches === true;
          return {
            product: l.product,
            qty: c,
            // blank = the product's current average cost (stock going out always uses it)
            unitCost: c > 0 && l.unitCost !== "" ? Number(l.unitCost) : undefined,
            ...(batched && l.batch.trim() ? { batch: l.batch.trim(), expiryDate: c > 0 && l.expiryDate ? l.expiryDate : undefined } : {}),
            ...(isSer(l) ? { serials: l.serials } : {}),
          };
        }),
      });
      toast.success(posting.length === 1 ? "Stock entry posted" : `${posting.length} lines posted`);
      navigate(LIST, { replace: true });
    } catch (err) {
      toast.error(apiError(err, "Could not post the entry"));
      setSaving(false);
    }
  };

  const anyBatched = form.lines.some((l) => productById.get(l.product)?.trackBatches);
  const side = (
    <>
      <Section title="This entry">
        <Row label="Type" strong>{ENTRY_TYPES[form.type]?.label}</Row>
        <Row label="Lines to post">{posting.length}</Row>
        <div className="my-1 border-t border-slate-200" />
        <Row label="Units in" tone="text-emerald-700">{fmtQty(totals.inQty)}</Row>
        <Row label="Value in">KES {fmtAmt(totals.inValue)}</Row>
        <Row label="Units out" tone={totals.outQty ? "text-red-600" : ""}>{fmtQty(totals.outQty)}</Row>
        <Row label="Value out (avg cost)">KES {fmtAmt(totals.outValue)}</Row>
        <div className="my-1 border-t border-slate-200" />
        <Row label="Net change in value" strong tone={totals.inValue - totals.outValue < 0 ? "text-red-600" : ""}>KES {fmtAmt(totals.inValue - totals.outValue)}</Row>
      </Section>
      <p className="border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-600">
        {ENTRY_TYPES[form.type]?.hint} Every line updates stock and the books together. If one line fails, nothing is posted.
      </p>
    </>
  );

  // a new location clears what was counted / picked at the old one
  const pickLocation = (v) => setForm((f) => ({ ...f, location: v ?? "", lines: f.lines.map((l) => ({ ...l, counted: "", serials: [], qty: isSer(l) && !isCount ? "" : l.qty })) }));

  return (
    <InventoryShell>
      <FormPage
        formId="inv-stock-entry-form"
        onSubmit={save}
        side={side}
        footerLeft={posting.length ? `${posting.length} line(s) will post` : "Lines left at zero are skipped"}
        footer={
          <>
            <button type="button" onClick={() => navigate(LIST, { replace: true })} className={footerBtn} disabled={saving}>Cancel</button>
            <button type="button" onClick={() => setForm(blank())} className={footerBtn} disabled={saving}>Reset</button>
            <button type="submit" form="inv-stock-entry-form" disabled={saving} className={footerPrimary}>{saving ? "Posting…" : "Post entry"}</button>
          </>
        }
      >
        <Section title="Entry">
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
            <Field label="Type" required>
              <AppSelect value={form.type} onChange={setType} options={ENTRY_TYPE_OPTIONS} size="sm" />
            </Field>
            <Field label="Location" required>
              <AppSelect value={form.location} onChange={pickLocation} options={locationOptions} placeholder="Select…" searchable size="sm"
                createLabel="Add new location" onCreate={() => quick.open("location", { onCreated: (l) => pickLocation(l._id) })} />
            </Field>
            <Field label="Reference">
              <input className={inputClass} value={form.reference} onChange={(e) => set("reference", e.target.value)} placeholder="e.g. count sheet no." />
            </Field>
            <Field label="Reason" required>
              <TextArea maxLength={1000} value={form.notes} onChange={(e) => set("notes", e.target.value)} placeholder={form.type === "opening" ? "e.g. Opening stock 1 Jan" : "e.g. Shelf count, 3 missing"} />
            </Field>
          </div>
        </Section>

        <Section
          title="Items"
          bodyClass="p-0"
          right={
            <button type="button" onClick={addAll} disabled={!form.location} className="text-[11px] font-bold text-[#0B3B2E] hover:underline disabled:text-slate-400 disabled:no-underline" title="List every stock-tracked product (handy for opening stock)">
              + Add all products
            </button>
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] table-fixed text-xs">
              <thead className="bg-white text-[10px] font-black uppercase tracking-wide text-slate-500">
                <tr className="border-b border-slate-200">
                  <th className="w-8 px-2 py-1.5 text-left">#</th>
                  <th className="px-2 py-1.5 text-left">Product</th>
                  <th className="w-[10%] px-2 py-1.5 text-right">On hand</th>
                  {isCount && <th className="w-[10%] px-2 py-1.5 text-right">Counted</th>}
                  <th className="w-[10%] px-2 py-1.5 text-right">{isCount ? "Change ±" : isOut ? "Remove" : "Add"}</th>
                  <th className="w-[9%] px-2 py-1.5 text-right">After</th>
                  <th className="w-[12%] px-2 py-1.5 text-right">Unit cost</th>
                  {anyBatched && <th className="w-[11%] px-2 py-1.5 text-left">Batch</th>}
                  {anyBatched && <th className="w-[12%] px-2 py-1.5 text-left">Expiry</th>}
                  <th className="w-9" />
                </tr>
              </thead>
              <tbody>
                {form.lines.map((l, i) => {
                  const p = productById.get(l.product);
                  const bal = balanceOf(l);
                  const c = changeOf(l);
                  const after = bal === null || !l.qty ? null : round3(bal + c);
                  const batched = p?.trackBatches === true;
                  const ser = isSer(l);
                  const dir = ser ? serialDir(l) : "";
                  // opening / return / write-off: the quantity is the number of serials
                  const qtyFromSerials = ser && !isCount;
                  return (
                    <React.Fragment key={i}>
                    <tr className={ser && dir ? "" : "border-b border-slate-100"}>
                      <td className="px-2 py-1 text-slate-500">{i + 1}</td>
                      <td className="px-2 py-1">
                        <AppSelect value={l.product} onChange={(v) => setLine(i, { product: v ?? "", counted: "", serials: [] })} options={trackedOptions} placeholder="Search products…" searchable size="sm"
                          createLabel="Add new product" onCreate={() => quick.open("product", { onCreated: (np) => setLine(i, { product: np._id, counted: "", serials: [] }) })} />
                      </td>
                      <td className="px-2 py-1 text-right tabular-nums text-slate-700">
                        {bal === null ? (l.product && loadingStock ? "…" : "-") : <>{fmtQty(bal)} <span className="text-[10px] text-slate-500">{p?.unitOfMeasure}</span></>}
                      </td>
                      {isCount && (
                        <td className="px-2 py-1">
                          <input type="number" step="any" className={`${tableInputClass} text-right tabular-nums`} value={l.counted} disabled={bal === null} onChange={(e) => setCounted(i, e.target.value)} placeholder="Count" />
                        </td>
                      )}
                      <td className="px-2 py-1">
                        <input type="number" step="any" min={isCount ? undefined : "0"} className={`${tableInputClass} text-right tabular-nums`} value={l.qty} readOnly={qtyFromSerials} title={qtyFromSerials ? "One per serial number listed below" : undefined} onChange={(e) => setChange(i, e.target.value)} placeholder={qtyFromSerials ? "Serials" : isCount ? "e.g. -3" : "0"} />
                      </td>
                      <td className={`px-2 py-1 text-right font-bold tabular-nums ${after !== null && after < 0 ? "text-red-600" : "text-slate-900"}`}>{after === null ? "-" : fmtQty(after)}</td>
                      <td className="px-2 py-1">
                        <CurrencyInput prefix={null} value={l.unitCost} onChange={(e) => setLine(i, { unitCost: e.target.value })} disabled={!(c > 0)} placeholder={p && c > 0 ? String(p.costPrice ?? "") : "Avg"} inputClassName={`${tableInputClass} text-right tabular-nums`} />
                      </td>
                      {anyBatched && (
                        <td className="px-2 py-1">
                          {batched ? <input className={tableInputClass} value={l.batch} onChange={(e) => setLine(i, { batch: e.target.value })} placeholder={c < 0 ? "Earliest" : form.type === "opening" ? "Required" : "Unbatched"} /> : <span className="text-slate-400">-</span>}
                        </td>
                      )}
                      {anyBatched && (
                        <td className="px-2 py-1">
                          {batched ? <input type="date" className={tableInputClass} value={l.expiryDate} onChange={(e) => setLine(i, { expiryDate: e.target.value })} disabled={!(c > 0)} /> : <span className="text-slate-400">-</span>}
                        </td>
                      )}
                      <td className="px-1 py-1 text-center">
                        <button type="button" title="Remove line" onClick={() => removeLine(i)} className={actionBtnDanger}><FaTimes size={11} /></button>
                      </td>
                    </tr>
                    {ser && dir && (
                      <tr className="border-b border-slate-100 bg-slate-50/60">
                        <td />
                        <td colSpan={(isCount ? 7 : 6) + (anyBatched ? 2 : 0)} className="px-2 pb-1.5 pt-0.5">
                          {dir === "in"
                            ? <SerialsBox mode="enter" incoming product={l.product} value={l.serials} onChange={(v) => setSerials(i, v)} need={isCount ? Math.abs(c) : undefined} label="Serial numbers coming in" />
                            : <SerialsBox mode="pick" value={l.serials} onChange={(v) => setSerials(i, v)} need={isCount ? Math.abs(c) : undefined} max={isCount ? Math.abs(c) : undefined} product={l.product} location={form.location} label="Units going out" />}
                        </td>
                      </tr>
                    )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between px-2 py-1.5">
            <button type="button" onClick={() => set("lines", [...form.lines, emptyLine()])} className="inline-flex items-center gap-1 text-xs font-bold text-[#0B3B2E] hover:underline">
              <FaPlus size={9} /> Add line
            </button>
            <span className="text-[11px] text-slate-600">{isCount ? "Type the shelf count, or the change." : "Unit cost blank = the current average cost."}</span>
          </div>
        </Section>
      </FormPage>
      {quick.element}
    </InventoryShell>
  );
};

export default InvStockEntryForm;
