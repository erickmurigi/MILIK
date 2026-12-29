import React, { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSelector } from "react-redux";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { toast } from "react-toastify";
import { FaFileAlt, FaTimes } from "react-icons/fa";
import PropertySaleShell from "./PropertySaleShell";
import FormPage from "../../components/common/FormPage";
import AppSelect from "../../components/common/AppSelect";
import { saleApi } from "../../services/propertySaleApi";
import { useTerms } from "../../hooks/useTerm";
import { useConfirm } from "../../context/ConfirmContext";
import useSalePhotoDraft from "../../hooks/useSalePhotoDraft";
import useSaleFormOptions, { keepSavedOption, agentLabel as agentOptionLabel } from "../../hooks/useSaleFormOptions";
import SaleDocumentsField from "./SaleDocumentsField";
import { saveWithDuplicateCheck } from "./saveWithDuplicateCheck";
import { Section, Field, SummaryRow, SideNote, PageMessage, labelClass, inputClass, textareaClass, footerBtn, footerPrimary } from "./saleFormUi";
import { kraPinBad, idOf } from "./saleFormHelpers";

// New / edit buyer — a full page (a buyer is a full record: identity and tax, contact, next of kin, what they
// want to buy, the responsible agent and KYC files). Routes: /sale/buyers/new and /sale/buyers/:id/edit.
// KYC files picked before the first save are uploaded right after it.
const LIST = "/sale/buyers";
const FALLBACK_SOURCES = ["walk_in", "referral", "online", "social_media", "agent", "cold_call", "other"];
const KYC_OPTIONS = [{ value: "pending", label: "Pending" }, { value: "verified", label: "Verified" }, { value: "rejected", label: "Rejected" }];
const humanize = (v) => String(v ?? "").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const nameToValue = (name) => String(name || "").toLowerCase().replace(/\s+/g, "_");
// keeps a saved value selectable even when it is no longer in the configured list
const withCurrent = (options, value, label = humanize) => (value && !options.some((o) => o.value === value) ? [...options, { value, label: label(value) }] : options);

const blankBuyer = () => ({
  fullName: "", idNumber: "", kraPin: "", phone: "", email: "", address: "", nationality: "Kenyan",
  source: "walk_in", customerType: "", interestedProject: "", preferredUnitType: "", purchaseRequirements: "",
  nextOfKin: { name: "", relationship: "", phone: "" },
  kycStatus: "pending", kycDocuments: [], notes: "", assignedAgent: "", assignmentReason: "",
});
const buyerToForm = (b) => ({
  ...blankBuyer(),
  fullName: b.fullName || "", idNumber: b.idNumber || "", kraPin: b.kraPin || "", phone: b.phone || "", email: b.email || "",
  address: b.address || "", nationality: b.nationality || "Kenyan", source: b.source || "walk_in",
  customerType: b.customerType || "", interestedProject: idOf(b.interestedProject), preferredUnitType: b.preferredUnitType || "",
  purchaseRequirements: b.purchaseRequirements || "",
  nextOfKin: { name: b.nextOfKin?.name || "", relationship: b.nextOfKin?.relationship || "", phone: b.nextOfKin?.phone || "" },
  kycStatus: b.kycStatus || "pending", kycDocuments: Array.isArray(b.kycDocuments) ? [...b.kycDocuments] : [],
  notes: b.notes || "", assignedAgent: idOf(b.assignedAgent),
});

