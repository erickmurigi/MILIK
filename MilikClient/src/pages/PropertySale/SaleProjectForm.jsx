import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSelector } from "react-redux";
import { useNavigate, useParams } from "react-router-dom";
import { toast } from "react-toastify";
import { FaLock } from "react-icons/fa";
import PropertySaleShell from "./PropertySaleShell";
import { saleApi } from "../../services/propertySaleApi";
import { useTerms } from "../../hooks/useTerm";
import CurrencyInput from "../../components/common/CurrencyInput";
import AppSelect from "../../components/common/AppSelect";
import SalePhotosField from "./SalePhotosField";
import useSalePhotoDraft from "../../hooks/useSalePhotoDraft";
import useSaleFormOptions from "../../hooks/useSaleFormOptions";
import { errorMessage, useProjectInvalidate } from "./SaleProjectShared";

// New / edit project — a full page (it outgrew the modal). The one decision that drives every posting on
// the project — how it sells and who takes the buyers' money — sits in its own section, and is fixed once
// the project has deals / payments (the server enforces the same rule: services/projectMode.js).
const labelClass = "mb-1 block text-xs font-bold text-slate-900";
const inputClass = "h-7 w-full border bg-white px-2.5 text-sm text-slate-900 placeholder:text-slate-500 outline-none transition focus:ring-1 border-slate-300 focus:border-[#0B3B2E] focus:ring-[#0B3B2E]/20 disabled:bg-slate-50 disabled:text-slate-500";
const hintClass = "mt-1 text-[10px] text-slate-500";
const Required = () => <span className="ml-0.5 font-black text-red-600">*</span>;

const Section = ({ title, children, className = "" }) => (
  <div className={`border border-slate-200 bg-white ${className}`}>
    <div className="border-b border-slate-200 bg-slate-50 px-3 py-1.5">
      {typeof title === "string" ? <h3 className="text-[11px] font-black uppercase tracking-wide text-slate-800">{title}</h3> : title}
    </div>
    <div className="p-2.5">{children}</div>
  </div>
);

// Two/three-way choice shown in a Section header in place of its title
const Toggle = ({ options, value, onChange, disabled }) => (
  <div className="inline-flex border border-slate-300">
    {options.map((o) => (
      <button
        key={o.value}
        type="button"
        disabled={disabled}
        title={o.hint}
        onClick={() => onChange(o.value)}
        className={`px-3 py-1 text-[11px] font-bold disabled:cursor-not-allowed ${value === o.value ? "bg-[#0B3B2E] text-white" : "bg-white text-slate-700 hover:bg-slate-50 disabled:hover:bg-white"}`}
      >
        {o.label}
      </button>
    ))}
  </div>
);

const LockNote = ({ children }) => (
  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-500"><FaLock size={8} /> {children}</span>
);

const SALES_MODES = [
  { value: "own", label: "Our own development", hint: "The company sells property it owns — buyer money is the company's" },
  { value: "agency", label: "Selling for an owner", hint: "Buyer money is the owner's; commissions and recharged expenses come out of it" },
  { value: "deposit_only", label: "Deposit-only programme", hint: "e.g. Boma Yangu — the buyer pays the programme; the company confirms deposits and earns commission" },
];
const COLLECTORS = [
  { value: "company", label: "The company", hint: "Buyers pay into the company's bank / M-Pesa" },
  { value: "advocate", label: "The advocate", hint: "Buyers pay into the advocate's client (trust) account" },
];
const COMMISSION_TYPE_OPTIONS = [
  { value: "percentage", label: "Percentage (%)" },
  { value: "flat", label: "Flat amount (KES)" },
];
const COMMISSION_BASIS_OPTIONS = [
  { value: "price", label: "The full deal price" },
  { value: "deposit", label: "The deposit" },
];

const idOf = (v) => v?._id || v || "";

