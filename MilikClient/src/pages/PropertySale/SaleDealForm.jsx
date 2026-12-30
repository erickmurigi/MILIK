import React, { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSelector } from "react-redux";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { toast } from "react-toastify";
import PropertySaleShell from "./PropertySaleShell";
import FormPage from "../../components/common/FormPage";
import AppSelect from "../../components/common/AppSelect";
import CurrencyInput from "../../components/common/CurrencyInput";
import SaleRecordPicker from "./SaleRecordPicker";
import { fetchSaleRecordOption } from "./saleRecordOptions";
import { saleApi, todayISO } from "../../services/propertySaleApi";
import { useTerms, prefixedTerm } from "../../hooks/useTerm";
import { useConfirm } from "../../context/ConfirmContext";
import useSaleFormOptions, { keepSavedOption, agentLabel as agentOptionLabel, advocateLabel as advocateOptionLabel } from "../../hooks/useSaleFormOptions";
import { round2, PAYMENT_PLAN_OPTIONS, PAYMENT_PLAN_LABEL, blankScheduleGeneratorFields, generateScheduleRows } from "./saleScheduleRules";
import { SchedulePreviewSection } from "./SaleScheduleGenerator";
import TierListEditor from "./TierListEditor";
import ChargesEditor from "./ChargesEditor";
import { Section, Field, Check, SummaryRow, SideNote, PageMessage, inputClass, footerBtn, footerPrimary } from "./saleFormUi";
import { kes, dateInput, idOf } from "./saleFormHelpers";
import TextArea from "../../components/common/TextArea";

// New / edit sale (deal) — a full page (it outgrew the modal). Routes: /sale/deals/new and /sale/deals/:id/edit.
// "Convert offer to sale" opens /sale/deals/new with navigate(path, { state: { offerId, returnTo } }): the unit and
// buyer are then fixed by the offer, the price starts at the accepted / countered amount and the offer's charges
// carry over. Payment plan, schedule, commission override and release schedule work the same either way.
const LIST = "/sale/deals";
const COMMISSION_TYPE_OPTIONS = [{ value: "percentage", label: "Percentage (%)" }, { value: "flat", label: "Flat amount (KES)" }];
const NO_OVERRIDE = { commOverrideEnabled: false, commissionRateOverride: "", commissionTypeOverride: "", commissionAmountOverride: "" };

const blankDeal = () => ({
  listing: "", buyer: "", agent: "", advocate: "", agreedPrice: "", additionalCharges: [], paymentPlan: "installment",
  dealDate: todayISO(), expectedClosingDate: "", notes: "", ...NO_OVERRIDE,
  releaseScheduleOverrideEnabled: false, brokerCommissionTiersOverride: [], ownerCommissionTiersOverride: [],
  ...blankScheduleGeneratorFields,
});

const dealToForm = (d) => ({
  ...blankDeal(),
  listing: idOf(d.listing), buyer: idOf(d.buyer), agent: idOf(d.agent), advocate: idOf(d.advocate),
  agreedPrice: d.agreedPrice || "", additionalCharges: d.additionalCharges || [],
  paymentPlan: d.paymentPlan || "installment",
  dealDate: dateInput(d.dealDate) || todayISO(), expectedClosingDate: dateInput(d.expectedClosingDate), notes: d.notes || "",
  ...(d.collectionMode === "deposit_only" && {
    collectionMode: "deposit_only", depositPct: d.depositPct ?? "", programmeReference: d.programmeReference || "", depositCompletedAt: d.depositCompletedAt || null,
  }),
});

const offerToForm = (o, suggestedAdvocate, advocateFormOptions, offerWord) => ({
  ...blankDeal(),
  listing: idOf(o.listing), buyer: idOf(o.buyer), agent: idOf(o.agent),
  advocate: suggestedAdvocate && advocateFormOptions.some((a) => a.value === suggestedAdvocate) ? suggestedAdvocate : "",
  agreedPrice: String(o.counterOfferAmount || o.offerAmount || ""),
  additionalCharges: o.additionalCharges || [],
  notes: `Converted from ${offerWord.toLowerCase()} ${o.offerNumber}`,
});

