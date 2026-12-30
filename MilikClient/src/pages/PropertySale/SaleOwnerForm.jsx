import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSelector } from "react-redux";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { toast } from "react-toastify";
import PropertySaleShell from "./PropertySaleShell";
import FormPage from "../../components/common/FormPage";
import AppSelect from "../../components/common/AppSelect";
import BankDetailsFields from "../../components/common/BankDetailsFields";
import { saleApi } from "../../services/propertySaleApi";
import { useTerms } from "../../hooks/useTerm";
import { Section, Field, Check, SummaryRow, SideNote, PageMessage, inputClass, footerBtn, footerPrimary } from "./saleFormUi";
import { kraPinBad } from "./saleFormHelpers";
import TextArea from "../../components/common/TextArea";

// New / edit owner (whose property the company sells, or the programme that pays commission on deposit-only
// projects) — a full page. Routes: /sale/owners/new and /sale/owners/:id/edit.
const LIST = "/sale/owners";
const STATUS_OPTIONS = [{ value: "active", label: "Active" }, { value: "inactive", label: "Inactive" }];
const EXPECTED_PAYMENT_OPTIONS = [
  { value: "none", label: "No fixed timing" },
  { value: "days", label: "After a number of days" },
  { value: "on_buyer_completion", label: "When the buyer completes" },
];
const BANK_KEYS = ["bankName", "branchName", "accountName", "accountNumber", "mobileNumber"];

const blankOwner = () => ({
  fullName: "", phone: "", email: "", idNumber: "", kraPin: "", address: "", status: "active", notes: "",
  payeeBank: Object.fromEntries(BANK_KEYS.map((k) => [k, ""])),
  commissionTerms: { vatApplies: false, vatRate: 16, vatInclusive: false, whtRate: "", expectedPayment: "none", expectedPaymentDays: 30 },
});
const ownerToForm = (o) => {
  const t = o.commissionTerms || {};
  return {
    ...blankOwner(),
    fullName: o.fullName || "", phone: o.phone || "", email: o.email || "", idNumber: o.idNumber || "", kraPin: o.kraPin || "",
    address: o.address || "", status: o.status || "active", notes: o.notes || "",
    payeeBank: Object.fromEntries(BANK_KEYS.map((k) => [k, o.payeeBank?.[k] || ""])),
    // whtRate "" = no rate of its own: the company rate applies
    commissionTerms: {
      vatApplies: Boolean(t.vatApplies), vatRate: t.vatRate ?? 16, vatInclusive: Boolean(t.vatInclusive),
      whtRate: t.whtRate ?? "", expectedPayment: t.expectedPayment || "none", expectedPaymentDays: t.expectedPaymentDays ?? 30,
    },
  };
};
const num = (v, fallback) => (v === "" || v == null || !Number.isFinite(Number(v)) ? fallback : Number(v));

