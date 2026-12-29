import React, { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSelector } from "react-redux";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { toast } from "react-toastify";
import PropertySaleShell from "./PropertySaleShell";
import FormPage from "../../components/common/FormPage";
import CurrencyInput from "../../components/common/CurrencyInput";
import AppSelect from "../../components/common/AppSelect";
import { saleApi } from "../../services/propertySaleApi";
import { useTerms } from "../../hooks/useTerm";
import useSalePhotoDraft from "../../hooks/useSalePhotoDraft";
import useSaleFormOptions, { keepSavedOption, agentLabel as agentOptionLabel, advocateLabel as advocateOptionLabel } from "../../hooks/useSaleFormOptions";
import SaleCustomField from "./SaleCustomField";
import SalePhotosField from "./SalePhotosField";
import SaleListingPriceApprovalModal from "./SaleListingPriceApprovalModal";
import { SIZE_UNIT_OPTIONS, STATUS_LABEL } from "../../utils/saleListingConstants";
import { blankListingForm, listingFormFromRow } from "../../utils/saleListingForm";
import {
  Section, Field, Check, SummaryRow, SideNote, PageMessage,
  inputClass, textareaClass, footerBtn, footerPrimary,
} from "./saleFormUi";
import { kes } from "./saleFormHelpers";

// New / edit listing or project unit — a full page (it outgrew the modal).
// Routes: /sale/listings/new and /sale/listings/:id/edit.
// Opened with navigate(path, { state: { projectId, returnTo } }): projectId makes a new record a unit inside that
// project (unit number required, location prefilled from the project); returnTo is where Save / Cancel go back to.
// An existing unit's project comes from the record itself.
const LIST = "/sale/listings";
const NO_TYPE_DEF = { fields: [], hiddenFields: [] };
const num = (v) => (v !== "" && v != null && Number.isFinite(Number(v)) ? Number(v) : null);