function DealForm({ deal, offer, initial, biz, returnTo }) {
  const T = useTerms("saleOffer", "saleDeal", "saleListing", "saleBuyer", "saleAgent", "saleAdvocate");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const { saleSettings, agents, agentFormOptions: activeAgentOptions, advocateFormOptions: activeAdvocateOptions } = useSaleFormOptions(biz);
  const agentFormOptions = useMemo(() => keepSavedOption(activeAgentOptions, deal?.agent, agentOptionLabel), [activeAgentOptions, deal]);
  const advocateFormOptions = useMemo(() => keepSavedOption(activeAdvocateOptions, deal?.advocate, advocateOptionLabel), [activeAdvocateOptions, deal]);
  const [form, setForm] = useState(initial);
  const [saving, setSaving] = useState(false);
  const editing = Boolean(deal);
  const chargeTypeOptions = useMemo(() => (saleSettings?.saleChargeTypes ?? []).filter((c) => c.isActive !== false).map((c) => ({
    value: c.code, label: c.name, calcMethod: c.calcMethod, calcValue: c.calcValue, allowTBA: c.allowTBA,
  })), [saleSettings]);

  // The picked unit's details (asking price, agent, project…): from the picker on a pick, else fetched once
  const [listingPick, setListingPick] = useState(null);
  const pickedNow = listingPick && String(listingPick.value) === String(form.listing);
  const { data: fetchedListingOpt } = useQuery({
    queryKey: ["sale-record-option-full", "listing", biz, form.listing],
    queryFn: () => fetchSaleRecordOption("listing", form.listing),
    enabled: !!biz && !!form.listing && !pickedNow,
    staleTime: 5 * 60_000,
  });
  const listingOpt = pickedNow ? listingPick : (form.listing ? fetchedListingOpt ?? null : null);
  const calcContext = {
    price: Number(form.agreedPrice) || listingOpt?.askingPrice || offer?.listing?.askingPrice || null,
    size: listingOpt?.size ?? (offer?.listing?.grossArea ?? offer?.listing?.size ?? null),
    monthlyServiceCharge: listingOpt?.monthlyServiceCharge ?? offer?.listing?.monthlyServiceCharge ?? null,
  };

  // Deposit-only is decided by the unit's project (same cache entry as the project page). While editing, the
  // deal's own saved mode stands in until the project loads.
  const projectId = listingOpt?.project || "";
  const { data: project } = useQuery({
    queryKey: ["sale-project", biz, projectId],
    queryFn: () => saleApi.getProject(projectId),
    enabled: !!biz && !!projectId,
    staleTime: 5 * 60_000,
  });
  const depositOnly = project ? project.collectionMode === "deposit_only" : (editing && initial.collectionMode === "deposit_only");
  const effectiveDepositPct = form.depositPct === "" || form.depositPct == null ? (project?.defaultDepositPct ?? initial.depositPct ?? 5) : form.depositPct;
  const price = Number(form.agreedPrice) || 0;
  const depositAmount = round2((price * (Number(effectiveDepositPct) || 0)) / 100);
  const depositLocked = Boolean(initial.depositCompletedAt);
  const showSchedule = !editing && !depositOnly && form.paymentPlan !== "cash";

  const set = (key) => (e) => setForm((p) => ({ ...p, [key]: e.target.value }));
  const selAgent = agents.find((a) => a._id === form.agent) || (deal?.agent?._id && String(deal.agent._id) === String(form.agent) ? deal.agent : null);

  // A schedule input edited AFTER rows exist asks before regenerating (it would wipe hand-edited rows)
  const updateScheduleInput = async (patch) => {
    setForm((p) => ({ ...p, ...patch }));
    if (!form.scheduleRows.length) return;
    const ok = await confirm({
      title: "Update installment schedule?",
      message: "This changes a schedule input. Rebuild the installment rows from the new values? Any changes made to single rows will be replaced.",
      confirmText: "Rebuild",
      cancelText: "Keep current rows",
    });
    if (!ok) return;
    const rows = generateScheduleRows({ ...form, ...patch });
    setForm((p) => ({ ...p, scheduleRows: rows, expectedClosingDate: rows.length ? rows[rows.length - 1].dueDate : p.expectedClosingDate }));
  };
  const generateSchedule = () => {
    const rows = generateScheduleRows(form);
    if (!rows.length) { toast.warn("Enter the agreed price, number of installments and the first due date first"); return; }
    setForm((p) => ({ ...p, scheduleRows: rows, expectedClosingDate: rows[rows.length - 1].dueDate }));
  };

  // Picking a unit prefills its agent, advocate and asking price — each only while that field is still empty
  // (or still holds what the previously picked unit filled in), so a manual choice is never overwritten.
  const pickListing = (v, opt) => {
    setListingPick(opt);
    setForm((p) => {
      const prev = listingOpt;
      const advocateOk = opt?.advocate && advocateFormOptions.some((o) => o.value === opt.advocate);
      const agentOk = opt?.agent && agentFormOptions.some((o) => o.value === opt.agent);
      const agentWasAuto = !p.agent || p.agent === prev?.agent;
      const priceWasAuto = !p.agreedPrice || Number(p.agreedPrice) === Number(prev?.askingPrice);
      return {
        ...p,
        listing: v ?? "",
        ...(!p.advocate && advocateOk && { advocate: opt.advocate }),
        ...(agentWasAuto && { agent: agentOk ? opt.agent : "", ...NO_OVERRIDE }),
        ...(priceWasAuto && opt?.askingPrice != null && { agreedPrice: opt.askingPrice }),
      };
    });
  };

  const toggleReleaseOverride = (enabled) => {
    const company = saleSettings?.commissionReleaseSchedule;
    const on = Boolean(company?.enabled);
    setForm((p) => ({
      ...p,
      releaseScheduleOverrideEnabled: enabled,
      brokerCommissionTiersOverride: enabled && on ? (company?.brokerCommissionTiers ?? []) : [],
      ownerCommissionTiersOverride: enabled && on ? (company?.ownerCommissionTiers ?? []) : [],
    }));
  };

  const invalidate = () => Promise.all([
    ...["sale-deals", "sale-offers", "sale-listings", "sale-listings-ref", "sale-commissions", "sale-funnel", "sale-all-schedule", "sale-schedule-summary"]
      .map((k) => queryClient.invalidateQueries({ queryKey: [k, biz] })),
    queryClient.invalidateQueries({ queryKey: ["sale-record-picker"] }),
    queryClient.invalidateQueries({ queryKey: ["sale-dashboard"] }),
    ...(deal ? ["deal-detail-docs", "deal-detail-payments", "deal-detail-invoices", "deal-detail-commission", "deal-detail-schedule", "deal-detail-owner-commission"]
      .map((k) => queryClient.invalidateQueries({ queryKey: [k, deal._id] })) : []),
  ]);

  const leave = () => navigate(returnTo || LIST, { replace: true });

  const save = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!form.listing) return toast.warning(`Select the ${T.saleListing.toLowerCase()}`);
    if (!form.buyer) return toast.warning(`Select the ${T.saleBuyer.toLowerCase()}`);
    if (!(price > 0)) return toast.warning("Enter the agreed price");
    if (depositOnly && !(Number(effectiveDepositPct) > 0 && Number(effectiveDepositPct) <= 100)) return toast.warning("Deposit % must be more than 0 and at most 100");
    setSaving(true);
    try {
      // The schedule generator inputs and the override switches never go to the API as they are; only the
      // resulting rows are saved (via setSchedule, once the new sale exists).
      const {
        commOverrideEnabled, commissionRateOverride, commissionTypeOverride, commissionAmountOverride,
        releaseScheduleOverrideEnabled, brokerCommissionTiersOverride, ownerCommissionTiersOverride,
        depositMode: _dm, depositValue: _dv, installmentCount: _ic, frequency: _fq, firstInstallmentDate: _fd, scheduleRows,
        depositPct: _pct, programmeReference, collectionMode: _mode, depositCompletedAt: _done,
        ...base
      } = form;
      const payload = {
        ...base,
        agreedPrice: price,
        agent: form.agent || undefined,
        advocate: form.advocate || undefined,
        expectedClosingDate: depositOnly ? "" : form.expectedClosingDate || undefined,
        ...(depositOnly && { depositPct: Number(effectiveDepositPct), programmeReference: programmeReference || "" }),
      };
      if (!editing && form.agent && commOverrideEnabled) {
        if (commissionRateOverride !== "") payload.commissionRateOverride = Number(commissionRateOverride);
        if (commissionTypeOverride !== "") payload.commissionTypeOverride = commissionTypeOverride;
        if (commissionAmountOverride !== "") payload.commissionAmountOverride = Number(commissionAmountOverride);
      }
      if (!editing && !depositOnly && releaseScheduleOverrideEnabled) {
        payload.brokerCommissionTiersOverride = brokerCommissionTiersOverride;
        payload.ownerCommissionTiersOverride = ownerCommissionTiersOverride;
      }
      if (editing) {
        await saleApi.updateDeal(deal._id, payload);
      } else {
        const created = offer ? await saleApi.createDealFromOffer(offer._id, payload) : await saleApi.createDeal({ ...payload, business: biz });
        if (!depositOnly && scheduleRows?.length) {
          try {
            await saleApi.setSchedule({ dealId: created._id, items: scheduleRows });
          } catch (scheduleErr) {
            // The sale itself is saved — a schedule problem shouldn't look like the whole save failed
            toast.warn(scheduleErr?.response?.data?.message || `${T.saleDeal} saved, but the payment schedule couldn't be — set it up from the ${T.saleDeal.toLowerCase()}'s Schedule tab.`);
          }
        }
      }
      await invalidate();
      toast.success(`${T.saleDeal} ${editing ? "updated" : "created"}`);
      leave();
    } catch (err) {
      toast.error(err?.response?.data?.message || `Failed to save the ${T.saleDeal.toLowerCase()}`);
      setSaving(false);
    }
  };

  // Side panel figures
  const chargesTotal = (form.additionalCharges || []).reduce((s, c) => s + (Number(c.amount) || 0), 0);
  const scheduledTotal = form.scheduleRows.reduce((s, r) => s + (Number(r.expectedAmount) || 0), 0);
  const scheduleOff = form.scheduleRows.length > 0 && Math.abs(round2(scheduledTotal) - round2(price)) >= 0.01;
  const commBase = depositOnly ? depositAmount : price;
  const commEstimate = (() => {
    if (!selAgent) return null;
    const over = !editing && form.commOverrideEnabled;
    if (over && form.commissionAmountOverride !== "") return Number(form.commissionAmountOverride) || 0;
    const type = (over && form.commissionTypeOverride) || selAgent.commissionType;
    const rate = over && form.commissionRateOverride !== "" ? Number(form.commissionRateOverride) : Number(selAgent.commissionRate) || 0;
    return type === "flat" ? rate : round2((commBase * rate) / 100);
  })();
  const listingLabel = offer ? (offer.listing?.title || offer.listing?.listingNumber) : deal ? [deal.listing?.listingNumber, deal.listing?.title].filter(Boolean).join(" — ") : listingOpt?.label;
  const buyerLabel = offer ? offer.buyer?.fullName : deal ? deal.buyer?.fullName : "";

  const title = editing ? `Edit ${T.saleDeal} · ${deal.dealNumber || ""}` : offer ? `Convert ${T.saleOffer} ${offer.offerNumber || ""} to ${T.saleDeal}` : `New ${prefixedTerm("Sale", T.saleDeal, "saleDeal")}`;

  const side = (
    <>
      <Section title="Summary">
        <SummaryRow label={T.saleListing}>{listingLabel || "-"}</SummaryRow>
        {buyerLabel && <SummaryRow label={T.saleBuyer}>{buyerLabel}</SummaryRow>}
        <SummaryRow label="Agreed price">{price > 0 ? kes(price) : "-"}</SummaryRow>
        {chargesTotal > 0 && <SummaryRow label="Extra charges">{kes(chargesTotal)}</SummaryRow>}
        <SummaryRow label="Total payable" strong>{price > 0 ? kes(price + chargesTotal) : "-"}</SummaryRow>
        {depositOnly ? (
          <SummaryRow label={`Deposit (${effectiveDepositPct}%)`}>{kes(depositAmount)}</SummaryRow>
        ) : (
          <>
            <SummaryRow label="Payment plan">{PAYMENT_PLAN_LABEL[form.paymentPlan] || "-"}</SummaryRow>
            {form.scheduleRows.length > 0 && (
              <SummaryRow label={`Schedule (${form.scheduleRows.length} rows)`} tone={scheduleOff ? "text-red-700" : ""}>{kes(scheduledTotal)}</SummaryRow>
            )}
            {form.paymentPlan !== "cash" && <SummaryRow label="Expected closing">{form.expectedClosingDate || "-"}</SummaryRow>}
          </>
        )}
        {commEstimate != null && <SummaryRow label={`${T.saleAgent} commission (est.)`}>{kes(commEstimate)}</SummaryRow>}
      </Section>
      {scheduleOff && <SideNote>The schedule rows add up to {kes(scheduledTotal)}, not the agreed price. Fix the rows or rebuild them.</SideNote>}
      {depositOnly && <SideNote>Deposit-only {T.saleDeal.toLowerCase()}: the {T.saleBuyer.toLowerCase()} pays the programme, not the company. It closes itself once the deposit is confirmed.</SideNote>}
    </>
  );

  return (
    <FormPage
      formId="sale-deal-form"
      onSubmit={save}
      side={side}
      footerLeft={title}
      footer={
        <>
          <button type="button" onClick={leave} disabled={saving} className={footerBtn}>Cancel</button>
          {!editing && !offer && <button type="button" onClick={() => setForm(blankDeal())} disabled={saving} className={footerBtn}>Reset</button>}
          <button type="submit" form="sale-deal-form" disabled={saving} className={footerPrimary}>
            {saving ? "Saving…" : editing ? `Update ${T.saleDeal}` : `Create ${T.saleDeal}`}
          </button>
        </>
      }
    >
      <Section title={title}>
        {offer && (
          <div className="mb-2 grid grid-cols-3 border border-[#B7C9C0] bg-[#F1F6F3] text-xs">
            {[["Asking", offer.listing?.askingPrice], [`${T.saleBuyer} offered`, offer.offerAmount], [offer.counterOfferAmount ? "Countered at" : "Agreed", offer.counterOfferAmount || offer.offerAmount]].map(([l, v]) => (
              <div key={l} className="flex items-baseline justify-between gap-2 border-r border-[#B7C9C0] px-2.5 py-1 last:border-r-0">
                <span className="text-slate-600">{l}</span>
                <span className="font-black tabular-nums text-[#0B3B2E]">{kes(v)}</span>
              </div>
            ))}
          </div>
        )}
        <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
          <Field label={`${T.saleListing} / property`} required={!offer && !editing} className="col-span-2" hint={editing ? `Fixed once the ${T.saleDeal.toLowerCase()} is made — cancel it and make a new one to change.` : undefined}>
            {offer || editing ? (
              <div className={`${inputClass} flex items-center truncate bg-slate-50 text-slate-600`}>{listingLabel || "-"}</div>
            ) : (
              <SaleRecordPicker kind="listing" params={{ statuses: "available,reserved" }} value={form.listing} onChange={pickListing} placeholder={`Select ${T.saleListing.toLowerCase()}…`} size="sm" />
            )}
          </Field>
          <Field label={T.saleBuyer} required={!offer && !editing} className="col-span-2">
            {offer || editing ? (
              <div className={`${inputClass} flex items-center truncate bg-slate-50 text-slate-600`}>{buyerLabel || "-"}</div>
            ) : (
              <SaleRecordPicker kind="buyer" value={form.buyer} onChange={(v) => setForm((p) => ({ ...p, buyer: v ?? "" }))} placeholder={`Select ${T.saleBuyer.toLowerCase()}…`} size="sm" />
            )}
          </Field>
          <Field label="Agreed price (KES)" required hint={offer ? "From the accepted offer — change it if a final price was agreed." : undefined}>
            <CurrencyInput value={form.agreedPrice} onChange={set("agreedPrice")} inputClassName={inputClass} prefix="" placeholder="e.g. 8,500,000" disabled={depositOnly && depositLocked} />
          </Field>
          <Field label={`${T.saleDeal} date`}>
            <input type="date" value={form.dealDate} onChange={set("dealDate")} className={inputClass} />
          </Field>
        </div>
      </Section>

      {chargeTypeOptions.length > 0 && (
        <Section title="Extra charges">
          <ChargesEditor charges={form.additionalCharges} onChange={(next) => setForm((p) => ({ ...p, additionalCharges: next }))} chargeTypeOptions={chargeTypeOptions} calcContext={calcContext} />
        </Section>
      )}

      {depositOnly ? (
        <Section title="Deposit">
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
            <Field label="Deposit %" required hint={`= ${kes(depositAmount)}, paid by the ${T.saleBuyer.toLowerCase()} to the programme.`}>
              <input type="number" min="0" max="100" step="0.01" value={effectiveDepositPct} onChange={set("depositPct")} className={inputClass} disabled={depositLocked} />
            </Field>
            <Field label="Programme allocation no." hint="As shown on the programme portal.">
              <input value={form.programmeReference || ""} onChange={set("programmeReference")} className={inputClass} placeholder="Allocation / application no." />
            </Field>
          </div>
        </Section>
      ) : (
        <Section title="Payment plan">
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
            <AppSelect
              label="Payment plan"
              value={form.paymentPlan}
              onChange={(v) => setForm((p) => ({ ...p, paymentPlan: v ?? "installment", expectedClosingDate: v === "cash" ? "" : p.expectedClosingDate }))}
              options={PAYMENT_PLAN_OPTIONS}
              size="sm"
            />
            {form.paymentPlan !== "cash" && (
              <Field label="Expected closing date" hint={showSchedule ? "Set by the last schedule row when you build one." : undefined}>
                <input type="date" value={form.expectedClosingDate} onChange={set("expectedClosingDate")} className={inputClass} />
              </Field>
            )}
          </div>
          {showSchedule && (
            <div className="mt-2.5">
              <SchedulePreviewSection
                form={form}
                onFieldChange={updateScheduleInput}
                onGenerate={generateSchedule}
                setScheduleRows={(updater) => setForm((p) => ({ ...p, scheduleRows: typeof updater === "function" ? updater(p.scheduleRows) : updater }))}
              />
            </div>
          )}
          {editing && <p className="mt-2 text-[10px] text-slate-500">Change the installment rows from the {T.saleDeal.toLowerCase()}'s Schedule tab.</p>}
        </Section>
      )}

      <Section title="Team & commission">
        <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
          <div className="col-span-2">
            <AppSelect
              label={prefixedTerm("Sales", T.saleAgent, "saleAgent")}
              value={form.agent}
              onChange={(v) => setForm((p) => ({ ...p, agent: v ?? "", ...NO_OVERRIDE }))}
              options={agentFormOptions}
              placeholder={`No ${T.saleAgent.toLowerCase()}`}
              size="sm" searchable clearable
            />
            {selAgent && (
              <p className="mt-1 text-[10px] text-slate-500">
                Default commission: {selAgent.commissionType === "percentage" ? `${selAgent.commissionRate}%` : kes(selAgent.commissionRate)}
                {depositOnly && selAgent.commissionType === "percentage" ? " of the deposit" : ""}
              </p>
            )}
          </div>
          {advocateFormOptions.length > 0 && (
            <div className="col-span-2">
              <AppSelect
                label={`${T.saleAdvocate} (optional)`}
                value={form.advocate}
                onChange={(v) => setForm((p) => ({ ...p, advocate: v ?? "" }))}
                options={advocateFormOptions}
                placeholder="Default (project / listing)"
                size="sm" searchable clearable
              />
              <p className="mt-1 text-[10px] text-slate-500">Only to override the usual conveyancing {T.saleAdvocate.toLowerCase()}, e.g. the {T.saleBuyer.toLowerCase()} uses their own.</p>
            </div>
          )}
        </div>

        {!editing && form.agent && (
          <div className="mt-2.5 border-t border-slate-100 pt-2">
            <Check checked={form.commOverrideEnabled} onChange={(v) => setForm((p) => ({ ...p, commOverrideEnabled: v }))} label={`Different commission for this ${T.saleDeal.toLowerCase()}`} />
            {form.commOverrideEnabled && (
              <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
                <AppSelect label="Commission type" value={form.commissionTypeOverride || selAgent?.commissionType || "percentage"} onChange={(v) => setForm((p) => ({ ...p, commissionTypeOverride: v ?? "", commissionAmountOverride: "" }))} options={COMMISSION_TYPE_OPTIONS} size="sm" />
                <Field label={(form.commissionTypeOverride || selAgent?.commissionType) === "flat" ? "Amount (KES)" : "Rate (%)"}>
                  <input type="number" min="0" step="0.01" value={form.commissionRateOverride} onChange={(e) => setForm((p) => ({ ...p, commissionRateOverride: e.target.value, commissionAmountOverride: "" }))} className={inputClass} placeholder={selAgent ? String(selAgent.commissionRate) : ""} />
                </Field>
                <Field label="Exact amount (KES)" hint="Skips the rate.">
                  <input type="number" min="0" step="0.01" value={form.commissionAmountOverride} onChange={set("commissionAmountOverride")} className={inputClass} placeholder="Optional" />
                </Field>
              </div>
            )}
          </div>
        )}

        {!editing && !depositOnly && (
          <div className="mt-2.5 border-t border-slate-100 pt-2">
            <Check checked={form.releaseScheduleOverrideEnabled} onChange={toggleReleaseOverride} label={`Own commission release schedule for this ${T.saleDeal.toLowerCase()}`} />
            {form.releaseScheduleOverrideEnabled && (
              <>
                <p className="mt-1 text-[10px] text-slate-500">Starts from the company schedule. Applies only to this {T.saleDeal.toLowerCase()}; later company changes don't touch it.</p>
                <div className="mt-2 grid grid-cols-1 gap-4 md:grid-cols-2">
                  <TierListEditor
                    tiers={form.ownerCommissionTiersOverride}
                    setTiers={(u) => setForm((p) => ({ ...p, ownerCommissionTiersOverride: typeof u === "function" ? u(p.ownerCommissionTiersOverride) : u }))}
                    label="Company (owner) commission tiers"
                  />
                  <TierListEditor
                    tiers={form.brokerCommissionTiersOverride}
                    setTiers={(u) => setForm((p) => ({ ...p, brokerCommissionTiersOverride: typeof u === "function" ? u(p.brokerCommissionTiersOverride) : u }))}
                    label={`${T.saleAgent} commission tiers`}
                  />
                </div>
              </>
            )}
          </div>
        )}
      </Section>

      <Section title="Notes">
        <TextArea value={form.notes} onChange={set("notes")} placeholder={`Printed on the sale agreement under Additional Notes.`} />
      </Section>
    </FormPage>
  );
}

