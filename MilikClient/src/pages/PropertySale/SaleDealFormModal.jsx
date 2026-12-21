import React, { useState } from "react";
import { useSelector } from "react-redux";
import { useQuery } from "@tanstack/react-query";
import { toast } from "react-toastify";
import Modal from "../../components/common/Modal";
import AppSelect from "../../components/common/AppSelect";
import SaleRecordPicker from "./SaleRecordPicker";
import { fetchSaleRecordOption } from "./saleRecordOptions";
import CurrencyInput from "../../components/common/CurrencyInput";
import { fmtKES, saleApi } from "../../services/propertySaleApi";
import { useTerms, prefixedTerm } from "../../hooks/useTerm";
import { useConfirm } from "../../context/ConfirmContext";
import {
  labelClass, inputClass, round2, PAYMENT_PLAN_OPTIONS, FREQUENCY_OPTIONS, DEPOSIT_MODE_OPTIONS, generateScheduleRows,
} from "./saleScheduleRules";
import { ScheduleRowsEditor } from "./SaleScheduleGenerator";
import TierListEditor from "./TierListEditor";
import ChargesEditor from "./ChargesEditor";

const textareaClass = "w-full border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20";
const COMMISSION_TYPE_OPTIONS = [{ value: "percentage", label: "Percentage (%)" }, { value: "flat", label: "Flat Amount (KES)" }];