function BuyerForm({ buyer, biz, returnTo }) {
  const T = useTerms("saleBuyer", "saleAgent", "saleProject");
  const navigate = useNavigate();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const { saleSettings, agentFormOptions: activeAgentOptions, ownRecordsOnly, myAgent } = useSaleFormOptions(biz);
  const agentFormOptions = useMemo(() => keepSavedOption(activeAgentOptions, buyer?.assignedAgent, agentOptionLabel), [activeAgentOptions, buyer]);
  const canAssign = !ownRecordsOnly;
  const [form, setForm] = useState(() => (buyer ? buyerToForm(buyer) : blankBuyer()));
  const [saving, setSaving] = useState(false);
  const initialAgent = idOf(buyer?.assignedAgent);
  // Moving a customer from one agent to another needs a reason (it goes on the audit log)
  const needsReason = Boolean(buyer && initialAgent && form.assignedAgent !== initialAgent);
  const pinBad = kraPinBad(form.kraPin);

  const useProjects = Boolean(saleSettings?.useProjects);
  const { data: projectsData } = useQuery({
    queryKey: ["sale-projects-ref", biz, "active"],
    queryFn: () => saleApi.listProjects({ business: biz, status: "active", limit: 200 }),
    enabled: !!biz && useProjects,
    staleTime: 5 * 60_000,
  });
  const sourceOptions = useMemo(() => {
    const configured = (saleSettings?.leadSources ?? []).filter((s) => s.isActive !== false);
    const base = configured.length ? configured.map((s) => ({ value: nameToValue(s.name), label: s.name })) : FALLBACK_SOURCES.map((s) => ({ value: s, label: humanize(s) }));
    return withCurrent(base, form.source);
  }, [saleSettings, form.source]);
  const customerTypeOptions = useMemo(() => withCurrent(
    (saleSettings?.customerTypes ?? []).filter((s) => s.isActive !== false).map((s) => ({ value: s.name, label: s.name })),
    form.customerType, String,
  ), [saleSettings, form.customerType]);
  const unitTypeOptions = useMemo(() => withCurrent(
    (saleSettings?.propertyTypes ?? []).filter((s) => s.isActive !== false).map((s) => ({ value: s.name, label: s.name })),
    form.preferredUnitType, String,
  ), [saleSettings, form.preferredUnitType]);
  const projectOptions = useMemo(() => {
    const list = (projectsData?.data ?? []).map((p) => ({ value: p._id, label: p.name }));
    const cur = buyer?.interestedProject;
    return cur && typeof cur === "object" && !list.some((o) => o.value === cur._id) ? [...list, { value: cur._id, label: cur.name || "Current project" }] : list;
  }, [projectsData, buyer]);

  const invalidate = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ["sale-buyers", biz] }),
    queryClient.invalidateQueries({ queryKey: ["sale-record-picker", "buyer"] }),
  ]);

  // KYC files: staged until the buyer exists, then uploaded straight away
  const docs = useSalePhotoDraft({
    entityId: buyer?._id || "",
    initialImages: buyer?.kycFiles || [],
    upload: saleApi.uploadBuyerDocuments,
    remove: saleApi.deleteBuyerDocument,
    onChanged: invalidate,
    itemLabel: "document",
    responseKey: "documents",
    fieldName: "documents",
  });

  const set = (key) => (e) => setForm((p) => ({ ...p, [key]: e.target.value }));
  const pick = (key) => (v) => setForm((p) => ({ ...p, [key]: v ?? "" }));
  const setKin = (key) => (e) => setForm((p) => ({ ...p, nextOfKin: { ...p.nextOfKin, [key]: e.target.value } }));

  const leave = () => {
    docs.clearStaged();
    navigate(returnTo || LIST, { replace: true });
  };

  const save = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!form.fullName.trim()) return toast.warning("Enter the full name");
    if (pinBad) return toast.warning("The KRA PIN should look like A012345678X");
    if (needsReason && !form.assignmentReason.trim()) return toast.warning(`Give a reason for moving this ${T.saleBuyer.toLowerCase()} to another ${T.saleAgent.toLowerCase()}`);
    setSaving(true);
    try {
      const { assignedAgent, assignmentReason, ...rest } = form;
      const payload = {
        ...rest,
        fullName: form.fullName.trim(),
        kraPin: form.kraPin.trim().toUpperCase(),
        interestedProject: form.interestedProject || null,
        business: biz,
        // Only managers send ownership; the server makes a sales agent's own new buyers theirs
        ...(canAssign && { assignedAgent: assignedAgent || null, assignmentReason }),
      };
      if (buyer) {
        await saleApi.updateBuyer(buyer._id, payload);
      } else {
        const res = await saveWithDuplicateCheck(saleApi.createBuyer, payload, confirm);
        if (!res) { setSaving(false); return; }
        await docs.uploadStaged(res.saved?._id || "");
      }
      await invalidate();
      toast.success(`${T.saleBuyer} ${buyer ? "updated" : "registered"}`);
      leave();
    } catch (err) {
      toast.error(err?.response?.data?.message || `Failed to save the ${T.saleBuyer.toLowerCase()}`);
      setSaving(false);
    }
  };

  const agentLabel = canAssign
    ? agentFormOptions.find((o) => o.value === form.assignedAgent)?.label || "Unassigned"
    : buyer ? buyer.assignedAgent?.fullName || "Unassigned" : myAgent?.fullName || "You";

  const side = (
    <>
      <Section title="Summary">
        {buyer && <SummaryRow label={`${T.saleBuyer} no.`} strong>{buyer.buyerNumber || "-"}</SummaryRow>}
        <SummaryRow label="Name" strong={!buyer}>{form.fullName.trim() || "-"}</SummaryRow>
        <SummaryRow label="KYC">{humanize(form.kycStatus)}</SummaryRow>
        <SummaryRow label="KYC files">{docs.saved.length + docs.staged.length}</SummaryRow>
        <SummaryRow label={T.saleAgent}>{agentLabel}</SummaryRow>
        {form.nextOfKin.name && <SummaryRow label="Next of kin">{form.nextOfKin.name}</SummaryRow>}
      </Section>
      {!buyer && <SideNote>A {T.saleBuyer.toLowerCase()} with the same phone number as an existing customer asks before saving.</SideNote>}
    </>
  );

  return (
    <FormPage
      formId="sale-buyer-form"
      onSubmit={save}
      side={side}
      footerLeft={buyer ? `Editing ${buyer.buyerNumber || ""} · ${buyer.fullName || ""}` : `New ${T.saleBuyer}`}
      footer={
        <>
          <button type="button" onClick={leave} disabled={saving} className={footerBtn}>Cancel</button>
          {!buyer && <button type="button" onClick={() => setForm(blankBuyer())} disabled={saving} className={footerBtn}>Reset</button>}
          <button type="submit" form="sale-buyer-form" disabled={saving} className={footerPrimary}>
            {saving ? "Saving…" : buyer ? `Update ${T.saleBuyer}` : `Register ${T.saleBuyer}`}
          </button>
        </>
      }
    >
      <Section title={buyer ? `Edit ${T.saleBuyer} · ${buyer.buyerNumber || ""}` : `New ${T.saleBuyer}`}>
        <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
          <Field label="Full name" required className="col-span-2">
            <input autoFocus value={form.fullName} onChange={set("fullName")} className={inputClass} placeholder="As on the ID / passport" />
          </Field>
          <Field label="National ID / passport" hint="Printed on the offer letter and sale agreement.">
            <input value={form.idNumber} onChange={set("idNumber")} className={inputClass} />
          </Field>
          <Field label="KRA PIN" hint={pinBad ? "Should look like A012345678X" : "Printed on the sale agreement."}>
            <input value={form.kraPin} onChange={set("kraPin")} maxLength={11} className={`${inputClass} font-mono uppercase placeholder:normal-case ${pinBad ? "!border-amber-400" : ""}`} placeholder="A012345678X, or blank" />
          </Field>
          <Field label="Phone">
            <input type="tel" value={form.phone} onChange={set("phone")} className={inputClass} placeholder="0712 345 678, or -" />
          </Field>
          <Field label="Email">
            <input type="email" value={form.email} onChange={set("email")} className={inputClass} placeholder="name@example.com, or -" />
          </Field>
          <Field label="Nationality">
            <input value={form.nationality} onChange={set("nationality")} className={inputClass} />
          </Field>
          <AppSelect label="Source" value={form.source} onChange={pick("source")} options={sourceOptions} size="sm" />
          <Field label="Address" className="col-span-2 md:col-span-4">
            <input value={form.address} onChange={set("address")} className={inputClass} placeholder="Postal and physical address" />
          </Field>
        </div>
      </Section>

      <Section title="What they want">
        <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
          {customerTypeOptions.length > 0 && (
            <AppSelect label="Customer type" value={form.customerType} onChange={pick("customerType")} options={customerTypeOptions} placeholder="Select" size="sm" clearable />
          )}
          {useProjects && (
            <AppSelect label={`Interested ${T.saleProject.toLowerCase()}`} value={form.interestedProject} onChange={pick("interestedProject")} options={projectOptions} placeholder="Any" size="sm" searchable clearable />
          )}
          {unitTypeOptions.length > 0 && (
            <AppSelect label="Preferred unit type" value={form.preferredUnitType} onChange={pick("preferredUnitType")} options={unitTypeOptions} placeholder="Any" size="sm" clearable />
          )}
          <Field label="Requirements" className="col-span-2 md:col-span-4">
            <textarea rows={2} value={form.purchaseRequirements} onChange={set("purchaseRequirements")} className={textareaClass} placeholder="Budget, size, floor, payment plan they can manage…" />
          </Field>
        </div>
      </Section>

      <Section title="Next of kin">
        <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
          <Field label="Name" className="col-span-2">
            <input value={form.nextOfKin.name} onChange={setKin("name")} className={inputClass} placeholder="Who to contact if the buyer can't be reached" />
          </Field>
          <Field label="Relationship">
            <input value={form.nextOfKin.relationship} onChange={setKin("relationship")} className={inputClass} placeholder="e.g. Spouse" />
          </Field>
          <Field label="Phone">
            <input type="tel" value={form.nextOfKin.phone} onChange={setKin("phone")} className={inputClass} placeholder="0712 345 678" />
          </Field>
        </div>
      </Section>

      <Section title={`Responsible ${T.saleAgent.toLowerCase()}`}>
        {canAssign ? (
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
            <div className="col-span-2">
              <AppSelect label={T.saleAgent} value={form.assignedAgent} onChange={pick("assignedAgent")} options={agentFormOptions} placeholder="Unassigned" size="sm" searchable clearable />
            </div>
            {needsReason && (
              <Field label="Reason for the change" required className="col-span-2">
                <input value={form.assignmentReason} onChange={set("assignmentReason")} className={inputClass} placeholder="e.g. Agent left, customer asked for someone else" />
              </Field>
            )}
          </div>
        ) : (
          <p className="text-[11px] text-slate-600">
            <span className="font-bold text-slate-800">{agentLabel}</span> · only a sales manager can change this
          </p>
        )}
      </Section>

      <Section title="KYC">
        <div className="grid gap-x-3 gap-y-2 md:grid-cols-4">
          <AppSelect label="KYC status" value={form.kycStatus} onChange={(v) => setForm((p) => ({ ...p, kycStatus: v || "pending" }))} options={KYC_OPTIONS} size="sm" />
          <div className="md:col-span-3">
            <SaleDocumentsField docs={docs} hasRecord={Boolean(buyer)} />
            {form.kycDocuments.length > 0 && (
              <div className="mt-2">
                <label className={labelClass}>Older KYC references</label>
                <p className="mb-1 text-[10px] text-slate-500">Text notes saved before file upload existed. No file is attached.</p>
                <div className="space-y-1">
                  {form.kycDocuments.map((doc, idx) => (
                    <div key={`${doc}-${idx}`} className="flex items-center gap-2 border border-slate-200 bg-slate-50 px-2.5 py-1">
                      <FaFileAlt size={9} className="flex-shrink-0 text-slate-400" />
                      <span className="min-w-0 flex-1 truncate text-xs text-slate-600">{doc}</span>
                      <button type="button" title="Remove" onClick={() => setForm((p) => ({ ...p, kycDocuments: p.kycDocuments.filter((_, i) => i !== idx) }))} className="text-rose-500 hover:text-rose-700">
                        <FaTimes size={9} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </Section>

      <Section title="Notes">
        <textarea rows={3} value={form.notes} onChange={set("notes")} className={textareaClass} placeholder="Anything the team should know" />
      </Section>
    </FormPage>
  );
}

export default function SaleBuyerForm() {
  const { id } = useParams();
  const state = useLocation().state || {};
  const biz = useSelector((s) => s.company?.currentCompany?._id);
  const { data: buyer, isPending, isError } = useQuery({
    queryKey: ["sale-buyer-edit", biz, id],
    queryFn: () => saleApi.getBuyer(id),
    enabled: !!biz && !!id,
    staleTime: 0,
  });

  let body;
  if (id && isError) body = <PageMessage error>Couldn't load this record.</PageMessage>;
  else if (id && (isPending || !buyer)) body = <PageMessage>Loading…</PageMessage>;
  else body = <BuyerForm key={id || "new"} buyer={id ? buyer : null} biz={biz} returnTo={state.returnTo} />;
  return <PropertySaleShell>{body}</PropertySaleShell>;
}
