// New / edit supplier — full page. Contact, terms (credit days, delivery lead time), where to pay them,
// and (when editing) what we owe them and their open orders.
import React, { Fragment, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { toast } from "react-toastify";
import InventoryShell from "./InventoryShell";
import FormPage from "../../components/common/FormPage";
import BankDetailsFields from "../../components/common/BankDetailsFields";
import { inventoryApi } from "../../services/inventoryApi";
import { Section, Field, inputClass, footerBtn, footerPrimary } from "./invUi";
import { apiError, fmtAmt, fmtDateShort } from "./invHelpers";
import TextArea from "../../components/common/TextArea";

const LIST = "/inventory/suppliers";
const emptyBank = () => ({ bankName: "", branchName: "", accountName: "", accountNumber: "", mobileNumber: "" });
const emptyForm = () => ({
  name: "", contactName: "", phone: "", email: "", kraPin: "", address: "", city: "", notes: "",
  paymentTermsDays: "0", leadTimeDays: "0", bankDetails: emptyBank(),
});
const toForm = (s) => ({
  name: s.name || "", contactName: s.contactName || "", phone: s.phone || "", email: s.email || "",
  kraPin: s.kraPin || "", address: s.address || "", city: s.city || "", notes: s.notes || "",
  paymentTermsDays: String(s.paymentTermsDays ?? 0), leadTimeDays: String(s.leadTimeDays ?? 0),
  bankDetails: { ...emptyBank(), ...(s.bankDetails || {}) },
});
const KRA_PIN = /^[AP]\d{9}[A-Z]$/;
const termsText = (d) => (Number(d) > 0 ? `${Number(d)} days credit` : "Pay on delivery");

const Row = ({ label, children, strong }) => (
  <div className="flex items-baseline justify-between gap-2 py-0.5 text-xs">
    <span className="text-slate-600">{label}</span>
    <span className={`text-right tabular-nums ${strong ? "font-black text-slate-900" : "font-semibold text-slate-800"}`}>{children}</span>
  </div>
);

// embedded: { onSaved(record), onCancel } when opened by "+ Add new supplier" from another form
const InvSupplierForm = ({ embedded = null }) => {
  const params = useParams();
  const id = embedded ? undefined : params.id;
  const isEdit = !!id;
  const navigate = useNavigate();
  const Shell = embedded ? Fragment : InventoryShell;
  const leave = () => (embedded ? embedded.onCancel() : navigate(LIST, { replace: true }));
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  const { data: loaded, isLoading, error } = useQuery({
    queryKey: ["inv-supplier", id],
    queryFn: () => inventoryApi.getSupplierWithSummary(id),
    enabled: isEdit,
    staleTime: 0,
  });
  const supplier = loaded?.data;
  const summary = loaded?.summary;
  // fill the form once the supplier arrives (render-time sync, not an effect)
  const [filledFrom, setFilledFrom] = useState(null);
  if (supplier && supplier !== filledFrom) { setFilledFrom(supplier); setForm(toForm(supplier)); }

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const setBank = (k, v) => setForm((f) => ({ ...f, bankDetails: { ...f.bankDetails, [k]: v } }));
  const pinBad = form.kraPin.trim() && !KRA_PIN.test(form.kraPin.trim().toUpperCase());

  const save = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!form.name.trim()) { toast.error("Enter the supplier name"); return; }
    if (pinBad) { toast.error("The KRA PIN should look like P051234567B"); return; }
    setSaving(true);
    const payload = {
      ...Object.fromEntries(["name", "contactName", "phone", "email", "kraPin", "address", "city", "notes"].map((k) => [k, form[k].trim()])),
      paymentTermsDays: Number(form.paymentTermsDays) || 0,
      leadTimeDays: Number(form.leadTimeDays) || 0,
      bankDetails: Object.fromEntries(Object.entries(form.bankDetails).map(([k, v]) => [k, String(v || "").trim()])),
    };
    try {
      const saved = isEdit ? await inventoryApi.updateSupplier(id, payload) : await inventoryApi.createSupplier(payload);
      toast.success(isEdit ? "Supplier updated" : "Supplier created");
      if (embedded) { await embedded.onSaved(saved); return; }
      navigate(LIST, { replace: true });
    } catch (err) {
      toast.error(apiError(err, "Could not save the supplier"));
      setSaving(false);
    }
  };

  if (isEdit && (isLoading || error)) {
    return (
      <InventoryShell>
        <div className="flex flex-1 items-center justify-center border border-slate-200 bg-white text-sm text-slate-600">
          {error ? apiError(error, "Could not load the supplier") : "Loading…"}
        </div>
      </InventoryShell>
    );
  }

  const side = (
    <>
      <Section title="Summary">
        <Row label="Supplier" strong>{form.name.trim() || "-"}</Row>
        <Row label="Terms">{termsText(form.paymentTermsDays)}</Row>
        <Row label="Delivers in">{Number(form.leadTimeDays) > 0 ? `${Number(form.leadTimeDays)} days` : "-"}</Row>
        <Row label="Pay to">
          {form.bankDetails.bankName ? `${form.bankDetails.bankName}${form.bankDetails.accountNumber ? ` · ${form.bankDetails.accountNumber}` : ""}` : form.bankDetails.mobileNumber ? `M-Pesa ${form.bankDetails.mobileNumber}` : "-"}
        </Row>
      </Section>
      {isEdit && summary && (
        <Section title="Account">
          <Row label="We owe them" strong>KES {fmtAmt(summary.owed)}</Row>
          <Row label="Open orders">{summary.openOrders}</Row>
          <Row label="Last order">{summary.lastOrder ? `${summary.lastOrder.poNumber} · ${fmtDateShort(summary.lastOrder.orderDate)}` : "-"}</Row>
          {summary.accountCode && <Row label="Payables account">{summary.accountCode}</Row>}
        </Section>
      )}
      {!isEdit && (
        <p className="border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-600">
          A payables account (under Accounts Payable) is created for this supplier automatically. Goods received on their orders are owed there until you pay.
        </p>
      )}
    </>
  );

  return (
    <Shell>
      <FormPage
        embedded={!!embedded}
        formId={embedded ? "inv-supplier-form-quick" : "inv-supplier-form"}
        onSubmit={save}
        side={side}
        footerLeft={isEdit ? `Editing ${supplier?.name || ""}` : "New supplier"}
        footer={
          <>
            <button type="button" onClick={leave} className={footerBtn} disabled={saving}>Cancel</button>
            {!isEdit && <button type="button" onClick={() => setForm(emptyForm())} className={footerBtn} disabled={saving}>Reset</button>}
            <button type="submit" form={embedded ? "inv-supplier-form-quick" : "inv-supplier-form"} disabled={saving} className={footerPrimary}>{saving ? "Saving…" : isEdit ? "Save changes" : "Save supplier"}</button>
          </>
        }
      >
        <Section title="Supplier">
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
            <Field label="Supplier name" required className="col-span-2">
              <input autoFocus className={inputClass} value={form.name} onChange={set("name")} placeholder="e.g. Bidco Distributors Ltd" />
            </Field>
            <Field label="KRA PIN" hint={pinBad ? "Should look like P051234567B" : undefined}>
              <input className={`${inputClass} font-mono uppercase placeholder:normal-case ${pinBad ? "!border-amber-400" : ""}`} maxLength={11} value={form.kraPin} onChange={set("kraPin")} placeholder="P051234567B" />
            </Field>
            <Field label="Contact person">
              <input className={inputClass} value={form.contactName} onChange={set("contactName")} placeholder="Who you deal with" />
            </Field>
            <Field label="Phone">
              <input type="tel" className={inputClass} value={form.phone} onChange={set("phone")} placeholder="0712 345 678, or -" />
            </Field>
            <Field label="Email">
              <input type="email" className={inputClass} value={form.email} onChange={set("email")} placeholder="orders@supplier.co.ke, or -" />
            </Field>
            <Field label="Physical address">
              <input className={inputClass} value={form.address} onChange={set("address")} placeholder="Street / building / P.O. Box" />
            </Field>
            <Field label="Town">
              <input className={inputClass} value={form.city} onChange={set("city")} placeholder="e.g. Nairobi" />
            </Field>
          </div>
        </Section>

        <Section title="Terms">
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
            <Field label="Credit days" hint="0 = pay on delivery. Printed on purchase orders.">
              <input type="number" min="0" max="365" step="1" className={inputClass} value={form.paymentTermsDays} onChange={set("paymentTermsDays")} />
            </Field>
            <Field label="Delivers in (days)" hint="Fills the expected date on new orders.">
              <input type="number" min="0" max="365" step="1" className={inputClass} value={form.leadTimeDays} onChange={set("leadTimeDays")} />
            </Field>
          </div>
        </Section>

        <BankDetailsFields values={form.bankDetails} onChange={setBank} title="Where to pay them" />

        <Section title="Notes">
          <TextArea value={form.notes} onChange={set("notes")} placeholder="Anything the team should know: delivery days, minimum order, account rep…" />
        </Section>
      </FormPage>
    </Shell>
  );
};

export default InvSupplierForm;