// The one "new/edit deal" form, used both from the Deals page directly and from Offers' "Convert to
// Deal" action — `offer` (optional) is the only thing that distinguishes the two: when present, the
// listing/buyer are shown read-only (already fixed by the offer) instead of pickers, the
// asking/offered/agreed comparison shows at the top, and the title/submit wording follow the offer
// instead of a blank new deal. Everything else — payment plan, schedule generator, commission
// override — behaves identically either way, since both are still "create a new deal" (editingId is
// empty for both), just seeded with different `initial` values by the caller.
export default function DealFormModal({ editingId, initial, offer, saving, agentFormOptions, agents, advocateFormOptions, saleSettings, onClose, onSubmit }) {
  const T = useTerms("saleOffer", "saleDeal", "saleListing", "saleBuyer", "saleAgent", "saleAdvocate");
  const confirm = useConfirm();
  const [form, setForm] = useState(initial);
  const chargeTypeOptions = (saleSettings?.saleChargeTypes ?? []).filter((c) => c.isActive !== false).map((c) => ({
    value: c.code, label: c.name, calcMethod: c.calcMethod, calcValue: c.calcValue, allowTBA: c.allowTBA,
  }));
  const biz = useSelector((s) => s.company?.currentCompany?._id);
  // The picked unit's details (asking price, agent, project…): from the picker on a pick, else fetched once
  // (editing an existing sale, or a unit that isn't among the picker's current matches).
  const [listingPick, setListingPick] = useState(null);
  const pickedNow = listingPick && String(listingPick.value) === String(form.listing);
  const { data: fetchedListingOpt } = useQuery({
    queryKey: ["sale-record-option-full", "listing", biz, form.listing],
    queryFn: () => fetchSaleRecordOption("listing", form.listing),
    enabled: !offer && !!biz && !!form.listing && !pickedNow,
    staleTime: 5 * 60_000,
  });
  const selectedListingOpt = pickedNow ? listingPick : (form.listing ? fetchedListingOpt ?? null : null);
  const calcContext = {
    price: Number(form.agreedPrice) || selectedListingOpt?.askingPrice || offer?.listing?.askingPrice || null,
    size: selectedListingOpt?.size ?? (offer?.listing?.grossArea ?? offer?.listing?.size ?? null),
    monthlyServiceCharge: selectedListingOpt?.monthlyServiceCharge ?? offer?.listing?.monthlyServiceCharge ?? null,
  };

  // Deposit-only: decided by the picked listing's project (same cache entry as the project detail page).
  // While editing, the deal's own saved mode stands in until the project loads.
  const projectId = selectedListingOpt?.project
    || offer?.listing?.project?._id || offer?.listing?.project || "";
  const { data: project } = useQuery({
    queryKey: ["sale-project", biz, projectId],
    queryFn: () => saleApi.getProject(projectId),
    enabled: !!biz && !!projectId,
    staleTime: 5 * 60_000,
  });
  const depositOnly = project ? project.collectionMode === "deposit_only" : (!!editingId && initial.collectionMode === "deposit_only");
  const effectiveDepositPct = form.depositPct === "" || form.depositPct == null ? (project?.defaultDepositPct ?? initial.depositPct ?? 5) : form.depositPct;
  const depositAmount = round2(((Number(form.agreedPrice) || 0) * (Number(effectiveDepositPct) || 0)) / 100);
  const depositLocked = Boolean(initial.depositCompletedAt);
  // Deposit-only deals have no payment plan/schedule/expected closing (they close themselves once the deposit
  // is confirmed); full-price deals never send the deposit fields.
  const submit = () => {
    const { depositPct: _pct, programmeReference, collectionMode: _mode, depositCompletedAt: _done, ...rest } = form;
    onSubmit(depositOnly
      ? { ...rest, depositPct: Number(effectiveDepositPct), programmeReference: programmeReference || "", expectedClosingDate: "", scheduleRows: [], releaseScheduleOverrideEnabled: false }
      : rest);
  };

  // A deposit/count/frequency/first-due-date edit, made AFTER a schedule already exists, asks before
  // touching it — silently regenerating would wipe any rows the user has since hand-edited, and silently
  // doing nothing would leave the schedule quietly out of sync with what's now on screen. The field's own
  // raw value always updates either way; only the generated rows are gated behind the prompt.
  const updateScheduleInput = async (patch) => {
    setForm((p) => ({ ...p, ...patch }));
    if (!form.scheduleRows.length) return;
    const ok = await confirm({
      title: "Update Installment Schedule?",
      message: "This changes a schedule input. Regenerate the installment rows from the new values? Any manual edits already made to individual rows will be replaced.",
      confirmText: "Regenerate",
      cancelText: "Keep Current Rows",
    });
    if (!ok) return;
    const next = { ...form, ...patch };
    const rows = generateScheduleRows({
      agreedPrice: next.agreedPrice, dealDate: next.dealDate, depositMode: next.depositMode,
      depositValue: next.depositValue, installmentCount: next.installmentCount,
      frequency: next.frequency, firstInstallmentDate: next.firstInstallmentDate,
    });
    setForm((p) => ({ ...p, scheduleRows: rows, expectedClosingDate: rows.length ? rows[rows.length - 1].dueDate : p.expectedClosingDate }));
  };

  const title = editingId ? `Edit ${T.saleDeal}` : offer ? `Convert ${T.saleOffer} to ${T.saleDeal}` : `New ${prefixedTerm("Sale", T.saleDeal, "saleDeal")}`;

  return (
    <Modal
      title={title}
      extraWide
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="border border-slate-200 bg-white px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
          <button type="button" onClick={submit} disabled={saving} className="bg-[#0B3B2E] px-4 py-1.5 text-xs font-black text-white hover:bg-[#0A3127] disabled:opacity-60">
            {saving ? "Saving…" : editingId ? `Update ${T.saleDeal}` : `Create ${T.saleDeal}`}
          </button>
        </>
      }
    >
      <div className="grid gap-3 md:grid-cols-3">
        {offer && (
          <div className="md:col-span-3 grid grid-cols-3 gap-2 border border-emerald-200 bg-emerald-50 p-3">
            <div className="text-center">
              <div className="text-[10px] font-black uppercase tracking-wider text-emerald-500">Asking</div>
              <div className="font-black text-emerald-900">{fmtKES(offer.listing?.askingPrice)}</div>
            </div>
            <div className="text-center">
              <div className="text-[10px] font-black uppercase tracking-wider text-emerald-500">{T.saleBuyer} Offered</div>
              <div className="font-black text-emerald-900">{fmtKES(offer.offerAmount)}</div>
            </div>
            <div className="text-center">
              <div className="text-[10px] font-black uppercase tracking-wider text-emerald-500">{offer.counterOfferAmount ? "Countered At" : "Agreed"}</div>
              <div className="font-black text-emerald-900">{fmtKES(offer.counterOfferAmount || offer.offerAmount)}</div>
            </div>
          </div>
        )}
        <div>
          <label className={labelClass}>{T.saleListing} / Property</label>
          {offer ? (
            <div className={`${inputClass} flex items-center truncate bg-slate-50 text-slate-600`}>{offer.listing?.title || offer.listing?.listingNumber || "—"}</div>
          ) : (
            <SaleRecordPicker
              kind="listing"
              params={{ statuses: "available,reserved" }}
              value={form.listing}
              onChange={(v, opt) => { setListingPick(opt); setForm((p) => {
                // Prefill from the listing: its effective agent and advocate (its own, else its project's)
                // and its asking price — each only while that field is still empty (or still holds what the
                // previously picked listing filled in), so a manual choice is never clobbered.
                const prev = selectedListingOpt;
                const advocateOk = opt?.advocate && advocateFormOptions.some((o) => o.value === opt.advocate);
                const agentOk = opt?.agent && agentFormOptions.some((o) => o.value === opt.agent);
                const agentWasAuto = !p.agent || p.agent === prev?.agent;
                const priceWasAuto = !p.agreedPrice || Number(p.agreedPrice) === Number(prev?.askingPrice);
                return {
                  ...p,
                  listing: v ?? "",
                  ...(!p.advocate && advocateOk && { advocate: opt.advocate }),
                  ...(agentWasAuto && {
                    agent: agentOk ? opt.agent : "",
                    commOverrideEnabled: false, commissionRateOverride: "", commissionTypeOverride: "", commissionAmountOverride: "",
                  }),
                  ...(priceWasAuto && opt?.askingPrice != null && { agreedPrice: opt.askingPrice }),
                };
              }); }}
              placeholder={`Select ${T.saleListing.toLowerCase()}…`}
              size="sm"
            />
          )}
        </div>
        <div>
          <label className={labelClass}>{T.saleBuyer}</label>
          {offer ? (
            <div className={`${inputClass} flex items-center truncate bg-slate-50 text-slate-600`}>{offer.buyer?.fullName || "—"}</div>
          ) : (
            <SaleRecordPicker kind="buyer" value={form.buyer} onChange={(v) => setForm((p) => ({ ...p, buyer: v ?? "" }))} placeholder={`Select ${T.saleBuyer.toLowerCase()}…`} size="sm" />
          )}
        </div>
        <div>
          <AppSelect label={`${prefixedTerm("Sales", T.saleAgent, "saleAgent")} (Optional)`} value={form.agent} onChange={(v) => setForm((p) => ({ ...p, agent: v ?? "", commOverrideEnabled: false, commissionRateOverride: "", commissionTypeOverride: "", commissionAmountOverride: "" }))} options={agentFormOptions} placeholder={`No ${T.saleAgent.toLowerCase()}`} size="sm" searchable clearable />
          {!editingId && form.agent && (() => {
            const selAgent = agents.find((a) => a._id === form.agent);
            return (
              <label className="mt-1 flex cursor-pointer items-center gap-1.5">
                <input type="checkbox" checked={!!form.commOverrideEnabled} onChange={(e) => setForm((p) => ({ ...p, commOverrideEnabled: e.target.checked }))} className="h-3 w-3 accent-[#0B3B2E]" />
                <span className="text-[10px] font-bold text-slate-500">
                  Override commission{selAgent && !form.commOverrideEnabled ? ` (default ${selAgent.commissionType === "percentage" ? `${selAgent.commissionRate}%` : `KES ${Number(selAgent.commissionRate).toLocaleString()}`})` : ""}
                </span>
              </label>
            );
          })()}
        </div>
        {!editingId && form.agent && form.commOverrideEnabled && (() => {
          const selAgent = agents.find((a) => a._id === form.agent);
          return (
            <div className="md:col-span-3 border border-slate-200 bg-slate-50 px-3 py-2.5">
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <AppSelect label="Commission Type" value={form.commissionTypeOverride || selAgent?.commissionType || "percentage"} onChange={(v) => setForm((p) => ({ ...p, commissionTypeOverride: v ?? "", commissionAmountOverride: "" }))} options={COMMISSION_TYPE_OPTIONS} size="sm" />
                </div>
                <div>
                  <label className={labelClass}>{(form.commissionTypeOverride || selAgent?.commissionType) === "flat" ? "Commission Amount (KES)" : "Commission Rate (%)"}</label>
                  <input type="number" min="0" step="0.01" value={form.commissionRateOverride} onChange={(e) => setForm((p) => ({ ...p, commissionRateOverride: e.target.value, commissionAmountOverride: "" }))} className={inputClass} placeholder={selAgent ? String(selAgent.commissionRate) : ""} />
                </div>
                <div>
                  <label className={labelClass}>Direct Amount Override (KES)</label>
                  <input type="number" min="0" step="0.01" value={form.commissionAmountOverride} onChange={(e) => setForm((p) => ({ ...p, commissionAmountOverride: e.target.value }))} className={inputClass} placeholder="Skip rate — set exact amount" />
                </div>
              </div>
            </div>
          );
        })()}
        {!editingId && !depositOnly && (
          <div className="md:col-span-3">
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={!!form.releaseScheduleOverrideEnabled}
                onChange={(e) => {
                  const enabled = e.target.checked;
                  const companySchedule = saleSettings?.commissionReleaseSchedule;
                  const companyEnabled = Boolean(companySchedule?.enabled);
                  setForm((p) => ({
                    ...p,
                    releaseScheduleOverrideEnabled: enabled,
                    brokerCommissionTiersOverride: enabled ? (companyEnabled ? (companySchedule?.brokerCommissionTiers ?? []) : []) : [],
                    ownerCommissionTiersOverride:  enabled ? (companyEnabled ? (companySchedule?.ownerCommissionTiers  ?? []) : []) : [],
                  }));
                }}
                className="h-3 w-3 accent-[#0B3B2E]"
              />
              <span className="text-[10px] font-bold text-slate-500">
                Custom commission release schedule for this {T.saleDeal.toLowerCase()} (buyer/broker agreed different terms)
              </span>
            </label>
            {form.releaseScheduleOverrideEnabled && (
              <div className="mt-2 border border-slate-200 bg-slate-50 px-3 py-2.5">
                <p className="mb-2 text-[10px] text-slate-400">
                  Seeded from the company default — edit freely. These tiers apply only to this {T.saleDeal.toLowerCase()} and are never changed by a later company-wide schedule edit.
                </p>
                <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                  <TierListEditor
                    tiers={form.ownerCommissionTiersOverride}
                    setTiers={(updater) => setForm((p) => ({ ...p, ownerCommissionTiersOverride: typeof updater === "function" ? updater(p.ownerCommissionTiersOverride) : updater }))}
                    label="Company (owner) commission tiers"
                  />
                  <TierListEditor
                    tiers={form.brokerCommissionTiersOverride}
                    setTiers={(updater) => setForm((p) => ({ ...p, brokerCommissionTiersOverride: typeof updater === "function" ? updater(p.brokerCommissionTiersOverride) : updater }))}
                    label="Broker (agent) commission tiers"
                  />
                </div>
              </div>
            )}
          </div>
        )}
        <div>
          <AppSelect
            label={`${T.saleAdvocate} (Optional)`}
            value={form.advocate}
            onChange={(v) => setForm((p) => ({ ...p, advocate: v ?? "" }))}
            options={advocateFormOptions}
            placeholder={`Default (project/listing)`}
            size="sm" searchable clearable
          />
          <p className="mt-1 text-[10px] text-slate-400">Only set this to override the {T.saleListing.toLowerCase()}'s usual conveyancing {T.saleAdvocate.toLowerCase()} — e.g. the {T.saleBuyer.toLowerCase()} is using their own.</p>
        </div>
        <div>
          <label className={labelClass}>Agreed Price (KES)</label>
          <CurrencyInput value={form.agreedPrice} onChange={(e) => setForm((p) => ({ ...p, agreedPrice: e.target.value }))} inputClassName={inputClass} prefix="" placeholder="e.g. 8,500,000" disabled={depositOnly && depositLocked} />
          {offer && <p className="mt-1 text-[10px] text-slate-400">Pre-filled from the accepted price — adjust if a final verbal agreement was reached.</p>}
        </div>
        <div className="md:col-span-3">
          <ChargesEditor
            charges={form.additionalCharges}
            onChange={(next) => setForm((p) => ({ ...p, additionalCharges: next }))}
            chargeTypeOptions={chargeTypeOptions}
            calcContext={calcContext}
          />
        </div>
        {depositOnly && (
          <>
            <div>
              <label className={labelClass}>Deposit %</label>
              <input
                type="number" min="0" max="100" step="0.01"
                value={effectiveDepositPct}
                onChange={(e) => setForm((p) => ({ ...p, depositPct: e.target.value }))}
                className={inputClass}
                disabled={depositLocked}
              />
              <p className="mt-1 text-[10px] text-slate-500">
                Deposit: <span className="font-bold text-slate-800">{fmtKES(depositAmount)}</span> — paid by the {T.saleBuyer.toLowerCase()} to the programme, not the company.
              </p>
            </div>
            <div>
              <label className={labelClass}>Programme allocation no.</label>
              <input value={form.programmeReference || ""} onChange={(e) => setForm((p) => ({ ...p, programmeReference: e.target.value }))} className={inputClass} placeholder="Allocation / application no." />
            </div>
          </>
        )}
        {!depositOnly && (
        <div>
          <AppSelect
            label="Payment Plan"
            value={form.paymentPlan}
            onChange={(v) => setForm((p) => ({ ...p, paymentPlan: v ?? "installment", expectedClosingDate: v === "cash" ? "" : p.expectedClosingDate }))}
            options={PAYMENT_PLAN_OPTIONS}
            size="sm"
          />
        </div>
        )}
        <div>
          <label className={labelClass}>{T.saleDeal} Date</label>
          <input type="date" value={form.dealDate} onChange={(e) => setForm((p) => ({ ...p, dealDate: e.target.value }))} className={inputClass} />
        </div>
        {!depositOnly && form.paymentPlan !== "cash" && (
          <div>
            <label className={labelClass}>Expected Closing Date</label>
            <input type="date" value={form.expectedClosingDate} onChange={(e) => setForm((p) => ({ ...p, expectedClosingDate: e.target.value }))} className={inputClass} />
          </div>
        )}
        {!editingId && !depositOnly && form.paymentPlan !== "cash" && (
          <div className="md:col-span-3 border border-slate-200 bg-slate-50 px-3 py-2.5">
            <div className="mb-2 text-[11px] font-extrabold uppercase tracking-wide text-slate-600">Payment Schedule</div>
            <div className="grid items-end gap-3 sm:grid-cols-5">
              <div>
                <label className={labelClass}>Deposit</label>
                <div className="flex gap-1">
                  <input type="number" min="0" value={form.depositValue} onChange={(e) => updateScheduleInput({ depositValue: e.target.value })} className={inputClass} placeholder={form.depositMode === "percent" ? "e.g. 25" : "e.g. 2,000,000"} />
                  <div className="flex shrink-0 border border-slate-200 bg-white">
                    {DEPOSIT_MODE_OPTIONS.map((o) => (
                      <button
                        key={o.value}
                        type="button"
                        onClick={() => updateScheduleInput({ depositMode: o.value })}
                        className={`px-2 text-[10px] font-black ${form.depositMode === o.value ? "bg-[#0B3B2E] text-white" : "text-slate-500 hover:bg-slate-50"}`}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                </div>
                {form.depositMode === "percent" && Number(form.depositValue) > 0 && Number(form.agreedPrice) > 0 && (
                  <p className="mt-1 text-[10px] text-slate-500">= {fmtKES(round2((Number(form.agreedPrice) * Number(form.depositValue)) / 100))}</p>
                )}
              </div>
              <div>
                <label className={labelClass}># of Installments</label>
                <input type="number" min="0" value={form.installmentCount} onChange={(e) => updateScheduleInput({ installmentCount: e.target.value })} className={inputClass} placeholder="e.g. 12" />
              </div>
              <div>
                <AppSelect label="Frequency" value={form.frequency} onChange={(v) => updateScheduleInput({ frequency: v ?? "monthly" })} options={FREQUENCY_OPTIONS} size="sm" />
              </div>
              <div>
                <label className={labelClass}>First Installment Due</label>
                <input type="date" value={form.firstInstallmentDate} onChange={(e) => updateScheduleInput({ firstInstallmentDate: e.target.value })} className={inputClass} />
              </div>
              <div>
                <button
                  type="button"
                  onClick={() => {
                    const rows = generateScheduleRows({
                      agreedPrice: form.agreedPrice, dealDate: form.dealDate, depositMode: form.depositMode,
                      depositValue: form.depositValue, installmentCount: form.installmentCount,
                      frequency: form.frequency, firstInstallmentDate: form.firstInstallmentDate,
                    });
                    if (!rows.length) { toast.warn("Enter agreed price, # of installments and the first due date first"); return; }
                    setForm((p) => ({ ...p, scheduleRows: rows, expectedClosingDate: rows[rows.length - 1].dueDate }));
                  }}
                  className="h-7 w-full border border-[#B7C9C0] bg-[#F1F6F3] text-xs font-bold text-[#0B3B2E] hover:bg-[#B7C9C0]/40"
                >
                  Generate
                </button>
              </div>
            </div>
            {form.scheduleRows.length > 0 && (
              <div className="mt-2.5">
                <ScheduleRowsEditor
                  items={form.scheduleRows}
                  setItems={(updater) => setForm((p) => ({ ...p, scheduleRows: typeof updater === "function" ? updater(p.scheduleRows) : updater }))}
                  agreedPrice={Number(form.agreedPrice) || 0}
                />
              </div>
            )}
          </div>
        )}
        <div className="md:col-span-3">
          <label className={labelClass}>Notes</label>
          <textarea rows={2} value={form.notes} onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))} className={textareaClass} />
        </div>
      </div>
    </Modal>
  );
}
