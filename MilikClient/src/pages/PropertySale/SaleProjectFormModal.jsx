import React, { useState } from "react";
import { useSelector } from "react-redux";
import { toast } from "react-toastify";
import { saleApi } from "../../services/propertySaleApi";
import { useTerms } from "../../hooks/useTerm";
import Modal from "../../components/common/Modal";
import CurrencyInput from "../../components/common/CurrencyInput";
import SalePhotosField from "./SalePhotosField";
import useSalePhotoDraft from "../../hooks/useSalePhotoDraft";
import AppSelect from "../../components/common/AppSelect";
import { errorMessage } from "./SaleProjectShared";
import useSaleFormOptions from "../../hooks/useSaleFormOptions";

// Local override, not the shared utils/formStyles.js — that file's labelClass/inputClass predate the
// bold-value-matches-label-weight convention now standard across PropertySale forms (see
// SaleActivityFormModal.jsx / AppSelect.jsx's label and selected-value weight).
const labelClass = "mb-1 block text-xs font-bold text-slate-900";
const inputClass = "w-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20";
const textareaClass = "w-full border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-[#0B3B2E] focus:outline-none";
const Required = () => <span className="ml-0.5 font-black text-red-600">*</span>;

const blankForm = () => ({
  name: "", description: "", location: "", town: "", county: "", country: "Kenya",
  launchDate: "", targetUnits: "", targetValue: "", notes: "", assignedAgent: "", assignedAdvocate: "", owner: "", pmsProperty: "",
  collectionMode: "full_price", defaultDepositPct: 5,
  agencyCommissionRate: "", agencyCommissionType: "", agencyCommissionBasis: "price",
});

const formFromProject = (p) => ({
  name: p.name || "", description: p.description || "", location: p.location || "",
  town: p.town || "", county: p.county || "", country: p.country || "Kenya",
  launchDate: p.launchDate ? new Date(p.launchDate).toISOString().split("T")[0] : "",
  targetUnits: p.targetUnits ?? "", targetValue: p.targetValue ?? "", notes: p.notes || "",
  assignedAgent: p.assignedAgent?._id || p.assignedAgent || "",
  assignedAdvocate: p.assignedAdvocate?._id || p.assignedAdvocate || "",
  owner: p.owner?._id || p.owner || "",
  pmsProperty: p.pmsProperty?._id || p.pmsProperty || "",
  collectionMode: p.collectionMode === "deposit_only" ? "deposit_only" : "full_price",
  defaultDepositPct: p.defaultDepositPct ?? 5,
  agencyCommissionRate: p.agencyCommissionRate ?? "",
  agencyCommissionType: p.agencyCommissionType || "",
  agencyCommissionBasis: p.agencyCommissionBasis === "deposit" ? "deposit" : "price",
});

const COLLECTION_MODES = [
  { value: "full_price", label: "Full price", hint: "The buyer pays the price to the company" },
  { value: "deposit_only", label: "Deposit only", hint: "The buyer pays a deposit to a programme or financier" },
];
const COMMISSION_TYPE_OPTIONS = [
  { value: "percentage", label: "Percentage (%)" },
  { value: "flat", label: "Flat amount (KES)" },
];
const COMMISSION_BASIS_OPTIONS = [
  { value: "price", label: "The full deal price" },
  { value: "deposit", label: "The deposit" },
];
const OWNER_REQUIRED_MSG = "A deposit-only project needs an owner — the programme or developer that pays the company's commission";

