import React, { useMemo, useState } from "react";
import { useSelector } from "react-redux";
import { toast } from "react-toastify";
import { FaPlus, FaTrash } from "react-icons/fa";
import { saleApi } from "../../services/propertySaleApi";
import { useTerms } from "../../hooks/useTerm";
import Modal from "../../components/common/Modal";
import AppSelect from "../../components/common/AppSelect";
import CurrencyInput from "../../components/common/CurrencyInput";
import { inputClass, labelClass } from "../../utils/formStyles";
import { errorMessage } from "./SaleProjectShared";
import SaleCustomField from "./SaleCustomField";
import useSaleFormOptions from "../../hooks/useSaleFormOptions";
import { SIZE_UNIT_OPTIONS } from "../../utils/saleListingConstants";

const MAX_PER_CALL = 500;
const textareaClass = "w-full border border-slate-200 bg-white px-3 py-2 text-xs focus:border-[#0B3B2E] focus:outline-none";

const NO_TYPE_DEF = { fields: [], hiddenFields: [] };

const unitLabel = (prefix, n, pad) => `${prefix}${pad ? String(n).padStart(pad, "0") : n}`;
const newFloorRow = () => ({ key: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, floor: "", count: "" });

// Creates a numbered range of units (e.g. A-1 to A-120) inside a project in one call
export default function SaleGenerateUnitsModal({ project, propertyTypeOptions, agentFormOptions, units = [], onDone, onClose }) {
  const T = useTerms("saleUnit", "saleUnits", "saleProject", "saleAgent");
  const [form, setForm] = useState(() => ({
    prefix: "", from: "1", to: "", pad: "0", block: "", floor: "",
    propertyType: propertyTypeOptions[0]?.value ?? "plot",
    size: "", sizeUnit: "sqm", netArea: "", balconyArea: "", askingPrice: "", assignedAgent: "",
    negotiable: true, titleDeedAvailable: false, description: "", attributes: {},
  }));
  const [saving, setSaving] = useState(false);
  // Floor Plan: an alternative to the single shared Floor field above — a list of {floor, count}
  // rows, numbered sequentially in row order. When active, it also replaces "To" (the total comes
  // from summing the rows instead of being typed in).
  const [useFloorPlan, setUseFloorPlan] = useState(false);
  const [floorPlanRows, setFloorPlanRows] = useState(() => [newFloorRow()]);
  const floorSuggestions = useMemo(() => [...new Set(units.map((u) => u.floor).filter(Boolean))], [units]);
  const addFloorRow = () => setFloorPlanRows((rows) => [...rows, newFloorRow()]);
  const removeFloorRow = (key) => setFloorPlanRows((rows) => rows.filter((r) => r.key !== key));
  const updateFloorRow = (key, patch) => setFloorPlanRows((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const floorPlanTotal = useMemo(() => floorPlanRows.reduce((s, r) => s + (parseInt(r.count, 10) || 0), 0), [floorPlanRows]);

  // The chosen property type's extra fields are shared by every generated unit (edit single units afterwards);
  // its hidden standard fields are left out here as on the unit form
  const biz = useSelector((s) => s.company?.currentCompany?._id);
  const { propertyTypeDefs } = useSaleFormOptions(biz);
  const typeDef = propertyTypeDefs[String(form.propertyType || "").toLowerCase()] ?? NO_TYPE_DEF;
  const hides = (group) => typeDef.hiddenFields.includes(group);
  const setAttr = (key, value) => setForm((p) => ({ ...p, attributes: { ...p.attributes, [key]: value } }));

  const set = (key) => (e) => setForm((p) => ({ ...p, [key]: e.target.value }));
  const setVal = (key) => (v) => setForm((p) => ({ ...p, [key]: v ?? "" }));
  const setCheck = (key) => (e) => setForm((p) => ({ ...p, [key]: e.target.checked }));

  const MAX_RANGE_SPAN = 5000; // mirrors the backend's own sanity cap on the raw from..to span

  const preview = useMemo(() => {
    const from = Number(form.from);
    if (form.from === "" || !Number.isInteger(from) || from < 0) return { ok: false, text: `Enter the first ${T.saleUnit.toLowerCase()} number` };
    const to = Number(form.to);
    if (form.to === "" || !Number.isInteger(to)) return { ok: false, text: `Enter the last ${T.saleUnit.toLowerCase()} number` };
    if (to < from) return { ok: false, text: "The last number must not be less than the first" };
    const span = to - from + 1;
    if (span > MAX_RANGE_SPAN) return { ok: false, text: `Enter a smaller range (at most ${MAX_RANGE_SPAN} numbers)`, to };

    const pad = Math.min(Math.max(parseInt(form.pad, 10) || 0, 0), 6);
    const prefix = form.prefix.trim();
    const rangeLabel = span === 1 ? unitLabel(prefix, from, pad) : `${unitLabel(prefix, from, pad)} … ${unitLabel(prefix, to, pad)}`;

    // How many of this range are brand-new vs. already created — e.g. re-running to add more units
    // on top of an existing project without needing to carefully compute "From". Matches the
    // backend's own rule: it only ever skips existing unit numbers, never re-creates them.
    const existingNumbers = new Set(units.map((u) => u.unitNumber));
    let newCount = 0;
    for (let n = from; n <= to; n++) if (!existingNumbers.has(unitLabel(prefix, n, pad))) newCount++;
    const alreadyExist = span - newCount;

    if (useFloorPlan) {
      if (!floorPlanRows.length || floorPlanRows.some((r) => !r.floor.trim())) return { ok: false, text: "Every floor plan row needs a floor", to };
      if (floorPlanRows.some((r) => !Number.isInteger(parseInt(r.count, 10)) || parseInt(r.count, 10) <= 0)) return { ok: false, text: "Every floor plan row needs a valid number of units", to };
      if (newCount === 0) return { ok: false, text: `${rangeLabel} already exist${span === 1 ? "s" : ""} — nothing to generate`, to };
      if (floorPlanTotal !== newCount) {
        const hint = alreadyExist ? ` (${alreadyExist} of ${span} already exist)` : "";
        return { ok: false, text: `Floor plan totals ${floorPlanTotal}, but ${newCount} new ${T.saleUnits.toLowerCase()} will be created${hint} — they must match`, to };
      }
    } else if (newCount === 0) {
      return { ok: false, text: `${rangeLabel} already exist${span === 1 ? "s" : ""} — nothing to generate`, to };
    }

    if (newCount > MAX_PER_CALL) return { ok: false, text: `${newCount} new ${T.saleUnits.toLowerCase()}`, count: newCount, to, over: true };

    const text = useFloorPlan
      ? `${rangeLabel} (${newCount} new${alreadyExist ? `, ${alreadyExist} already exist` : ""} across ${floorPlanRows.length} floor${floorPlanRows.length !== 1 ? "s" : ""})`
      : alreadyExist
        ? `${rangeLabel} (${newCount} new, ${alreadyExist} already exist)`
        : `${rangeLabel} (${newCount} ${newCount === 1 ? T.saleUnit.toLowerCase() : T.saleUnits.toLowerCase()})`;
    return { ok: true, text, count: newCount, to };
  }, [form.from, form.to, form.pad, form.prefix, useFloorPlan, floorPlanRows, floorPlanTotal, units, T.saleUnit, T.saleUnits]);

  const handleSave = async () => {
    if (!preview.ok) return toast.warning(preview.over ? `You can generate at most ${MAX_PER_CALL} ${T.saleUnits.toLowerCase()} at a time` : preview.text);
    if (form.askingPrice === "" || Number(form.askingPrice) < 0) return toast.warning("Asking price is required");
    setSaving(true);
    try {
      const res = await saleApi.generateProjectUnits(project._id, {
        prefix: form.prefix.trim(),
        from: Number(form.from),
        to: preview.to,
        pad: Number(form.pad) || 0,
        block: form.block.trim(),
        ...(useFloorPlan
          ? { floorPlan: floorPlanRows.map((r) => ({ floor: r.floor.trim(), count: parseInt(r.count, 10) })) }
          : { floor: form.floor.trim() }),
        propertyType: form.propertyType,
        size: form.size === "" ? null : Number(form.size),
        sizeUnit: form.sizeUnit,
        netArea: form.netArea === "" ? null : Number(form.netArea),
        balconyArea: form.balconyArea === "" ? 0 : Number(form.balconyArea),
        askingPrice: Number(form.askingPrice),
        titleDeedAvailable: form.titleDeedAvailable,
        negotiable: form.negotiable,
        assignedAgent: form.assignedAgent || undefined,
        description: form.description,
        attributes: form.attributes,
      });
      await onDone?.();
      const skipped = res?.skipped ? `, ${res.skipped} skipped (already exist)` : "";
      toast.success(`${res?.created ?? 0} ${T.saleUnits.toLowerCase()} created${skipped}`);
      onClose();
    } catch (err) {
      toast.error(errorMessage(err, `Failed to generate ${T.saleUnits.toLowerCase()}`));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={`Generate ${T.saleUnits}`}
      size="wide"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="border border-slate-200 bg-white px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
          <button type="button" onClick={handleSave} disabled={saving || !preview.ok} className="bg-[#0B3B2E] px-4 py-1.5 text-xs font-black text-white hover:bg-[#0A3127] disabled:opacity-60">
            {saving ? "Generating…" : preview.ok ? `Generate ${preview.count}` : "Generate"}
          </button>
        </>
      }
    >
      <p className="mb-3 text-[11px] text-slate-500">
        Creates a numbered range of {T.saleUnits.toLowerCase()} in <span className="font-bold text-slate-700">{project.name}</span>. Location comes from the {T.saleProject.toLowerCase()};
        {" "}numbers that already exist are skipped, so it is safe to run a range again.
      </p>
      <div className="grid gap-3 md:grid-cols-4">
        <div>
          <label className={labelClass}>Prefix</label>
          <input value={form.prefix} onChange={set("prefix")} className={inputClass} placeholder="e.g. A-" maxLength={20} />
        </div>
        <div>
          <label className={labelClass}>From</label>
          <input type="number" min="0" value={form.from} onChange={set("from")} className={inputClass} />
        </div>
        <div>
          <label className={labelClass}>To</label>
          <input type="number" min="0" value={form.to} onChange={set("to")} className={inputClass} placeholder="e.g. 120" />
        </div>
        <div>
          <label className={labelClass}>Zero-pad width</label>
          <input type="number" min="0" max="6" value={form.pad} onChange={set("pad")} className={inputClass} />
        </div>

        <div className={`md:col-span-4 border px-3 py-2 text-xs font-bold ${preview.ok ? "border-[#B7C9C0] bg-[#F1F6F3] text-[#0B3B2E]" : "border-amber-200 bg-amber-50 text-amber-700"}`}>
          {preview.over
            ? `${preview.text} — too many: at most ${MAX_PER_CALL} per run, split it into several ranges`
            : preview.ok ? `Preview: ${preview.text}` : preview.text}
        </div>

        <div>
          <label className={labelClass}>Block / Phase</label>
          <input value={form.block} onChange={set("block")} className={inputClass} placeholder="Optional" />
        </div>
        <div>
          <div className="mb-0.5 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-700">Floor</span>
            <button type="button" onClick={() => setUseFloorPlan((v) => !v)} className="text-[10px] font-bold text-[#0B3B2E] hover:underline">
              {useFloorPlan ? "Use one floor instead" : "Different floors within this range?"}
            </button>
          </div>
          {!useFloorPlan && (
            <input value={form.floor} onChange={set("floor")} className={inputClass} placeholder="Optional — same for the whole range" list="floor-suggestions" />
          )}
          <datalist id="floor-suggestions">
            {floorSuggestions.map((f) => <option key={f} value={f} />)}
          </datalist>
        </div>
        <div>
          <AppSelect label="Property Type" value={form.propertyType} onChange={setVal("propertyType")} options={propertyTypeOptions} size="md" />
        </div>

        {useFloorPlan && (
          <div className="md:col-span-4 space-y-2 border border-slate-200 bg-slate-50 p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700">Floor Plan — units are numbered in row order, each row getting its own floor</span>
              <button type="button" onClick={addFloorRow} className="flex items-center gap-1 text-[11px] font-bold text-[#0B3B2E] hover:underline">
                <FaPlus size={9} /> Add floor
              </button>
            </div>
            <div className="space-y-1.5">
              {floorPlanRows.map((row) => (
                <div key={row.key} className="flex items-center gap-1.5">
                  <div className="min-w-0 flex-1">
                    <input
                      value={row.floor}
                      onChange={(e) => updateFloorRow(row.key, { floor: e.target.value })}
                      className={inputClass}
                      placeholder="Floor, e.g. Ground, 1, 2…"
                      list="floor-suggestions"
                    />
                  </div>
                  <div className="w-36 shrink-0">
                    <input
                      type="number" min="1"
                      value={row.count}
                      onChange={(e) => updateFloorRow(row.key, { count: e.target.value })}
                      className={inputClass}
                      placeholder="Units on this floor"
                    />
                  </div>
                  <button type="button" onClick={() => removeFloorRow(row.key)} disabled={floorPlanRows.length === 1} className="shrink-0 text-rose-500 hover:text-rose-700 disabled:opacity-30">
                    <FaTrash size={11} />
                  </button>
                </div>
              ))}
            </div>
            <div className="text-[10px] font-semibold text-slate-500">Total: {floorPlanTotal} unit{floorPlanTotal !== 1 ? "s" : ""} across {floorPlanRows.length} floor{floorPlanRows.length !== 1 ? "s" : ""}</div>
          </div>
        )}
        {!hides("areaBreakdown") ? (
          <div className="md:col-span-2">
            <label className={labelClass}>Net / Gross Area</label>
            <div className="flex items-end gap-1.5">
              <div className="flex-1">
                <span className="mb-0.5 block text-[9px] font-semibold text-slate-400">Net</span>
                <input type="number" min="0" value={form.netArea} onChange={set("netArea")} className="h-8 w-full border border-slate-200 bg-white px-3 text-xs focus:border-[#0B3B2E] focus:outline-none" placeholder="e.g. 45" />
              </div>
              <div className="flex-1">
                <span className="mb-0.5 block text-[9px] font-semibold text-slate-400">Balcony</span>
                <input type="number" min="0" value={form.balconyArea} onChange={set("balconyArea")} className="h-8 w-full border border-slate-200 bg-white px-3 text-xs focus:border-[#0B3B2E] focus:outline-none" placeholder="0" />
              </div>
              <AppSelect value={form.sizeUnit} onChange={setVal("sizeUnit")} options={SIZE_UNIT_OPTIONS} size="md" />
            </div>
          </div>
        ) : !hides("size") && (
          <div>
            <label className={labelClass}>Size</label>
            <div className="flex gap-1.5">
              <input type="number" min="0" value={form.size} onChange={set("size")} className="h-8 min-w-0 flex-1 border border-slate-200 bg-white px-3 text-xs focus:border-[#0B3B2E] focus:outline-none" placeholder="e.g. 50" />
              <AppSelect value={form.sizeUnit} onChange={setVal("sizeUnit")} options={SIZE_UNIT_OPTIONS} size="md" />
            </div>
          </div>
        )}
        <div>
          <label className={labelClass}>Standard Selling Price (KES) *</label>
          <CurrencyInput value={form.askingPrice} onChange={(e) => setForm((p) => ({ ...p, askingPrice: e.target.value }))} inputClassName={inputClass} prefix="" placeholder="e.g. 1,500,000" />
        </div>
        <div className="md:col-span-2">
          <AppSelect label={`${T.saleAgent} override (optional)`} value={form.assignedAgent} onChange={setVal("assignedAgent")} options={agentFormOptions} placeholder={project?.assignedAgent?.fullName ? `Inherit: ${project.assignedAgent.fullName}` : "Unassigned"} size="md" searchable clearable />
        </div>
        <div className="flex items-center gap-4 pt-4 md:col-span-2">
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" checked={form.negotiable} onChange={setCheck("negotiable")} className="accent-[#0B3B2E]" />
            <span className="text-xs font-semibold text-slate-700">Negotiable</span>
          </label>
          {!hides("titleDeed") && (
            <label className="flex cursor-pointer items-center gap-2">
              <input type="checkbox" checked={form.titleDeedAvailable} onChange={setCheck("titleDeedAvailable")} className="accent-[#0B3B2E]" />
              <span className="text-xs font-semibold text-slate-700">Title Deed Available</span>
            </label>
          )}
        </div>
        {typeDef.fields.length > 0 && (
          <div className="md:col-span-4">
            <div className="mb-1.5 text-[9px] font-black uppercase tracking-widest text-slate-400">Details shared by every {T.saleUnit.toLowerCase()}</div>
            <div className="grid gap-3 md:grid-cols-3">
              {typeDef.fields.map((f) => (
                // "required" is not enforced for a batch (each unit is completed afterwards), so no asterisk here
                <SaleCustomField key={f.key} field={{ ...f, required: false }} value={form.attributes[f.key]} onChange={setAttr} />
              ))}
            </div>
          </div>
        )}
        <div className="md:col-span-4">
          <label className={labelClass}>Description</label>
          <textarea rows={2} value={form.description} onChange={set("description")} className={textareaClass} />
        </div>
      </div>
    </Modal>
  );
}