const formFrom = (p) => ({
  name: p?.name || "", description: p?.description || "", location: p?.location || "",
  town: p?.town || "", county: p?.county || "", country: p?.country || "Kenya",
  launchDate: p?.launchDate ? new Date(p.launchDate).toISOString().split("T")[0] : "",
  targetUnits: p?.targetUnits ?? "", targetValue: p?.targetValue ?? "", notes: p?.notes || "",
  assignedAgent: idOf(p?.assignedAgent), assignedAdvocate: idOf(p?.assignedAdvocate), owner: idOf(p?.owner),
  pmsProperty: idOf(p?.pmsProperty),
  salesMode: p ? (p.salesMode || p.effectiveSalesMode || (p.collectionMode === "deposit_only" ? "deposit_only" : p.owner ? "agency" : "own")) : "own",
  moneyCollectedBy: p?.moneyCollectedBy || (p ? "" : "company"),
  defaultDepositPct: p?.defaultDepositPct ?? 5,
  agencyCommissionRate: p?.agencyCommissionRate ?? "",
  agencyCommissionType: p?.agencyCommissionType || "",
  agencyCommissionBasis: p?.agencyCommissionBasis === "deposit" ? "deposit" : "price",
});

// The form itself, mounted once the project (when editing) has loaded so its state starts from it
function ProjectForm({ project, biz }) {
  const T = useTerms("saleProject", "saleUnits", "saleAgent", "saleAdvocate", "saleOwner");
  const navigate = useNavigate();
  const invalidate = useProjectInvalidate(biz, project?._id);
  const [form, setForm] = useState(() => formFrom(project));
  const [saving, setSaving] = useState(false);
  const mode = form.salesMode;
  const depositOnly = mode === "deposit_only";
  const forOwner = mode !== "own";
  const { agentFormOptions, advocateFormOptions, ownerFormOptions, pmsPropertyFormOptions, saleSettings } = useSaleFormOptions(biz, { withOwners: forOwner });
  const useAdvocates = Boolean(saleSettings?.useAdvocates);
  const advocateCollects = !depositOnly && form.moneyCollectedBy === "advocate";
  const modeLocked = Boolean(project?.locks?.salesMode);
  const collectorLocked = Boolean(project?.locks?.moneyCollectedBy) && Boolean(project?.moneyCollectedBy);
  const companyRate = saleSettings?.ownerCommissionDefaults;
  const companyRateHint = companyRate
    ? `Blank = company default (${companyRate.commissionType === "flat" ? `KES ${Number(companyRate.rate || 0).toLocaleString()}` : `${companyRate.rate ?? 0}%`})`
    : "Blank = company default";

  const photos = useSalePhotoDraft({
    entityId: project?._id || "",
    initialImages: project?.images ?? [],
    upload: saleApi.uploadProjectImages,
    remove: saleApi.deleteProjectImage,
    onChanged: invalidate,
  });

  const set = (key) => (e) => setForm((p) => ({ ...p, [key]: e.target.value }));
  const pick = (key) => (v) => setForm((p) => ({ ...p, [key]: v ?? "" }));
  const setMode = (value) => setForm((p) => ({ ...p, salesMode: value, owner: value === "own" ? "" : p.owner }));

  const leave = (savedId) => {
    photos.clearStaged();
    if (savedId) navigate(`/sale/projects/${savedId}`);
    else navigate(-1);
  };

  const problem = () => {
    if (!form.name.trim()) return `${T.saleProject} name is required`;
    if (forOwner && !form.owner) return depositOnly ? "Pick the programme or developer that pays the company's commission" : "Pick the owner you're selling for";
    if (!depositOnly && !form.moneyCollectedBy) return "Choose who collects the buyers' money";
    if (advocateCollects && !form.assignedAdvocate) return `Pick the ${T.saleAdvocate.toLowerCase()} who collects the buyers' money`;
    const pct = Number(form.defaultDepositPct);
    if (depositOnly && !(pct > 0 && pct <= 100)) return "Default deposit % must be more than 0 and at most 100";
    return null;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const err = problem();
    if (err) return toast.warning(err);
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
        owner: forOwner ? form.owner || null : null,
        pmsProperty: form.pmsProperty || null,
        moneyCollectedBy: depositOnly ? null : form.moneyCollectedBy,
        defaultDepositPct: Number(form.defaultDepositPct) || 5,
        agencyCommissionRate: !forOwner || form.agencyCommissionRate === "" ? null : Number(form.agencyCommissionRate),
        agencyCommissionType: forOwner ? form.agencyCommissionType || null : null,
        agencyCommissionBasis: depositOnly ? form.agencyCommissionBasis : "price",
      };
      const saved = project ? await saleApi.updateProject(project._id, payload) : await saleApi.createProject(payload);
      if (!project) await photos.uploadStaged(saved?._id);
      await invalidate();
      toast.success(`${T.saleProject} ${project ? "updated" : "created"}`);
      leave(saved?._id || project?._id);
    } catch (error) {
      toast.error(errorMessage(error, `Failed to save ${T.saleProject.toLowerCase()}`));
    } finally {
      setSaving(false);
    }
  };

  const modeHint = SALES_MODES.find((m) => m.value === mode)?.hint;
  const collectorHint = COLLECTORS.find((c) => c.value === form.moneyCollectedBy)?.hint;

  return (
    <div className="flex h-full flex-col">
      <form id="sale-project-form" onSubmit={handleSubmit} className="flex-1 space-y-2 overflow-y-auto">
        <Section title={project ? `Edit ${T.saleProject} · ${project.projectNumber}` : `New ${T.saleProject}`}>
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
            <div className="col-span-2">
              <label className={labelClass}>Name<Required /></label>
              <input value={form.name} onChange={set("name")} className={inputClass} placeholder="e.g. Kitengela Gardens Phase 2" autoFocus />
            </div>
            <div className="col-span-2">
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
              <label className={labelClass}>Target Value</label>
              <CurrencyInput value={form.targetValue} onChange={set("targetValue")} inputClassName={inputClass} placeholder="Optional" />
            </div>
            <div className="col-span-2">
              <label className={labelClass}>Description</label>
              <input value={form.description} onChange={set("description")} className={inputClass} placeholder="Shown on the project page and listings" />
            </div>
          </div>
        </Section>

        <Section
          title={
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-[11px] font-black uppercase tracking-wide text-slate-800">How it's sold</span>
              <Toggle options={SALES_MODES} value={mode} onChange={setMode} disabled={modeLocked} />
              {modeLocked ? <LockNote>Fixed — this {T.saleProject.toLowerCase()} already has deals</LockNote> : <span className="text-[10px] text-slate-500">{modeHint}</span>}
            </div>
          }
        >
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
            {forOwner && (
              <div>
                <AppSelect
                  label={depositOnly ? "Programme / developer" : T.saleOwner}
                  required
                  value={form.owner}
                  onChange={pick("owner")}
                  options={ownerFormOptions}
                  placeholder="Select"
                  size="sm"
                  searchable
                  disabled={modeLocked}
                />
                <p className={hintClass}>{depositOnly ? "Pays the company's commission once deposits are complete." : "Whose property this is — the buyers' money is theirs."}</p>
              </div>
            )}
            {!depositOnly && (
              <div className="col-span-2">
                <label className={labelClass}>Buyers pay to<Required /></label>
                <div className="flex flex-wrap items-center gap-2">
                  <Toggle
                    options={useAdvocates ? COLLECTORS : COLLECTORS.filter((c) => c.value === "company")}
                    value={form.moneyCollectedBy}
                    onChange={(v) => setForm((p) => ({ ...p, moneyCollectedBy: v }))}
                    disabled={collectorLocked}
                  />
                  {collectorLocked && <LockNote>Fixed — payments recorded</LockNote>}
                </div>
                <p className={hintClass}>
                  {collectorHint || "Choose one — every payment on this project follows it."}
                  {form.moneyCollectedBy && " Every payment defaults to this; recording one differently asks for a reason."}
                </p>
              </div>
            )}
            {useAdvocates && !depositOnly && (
              <div>
                <AppSelect
                  label={advocateCollects ? `${T.saleAdvocate} who collects` : `Conveyancing ${T.saleAdvocate.toLowerCase()}`}
                  required={advocateCollects}
                  value={form.assignedAdvocate}
                  onChange={pick("assignedAdvocate")}
                  options={advocateFormOptions}
                  placeholder="None"
                  size="sm"
                  searchable
                  clearable={!advocateCollects}
                />
                <p className={hintClass}>
                  {advocateCollects
                    ? "Holds the buyers' money in trust and pays the owner, agents and us from it."
                    : "Prefilled on every deal; does not collect money."}
                </p>
              </div>
            )}
            {depositOnly && (
              <div>
                <label className={labelClass}>Default deposit %<Required /></label>
                <input type="number" min="0" max="100" step="0.01" value={form.defaultDepositPct} onChange={set("defaultDepositPct")} className={inputClass} />
                <p className={hintClass}>Prefilled on each deal; editable per deal.</p>
              </div>
            )}
          </div>
          {mode === "agency" && (
            <p className="mt-2 border-t border-slate-100 pt-1.5 text-[10px] text-slate-500">
              Buyer money is recorded as owed to the {T.saleOwner.toLowerCase()}. Agents' commissions, our agency commission and
              recharged expenses are paid out of it{advocateCollects ? ` by the ${T.saleAdvocate.toLowerCase()}, from the trust account` : ""} — the rest goes to the {T.saleOwner.toLowerCase()}.
            </p>
          )}
        </Section>

        <Section title="Commission & team">
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
            <div>
              <AppSelect
                label={`Default ${T.saleAgent}`}
                value={form.assignedAgent}
                onChange={pick("assignedAgent")}
                options={agentFormOptions}
                placeholder="None"
                size="sm"
                searchable
                clearable
              />
              <p className={hintClass}>Every {T.saleUnits.toLowerCase()} without its own {T.saleAgent.toLowerCase()} follows this one.</p>
            </div>
            {forOwner && (
              <>
                <div>
                  <label className={labelClass}>Our agency commission</label>
                  <input type="number" min="0" step="0.01" value={form.agencyCommissionRate} onChange={set("agencyCommissionRate")} className={inputClass} placeholder="Company default" />
                  <p className={hintClass}>{companyRateHint}</p>
                </div>
                <div>
                  <AppSelect
                    label="Commission type"
                    value={form.agencyCommissionType}
                    onChange={pick("agencyCommissionType")}
                    options={COMMISSION_TYPE_OPTIONS}
                    placeholder="Company default"
                    size="sm"
                    clearable
                  />
                </div>
              </>
            )}
            {depositOnly && (
              <div>
                <AppSelect
                  label="Agency commission based on"
                  value={form.agencyCommissionBasis}
                  onChange={(v) => setForm((p) => ({ ...p, agencyCommissionBasis: v || "price" }))}
                  options={COMMISSION_BASIS_OPTIONS}
                  size="sm"
                />
                <p className={hintClass}>What a % rate applies to. Agents' commission always uses the deposit here.</p>
              </div>
            )}
            {saleSettings?.pmsHandoffEnabled && (
              <div>
                <AppSelect
                  label="PMS Property"
                  value={form.pmsProperty}
                  onChange={pick("pmsProperty")}
                  options={pmsPropertyFormOptions}
                  placeholder="Not linked"
                  size="sm"
                  searchable
                  clearable
                />
                <p className={hintClass}>On close, the buyer becomes a billable tenant here (service charge / utilities).</p>
              </div>
            )}
          </div>
        </Section>

        <Section title="Notes & photos">
          <div className="grid gap-2 md:grid-cols-2">
            <div>
              <label className={labelClass}>Internal Notes</label>
              <textarea rows={3} value={form.notes} onChange={set("notes")} className="w-full border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 outline-none focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20" />
            </div>
            <SalePhotosField photos={photos} hasRecord={Boolean(project)} />
          </div>
        </Section>
      </form>

      <div className="flex-shrink-0 border-t border-slate-200 bg-white px-3 py-2">
        <div className="flex items-center justify-end gap-2">
          <button type="button" onClick={() => leave(null)} disabled={saving} className="h-8 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Cancel</button>
          {!project && (
            <button type="button" onClick={() => setForm(formFrom(null))} disabled={saving} className="h-8 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Reset</button>
          )}
          <button type="submit" form="sale-project-form" disabled={saving} className="inline-flex h-8 items-center gap-1.5 bg-[#0B3B2E] px-4 text-xs font-black text-white transition hover:bg-[#0A3127] disabled:cursor-not-allowed disabled:opacity-60">
            {saving ? "Saving…" : project ? `Update ${T.saleProject}` : `Create ${T.saleProject}`}
          </button>
        </div>
      </div>
    </div>
  );
}

// Routes: /sale/projects/new and /sale/projects/:id/edit
export default function SaleProjectForm() {
  const { id } = useParams();
  const biz = useSelector((s) => s.company?.currentCompany?._id);
  const { data: project, isPending, isError } = useQuery({
    queryKey: ["sale-project", biz, id],
    queryFn: () => saleApi.getProject(id),
    enabled: !!biz && !!id,
    staleTime: 0,
  });

  let body;
  if (!id) body = <ProjectForm key="new" biz={biz} project={null} />;
  else if (isError) body = <div className="p-4 text-xs font-bold text-red-700">Couldn't load this project.</div>;
  else if (isPending || !project) body = <div className="p-4 text-xs text-slate-500">Loading…</div>;
  else body = <ProjectForm key={project._id} biz={biz} project={project} />;

  return <PropertySaleShell>{body}</PropertySaleShell>;
}