export default function SaleDealForm() {
  const { id } = useParams();
  const state = useLocation().state || {};
  const biz = useSelector((s) => s.company?.currentCompany?._id);
  const T = useTerms("saleOffer");
  const offerId = !id ? state.offerId || "" : "";
  const { advocateFormOptions, settingsPending } = useSaleFormOptions(biz);

  const { data: deal, isPending: dealPending, isError: dealError } = useQuery({
    queryKey: ["sale-deal-edit", biz, id],
    queryFn: () => saleApi.getDeal(id),
    enabled: !!biz && !!id,
    staleTime: 0,
  });
  const { data: offer, isPending: offerPending, isError: offerError } = useQuery({
    queryKey: ["sale-offer-convert", biz, offerId],
    queryFn: () => saleApi.getOffer(offerId),
    enabled: !!biz && !!offerId,
    staleTime: 0,
  });
  // The unit's effective advocate (its own, else its project's) seeds a converted sale's advocate
  const offerListingId = idOf(offer?.listing);
  const { data: offerListingOpt, isPending: optPending } = useQuery({
    queryKey: ["sale-record-option-full", "listing", biz, offerListingId],
    queryFn: () => fetchSaleRecordOption("listing", offerListingId),
    enabled: !!biz && !!offerListingId,
    staleTime: 5 * 60_000,
  });

  let body;
  if (id && dealError) body = <PageMessage error>Couldn't load this record.</PageMessage>;
  else if (offerId && offerError) body = <PageMessage error>Couldn't load the {T.saleOffer.toLowerCase()}.</PageMessage>;
  else if (settingsPending || (id && (dealPending || !deal)) || (offerId && (offerPending || !offer || (offerListingId && optPending)))) body = <PageMessage>Loading…</PageMessage>;
  else if (offer && offer.status !== "accepted") body = <PageMessage error>Only an accepted {T.saleOffer.toLowerCase()} can become a sale.</PageMessage>;
  else {
    const initial = deal ? dealToForm(deal) : offer ? offerToForm(offer, offerListingOpt?.advocate, advocateFormOptions, T.saleOffer) : blankDeal();
    body = <DealForm key={id || offerId || "new"} deal={deal || null} offer={offer || null} initial={initial} biz={biz} returnTo={state.returnTo} />;
  }
  return <PropertySaleShell>{body}</PropertySaleShell>;
}
