// New / edit service provider (the company's suppliers and creditors) — full page. Who they are,
// tax held back from their payments, credit days and default expense account (both pre-fill new
// vouchers), where to pay them, and (when editing) what we owe them, open vouchers and last payment.
import React, { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useSelector } from "react-redux";
import { useQuery } from "@tanstack/react-query";
import { toast } from "react-toastify";
import DashboardLayout from "../../components/Layout/DashboardLayout";
import FormPage from "../../components/common/FormPage";
import BankDetailsFields from "../../components/common/BankDetailsFields";
import AppSelect from "../../components/common/AppSelect";
import { selectCurrentCompany, selectCurrentUser } from "../../redux/selectors";
import { createServiceProvider, getServiceProvider, updateServiceProvider } from "../../redux/apiCalls";
import { getCachedChartOfAccounts } from "../../utils/chartOfAccountsCache";
import { invalidateServiceProvidersCache } from "../../utils/serviceProvidersCache";
import useScopedSessionDraft, { buildScopedDraftKey } from "../../hooks/useScopedSessionDraft";

const LIST = "/accounts/service-providers";

const CATEGORY_OPTIONS = [
  { value: "general", label: "General" },
  { value: "maintenance", label: "Maintenance" },
  { value: "utilities", label: "Utilities" },
  { value: "security", label: "Security" },
  { value: "cleaning", label: "Cleaning" },
  { value: "legal", label: "Legal" },
  { value: "contractor", label: "Contractor" },
  { value: "other", label: "Other" },
];
const WHT_CATEGORIES = [
  { value: "professional_services", label: "Professional services (5%)", rate: 5 },
  { value: "management_fees", label: "Management fees (5%)", rate: 5 },
  { value: "rent", label: "Rent (5%)", rate: 5 },
  { value: "contractors", label: "Contractors (3%)", rate: 3 },
  { value: "dividends", label: "Dividends (5%)", rate: 5 },
  { value: "other", label: "Other" },
];
const KRA_PIN = /^[A-Z]\d{9}[A-Z]$/;

const labelClass = "mb-1 block text-xs font-bold text-slate-900";
const inputClass = "h-7 w-full border bg-white px-2.5 text-sm text-slate-900 placeholder:text-slate-500 outline-none transition focus:ring-1 border-slate-300 focus:border-[#0B3B2E] focus:ring-[#0B3B2E]/20";
const textareaClass = "w-full resize-none border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 placeholder:text-slate-500 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20";
const checkboxClass = "h-3.5 w-3.5 accent-[#0B3B2E]";
const footerBtn = "inline-flex h-8 items-center gap-1.5 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50";
const footerPrimary = "inline-flex h-8 items-center gap-1.5 bg-[#0B3B2E] px-4 text-xs font-black text-white transition hover:bg-[#0A3127] disabled:cursor-not-allowed disabled:opacity-60";

const Section = ({ title, children }) => (
  <div className="border border-slate-200 bg-white">
    <div className="border-b border-slate-200 bg-slate-50 px-3 py-1.5">
      <h3 className="text-[11px] font-black uppercase tracking-wide text-slate-800">{title}</h3>
    </div>
    <div className="p-2.5">{children}</div>
  </div>
);

const Field = ({ label, required, hint, className = "", children }) => (
  <div className={className}>
    <label className={labelClass}>{label}{required && <span className="ml-0.5 font-black text-red-600">*</span>}</label>
    {children}
    {hint && <p className="mt-0.5 text-[10px] text-slate-500">{hint}</p>}
  </div>
);

const Row = ({ label, children, strong }) => (
  <div className="flex items-baseline justify-between gap-2 py-0.5 text-xs">
    <span className="shrink-0 text-slate-600">{label}</span>
    <span className={`min-w-0 truncate text-right tabular-nums ${strong ? "font-black text-slate-900" : "font-semibold text-slate-800"}`}>{children}</span>
  </div>
);