function OwnerForm({ owner, biz, returnTo }) {
  const T = useTerms("saleOwner", "saleProjects");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [form, setForm] = useState(() => (owner ? ownerToForm(owner) : blankOwner()));
  const [saving, setSaving] = useState(false);
  const terms = form.commissionTerms;
  const pinBad = kraPinBad(form.kraPin);

  const set = (key) => (e) => setForm((p) => ({ ...p, [key]: e.target.value }));
  const setBank = (key, value) => setForm((p) => ({ ...p, payeeBank: { ...p.payeeBank, [key]: value } }));
  const setTerm = (key, value) => setForm((p) => ({ ...p, commissionTerms: { ...p.commissionTerms, [key]: value } }));
  const leave = () => navigate(returnTo || LIST, { replace: true });

  const save = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!form.fullName.trim()) return toast.warning("Enter the full name");
    if (pinBad) return toast.warning("The KRA PIN should look like P051234567B");
    setSaving(true);
    try {
      const payload = {
        ...form,
        fullName: form.fullName.trim(),
        kraPin: form.kraPin.trim().toUpperCase(),
        business: biz,
        commissionTerms: {
          ...terms,
          vatRate: num(terms.vatRate, 16),
          whtRate: num(terms.whtRate, null), // blank = use the company rate
          expectedPaymentDays: num(terms.expectedPaymentDays, 30),
        },
      };
      if (owner) await saleApi.updateOwner(owner._id, payload);
      else await saleApi.createOwner(payload);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["sale-owners", biz] }),
        queryClient.invalidateQueries({ queryKey: ["sale-owners-ref", biz] }),
      ]);
      toast.success(`${T.saleOwner} ${owner ? "updated" : "registered"}`);
      leave();
    } catch (err) {
      toast.error(err?.response?.data?.message || `Failed to save the ${T.saleOwner.toLowerCase()}`);
      setSaving(false);
    }
  };

  const bank = form.payeeBank;
  const payTo = bank.bankName ? `${bank.bankName}${bank.accountNumber ? ` · ${bank.accountNumber}` : ""}` : bank.mobileNumber ? `M-Pesa ${bank.mobileNumber}` : "-";
  const side = (
    <>
      <Section title="Summary">
        {owner && <SummaryRow label={`${T.saleOwner} no.`} strong>{owner.ownerNumber || "-"}</SummaryRow>}
        <SummaryRow label="Name" strong={!owner}>{form.fullName.trim() || "-"}</SummaryRow>
        <SummaryRow label="Status">{form.status === "active" ? "Active" : "Inactive"}</SummaryRow>
        <SummaryRow label="Pay to">{payTo}</SummaryRow>
        <SummaryRow label="Commission VAT">{terms.vatApplies ? `${terms.vatRate}%${terms.vatInclusive ? " (included)" : ""}` : "None"}</SummaryRow>
      </Section>
      <SideNote>Payout details and KRA PIN are printed on the {T.saleOwner.toLowerCase()} profile and statements.</SideNote>
    </>
  );

  return (
    <FormPage
      formId="sale-owner-form"
      onSubmit={save}
      side={side}
      footerLeft={owner ? `Editing ${owner.ownerNumber || ""} · ${owner.fullName || ""}` : `New ${T.saleOwner}`}
      footer={
        <>
          <button type="button" onClick={leave} disabled={saving} className={footerBtn}>Cancel</button>
          {!owner && <button type="button" onClick={() => setForm(blankOwner())} disabled={saving} className={footerBtn}>Reset</button>}
          <button type="submit" form="sale-owner-form" disabled={saving} className={footerPrimary}>
            {saving ? "Saving…" : owner ? `Update ${T.saleOwner}` : `Save ${T.saleOwner}`}
          </button>
        </>
      }
    >
      <Section title={owner ? `Edit ${T.saleOwner} · ${owner.ownerNumber || ""}` : `New ${T.saleOwner}`}>
        <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
          <Field label="Full name" required className="col-span-2">
            <input autoFocus value={form.fullName} onChange={set("fullName")} className={inputClass} placeholder="Person or company name" />
          </Field>
          <Field label="National ID / reg. no.">
            <input value={form.idNumber} onChange={set("idNumber")} className={inputClass} />
          </Field>
          <Field label="KRA PIN" hint={pinBad ? "Should look like P051234567B" : undefined}>
            <input value={form.kraPin} onChange={set("kraPin")} maxLength={11} className={`${inputClass} font-mono uppercase placeholder:normal-case ${pinBad ? "!border-amber-400" : ""}`} placeholder="P051234567B, or blank" />
          </Field>
          <Field label="Phone">
            <input type="tel" value={form.phone} onChange={set("phone")} className={inputClass} placeholder="0712 345 678, or -" />
          </Field>
          <Field label="Email">
            <input type="email" value={form.email} onChange={set("email")} className={inputClass} placeholder="name@example.com, or -" />
          </Field>
          <AppSelect label="Status" value={form.status} onChange={(v) => setForm((p) => ({ ...p, status: v || "active" }))} options={STATUS_OPTIONS} size="sm" />
          <Field label="Address" className="col-span-2 md:col-span-4">
            <input value={form.address} onChange={set("address")} className={inputClass} placeholder="Postal and physical address" />
          </Field>
        </div>
      </Section>

      <BankDetailsFields values={form.payeeBank} onChange={setBank} title="Where to pay them" />

      <Section title={`Commission terms (deposit-only ${T.saleProjects.toLowerCase()})`}>
        <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
          <div className="col-span-2 flex flex-wrap items-end gap-x-4 gap-y-2 pb-1.5 md:col-span-4">
            <Check checked={terms.vatApplies} onChange={(v) => setTerm("vatApplies", v)} label="Charge VAT on our commission" />
            {terms.vatApplies && <Check checked={terms.vatInclusive} onChange={(v) => setTerm("vatInclusive", v)} label="Commission already includes VAT" />}
          </div>
          {terms.vatApplies && (
            <Field label="VAT rate %">
              <input type="number" min="0" max="100" step="0.01" value={terms.vatRate} onChange={(e) => setTerm("vatRate", e.target.value)} className={inputClass} />
            </Field>
          )}
          <Field label="WHT they deduct (%)" hint="Blank = the company rate.">
            <input type="number" min="0" max="100" step="0.01" value={terms.whtRate ?? ""} onChange={(e) => setTerm("whtRate", e.target.value)} className={inputClass} placeholder="Company rate" />
          </Field>
          <AppSelect label="When they pay" value={terms.expectedPayment} onChange={(v) => setTerm("expectedPayment", v || "none")} options={EXPECTED_PAYMENT_OPTIONS} size="sm" />
          {terms.expectedPayment === "days" && (
            <Field label="Days" hint="Ages the commission receivable.">
              <input type="number" min="0" value={terms.expectedPaymentDays} onChange={(e) => setTerm("expectedPaymentDays", e.target.value)} className={inputClass} />
            </Field>
          )}
        </div>
      </Section>

      <Section title="Notes">
        <TextArea value={form.notes} onChange={set("notes")} placeholder="Anything the team should know" />
      </Section>
    </FormPage>
  );
}

export default function SaleOwnerForm() {
  const { id } = useParams();
  const state = useLocation().state || {};
  const biz = useSelector((s) => s.company?.currentCompany?._id);
  const { data: owner, isPending, isError } = useQuery({
    queryKey: ["sale-owner-edit", biz, id],
    queryFn: () => saleApi.getOwner(id),
    enabled: !!biz && !!id,
    staleTime: 0,
  });

  let body;
  if (id && isError) body = <PageMessage error>Couldn't load this record.</PageMessage>;
  else if (id && (isPending || !owner)) body = <PageMessage>Loading…</PageMessage>;
  else body = <OwnerForm key={id || "new"} owner={id ? owner : null} biz={biz} returnTo={state.returnTo} />;
  return <PropertySaleShell>{body}</PropertySaleShell>;
}
