import React, { useState } from "react";
import { toast } from "react-toastify";
import { saleApi, fmtKES } from "../../services/propertySaleApi";
import { useTerms } from "../../hooks/useTerm";
import useSalePhotoDraft from "../../hooks/useSalePhotoDraft";
import useSaleFormOptions from "../../hooks/useSaleFormOptions";
import SaleCustomField from "./SaleCustomField";
import SalePhotosField from "./SalePhotosField";
import SaleListingPriceApprovalModal from "./SaleListingPriceApprovalModal";
import CurrencyInput from "../../components/common/CurrencyInput";
import AppSelect from "../../components/common/AppSelect";
import Modal from "../../components/common/Modal";
import { SIZE_UNIT_OPTIONS } from "../../utils/saleListingConstants";

// Local override, not the shared utils/formStyles.js — that file's labelClass/inputClass predate the
// bold-value-matches-label-weight convention now standard across PropertySale forms (see
// SaleActivityFormModal.jsx / AppSelect.jsx's label and selected-value weight).
const labelClass = "mb-1 block text-xs font-bold text-slate-900";
const inputClass = "w-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20";
const textareaClass = "w-full border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-[#0B3B2E] focus:outline-none";

const NO_TYPE_DEF = { fields: [], hiddenFields: [] };

// `project` ({ _id, name }) marks the listing as a unit inside that project: the form then asks for a unit number and
// block, and a new unit is created inside the project. Without it this is an ordinary standalone listing.
export default function SaleListingFormModal({ initialEditingId, initialForm, listings, biz, propertyTypeOptions, agentFormOptions, advocateFormOptions, invalidate, onClose, project = null }) {
  const T = useTerms("saleListing", "saleAgent", "saleAdvocate", "saleUnit", "saleProject");
  const [editingId,   setEditingId]   = useState(initialEditingId);
  const [justCreated, setJustCreated] = useState(false);
  const [form,        setForm]        = useState(initialForm);
  const [saving,      setSaving]      = useState(false);
  const [priceApprovalOpen, setPriceApprovalOpen] = useState(false);
  // Approved Price is display-only here (and only once the listing exists) — set/changed only
  // through its own elevated-permission action, never the generic Save button above.
  const currentRow = listings.find((l) => l._id === editingId);

  // The property type decides which extra fields are asked for and which standard ones are left out
  const { propertyTypeDefs } = useSaleFormOptions(biz);
  const typeDef = propertyTypeDefs[String(form.propertyType || "").toLowerCase()] ?? NO_TYPE_DEF;
  const hides = (group) => typeDef.hiddenFields.includes(group);
  const setAttr = (key, value) => setForm((p) => ({ ...p, attributes: { ...(p.attributes || {}), [key]: value } }));

  // Photos: staged locally until the listing exists, then uploaded straight away (shared with the project form)
  const photos = useSalePhotoDraft({
    entityId: editingId,
    initialImages: listings.find((l) => l._id === initialEditingId)?.images ?? [],
    upload: saleApi.uploadListingImages,
    remove: saleApi.deleteListingImage,
    onChanged: invalidate,
  });

  const handleClose = () => {
    photos.clearStaged();
    onClose();
  };

  const handleSave = async () => {
    if (!form.title.trim()) return toast.warning("Title is required");
    if (project && !String(form.unitNumber ?? "").trim()) return toast.warning(`${T.saleUnit} number is required`);
    if (!form.askingPrice || Number(form.askingPrice) <= 0) return toast.warning("Valid asking price is required");
    const missing = typeDef.fields.find((f) => f.required && f.kind !== "boolean" && String(form.attributes?.[f.key] ?? "").trim() === "");
    if (missing) return toast.warning(`${missing.label} is required`);
    setSaving(true);
    try {
      const payload = {
        ...form, business: biz,
        askingPrice: Number(form.askingPrice),
        monthlyServiceCharge: form.monthlyServiceCharge !== "" && form.monthlyServiceCharge != null ? Number(form.monthlyServiceCharge) : null,
        size: form.size ? Number(form.size) : null,
        netArea: form.netArea !== "" && form.netArea != null ? Number(form.netArea) : null,
        balconyArea: form.balconyArea !== "" && form.balconyArea != null ? Number(form.balconyArea) : 0,
        amenities: form.amenities ? form.amenities.split(",").map((s) => s.trim()).filter(Boolean) : [],
        assignedAgent: form.assignedAgent || undefined,
        assignedAdvocate: form.assignedAdvocate || undefined,
        // A new unit is created inside its project; the server ignores `project` on edits
        ...(project && { project: project._id }),
      };
      if (editingId) {
        await saleApi.updateListing(editingId, payload);
        await invalidate();
        onClose();
        toast.success(`${T.saleListing} updated`);
      } else {
        const created = await saleApi.createListing(payload);
        const newId = created?._id || "";
        await photos.uploadStaged(newId);
        await invalidate();
        setEditingId(newId);
        setJustCreated(true);
        toast.success(`${T.saleListing} saved — add more photos below or click Done`);
      }
    } catch (err) {
      toast.error(err?.response?.data?.message || `Failed to save ${T.saleListing.toLowerCase()}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
    <Modal
      title={editingId ? `Edit ${project ? T.saleUnit : T.saleListing}` : `New ${project ? T.saleUnit : T.saleListing}`}
      extraWide
      onClose={handleClose}
      footer={
        <>
          <button type="button" onClick={handleClose} className="border border-slate-200 bg-white px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">
            {justCreated ? "Done" : "Cancel"}
          </button>
          {!justCreated && (
            <button type="button" onClick={handleSave} disabled={saving} className="bg-[#0B3B2E] px-4 py-1.5 text-xs font-black text-white hover:bg-[#0A3127] disabled:opacity-60">
              {saving ? "Saving…" : editingId ? `Update ${T.saleListing}` : `Save ${T.saleListing}`}
            </button>
          )}
        </>
      }
    >
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        <div className="md:col-span-2 xl:col-span-2">
          <label className={labelClass}>Title / Property Name</label>
          <input value={form.title} onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))} className={inputClass} />
        </div>
        {project && (
          <>
            <div>
              <label className={labelClass}>{T.saleProject}</label>
              <input value={project.name} readOnly className={`${inputClass} bg-slate-50 text-slate-500`} />
            </div>
            <div>
              <label className={labelClass}>{T.saleUnit} No.</label>
              <input value={form.unitNumber ?? ""} onChange={(e) => setForm((p) => ({ ...p, unitNumber: e.target.value }))} className={inputClass} placeholder="e.g. A-12" />
            </div>
            <div>
              <label className={labelClass}>Block / Phase</label>
              <input value={form.block ?? ""} onChange={(e) => setForm((p) => ({ ...p, block: e.target.value }))} className={inputClass} placeholder="Optional" />
            </div>
            <div>
              <label className={labelClass}>Floor</label>
              <input value={form.floor ?? ""} onChange={(e) => setForm((p) => ({ ...p, floor: e.target.value }))} className={inputClass} placeholder="e.g. 3, Ground, PH" />
            </div>
          </>
        )}
        <div>
          <AppSelect label="Property Type" value={form.propertyType} onChange={(v) => setForm((p) => ({ ...p, propertyType: v ?? "" }))} options={propertyTypeOptions} size="md" />
        </div>
        <div>
          <label className={labelClass}>Standard Selling Price (KES)</label>
          <CurrencyInput value={form.askingPrice} onChange={(e) => setForm((p) => ({ ...p, askingPrice: e.target.value }))} inputClassName={inputClass} prefix="" placeholder="e.g. 8,500,000" />
        </div>
        <div>
          <label className={labelClass}>Monthly Service Charge (KES)</label>
          <CurrencyInput value={form.monthlyServiceCharge ?? ""} onChange={(e) => setForm((p) => ({ ...p, monthlyServiceCharge: e.target.value }))} inputClassName={inputClass} prefix="" placeholder="e.g. 4,500" />
          <p className="mt-1 text-[10px] text-slate-400">Used only to auto-suggest a charge type amount set to a multiple of this (e.g. Service Charge Deposit).</p>
        </div>
        {editingId && (
          <div>
            <label className={labelClass}>Approved Selling Price</label>
            {currentRow?.approvedPrice != null && currentRow.approvedPrice < currentRow.askingPrice ? (
              <div className="flex h-8 items-center justify-between border border-amber-200 bg-amber-50 px-3">
                <span className="text-xs font-black text-amber-700">Ksh {fmtKES(currentRow.approvedPrice)}</span>
                <button type="button" onClick={() => setPriceApprovalOpen(true)} className="text-[10px] font-bold text-amber-700 underline hover:text-amber-900">Change</button>
              </div>
            ) : (
              <div className="flex h-8 items-center justify-between border border-slate-200 bg-slate-50 px-3">
                <span className="text-xs font-semibold text-slate-500">Standard price applies</span>
                <button type="button" onClick={() => setPriceApprovalOpen(true)} className="text-[10px] font-bold text-[#0B3B2E] underline hover:text-[#0A3127]">Approve discount</button>
              </div>
            )}
          </div>
        )}
        {!hides("areaBreakdown") ? (
        <div className="md:col-span-2 xl:col-span-1">
          <label className={labelClass}>Net / Gross Area</label>
          <div className="flex items-end gap-1.5">
            <div className="flex-1">
              <span className="mb-0.5 block text-[9px] font-semibold text-slate-400">Net (internal)</span>
              <input type="number" value={form.netArea} onChange={(e) => setForm((p) => ({ ...p, netArea: e.target.value }))} className="h-8 w-full border border-slate-200 bg-white px-3 text-xs font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-[#0B3B2E] focus:outline-none" placeholder="e.g. 45" />
            </div>
            <div className="flex-1">
              <span className="mb-0.5 block text-[9px] font-semibold text-slate-400">Balcony</span>
              <input type="number" value={form.balconyArea} onChange={(e) => setForm((p) => ({ ...p, balconyArea: e.target.value }))} className="h-8 w-full border border-slate-200 bg-white px-3 text-xs font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-[#0B3B2E] focus:outline-none" placeholder="0" />
            </div>
            <div className="flex-1">
              <span className="mb-0.5 block text-[9px] font-semibold text-slate-400">Gross</span>
              <div className="flex h-8 w-full items-center border border-slate-100 bg-slate-50 px-3 text-xs font-bold text-slate-500">
                {form.netArea !== "" && form.netArea != null ? (Number(form.netArea) + Number(form.balconyArea || 0)).toLocaleString() : "—"}
              </div>
            </div>
            <AppSelect value={form.sizeUnit} onChange={(v) => setForm((p) => ({ ...p, sizeUnit: v ?? "" }))} options={SIZE_UNIT_OPTIONS} size="md" />
          </div>
        </div>
        ) : !hides("size") && (
        <div>
          <label className={labelClass}>Size</label>
          <div className="flex gap-1.5">
            <input type="number" value={form.size} onChange={(e) => setForm((p) => ({ ...p, size: e.target.value }))} className="h-8 flex-1 border border-slate-200 bg-white px-3 text-xs font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-[#0B3B2E] focus:outline-none" placeholder="e.g. 50" />
            <AppSelect value={form.sizeUnit} onChange={(v) => setForm((p) => ({ ...p, sizeUnit: v ?? "" }))} options={SIZE_UNIT_OPTIONS} size="md" />
          </div>
        </div>
        )}
        <div>
          <AppSelect label={`Assigned ${T.saleAgent}`} value={form.assignedAgent} onChange={(v) => setForm((p) => ({ ...p, assignedAgent: v ?? "" }))} options={agentFormOptions} placeholder={project?.assignedAgent?.fullName ? `Inherited: ${project.assignedAgent.fullName}` : "Unassigned"} size="md" searchable clearable />
        </div>
        {/* Only meaningful for a standalone listing — a listing inside a project always uses the
            project's own assignedAdvocate (conveyancing is handled per-development, not per-unit); this
            field would silently have no effect there, so it's hidden rather than shown-but-broken. */}
        {!project && (
          <div>
            <AppSelect label={`Default ${T.saleAdvocate}`} value={form.assignedAdvocate} onChange={(v) => setForm((p) => ({ ...p, assignedAdvocate: v ?? "" }))} options={advocateFormOptions} placeholder="Unassigned" size="md" searchable clearable />
          </div>
        )}
        {!hides("location") && (
        <>
        <div>
          <label className={labelClass}>Location / Address</label>
          <input value={form.location} onChange={(e) => setForm((p) => ({ ...p, location: e.target.value }))} className={inputClass} />
        </div>
        <div>
          <label className={labelClass}>Town / City</label>
          <input value={form.town} onChange={(e) => setForm((p) => ({ ...p, town: e.target.value }))} className={inputClass} />
        </div>
        <div>
          <label className={labelClass}>County</label>
          <input value={form.county} onChange={(e) => setForm((p) => ({ ...p, county: e.target.value }))} className={inputClass} />
        </div>
        </>
        )}
        <div>
          <label className={labelClass}>Listed Date</label>
          <input type="date" value={form.listedDate} onChange={(e) => setForm((p) => ({ ...p, listedDate: e.target.value }))} className={inputClass} />
        </div>
        {!hides("titleDeed") && (
        <div>
          <label className={labelClass}>Title Deed No.</label>
          <input value={form.titleDeedNumber} onChange={(e) => setForm((p) => ({ ...p, titleDeedNumber: e.target.value }))} className={inputClass} />
        </div>
        )}
        <div className="flex items-center gap-4 pt-4">
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" checked={form.negotiable} onChange={(e) => setForm((p) => ({ ...p, negotiable: e.target.checked }))} className="accent-[#0B3B2E]" />
            <span className="text-xs font-semibold text-slate-700">Negotiable</span>
          </label>
        {!hides("titleDeed") && (
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" checked={form.titleDeedAvailable} onChange={(e) => setForm((p) => ({ ...p, titleDeedAvailable: e.target.checked }))} className="accent-[#0B3B2E]" />
            <span className="text-xs font-semibold text-slate-700">Title Deed Available</span>
          </label>
        )}
        </div>
        {typeDef.fields.length > 0 && (
          <div className="md:col-span-2 xl:col-span-3">
            <div className="mb-1.5 text-[9px] font-black uppercase tracking-widest text-slate-400">Details</div>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {typeDef.fields.map((f) => (
                <SaleCustomField key={f.key} field={f} value={form.attributes?.[f.key]} onChange={setAttr} />
              ))}
            </div>
          </div>
        )}
        {!hides("amenities") && (
        <div className="md:col-span-2 xl:col-span-3">
          <label className={labelClass}>Amenities (comma-separated)</label>
          <input value={form.amenities} onChange={(e) => setForm((p) => ({ ...p, amenities: e.target.value }))} className={inputClass} placeholder="Borehole, Power, Road access…" />
        </div>
        )}
        <div className="md:col-span-2 xl:col-span-3">
          <label className={labelClass}>Description</label>
          <textarea rows={3} value={form.description} onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))} className={textareaClass} />
        </div>
        <div className="md:col-span-2 xl:col-span-3">
          <label className={labelClass}>Internal Notes</label>
          <textarea rows={2} value={form.notes} onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))} className={textareaClass} />
        </div>
        {/* Photos — shown for both Add and Edit */}
        <div className="md:col-span-2 xl:col-span-3">
          {justCreated && (
            <div className="mb-2 flex items-center gap-2 border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] font-semibold text-emerald-700">
              ✓ {project ? T.saleUnit : T.saleListing} saved — add more photos below (optional), then click Done.
            </div>
          )}
          <SalePhotosField photos={photos} hasRecord={Boolean(editingId)} />
        </div>
      </div>
    </Modal>
    {priceApprovalOpen && currentRow && (
      <SaleListingPriceApprovalModal
        listing={currentRow}
        onClose={() => setPriceApprovalOpen(false)}
        onApproved={invalidate}
      />
    )}
    </>
  );
}