const kes = (v) => `KES ${Number(v || 0).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString("en-GB") : "-");
const termsText = (d) => (Number(d) > 0 ? `${Number(d)} days credit` : "Due at once");

const emptyForm = () => ({
  name: "", contactPerson: "", phone: "", email: "", category: "general", kraPin: "", address: "",
  paymentTermsDays: "0", defaultExpenseAccount: "", subjectToWht: false, whtRate: "", whtCategory: "",
  paybillNumber: "", bankName: "", branchName: "", accountName: "", accountNumber: "", mobileNumber: "",
  isActive: true, notes: "",
});
const toForm = (p) => ({
  name: p.name || "", contactPerson: p.contactPerson || "", phone: p.phone || "", email: p.email || "",
  category: p.category || "general", kraPin: p.kraPin || "", address: p.address || "",
  paymentTermsDays: String(p.paymentTermsDays ?? 0),
  defaultExpenseAccount: p.defaultExpenseAccount?._id || p.defaultExpenseAccount || "",
  subjectToWht: Boolean(p.subjectToWht), whtRate: p.whtRate ? String(p.whtRate) : "", whtCategory: p.whtCategory || "",
  paybillNumber: p.paybillNumber || "", bankName: p.bankName || "", branchName: p.branchName || "",
  accountName: p.accountName || "", accountNumber: p.accountNumber || "", mobileNumber: p.mobileNumber || "",
  isActive: p.isActive !== false, notes: p.notes || "",
});
const TEXT_FIELDS = ["name", "contactPerson", "phone", "email", "category", "address", "whtCategory", "paybillNumber", "bankName", "branchName", "accountName", "accountNumber", "mobileNumber", "notes"];

const ServiceProviderForm = () => {
  const { id } = useParams();
  const isEdit = !!id;
  const navigate = useNavigate();
  const company = useSelector(selectCurrentCompany);
  const user = useSelector(selectCurrentUser);
  const companyId = company?._id;
  const [saving, setSaving] = useState(false);
  const [expenseAccounts, setExpenseAccounts] = useState([]);

  // a half-typed new provider survives a tab switch; editing always starts from the saved record
  const draftKey = buildScopedDraftKey({ page: "service-provider-form", companyId, userId: user?._id || user?.id, extra: "new" });
  const [form, setForm, clearDraft, hydrated] = useScopedSessionDraft(draftKey, emptyForm, { enabled: !isEdit });

  const { data: loaded, isLoading, error } = useQuery({
    queryKey: ["service-provider", companyId, id],
    queryFn: ({ signal }) => getServiceProvider(id, { signal }),
    enabled: isEdit && !!companyId,
    staleTime: 0,
  });
  const provider = loaded?.data;
  const summary = loaded?.summary;
  // fill the form once the provider arrives (render-time sync, not an effect)
  const [filledFrom, setFilledFrom] = useState(null);
  if (hydrated && provider && provider !== filledFrom) { setFilledFrom(provider); setForm(toForm(provider)); }

  useEffect(() => {
    if (!companyId) return;
    let live = true;
    getCachedChartOfAccounts(companyId)
      .then((rows) => { if (live) setExpenseAccounts((Array.isArray(rows) ? rows : []).filter((a) => a.type === "expense" && a.isPosting !== false && !a.isHeader)); })
      .catch(() => {});
    return () => { live = false; };
  }, [companyId]);
  const accountOptions = useMemo(
    () => expenseAccounts.map((a) => ({ value: a._id, label: `${a.code ? `${a.code} – ` : ""}${a.name}` })),
    [expenseAccounts]
  );

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const setVal = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const pin = form.kraPin.trim().toUpperCase();
  const pinBad = !!pin && !KRA_PIN.test(pin);
  const whtRateNum = Number(form.whtRate);
  const whtBad = form.subjectToWht && !(whtRateNum > 0 && whtRateNum <= 30);
  const termsNum = Number(form.paymentTermsDays);
  const termsBad = form.paymentTermsDays !== "" && !(Number.isInteger(termsNum) && termsNum >= 0 && termsNum <= 365);

  const save = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!form.name.trim()) { toast.error("Enter the provider name"); return; }
    // an older record's odd PIN can be kept as it is; a new or changed one must be right
    if (pinBad && pin !== String(provider?.kraPin || "").toUpperCase()) { toast.error("The KRA PIN should look like P051234567B"); return; }
    if (whtBad) { toast.error("Enter a WHT rate between 0.01 and 30"); return; }
    if (termsBad) { toast.error("Credit days must be a whole number from 0 to 365"); return; }
    setSaving(true);
    const payload = {
      ...Object.fromEntries(TEXT_FIELDS.map((k) => [k, String(form[k] || "").trim()])),
      kraPin: pin,
      paymentTermsDays: Number(form.paymentTermsDays) || 0,
      defaultExpenseAccount: form.defaultExpenseAccount || null,
      subjectToWht: form.subjectToWht,
      whtRate: form.subjectToWht ? whtRateNum : 0,
      isActive: form.isActive,
    };
    try {
      const saved = isEdit ? await updateServiceProvider(id, payload) : await createServiceProvider(payload);
      invalidateServiceProvidersCache(companyId);
      if (!isEdit) clearDraft();
      toast.success(isEdit ? "Provider updated" : "Provider saved");
      (saved?.duplicateWarnings || []).forEach((w) => {
        toast.warning(`This provider's ${w.label} matches ${w.matchedProviderName} (${w.matchedProviderCode}). Check it isn't the same vendor twice.`, { autoClose: 10000 });
      });
      navigate(LIST, { replace: true });
    } catch (err) {
      toast.error(err?.response?.data?.message || "Could not save the provider");
      setSaving(false);
    }
  };

  const reset = () => { setForm(emptyForm()); clearDraft(); };

  if (isEdit && (isLoading || error)) {
    return (
      <DashboardLayout lockContentScroll>
        <div className="flex h-full min-h-0 items-center justify-center bg-slate-50 p-2 text-sm text-slate-600">
          {error ? (error?.response?.data?.message || "Could not load the provider") : "Loading…"}
        </div>
      </DashboardLayout>
    );
  }

  const payTo = form.bankName
    ? `${form.bankName}${form.accountNumber ? ` · ${form.accountNumber}` : ""}`
    : form.mobileNumber ? `M-Pesa ${form.mobileNumber}` : form.paybillNumber ? `Paybill ${form.paybillNumber}` : "-";
  const defaultAccount = accountOptions.find((o) => String(o.value) === String(form.defaultExpenseAccount));

  const side = (
    <>
      <Section title="Summary">
        <Row label="Provider" strong>{form.name.trim() || "-"}</Row>
        {isEdit && <Row label="Code">{provider?.providerCode || "-"}</Row>}
        <Row label="Status">{form.isActive ? "Active" : "Inactive"}</Row>
        <Row label="Terms">{termsText(form.paymentTermsDays)}</Row>
        <Row label="WHT">{form.subjectToWht && whtRateNum > 0 ? `${whtRateNum}% held back` : "None"}</Row>
        <Row label="Expense account">{defaultAccount?.label || "-"}</Row>
        <Row label="Pay to">{payTo}</Row>
      </Section>
      {isEdit && summary && (
        <Section title="Account">
          <Row label="We owe them" strong>{kes(summary.owed)}</Row>
          <Row label="Open vouchers">{summary.openVouchers?.count ? `${summary.openVouchers.count} · ${kes(summary.openVouchers.amount)}` : "None"}</Row>
          <Row label="Last payment">{summary.lastPayment ? kes(summary.lastPayment.amount) : "-"}</Row>
          {summary.lastPayment && <Row label="">{summary.lastPayment.voucherNo} · {fmtDate(summary.lastPayment.date)}</Row>}
        </Section>
      )}
      {!isEdit && (
        <p className="border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-600">
          A provider code (SP0001…) is given on save. Credit days, WHT, expense account and bank details fill in on each new voucher for this provider.
        </p>
      )}
    </>
  );

  return (
    <DashboardLayout lockContentScroll>
      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-slate-50 p-2">
        <FormPage
          formId="service-provider-form"
          onSubmit={save}
          side={side}
          footerLeft={isEdit ? `Editing ${provider?.name || ""}${provider?.providerCode ? ` (${provider.providerCode})` : ""}` : "New service provider"}
          footer={
            <>
              <button type="button" onClick={() => navigate(LIST, { replace: true })} className={footerBtn} disabled={saving}>Cancel</button>
              {!isEdit && <button type="button" onClick={reset} className={footerBtn} disabled={saving}>Reset</button>}
              <button type="submit" form="service-provider-form" disabled={saving} className={footerPrimary}>{saving ? "Saving…" : isEdit ? "Save changes" : "Save provider"}</button>
            </>
          }
        >
          <Section title="Provider">
            <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
              <Field label="Provider name" required className="col-span-2">
                <input autoFocus className={inputClass} value={form.name} onChange={set("name")} placeholder="e.g. Apex Plumbing Ltd" />
              </Field>
              <AppSelect label="Category" value={form.category} onChange={(v) => setVal("category", v || "general")} options={CATEGORY_OPTIONS} size="sm" />
              <Field label="KRA PIN" hint={pinBad ? "Should look like P051234567B" : undefined}>
                <input className={`${inputClass} font-mono uppercase placeholder:normal-case ${pinBad ? "!border-amber-400" : ""}`} maxLength={11} value={form.kraPin} onChange={set("kraPin")} placeholder="P051234567B" />
              </Field>
              <Field label="Contact person">
                <input className={inputClass} value={form.contactPerson} onChange={set("contactPerson")} placeholder="Who you deal with" />
              </Field>
              <Field label="Phone">
                <input type="tel" className={inputClass} value={form.phone} onChange={set("phone")} placeholder="0712 345 678, or -" />
              </Field>
              <Field label="Email">
                <input type="email" className={inputClass} value={form.email} onChange={set("email")} placeholder="accounts@vendor.co.ke" />
              </Field>
              <Field label="Status">
                <label className="inline-flex h-7 cursor-pointer items-center gap-2 text-xs font-bold text-slate-800">
                  <input type="checkbox" className={checkboxClass} checked={form.isActive} onChange={(e) => setVal("isActive", e.target.checked)} />
                  Active
                </label>
              </Field>
              <Field label="Address" hint="Printed on payment vouchers." className="col-span-2 md:col-span-4">
                <input className={inputClass} maxLength={300} value={form.address} onChange={set("address")} placeholder="Building, street, town / P.O. Box" />
              </Field>
            </div>
          </Section>

          <Section title="Tax & terms">
            <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
              <Field label="Withholding tax" hint="Held back from each payment.">
                <label className="inline-flex h-7 cursor-pointer items-center gap-2 text-xs font-bold text-slate-800">
                  <input
                    type="checkbox"
                    className={checkboxClass}
                    checked={form.subjectToWht}
                    onChange={(e) => {
                      const on = e.target.checked;
                      setForm((f) => ({ ...f, subjectToWht: on, whtRate: on ? (f.whtRate || "5") : "" }));
                    }}
                  />
                  Deduct WHT
                </label>
              </Field>
              <Field label="WHT rate (%)" hint={whtBad ? "Between 0.01 and 30" : undefined}>
                <input type="number" min="0" max="30" step="0.01" disabled={!form.subjectToWht} className={`${inputClass} disabled:bg-slate-50 ${whtBad ? "!border-amber-400" : ""}`} value={form.whtRate} onChange={set("whtRate")} placeholder={form.subjectToWht ? "e.g. 5" : "-"} />
              </Field>
              <AppSelect
                label="WHT category"
                value={form.whtCategory}
                onChange={(v) => {
                  const cat = WHT_CATEGORIES.find((c) => c.value === v);
                  setForm((f) => ({ ...f, whtCategory: v || "", ...(cat?.rate && f.subjectToWht ? { whtRate: String(cat.rate) } : {}) }));
                }}
                options={WHT_CATEGORIES}
                placeholder="Select"
                size="sm"
                clearable
                disabled={!form.subjectToWht}
              />
              <Field label="Credit days" hint={termsBad ? "Whole number, 0 to 365" : "Sets the due date on new vouchers."}>
                <input type="number" min="0" max="365" step="1" className={`${inputClass} ${termsBad ? "!border-amber-400" : ""}`} value={form.paymentTermsDays} onChange={set("paymentTermsDays")} />
              </Field>
              <div className="col-span-2">
                <AppSelect
                  label="Default expense account"
                  value={form.defaultExpenseAccount}
                  onChange={(v) => setVal("defaultExpenseAccount", v || "")}
                  options={accountOptions}
                  placeholder="None, pick on each voucher"
                  size="sm"
                  searchable
                  clearable
                />
                <p className="mt-0.5 text-[10px] text-slate-500">Fills blank lines on new vouchers and requisitions.</p>
              </div>
              <Field label="Paybill / till" hint="For M-Pesa paybill or till payments.">
                <input className={inputClass} value={form.paybillNumber} onChange={set("paybillNumber")} placeholder="e.g. 522522" />
              </Field>
            </div>
          </Section>

          <BankDetailsFields values={form} onChange={setVal} title="Where to pay them" />

          <Section title="Notes">
            <textarea rows={3} className={textareaClass} value={form.notes} onChange={set("notes")} placeholder="Anything the team should know: contract dates, service days, account rep…" />
          </Section>
        </FormPage>
      </div>
    </DashboardLayout>
  );
};

export default ServiceProviderForm;