function ListingForm({ listing, project, biz, returnTo }) {
  const T = useTerms("saleListing", "saleAgent", "saleAdvocate", "saleUnit", "saleProject");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { propertyTypeOptions, propertyTypeDefs, agentFormOptions: activeAgentOptions, advocateFormOptions: activeAdvocateOptions } = useSaleFormOptions(biz);
  const agentFormOptions = useMemo(() => keepSavedOption(activeAgentOptions, listing?.assignedAgent, agentOptionLabel), [activeAgentOptions, listing]);
  const advocateFormOptions = useMemo(() => keepSavedOption(activeAdvocateOptions, listing?.assignedAdvocate, advocateOptionLabel), [activeAdvocateOptions, listing]);
  const blank = () => ({
    ...blankListingForm(propertyTypeOptions[0]?.value ?? "plot"),
    ...(project && { location: project.location || "", town: project.town || "", county: project.county || "", country: project.country || "Kenya" }),
  });
  const [form, setForm] = useState(() => (listing ? listingFormFromRow(listing) : blank()));
  const [saving, setSaving] = useState(false);
  const [priceApprovalOpen, setPriceApprovalOpen] = useState(false);
  const isUnit = Boolean(project);
  const noun = isUnit ? T.saleUnit : T.saleListing;

  const typeDef = propertyTypeDefs[String(form.propertyType || "").toLowerCase()] ?? NO_TYPE_DEF;
  const hides = (group) => typeDef.hiddenFields.includes(group);

  const invalidate = () => Promise.all(
    ["sale-listings", "sale-listings-ref", "sale-projects", "sale-project", "sale-project-units"]
      .map((k) => queryClient.invalidateQueries({ queryKey: [k, biz] }))
      .concat(queryClient.invalidateQueries({ queryKey: ["sale-dashboard"] }))
  );

  // Photos: staged locally until the record exists, then uploaded straight away
  const photos = useSalePhotoDraft({
    entityId: listing?._id || "",
    initialImages: listing?.images ?? [],
    upload: saleApi.uploadListingImages,
    remove: saleApi.deleteListingImage,
    onChanged: invalidate,
  });

  const set = (key) => (e) => setForm((p) => ({ ...p, [key]: e.target.value }));
  const pick = (key) => (v) => setForm((p) => ({ ...p, [key]: v ?? "" }));
  const setAttr = (key, value) => setForm((p) => ({ ...p, attributes: { ...(p.attributes || {}), [key]: value } }));

  const leave = () => {
    photos.clearStaged();
    navigate(returnTo || LIST, { replace: true });
  };

  const problem = () => {
    if (!form.title.trim()) return "Enter the title";
    if (isUnit && !String(form.unitNumber ?? "").trim()) return `Enter the ${T.saleUnit.toLowerCase()} number`;
    if (!(Number(form.askingPrice) > 0)) return "Enter the selling price";
    const missing = typeDef.fields.find((f) => f.required && f.kind !== "boolean" && String(form.attributes?.[f.key] ?? "").trim() === "");
    return missing ? `${missing.label} is required` : null;
  };

  const save = async (e) => {
    e.preventDefault();
    if (saving) return;
    const err = problem();
    if (err) return toast.warning(err);
    setSaving(true);
    try {
      const payload = {
        ...form, business: biz,
        title: form.title.trim(),
        askingPrice: Number(form.askingPrice),
        monthlyServiceCharge: num(form.monthlyServiceCharge),
        size: num(form.size),
        netArea: num(form.netArea),
        balconyArea: num(form.balconyArea) ?? 0,
        amenities: form.amenities ? form.amenities.split(",").map((s) => s.trim()).filter(Boolean) : [],
        assignedAgent: form.assignedAgent || undefined,
        assignedAdvocate: form.assignedAdvocate || undefined,
        // A new unit is created inside its project; the server ignores `project` on edits
        ...(!listing && project && { project: project._id }),
      };
      if (listing) {
        await saleApi.updateListing(listing._id, payload);
      } else {
        const created = await saleApi.createListing(payload);
        await photos.uploadStaged(created?._id || "");
      }
      await invalidate();
      toast.success(`${noun} ${listing ? "updated" : "saved"}`);
      leave();
    } catch (error) {
      toast.error(error?.response?.data?.message || `Failed to save the ${noun.toLowerCase()}`);
      setSaving(false);
    }
  };

  // Side panel figures
  const gross = !hides("areaBreakdown")
    ? (num(form.netArea) != null ? Number(form.netArea) + Number(form.balconyArea || 0) : null)
    : num(form.size);
  const price = Number(form.askingPrice) || 0;
  const approved = listing?.approvedPrice != null && listing.approvedPrice < listing.askingPrice ? listing.approvedPrice : null;
  const agentLabel = agentFormOptions.find((o) => o.value === form.assignedAgent)?.label
    || (project?.assignedAgent?.fullName ? `${project.assignedAgent.fullName} (from ${T.saleProject.toLowerCase()})` : "Unassigned");

  const side = (
    <>
      <Section title="Summary">
        {listing && <SummaryRow label="Number" strong>{listing.listingNumber || "-"}</SummaryRow>}
        {listing && <SummaryRow label="Status">{STATUS_LABEL[listing.status] || listing.status || "-"}</SummaryRow>}
        {isUnit && <SummaryRow label={T.saleProject}>{project.name || "-"}</SummaryRow>}
        {isUnit && <SummaryRow label={T.saleUnit}>{[form.block, form.unitNumber].filter(Boolean).join(" · ") || "-"}</SummaryRow>}
        <SummaryRow label="Selling price" strong>{price > 0 ? kes(price) : "-"}</SummaryRow>
        {approved != null && <SummaryRow label="Approved price" tone="text-amber-700">{kes(approved)}</SummaryRow>}
        {gross > 0 && price > 0 && <SummaryRow label={`Price per ${form.sizeUnit || "unit"}`}>{kes(price / gross)}</SummaryRow>}
        {num(form.monthlyServiceCharge) != null && <SummaryRow label="Service charge / month">{kes(form.monthlyServiceCharge)}</SummaryRow>}
        <SummaryRow label={T.saleAgent}>{agentLabel}</SummaryRow>
      </Section>
      {!listing && <SideNote>Photos you add now upload when you save.</SideNote>}
    </>
  );

  return (
    <>
      <FormPage
        formId="sale-listing-form"
        onSubmit={save}
        side={side}
        footerLeft={listing ? `Editing ${listing.listingNumber || ""} · ${listing.title || ""}` : `New ${noun}${isUnit ? ` in ${project.name}` : ""}`}
        footer={
          <>
            <button type="button" onClick={leave} disabled={saving} className={footerBtn}>Cancel</button>
            {!listing && <button type="button" onClick={() => setForm(blank())} disabled={saving} className={footerBtn}>Reset</button>}
            <button type="submit" form="sale-listing-form" disabled={saving} className={footerPrimary}>
              {saving ? "Saving…" : listing ? `Update ${noun}` : `Save ${noun}`}
            </button>
          </>
        }
      >
        <Section title={listing ? `Edit ${noun} · ${listing.listingNumber || ""}` : `New ${noun}`}>
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
            <Field label="Title / property name" required className="col-span-2">
              <input autoFocus value={form.title} onChange={set("title")} className={inputClass} placeholder="e.g. 2 Bedroom Apartment, Block A" />
            </Field>
            <AppSelect label="Property type" value={form.propertyType} onChange={pick("propertyType")} options={propertyTypeOptions} size="sm" />
            <Field label="Listed date">
              <input type="date" value={form.listedDate} onChange={set("listedDate")} className={inputClass} />
            </Field>
            {isUnit && (
              <>
                <Field label={T.saleProject}>
                  <input value={project.name || ""} readOnly className={`${inputClass} bg-slate-50 text-slate-500`} />
                </Field>
                <Field label={`${T.saleUnit} no.`} required>
                  <input value={form.unitNumber ?? ""} onChange={set("unitNumber")} className={inputClass} placeholder="e.g. A-12" />
                </Field>
                <Field label="Block / phase">
                  <input value={form.block ?? ""} onChange={set("block")} className={inputClass} placeholder="Optional" />
                </Field>
                <Field label="Floor">
                  <input value={form.floor ?? ""} onChange={set("floor")} className={inputClass} placeholder="e.g. 3, Ground, PH" />
                </Field>
              </>
            )}
          </div>
        </Section>

        <Section title="Price">
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
            <Field label="Standard selling price (KES)" required>
              <CurrencyInput value={form.askingPrice} onChange={set("askingPrice")} inputClassName={inputClass} prefix="" placeholder="e.g. 8,500,000" />
            </Field>
            <Field label="Monthly service charge (KES)" hint="Suggests amounts for charges set as a multiple of it.">
              <CurrencyInput value={form.monthlyServiceCharge ?? ""} onChange={set("monthlyServiceCharge")} inputClassName={inputClass} prefix="" placeholder="e.g. 4,500" />
            </Field>
            {listing && (
              <Field label="Approved selling price" hint="Changed only by someone who can approve discounts.">
                {approved != null ? (
                  <div className="flex h-7 items-center justify-between border border-amber-200 bg-amber-50 px-2.5">
                    <span className="text-xs font-black text-amber-700">{kes(approved)}</span>
                    <button type="button" onClick={() => setPriceApprovalOpen(true)} className="text-[10px] font-bold text-amber-700 underline hover:text-amber-900">Change</button>
                  </div>
                ) : (
                  <div className="flex h-7 items-center justify-between border border-slate-200 bg-slate-50 px-2.5">
                    <span className="text-xs font-semibold text-slate-500">Standard price applies</span>
                    <button type="button" onClick={() => setPriceApprovalOpen(true)} className="text-[10px] font-bold text-[#0B3B2E] underline hover:text-[#0A3127]">Approve discount</button>
                  </div>
                )}
              </Field>
            )}
            <div className="flex items-end pb-1.5">
              <Check checked={form.negotiable} onChange={(v) => setForm((p) => ({ ...p, negotiable: v }))} label="Price is negotiable" />
            </div>
          </div>
        </Section>

        {!(hides("areaBreakdown") && hides("size")) && (
          <Section title="Size">
            <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
              {!hides("areaBreakdown") ? (
                <>
                  <Field label="Net area (internal)">
                    <input type="number" min="0" value={form.netArea} onChange={set("netArea")} className={inputClass} placeholder="e.g. 45" />
                  </Field>
                  <Field label="Balcony">
                    <input type="number" min="0" value={form.balconyArea} onChange={set("balconyArea")} className={inputClass} placeholder="0" />
                  </Field>
                  <Field label="Gross area">
                    <div className="flex h-7 items-center border border-slate-200 bg-slate-50 px-2.5 text-sm text-slate-600">
                      {gross != null ? gross.toLocaleString() : "-"}
                    </div>
                  </Field>
                </>
              ) : (
                <Field label="Size">
                  <input type="number" min="0" value={form.size} onChange={set("size")} className={inputClass} placeholder="e.g. 50" />
                </Field>
              )}
              <AppSelect label="Unit of measure" value={form.sizeUnit} onChange={pick("sizeUnit")} options={SIZE_UNIT_OPTIONS} size="sm" />
            </div>
          </Section>
        )}

        {!hides("location") && (
          <Section title="Location">
            <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
              <Field label="Location / address" className="col-span-2">
                <input value={form.location} onChange={set("location")} className={inputClass} placeholder="Road, estate or LR area" />
              </Field>
              <Field label="Town / city">
                <input value={form.town} onChange={set("town")} className={inputClass} />
              </Field>
              <Field label="County">
                <input value={form.county} onChange={set("county")} className={inputClass} />
              </Field>
              <Field label="Country">
                <input value={form.country} onChange={set("country")} className={inputClass} />
              </Field>
            </div>
          </Section>
        )}

        <Section title="Title & team">
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
            {!hides("titleDeed") && (
              <>
                <Field label="Title deed no.">
                  <input value={form.titleDeedNumber} onChange={set("titleDeedNumber")} className={inputClass} placeholder="e.g. KILIFI/MTWAPA/1234" />
                </Field>
                <div className="flex items-end pb-1.5">
                  <Check checked={form.titleDeedAvailable} onChange={(v) => setForm((p) => ({ ...p, titleDeedAvailable: v }))} label="Title deed available" />
                </div>
              </>
            )}
            <AppSelect
              label={`Assigned ${T.saleAgent.toLowerCase()}`}
              value={form.assignedAgent}
              onChange={pick("assignedAgent")}
              options={agentFormOptions}
              placeholder={project?.assignedAgent?.fullName ? `From ${T.saleProject.toLowerCase()}: ${project.assignedAgent.fullName}` : "Unassigned"}
              size="sm" searchable clearable
            />
            {/* A unit always uses its project's conveyancing advocate, so the field is only offered on a standalone listing */}
            {!isUnit && advocateFormOptions.length > 0 && (
              <AppSelect label={`Default ${T.saleAdvocate.toLowerCase()}`} value={form.assignedAdvocate} onChange={pick("assignedAdvocate")} options={advocateFormOptions} placeholder="Unassigned" size="sm" searchable clearable />
            )}
          </div>
        </Section>

        {typeDef.fields.length > 0 && (
          <Section title="Details">
            <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
              {typeDef.fields.map((f) => (
                <SaleCustomField key={f.key} field={f} value={form.attributes?.[f.key]} onChange={setAttr} />
              ))}
            </div>
          </Section>
        )}

        <Section title="Description">
          <div className="grid gap-x-3 gap-y-2 md:grid-cols-2">
            {!hides("amenities") && (
              <Field label="Amenities" hint="Separate with commas." className="md:col-span-2">
                <input value={form.amenities} onChange={set("amenities")} className={inputClass} placeholder="Borehole, Power, Road access…" />
              </Field>
            )}
            <Field label="Description" hint="Shown to buyers on the listing sheet.">
              <textarea rows={3} value={form.description} onChange={set("description")} className={textareaClass} />
            </Field>
            <Field label="Internal notes" hint="Staff only.">
              <textarea rows={3} value={form.notes} onChange={set("notes")} className={textareaClass} />
            </Field>
          </div>
        </Section>

        <Section title="Photos">
          <SalePhotosField photos={photos} hasRecord={Boolean(listing)} />
        </Section>
      </FormPage>
      {priceApprovalOpen && listing && (
        <SaleListingPriceApprovalModal listing={listing} onClose={() => setPriceApprovalOpen(false)} onApproved={invalidate} />
      )}
    </>
  );
}