// Create / edit a project. Owns its form state so typing never re-renders the page behind it.
export default function SaleProjectFormModal({ project = null, onSaved, onClose }) {
  const T = useTerms("saleProject", "saleUnits", "saleAgent", "saleAdvocate", "saleOwner");
  const biz = useSelector((s) => s.company?.currentCompany?._id);
  const [form, setForm] = useState(() => (project ? formFromProject(project) : blankForm()));
  const depositOnly = form.collectionMode === "deposit_only";
  const { agentFormOptions, advocateFormOptions, ownerFormOptions, pmsPropertyFormOptions, saleSettings } = useSaleFormOptions(biz, { withOwners: depositOnly });
  const showOwner = Boolean(saleSettings?.useOwners) || depositOnly;
  const ownerMissing = depositOnly && !form.owner;
  const companyAgencyRate = saleSettings?.ownerCommissionDefaults;
  const companyRateHint = companyAgencyRate
    ? `Blank = company default (${companyAgencyRate.commissionType === "flat" ? `KES ${Number(companyAgencyRate.rate || 0).toLocaleString()}` : `${companyAgencyRate.rate ?? 0}%`})`
    : "Blank = company default";
  const [saving, setSaving] = useState(false);

  // Photos: staged until the project exists, then uploaded straight away (same behaviour as the listing form)
  const photos = useSalePhotoDraft({
    entityId: project?._id || "",
    initialImages: project?.images ?? [],
    upload: saleApi.uploadProjectImages,
    remove: saleApi.deleteProjectImage,
    onChanged: onSaved,
  });
  const handleClose = () => {
    photos.clearStaged();
    onClose();
  };

  const set = (key) => (e) => setForm((p) => ({ ...p, [key]: e.target.value }));

  const handleSave = async () => {
    if (!form.name.trim()) return toast.warning(`${T.saleProject} name is required`);
    if (ownerMissing) return toast.warning(OWNER_REQUIRED_MSG);
    const depositPct = Number(form.defaultDepositPct);
    if (depositOnly && !(depositPct > 0 && depositPct <= 100)) return toast.warning("Default deposit % must be between 0 and 100");
    setSaving(true);
    try {
      const payload = {
        ...form,
        name: form.name.trim(),
        targetUnits: form.targetUnits === "" ? null : Number(form.targetUnits),
        targetValue: form.targetValue === "" ? null : Number(form.targetValue),
        launchDate: form.launchDate || null,
        assignedAgent: form.assignedAgent || null,
        assignedAdvocate: form.assignedAdvocate || null,
        owner: form.owner || null,
        pmsProperty: form.pmsProperty || null,
        defaultDepositPct: depositOnly ? depositPct : Number(form.defaultDepositPct) || 5,
        agencyCommissionRate: form.agencyCommissionRate === "" ? null : Number(form.agencyCommissionRate),
        agencyCommissionType: form.agencyCommissionType || null,
        agencyCommissionBasis: depositOnly ? form.agencyCommissionBasis : "price",
      };
      const saved = project ? await saleApi.updateProject(project._id, payload) : await saleApi.createProject(payload);
      if (!project) await photos.uploadStaged(saved?._id);
      await onSaved?.(saved);
      toast.success(`${T.saleProject} ${project ? "updated" : "created"}`);
      onClose();
    } catch (err) {
      toast.error(errorMessage(err, `Failed to save ${T.saleProject.toLowerCase()}`));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={project ? `Edit ${T.saleProject}` : `New ${T.saleProject}`}
      size="extraWide"
      onClose={handleClose}
      footer={
        <>
          <button type="button" onClick={handleClose} className="border border-slate-200 bg-white px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
          <button type="button" onClick={handleSave} disabled={saving} className="bg-[#0B3B2E] px-4 py-1.5 text-xs font-black text-white hover:bg-[#0A3127] disabled:opacity-60">
            {saving ? "Saving…" : project ? `Update ${T.saleProject}` : `Create ${T.saleProject}`}
          </button>
        </>
      }
    >
      <div className="grid gap-3 md:grid-cols-3">
        <div className="md:col-span-3">
          <label className={labelClass}>Name<Required /></label>
          <input value={form.name} onChange={set("name")} className={inputClass} placeholder="e.g. Kitengela Gardens Phase 2" autoFocus />
        </div>
        <div className="md:col-span-3">
          <label className={labelClass}>Description</label>
          <textarea rows={2} value={form.description} onChange={set("description")} className={textareaClass} />
        </div>
        <div className="md:col-span-3">
          <label className={labelClass}>Location / Address</label>
          <input value={form.location} onChange={set("location")} className={inputClass} />
        </div>
        <div>
          <label className={labelClass}>Town / City</label>
          <input value={form.town} onChange={set("town")} className={inputClass} />
        </div>
        <div>
          <label className={labelClass}>County</label>
          <input value={form.county} onChange={set("county")} className={inputClass} />
        </div>
        <div>
          <label className={labelClass}>Country</label>
          <input value={form.country} onChange={set("country")} className={inputClass} />
        </div>
        <div>
          <label className={labelClass}>Launch Date</label>
          <input type="date" value={form.launchDate} onChange={set("launchDate")} className={inputClass} />
        </div>
        <div>
          <label className={labelClass}>Target {T.saleUnits}</label>
          <input type="number" min="0" value={form.targetUnits} onChange={set("targetUnits")} className={inputClass} placeholder="Optional" />
        </div>
        <div>
          <label className={labelClass}>Target Value (KES)</label>
          <CurrencyInput value={form.targetValue} onChange={(e) => setForm((p) => ({ ...p, targetValue: e.target.value }))} inputClassName={inputClass} prefix="" placeholder="Optional" />
        </div>
        <div>
          <AppSelect
            label={`Default ${T.saleAgent} for ${T.saleUnits.toLowerCase()}`}
            value={form.assignedAgent}
            onChange={(v) => setForm((p) => ({ ...p, assignedAgent: v ?? "" }))}
            options={agentFormOptions}
            placeholder="None"
            size="md"
            searchable
            clearable
          />
          <p className="mt-1 text-[10px] text-slate-400">
            Every {T.saleUnits.toLowerCase()} without its own {T.saleAgent.toLowerCase()} follows this one.
          </p>
        </div>
        {saleSettings?.useAdvocates && (
          <div>
            <AppSelect
              label={`Default ${T.saleAdvocate} for ${T.saleUnits.toLowerCase()}`}
              value={form.assignedAdvocate}
              onChange={(v) => setForm((p) => ({ ...p, assignedAdvocate: v ?? "" }))}
              options={advocateFormOptions}
              placeholder="None"
              size="md"
              searchable
              clearable
            />
            <p className="mt-1 text-[10px] text-slate-400">
              Every deal under this {T.saleProject.toLowerCase()} is prefilled with this {T.saleAdvocate.toLowerCase()}, unless overridden.
            </p>
          </div>
        )}
        {saleSettings?.pmsHandoffEnabled && (
          <div>
            <AppSelect
              label="PMS Property"
              value={form.pmsProperty}
              onChange={(v) => setForm((p) => ({ ...p, pmsProperty: v ?? "" }))}
              options={pmsPropertyFormOptions}
              placeholder="Not linked"
              size="md"
              searchable
              clearable
            />
            <p className="mt-1 text-[10px] text-slate-400">
              When a deal under this {T.saleProject.toLowerCase()} closes, the buyer is linked here as a
              billable PMS tenant (no rent — only service charge / utilities). Leave empty to skip this.
            </p>
          </div>
        )}
        {showOwner && (
          <div>
            <AppSelect
              label={T.saleOwner}
              required={depositOnly}
              value={form.owner}
              onChange={(v) => setForm((p) => ({ ...p, owner: v ?? "" }))}
              options={ownerFormOptions}
              placeholder="None"
              size="md"
              searchable
              clearable
            />
            {ownerMissing ? (
              <p className="mt-1 text-[10px] font-bold text-amber-700">{OWNER_REQUIRED_MSG}.</p>
            ) : (
              <p className="mt-1 text-[10px] text-slate-400">
                {depositOnly ? "The programme or developer that pays the company's commission." : "Who this is sold on behalf of. Leave empty if the company sells for itself."}
              </p>
            )}
          </div>
        )}
        <div className="md:col-span-3 border border-slate-200">
          <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-slate-50 px-3 py-1.5">
            <span className="text-[11px] font-black uppercase tracking-wide text-slate-800">How buyers pay</span>
            <div className="inline-flex border border-slate-300">
              {COLLECTION_MODES.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  title={m.hint}
                  onClick={() => setForm((p) => ({ ...p, collectionMode: m.value }))}
                  className={`px-3 py-1 text-[11px] font-bold ${form.collectionMode === m.value ? "bg-[#0B3B2E] text-white" : "bg-white text-slate-700 hover:bg-slate-50"}`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <span className="text-[10px] text-slate-500">{COLLECTION_MODES.find((m) => m.value === form.collectionMode)?.hint}</span>
          </div>
          <div className="grid gap-3 p-2.5 md:grid-cols-4">
            {depositOnly && (
              <div>
                <label className={labelClass}>Default deposit %<Required /></label>
                <input type="number" min="0" max="100" step="0.01" value={form.defaultDepositPct} onChange={set("defaultDepositPct")} className={inputClass} />
                <p className="mt-1 text-[10px] text-slate-400">Prefilled on each deal; editable per deal.</p>
              </div>
            )}
            <div>
              <label className={labelClass}>Agency commission rate</label>
              <input type="number" min="0" step="0.01" value={form.agencyCommissionRate} onChange={set("agencyCommissionRate")} className={inputClass} placeholder="Company default" />
              <p className="mt-1 text-[10px] text-slate-400">{companyRateHint}</p>
            </div>
            <div>
              <AppSelect
                label="Commission type"
                value={form.agencyCommissionType}
                onChange={(v) => setForm((p) => ({ ...p, agencyCommissionType: v ?? "" }))}
                options={COMMISSION_TYPE_OPTIONS}
                placeholder="Company default"
                size="md"
                clearable
              />
            </div>
            {depositOnly && (
              <div>
                <AppSelect
                  label="Agency commission based on"
                  value={form.agencyCommissionBasis}
                  onChange={(v) => setForm((p) => ({ ...p, agencyCommissionBasis: v || "price" }))}
                  options={COMMISSION_BASIS_OPTIONS}
                  size="md"
                />
                <p className="mt-1 text-[10px] text-slate-400">What a % rate applies to. Agents' commission always uses the deposit here.</p>
              </div>
            )}
          </div>
        </div>
        <div className="md:col-span-3">
          <label className={labelClass}>Internal Notes</label>
          <textarea rows={2} value={form.notes} onChange={set("notes")} className={textareaClass} />
        </div>
        <div className="md:col-span-3">
          <SalePhotosField photos={photos} hasRecord={Boolean(project)} />
        </div>
      </div>
    </Modal>
  );
}
