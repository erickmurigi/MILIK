// Manual stock entry (count correction, write-off, opening stock, customer return) — shared by the
// Stock Adjustments and Stock Movements pages. The server prices stock going out at the average cost,
// forces write-offs negative and refuses negative opening / return entries; a stock-out larger than
// what is on hand comes back as a 409 with the reason.
import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "react-toastify";
import AppSelect from "../../components/common/AppSelect";
import CurrencyInput from "../../components/common/CurrencyInput";
import Modal from "../../components/common/Modal";
import { inventoryApi } from "../../services/inventoryApi";
import { Section, Field, inputClass, footerBtn, footerPrimary } from "./invUi";
import { apiError, fmtQty } from "./invHelpers";
import { ENTRY_TYPES, ENTRY_TYPE_OPTIONS, useStockPickers } from "./invStockPickers";

const emptyForm = () => ({ type: "adjustment", location: "", product: "", qty: "", counted: "", unitCost: "", reference: "", notes: "" });
const round3 = (n) => Math.round(n * 1000) / 1000;

const InvStockEntryModal = ({ onClose, onSaved }) => {
  const { products, locationOptions, trackedOptions } = useStockPickers();
  const [form, setForm] = useState(() => ({ ...emptyForm(), location: locationOptions.length === 1 ? locationOptions[0].value : "" }));
  const [saving, setSaving] = useState(false);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const { data: balanceData, isFetching: loadingBalance } = useQuery({
    queryKey: ["inv-balance", form.location, form.product],
    queryFn: () => inventoryApi.getBalance({ location: form.location, product: form.product }),
    enabled: !!(form.location && form.product),
    staleTime: 0,
  });
  const balance = form.location && form.product && balanceData ? Number(balanceData.balance || 0) : null;
  const product = products.find((p) => p._id === form.product);
  const uom = product?.unitOfMeasure || "";
  const isAdjustment = form.type === "adjustment";

  // the signed change this entry makes
  const raw = Number(form.qty || 0);
  const change = form.type === "writeoff" ? -Math.abs(raw) : raw;
  const after = balance === null ? null : round3(balance + change);

  // count correction: typing the counted figure works out the change, and the other way round
  const setCounted = (v) => setForm((f) => ({ ...f, counted: v, qty: v === "" || balance === null ? f.qty : String(round3(Number(v) - balance)) }));
  const setChange = (v) => setForm((f) => ({ ...f, qty: v, counted: isAdjustment && v !== "" && balance !== null ? String(round3(balance + Number(v))) : "" }));

  const save = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!form.location) { toast.error("Pick the location"); return; }
    if (!form.product) { toast.error("Pick the product"); return; }
    if (!raw) { toast.error(isAdjustment ? "Enter the count or the change" : "Enter the quantity"); return; }
    if ((form.type === "opening" || form.type === "return") && raw < 0) { toast.error("Enter a positive quantity"); return; }
    if (!form.notes.trim()) { toast.error("Enter the reason"); return; }
    if (after !== null && change < 0 && after < 0) { toast.error(`Only ${fmtQty(balance)} ${uom} on hand at this location`); return; }
    setSaving(true);
    try {
      await inventoryApi.createManualEntry({
        location: form.location,
        product: form.product,
        type: form.type,
        qty: change,
        // blank = the product's current average cost (stock going out always uses it)
        unitCost: change > 0 && form.unitCost !== "" ? Number(form.unitCost) : undefined,
        reference: form.reference.trim() || undefined,
        notes: form.notes.trim(),
      });
      toast.success("Stock entry posted");
      onSaved();
    } catch (err) {
      toast.error(apiError(err, "Could not post the entry"));
      setSaving(false);
    }
  };

  return (
    <Modal
      title="New stock entry"
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" onClick={onClose} className={footerBtn}>Cancel</button>
          <button type="button" onClick={() => setForm(emptyForm())} className={footerBtn}>Reset</button>
          <button type="submit" form="inv-stock-entry-form" disabled={saving} className={footerPrimary}>{saving ? "Posting…" : "Post entry"}</button>
        </>
      }
    >
      <form id="inv-stock-entry-form" onSubmit={save} className="space-y-2">
        <Section title="Entry">
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
            <Field label="Type" required>
              <AppSelect value={form.type} onChange={(v) => setForm((f) => ({ ...f, type: v || "adjustment", qty: "", counted: "" }))} options={ENTRY_TYPE_OPTIONS} size="sm" />
            </Field>
            <Field label="Location" required>
              <AppSelect value={form.location} onChange={(v) => setForm((f) => ({ ...f, location: v ?? "", counted: "" }))} options={locationOptions} placeholder="Select…" searchable size="sm" />
            </Field>
            <Field label="Product" required className="col-span-2">
              <AppSelect value={form.product} onChange={(v) => setForm((f) => ({ ...f, product: v ?? "", counted: "" }))} options={trackedOptions} placeholder="Search products…" searchable size="sm" />
            </Field>
          </div>
          <p className="mt-1.5 text-[11px] text-slate-600">{ENTRY_TYPES[form.type]?.hint}</p>
        </Section>

        <Section title="Quantity and cost">
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
            <Field label="On hand now">
              <div className="flex h-7 items-center border border-slate-200 bg-slate-50 px-2.5 text-sm font-bold tabular-nums text-slate-800">
                {balance === null ? (loadingBalance ? "…" : "-") : `${fmtQty(balance)} ${uom}`}
              </div>
            </Field>
            {isAdjustment ? (
              <>
                <Field label="Counted">
                  <input type="number" step="any" className={inputClass} value={form.counted} disabled={balance === null}
                    onChange={(e) => setCounted(e.target.value)} placeholder={balance === null ? "Pick product first" : "Shelf count"} />
                </Field>
                <Field label="Change (+ / -)" required>
                  <input type="number" step="any" className={inputClass} value={form.qty} onChange={(e) => setChange(e.target.value)} placeholder="e.g. -3" />
                </Field>
              </>
            ) : (
              <Field label={form.type === "writeoff" ? "Quantity to remove" : "Quantity to add"} required className="col-span-1 md:col-span-2">
                <input type="number" min="0" step="any" className={inputClass} value={form.qty} onChange={(e) => setChange(e.target.value)} placeholder="0" />
              </Field>
            )}
            <Field label="After this entry">
              <div className={`flex h-7 items-center border border-slate-200 bg-slate-50 px-2.5 text-sm font-bold tabular-nums ${after !== null && after < 0 ? "text-red-600" : "text-slate-800"}`}>
                {after === null || !raw ? "-" : `${fmtQty(after)} ${uom}`}
              </div>
            </Field>
            <Field label="Unit cost" hint={change > 0 ? "Blank uses the current average cost." : "Stock out leaves at the average cost."}>
              <CurrencyInput value={form.unitCost} onChange={(e) => set("unitCost", e.target.value)} disabled={!(change > 0)} placeholder={product ? String(product.costPrice ?? "") : ""} />
            </Field>
            <Field label="Reference">
              <input className={inputClass} value={form.reference} onChange={(e) => set("reference", e.target.value)} placeholder="Optional, e.g. count sheet no." />
            </Field>
            <Field label="Reason" required className="col-span-2">
              <input className={inputClass} value={form.notes} onChange={(e) => set("notes", e.target.value)} placeholder="e.g. Shelf count 47, system 50: 3 missing" />
            </Field>
          </div>
        </Section>
      </form>
    </Modal>
  );
};

export default InvStockEntryModal;