export default function SaleListingForm() {
  const { id } = useParams();
  const state = useLocation().state || {};
  const biz = useSelector((s) => s.company?.currentCompany?._id);

  const { data: listing, isPending, isError } = useQuery({
    queryKey: ["sale-listings", biz, "one", id],
    queryFn: () => saleApi.getListing(id),
    enabled: !!biz && !!id,
    staleTime: 0,
  });
  // A new unit's project (same cache entry as the project page, so it is usually instant)
  const newProjectId = !id ? state.projectId || "" : "";
  const { data: newProject, isPending: projectPending, isError: projectError } = useQuery({
    queryKey: ["sale-project", biz, newProjectId],
    queryFn: () => saleApi.getProject(newProjectId),
    enabled: !!biz && !!newProjectId,
    staleTime: 30_000,
  });
  // Waiting for settings keeps the first property type as the default on a new record
  const { settingsPending } = useSaleFormOptions(biz);

  let body;
  if (id && isError) body = <PageMessage error>Couldn't load this record.</PageMessage>;
  else if (newProjectId && projectError) body = <PageMessage error>Couldn't load the project.</PageMessage>;
  else if ((id && (isPending || !listing)) || (newProjectId && projectPending) || settingsPending) body = <PageMessage>Loading…</PageMessage>;
  else {
    const project = id ? (listing.project && typeof listing.project === "object" ? listing.project : null) : newProject || null;
    body = <ListingForm key={id || `new-${newProjectId}`} listing={id ? listing : null} project={project} biz={biz} returnTo={state.returnTo} />;
  }
  return <PropertySaleShell>{body}</PropertySaleShell>;
}
