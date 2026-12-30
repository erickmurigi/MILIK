import React, { useCallback, useMemo, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useSelector } from "react-redux";
import {
  FaCar, FaCog, FaEdit, FaGift, FaRedoAlt, FaSearch,
  FaSms, FaStar, FaStamp, FaTimes, FaUserPlus, FaCheck, FaTv,
} from "react-icons/fa";
import { toast } from "react-toastify";
import { carWashApi } from "../../services/carWashApi";
import CarWashShell from "./CarWashShell";
import CwSmsModal from "./CwSmsModal";
import ListToolbar from "../../components/common/ListToolbar";
import useCarWashPermission from "../../hooks/useCarWashPermission";
import { useTabState } from "../../hooks/useTabState";
import AppSelect from "../../components/common/AppSelect";
import Modal from "../../components/common/Modal";
import { inputClass, labelClass } from "../../utils/formStyles";
import PaginationBar from "../../components/PaginationBar";
import MilikTable from "../../components/common/MilikTable";
import TextArea from "../../components/common/TextArea";
import useFormModal from "../../hooks/useFormModal";
import useDraftState from "../../hooks/useDraftState";
import DraftNotice from "../../components/common/DraftNotice";

const LOYALTY_COLUMNS = [
  { label: "Customer" },
  { label: "Plates", width: "10rem" },
  { label: "Visits", align: "center", width: "5rem" },
  { label: "Last Visit", width: "7rem" },
  { label: "Stamps" },
];

// Pure function of the row — no component-scope dependencies, safe as a stable module ref.
const loyaltyRowClassName = (c) => (c.loyaltyCard?.pendingRewards ?? 0) > 0 ? "!bg-amber-50/40" : "";

// ─── Stamp dots ───────────────────────────────────────────────────────────────
const StampDots = React.memo(({ current, required }) => {
  const safe = Math.max(1, required);
  if (safe > 12) {
    const pct = Math.min((current / safe) * 100, 100);
    return (
      <div className="flex items-center gap-2">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
          <div className="h-1.5 rounded-full bg-amber-400 transition-all" style={{ width: `${pct}%` }} />
        </div>
        <span className="tabular-nums text-[11px] font-black text-slate-700">{current}/{safe}</span>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-0.5">
      {Array.from({ length: safe }, (_, i) => (
        <div
          key={i}
          className={`flex h-3.5 w-3.5 items-center justify-center rounded-full border-2 transition-all ${
            i < current ? "border-amber-500 bg-amber-500" : "border-slate-200 bg-white"
          }`}
        >
          {i < current && <div className="h-1 w-1 rounded-full bg-white" />}
        </div>
      ))}
      <span className="ml-0.5 text-[11px] font-extrabold text-slate-500">{current}/{safe}</span>
    </div>
  );
});

// ─── Stats strip ─────────────────────────────────────────────────────────────
const StatsBadge = React.memo(({ label, value, color = "slate" }) => {
  const colors = {
    slate: "border-slate-200 bg-slate-50 text-slate-700",
    amber: "border-amber-200 bg-amber-50 text-amber-700",
    emerald: "border-emerald-200 bg-emerald-50 text-emerald-700",
  };
  return (
    <div className={`flex items-center gap-2 border px-3 py-1.5 ${colors[color]}`}>
      <span className="text-[11px] font-semibold">{label}</span>
      <span className="tabular-nums text-sm font-black">{value ?? "—"}</span>
    </div>
  );
});

// ─── Manual stamp modal ───────────────────────────────────────────────────────
const ManualStampModal = React.memo(({ customer, stampsRequired, mutation, onClose }) => {
  const [count, setCount] = useState(1);
  const [note, setNote]   = useState("");

  const submit = () => {
    mutation.mutate(
      { customerId: customer._id, payload: { count, note } },
      {
        onSuccess: (data) => {
          toast.success(data?.message || `${count} stamp(s) awarded`);
          if (data?.rewardTriggered) toast.info("🎁 Reward triggered!");
          onClose();
        },
        onError: (err) => toast.error(err?.response?.data?.message || "Failed to award stamp"),
      }
    );
  };

  return (
    <Modal
      title={`Award Stamp — ${customer.name}`}
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose} className="border border-slate-300 px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
          <button onClick={submit} disabled={mutation.isPending} className="bg-[#0B3B2E] px-4 py-1.5 text-xs font-black uppercase tracking-wide text-white hover:bg-[#0A3127] disabled:opacity-50">
            {mutation.isPending ? "Awarding…" : "Award Stamp"}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
          Manual stamps are for corrections only. Normal stamps are earned automatically via paid jobs.
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelClass}>Stamps to award</label>
            <input
              className={inputClass}
              type="number"
              min={1}
              max={stampsRequired}
              value={count}
              onChange={e => setCount(Math.min(Math.max(Number(e.target.value), 1), stampsRequired))}
            />
          </div>
          <div className="flex items-end pb-0.5 text-xs text-slate-500">
            Progress: {customer.loyaltyCard?.currentStamps ?? 0} → {(customer.loyaltyCard?.currentStamps ?? 0) + count} / {stampsRequired}
          </div>
        </div>
        <div>
          <label className={labelClass}>Reason / note</label>
          <TextArea value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. Correcting missed stamp from Jan 5" />
        </div>
      </div>
    </Modal>
  );
});

// ─── Bulk SMS modal ───────────────────────────────────────────────────────────
// the message is kept as a draft until it is sent or cancelled
const BulkSmsModal = React.memo(({ count, onSend, onClose, sending }) => {
  const [body, setBody, draft] = useDraftState("/carwash/loyalty:bulkSms", "");
  const close = () => { draft.clear(); onClose(); };
  const send = async () => { if (await onSend(body)) draft.clear(); };
  return (
    <Modal
      title={`Bulk SMS — ${count} customer${count !== 1 ? "s" : ""}`}
      onClose={close}
      footer={
        <>
          <button onClick={close} className="border border-slate-300 px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
          <button onClick={send} disabled={!body.trim() || sending} className="bg-[#0B3B2E] px-4 py-1.5 text-xs font-black uppercase tracking-wide text-white hover:bg-[#0A3127] disabled:opacity-50">
            {sending ? "Sending…" : `Send to ${count}`}
          </button>
        </>
      }
    >
      <div>
        <DraftNotice draft={draft} className="mb-2" />
        <label className={labelClass}>Message</label>
        <TextArea
          value={body}
          onChange={e => setBody(e.target.value)}
          placeholder="Type your message here…" />
        <div className="mt-1 text-right text-[10px] text-slate-400">{body.length} chars</div>
      </div>
    </Modal>
  );
});

// ─── Expanded card detail (isolated query per customer) ───────────────────────
const CardDetail = React.memo(({ customerId, businessId, stampsRequired }) => {
  const { data, isLoading } = useQuery({
    queryKey: ["cw-customer-card", customerId, businessId],
    queryFn: () => carWashApi.getCustomerCard(customerId),
    staleTime: 60_000,
  });
  if (isLoading) return <div className="text-xs text-slate-400">Loading…</div>;
  const cd = data?.card;
  if (!cd) return <div className="text-xs italic text-slate-400">No loyalty card yet. Cards are created automatically when a registered plate is washed and paid.</div>;

  const recentStamps = [...(cd.stampHistory || [])].reverse().slice(0, 10);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-4 border border-slate-200 bg-white px-4 py-3">
        <div className="flex-1 min-w-[140px]">
          <StampDots current={cd.currentStamps} required={stampsRequired} />
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
          <span><strong className="text-slate-700">{cd.totalStampsEarned}</strong> total earned</span>
          <span><strong className="text-slate-700">{cd.totalRewardsRedeemed}</strong> redeemed</span>
          {cd.pendingRewards > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 font-black text-amber-700">
              <FaGift className="text-[8px]" />{cd.pendingRewards} reward{cd.pendingRewards !== 1 ? "s" : ""} ready
            </span>
          )}
        </div>
      </div>
      {recentStamps.length > 0 && (
        <div>
          <div className="mb-1 text-[10px] font-black uppercase tracking-[0.15em] text-slate-400">Recent stamps</div>
          <div className="divide-y divide-slate-100 border border-slate-200 bg-white">
            {recentStamps.map((s, i) => (
              <div key={i} className="flex items-center gap-3 px-3 py-1.5 text-[11px]">
                {s.wasRedemption
                  ? <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 font-black text-amber-700"><FaGift className="text-[8px]" />Redeemed</span>
                  : s.isManual
                  ? <span className="inline-flex items-center gap-1 rounded-full bg-violet-100 px-2 py-0.5 font-black text-violet-700"><FaStamp className="text-[8px]" />Manual</span>
                  : <span className="inline-flex items-center justify-center h-4 w-4 rounded-full bg-emerald-500"><div className="h-1.5 w-1.5 rounded-full bg-white" /></span>
                }
                {s.plate && <span className="inline-flex items-center gap-1 font-bold text-slate-700"><FaCar className="text-[9px] text-emerald-600" />{s.plate}</span>}
                <span className="text-slate-500">{s.jobNumber || "—"}</span>
                {s.note && <span className="text-slate-400 italic">"{s.note}"</span>}
                <span className="ml-auto text-slate-400">{s.awardedAt ? new Date(s.awardedAt).toLocaleDateString("en-KE") : "—"}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
});

// ─── Customer row ─────────────────────────────────────────────────────────────
const CustomerRow = React.memo(({
  customer, isExpanded, isSelected, stampsRequired,
  canManage, businessId,
  onExpand, onSelect, onEdit, onSms, onStamp,
}) => {
  const card            = customer.loyaltyCard;
  const pendingRewards  = card?.pendingRewards ?? 0;
  const hasContact      = Boolean(customer.phone || customer.maskedMsisdn);

  return (
    <React.Fragment>
      <tr
        className={`cursor-pointer transition-colors hover:bg-[#F8FBF9] ${pendingRewards > 0 ? "bg-amber-50/40" : "bg-white"}`}
        onClick={() => onExpand(customer._id)}
      >
        {/* Select */}
        <td className="w-8 px-2 py-2 text-center" onClick={e => e.stopPropagation()}>
          <input
            type="checkbox"
            checked={isSelected}
            onChange={() => onSelect(customer._id)}
            className="accent-emerald-600"
          />
        </td>

        {/* Customer */}
        <td className="px-3 py-2">
          <div className="font-extrabold text-slate-900 leading-tight">{customer.name}</div>
          {customer.phone
            ? <div className="mt-0.5 text-[10px] text-slate-500">{customer.phone}</div>
            : customer.maskedMsisdn
            ? <div className="mt-0.5 text-[10px] font-semibold text-emerald-600">M-Pesa · SMS ready</div>
            : <div className="mt-0.5 text-[10px] italic text-slate-400">No phone</div>
          }
        </td>

        {/* Plates */}
        <td className="w-40 px-3 py-2">
          <div className="flex flex-wrap gap-1">
            {(customer.plates || []).map(p => (
              <span key={p} className="inline-flex items-center gap-1 border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[9px] font-bold font-mono text-slate-700">
                <FaCar className="text-[8px] text-emerald-600" />{p}
              </span>
            ))}
            {!customer.plates?.length && <span className="text-[10px] text-slate-400">—</span>}
          </div>
        </td>

        {/* Visits */}
        <td className="w-20 px-3 py-2 text-center tabular-nums text-xs text-slate-600">
          {customer.stats?.totalJobs ?? 0}
        </td>

        {/* Last visit */}
        <td className="w-28 px-3 py-2 text-xs text-slate-500">
          {customer.stats?.lastVisit
            ? new Date(customer.stats.lastVisit).toLocaleDateString("en-KE", { day: "2-digit", month: "short" })
            : <span className="italic text-slate-300">—</span>}
        </td>

        {/* Stamps */}
        <td className="px-3 py-2">
          {card ? (
            <div className="space-y-1">
              <StampDots current={card.currentStamps} required={stampsRequired} />
              {pendingRewards > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-black text-amber-700 border border-amber-200">
                  <FaGift className="text-[7px]" /> {pendingRewards}× ready
                </span>
              )}
            </div>
          ) : (
            <span className="text-[10px] italic text-slate-400">No card</span>
          )}
        </td>

        {/* Actions */}
        <td className="w-40 px-3 py-2 text-right" onClick={e => e.stopPropagation()}>
          <div className="inline-flex items-center gap-1">
            {canManage && (
              <button
                onClick={() => onStamp(customer)}
                className="inline-flex items-center gap-1 border border-violet-200 bg-violet-50 px-1.5 py-0.5 text-[10px] font-bold text-violet-700 hover:bg-violet-100"
                title="Award manual stamp"
              >
                <FaStamp className="text-[8px]" /> Stamp
              </button>
            )}
            {hasContact && (
              <button
                onClick={() => onSms(customer)}
                className="p-1 text-slate-400 hover:text-emerald-700"
                title="Send SMS"
              >
                <FaSms />
              </button>
            )}
            {canManage && (
              <button
                onClick={() => onEdit(customer)}
                className="p-1 text-slate-400 hover:text-emerald-700"
                title="Edit customer"
              >
                <FaEdit />
              </button>
            )}
          </div>
        </td>
      </tr>

      {isExpanded && (
        <tr className="bg-[#F4F9F6]">
          <td colSpan={7} className="px-6 py-4">
            <CardDetail customerId={customer._id} businessId={businessId} stampsRequired={stampsRequired} />
          </td>
        </tr>
      )}
    </React.Fragment>
  );
});

// ─── Program settings panel ───────────────────────────────────────────────────
const ProgramPanel = React.memo(({ program, onSaved, canManage }) => {
  const [form, setForm] = useState({
    name: "Loyalty Program",
    isActive: true,
    stampsRequired: 10,
    rewardType: "free_wash",
    rewardValue: 0,
    rewardServiceId: "",
    stampExpiryDays: 0,
    smsOnStamp: true,
    smsOnReward: true,
    smsOnPayment: false,
  });
  const [services, setServices] = useState([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  React.useEffect(() => {
    carWashApi.listServices({ active: true, limit: 500 })
      .then(d => setServices(Array.isArray(d) ? d : d?.services ?? []))
      .catch(() => {});
  }, []);

  React.useEffect(() => {
    if (!program) return;
    setForm({
      name: program.name || "Loyalty Program",
      isActive: program.isActive !== false,
      stampsRequired: program.stampsRequired ?? 10,
      rewardType: program.rewardType || "free_wash",
      rewardValue: program.rewardValue ?? 0,
      rewardServiceId: program.rewardServiceId ? String(program.rewardServiceId?._id || program.rewardServiceId) : "",
      stampExpiryDays: program.stampExpiryDays ?? 0,
      smsOnStamp: program.smsOnStamp !== false,
      smsOnReward: program.smsOnReward !== false,
      smsOnPayment: Boolean(program.smsOnPayment),
    });
    setDirty(false);
  }, [program]);

  const set = useCallback((key, val) => { setForm(f => ({ ...f, [key]: val })); setDirty(true); }, []);

  const save = async () => {
    if (Number(form.stampsRequired) < 2) { toast.error("Stamps required must be at least 2"); return; }
    setSaving(true);
    try {
      const saved = await carWashApi.saveLoyaltyProgram(form);
      onSaved(saved);
      toast.success("Loyalty program saved");
      setDirty(false);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to save program");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center gap-2 border-b border-slate-200 bg-[#EDF5F1] px-4 py-2.5">
        <FaCog className="text-[#0B3B2E] text-[13px]" />
        <span className="text-xs font-black uppercase tracking-wide text-[#0B3B2E]">Program Settings</span>
        <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-slate-600">
          <input type="checkbox" checked={form.isActive} onChange={e => set("isActive", e.target.checked)} className="accent-emerald-600" />
          Active
        </label>
      </div>
      <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <label className={labelClass}>Program name</label>
          <input className={inputClass} value={form.name} onChange={e => set("name", e.target.value)} />
        </div>
        <div>
          <label className={labelClass}>Washes required for reward</label>
          <input className={inputClass} type="number" min={2} value={form.stampsRequired} onChange={e => set("stampsRequired", Number(e.target.value))} />
        </div>
        <div>
          <AppSelect
            label="Reward type"
            value={form.rewardType}
            onChange={(v) => set("rewardType", v ?? "free_wash")}
            options={[
              { value: "free_service", label: "Free specific service" },
              { value: "free_wash", label: "Free wash (entire job)" },
              { value: "discount_percent", label: "Discount (%)" },
              { value: "discount_fixed", label: "Discount (fixed KES)" },
            ]}
            size="md"
          />
        </div>
        {form.rewardType === "free_service" && (
          <div>
            <AppSelect
              label="Free reward service"
              value={form.rewardServiceId}
              onChange={(v) => set("rewardServiceId", v ?? "")}
              options={services.map(s => ({ value: s._id, label: s.category ? `${s.category} — ${s.name}` : s.name }))}
              placeholder="— Select service —"
              size="md"
              searchable
            />
          </div>
        )}
        {(form.rewardType === "discount_percent" || form.rewardType === "discount_fixed") && (
          <div>
            <label className={labelClass}>{form.rewardType === "discount_percent" ? "Discount %" : "Discount KES"}</label>
            <input className={inputClass} type="number" min={0} value={form.rewardValue} onChange={e => set("rewardValue", Number(e.target.value))} />
          </div>
        )}
        <div>
          <label className={labelClass}>Stamp expiry (days, 0 = never)</label>
          <input className={inputClass} type="number" min={0} value={form.stampExpiryDays} onChange={e => set("stampExpiryDays", Number(e.target.value))} />
        </div>
      </div>
      <div className="border-t border-slate-100 px-4 py-3">
        <div className="mb-2 text-[11px] font-black uppercase tracking-wide text-slate-500">SMS Notifications</div>
        <div className="flex flex-wrap gap-4">
          {[
            { key: "smsOnStamp", label: "On each stamp earned" },
            { key: "smsOnReward", label: "When reward is ready" },
            { key: "smsOnPayment", label: "On payment confirmation" },
          ].map(({ key, label }) => (
            <label key={key} className="flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-slate-700">
              <input type="checkbox" checked={form[key]} onChange={e => set(key, e.target.checked)} className="accent-emerald-600" />
              {label}
            </label>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <button
            onClick={async () => {
              try {
                const r = await carWashApi.backfillCustomersAndStamps();
                toast.success(r?.message || `Backfill complete — ${r?.stampsAwarded ?? 0} stamps awarded`);
              } catch (e) {
                toast.error(e?.response?.data?.message || "Backfill failed");
              }
            }}
            className="border border-emerald-600 px-3 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-50"
          >
            Backfill Stamps
          </button>
          <button
            onClick={async () => {
              try {
                const r = await carWashApi.migratePerCustomerCards();
                toast.success(r?.message || "Migration complete");
              } catch (e) {
                toast.error(e?.response?.data?.message || "Migration failed");
              }
            }}
            className="border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-100"
          >
            Migrate Cards
          </button>
          <button
            onClick={async () => {
              try {
                const r = await carWashApi.backfillCustomerStats();
                toast.success(r?.message || "Stats backfill complete");
              } catch (e) {
                toast.error(e?.response?.data?.message || "Stats backfill failed");
              }
            }}
            className="border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-100"
          >
            Backfill Stats
          </button>
        </div>
        {canManage && (
          <button
            onClick={save}
            disabled={saving || !dirty}
            className="bg-[#0B3B2E] px-4 py-1.5 text-xs font-black uppercase tracking-wide text-white hover:bg-[#0A3127] disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save Program"}
          </button>
        )}
      </div>
    </div>
  );
});

// ─── Main page ────────────────────────────────────────────────────────────────
const emptyForm = { name: "", phone: "", plates: [""], notes: "" };

const CarWashLoyalty = () => {
  const queryClient    = useQueryClient();
  const currentCompany = useSelector(s => s.company?.currentCompany);
  const businessId     = useMemo(() => currentCompany?._id || currentCompany?.id, [currentCompany]);
  const canManage      = useCarWashPermission("carwash-loyalty", "manage");

  // ── View state ───────────────────────────────────────────────────────────
  const [tab, setTab]             = useTabState("/carwash/loyalty:tab", "customers");
  const [search, setSearch]       = useTabState("/carwash/loyalty:search", "");
  const [debouncedSearch, setDebouncedSearch] = useState(search) // starts at the remembered search: a pending debounce dies with the page, so a revisit must not query a stale term;
  const [page, setPage]           = useTabState("/carwash/loyalty:page", 1);
  const [pageSize, setPageSize]   = useTabState("/carwash/loyalty:pageSize", 50);
  const [dormantDays, setDormantDays] = useTabState("/carwash/loyalty:dormantDays", 0);

  // ── Selection for bulk SMS ────────────────────────────────────────────────
  // kept with the tab, so an open bulk SMS still knows who it is for after a tab switch
  const [selectedIds, setSelectedIds] = useTabState("/carwash/loyalty:selectedIds", () => new Set());
  const [bulkSmsOpen, setBulkSmsOpen] = useTabState("/carwash/loyalty:bulkSmsOpen", false);
  const [bulkSmsSending, setBulkSmsSending] = useState(false);

  // ── Modal targets ─────────────────────────────────────────────────────────
  const [smsTarget,    setSmsTarget]    = useState(null);
  const [stampTarget,  setStampTarget]  = useState(null);
  // the customer pop-up keeps what was typed across tab switches and refreshes
  const customerModal = useFormModal("/carwash/loyalty", "customer", emptyForm);
  const { isOpen: showCustomerModal, record: editingCustomer, form: customerForm, setForm: setCustomerForm } = customerModal;
  const { open: openCustomerModal, close: closeCustomerModal } = customerModal;

  const debounceRef = useRef(null);
  const searchRef   = useRef(null);

  // ── Debounced search ─────────────────────────────────────────────────────
  const handleSearchChange = useCallback(e => {
    const val = e.target.value;
    setSearch(val);
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setPage(1);
      setDebouncedSearch(val);
    }, 300);
  }, []);

  const clearSearch = useCallback(() => {
    setSearch("");
    setDebouncedSearch("");
    setPage(1);
  }, []);

  // ── Queries ──────────────────────────────────────────────────────────────
  const programKey = useMemo(() => ["cw-loyalty-program", businessId], [businessId]);
  const { data: programRaw } = useQuery({
    queryKey: programKey,
    queryFn: carWashApi.getLoyaltyProgram,
    staleTime: 5 * 60_000,
    enabled: Boolean(businessId),
  });
  const program = programRaw?.data ?? programRaw ?? null;

  const customersKey = useMemo(
    () => ["cw-loyalty-customers", businessId, debouncedSearch, page, pageSize, dormantDays],
    [businessId, debouncedSearch, page, pageSize, dormantDays]
  );
  const { data: custData, isLoading, error, refetch, isPlaceholderData } = useQuery({
    queryKey: customersKey,
    queryFn: () => carWashApi.listLoyaltyCustomers({
      search: debouncedSearch || undefined,
      page,
      limit: pageSize,
      dormantDays: dormantDays || undefined,
    }),
    staleTime: 30_000,
    placeholderData: prev => prev,
    enabled: Boolean(businessId),
  });

  const customers        = useMemo(() => custData?.data ?? [], [custData]);
  const total            = custData?.total ?? 0;
  const totalPages       = custData?.pages ?? Math.max(1, Math.ceil(total / pageSize));
  const rewardsReady     = custData?.rewardsReadyCount ?? 0;
  const stampsRequired   = program?.stampsRequired ?? 10;

  // ── Mutations ────────────────────────────────────────────────────────────
  const invalidateCustomers = useCallback(() => queryClient.invalidateQueries({ queryKey: ["cw-loyalty-customers", businessId] }), [queryClient, businessId]);
  const invalidateProgram   = useCallback(() => queryClient.invalidateQueries({ queryKey: programKey }), [queryClient, programKey]);

  const registerMutation = useMutation({
    mutationFn: payload => carWashApi.registerLoyaltyCustomer(payload),
    onSuccess: () => { invalidateCustomers(); closeCustomerModal(); toast.success("Customer registered"); },
    onError: err => toast.error(err?.response?.data?.message || "Failed to register customer"),
  });
  const updateMutation = useMutation({
    mutationFn: ({ id, payload }) => carWashApi.updateLoyaltyCustomer(id, payload),
    onSuccess: () => { invalidateCustomers(); closeCustomerModal(); toast.success("Customer updated"); },
    onError: err => toast.error(err?.response?.data?.message || "Failed to update customer"),
  });
  const stampMutation = useMutation({
    mutationFn: ({ customerId, payload }) => carWashApi.awardManualStamp(customerId, payload),
    onSuccess: () => { invalidateCustomers(); queryClient.invalidateQueries({ queryKey: ["cw-customer-card"] }); },
  });

  // ── Callbacks ─────────────────────────────────────────────────────────────
  const handleSelect  = useCallback(id => setSelectedIds(prev => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  }), []);
  const handleSelectAll = useCallback(() => {
    setSelectedIds(prev =>
      prev.size === customers.length ? new Set() : new Set(customers.map(c => c._id))
    );
  }, [customers]);

  const handleEdit  = useCallback(c => {
    openCustomerModal(c, { name: c.name, phone: c.phone || "", plates: c.plates?.length ? c.plates : [""], notes: c.notes || "" });
  }, [openCustomerModal]);
  const handleSms   = useCallback(c => setSmsTarget(c), []);
  const handleStamp = useCallback(c => setStampTarget(c), []);

  const openAdd = useCallback(() => openCustomerModal(), [openCustomerModal]);

  const saveCustomer = () => {
    if (!customerForm.name.trim()) { toast.error("Name is required"); return; }
    if (!customerForm.phone.trim()) { toast.error("Phone is required"); return; }
    const plates = customerForm.plates.map(p => p.trim().toUpperCase().replace(/[^A-Z0-9]/g, "")).filter(Boolean);
    const payload = { ...customerForm, plates };
    if (editingCustomer) {
      updateMutation.mutate({ id: editingCustomer._id, payload });
    } else {
      registerMutation.mutate(payload);
    }
  };

  const setField = (key, val) => setCustomerForm(f => ({ ...f, [key]: val }));
  const setPlate = (i, val) => {
    const plates = [...customerForm.plates];
    plates[i] = val.toUpperCase();
    setCustomerForm(f => ({ ...f, plates }));
  };

  const sendBulkSms = async (body) => {
    if (!body.trim() || !selectedIds.size) return;
    setBulkSmsSending(true);
    try {
      await carWashApi.bulkSendCustomerSms({ customerIds: [...selectedIds], body });
      toast.success(`SMS sent to ${selectedIds.size} customer${selectedIds.size !== 1 ? "s" : ""}`);
      setBulkSmsOpen(false);
      setSelectedIds(new Set());
      return true;
    } catch (err) {
      toast.error(err?.response?.data?.message || "Bulk SMS failed");
      return false;
    } finally {
      setBulkSmsSending(false);
    }
  };

  const rewardDesc = program
    ? program.rewardType === "free_wash" ? "a free wash"
    : program.rewardType === "free_service" ? "a free service"
    : program.rewardType === "discount_percent" ? `${program.rewardValue}% off`
    : `KES ${program.rewardValue} off`
    : "a reward";

  const buildTemplates = useCallback(c => {
    const card = c.loyaltyCard;
    const name = c.name || "Valued Customer";
    const plates = (c.plates || []).join(", ") || "your vehicle";
    const templates = [];
    if ((card?.currentStamps ?? 0) > 0) {
      const rem = stampsRequired - card.currentStamps;
      templates.push({ label: "Stamp Update", color: "blue", body: `Hi ${name}, stamp ${card.currentStamps}/${stampsRequired} earned for ${plates}. ${rem} more wash${rem !== 1 ? "es" : ""} to earn your reward. Thank you.` });
    }
    if ((card?.pendingRewards ?? 0) > 0) {
      templates.push({ label: "Reward Ready", color: "amber", body: `Hi ${name}, you have earned ${rewardDesc} for ${plates}. Redeem on your next visit. Thank you.` });
    }
    templates.push({ label: "Welcome", color: "green", body: `Hi ${name}, welcome to our loyalty program. Collect ${stampsRequired} stamps to earn ${rewardDesc}. Thank you for choosing us.` });
    templates.push({ label: "Reminder", color: "violet", body: `Hi ${name}, you have ${card?.currentStamps ?? 0}/${stampsRequired} stamps. Visit us again to earn ${rewardDesc}.` });
    return templates;
  }, [program, stampsRequired, rewardDesc]);

  const sendSms = async (phone, body) => {
    if (!smsTarget) return;
    try {
      await carWashApi.sendCustomerSms(smsTarget._id, { ...(phone ? { phone } : {}), body });
      toast.success("SMS sent");
      setSmsTarget(null);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to send SMS");
    }
  };

  const allPageSelected = customers.length > 0 && customers.every(c => selectedIds.has(c._id));

  // CarWashShell no longer renders its own header strip (showToolbar={false} below), so the
  // "Queue Display" button it used to carry is duplicated here, same handler, inside our own toolbar.
  const openQueueDisplay = () => {
    const activeId = localStorage.getItem("milik_active_company_id");
    if (!activeId) return;
    window.open(`/display/carwash/${activeId}`, "_blank", "noopener,noreferrer");
  };

  // ── MilikTable props (memoized so the memo'd table doesn't re-diff on every keystroke) ──
  const isChecked = useCallback((c) => selectedIds.has(c._id), [selectedIds]);
  const isSelected = useCallback((c) => selectedIds.has(c._id), [selectedIds]);
  const onCheckRow = useCallback((c) => handleSelect(c._id), [handleSelect]);

  const renderExpanded = useCallback((c) => (
    <CardDetail customerId={c._id} businessId={businessId} stampsRequired={stampsRequired} />
  ), [businessId, stampsRequired]);

  const renderRow = useCallback((c) => {
    const card = c.loyaltyCard;
    const pendingRewards = card?.pendingRewards ?? 0;
    return (
      <>
        <td className="px-3 py-2">
          <div className="font-extrabold text-slate-900 leading-tight">{c.name}</div>
          {c.phone
            ? <div className="mt-0.5 text-[10px] text-slate-500">{c.phone}</div>
            : c.maskedMsisdn
            ? <div className="mt-0.5 text-[10px] font-semibold text-emerald-600">M-Pesa · SMS ready</div>
            : <div className="mt-0.5 text-[10px] italic text-slate-400">No phone</div>
          }
        </td>
        <td className="w-40 px-3 py-2">
          <div className="flex flex-wrap gap-1">
            {(c.plates || []).map(p => (
              <span key={p} className="inline-flex items-center gap-1 border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[9px] font-bold font-mono text-slate-700">
                <FaCar className="text-[8px] text-emerald-600" />{p}
              </span>
            ))}
            {!c.plates?.length && <span className="text-[10px] text-slate-400">—</span>}
          </div>
        </td>
        <td className="w-20 px-3 py-2 text-center tabular-nums text-xs text-slate-600">
          {c.stats?.totalJobs ?? 0}
        </td>
        <td className="w-28 px-3 py-2 text-xs text-slate-500">
          {c.stats?.lastVisit
            ? new Date(c.stats.lastVisit).toLocaleDateString("en-KE", { day: "2-digit", month: "short" })
            : <span className="italic text-slate-300">—</span>}
        </td>
        <td className="px-3 py-2">
          {card ? (
            <div className="space-y-1">
              <StampDots current={card.currentStamps} required={stampsRequired} />
              {pendingRewards > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-black text-amber-700 border border-amber-200">
                  <FaGift className="text-[7px]" /> {pendingRewards}× ready
                </span>
              )}
            </div>
          ) : (
            <span className="text-[10px] italic text-slate-400">No card</span>
          )}
        </td>
      </>
    );
  }, [stampsRequired]);

  const renderActions = useCallback((c) => {
    const hasContact = Boolean(c.phone || c.maskedMsisdn);
    return (
      <div className="inline-flex items-center gap-1">
        {canManage && (
          <button
            onClick={() => handleStamp(c)}
            className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            title="Award manual stamp"
          >
            <FaStamp size={12} />
          </button>
        )}
        {hasContact && (
          <button
            onClick={() => handleSms(c)}
            className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            title="Send SMS"
          >
            <FaSms size={12} />
          </button>
        )}
        {canManage && (
          <button
            onClick={() => handleEdit(c)}
            className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            title="Edit customer"
          >
            <FaEdit size={12} />
          </button>
        )}
      </div>
    );
  }, [canManage, handleStamp, handleSms, handleEdit]);

  return (
    <CarWashShell showToolbar={false}>
      <div className="mb-1 flex-shrink-0 flex overflow-hidden border border-slate-300 text-[11px] font-black uppercase tracking-wide w-fit">
        {[["customers", "Customers"], ["program", "Program Settings"]].map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`px-3 py-1.5 transition ${tab === key ? "bg-[#0B3B2E] text-white" : "bg-white text-slate-600 hover:bg-slate-50"}`}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "program" ? (
        <div className="flex-1 min-h-0 overflow-y-auto p-2">
          <ProgramPanel
            program={program}
            canManage={canManage}
            onSaved={() => invalidateProgram()}
          />
        </div>
      ) : (
        <div className="flex flex-1 min-h-0 flex-col overflow-hidden">
          <div className="flex-1 min-h-0 overflow-y-auto p-2">
            <div className="space-y-3">

              {/* Program chip + stats strip */}
              <div className="flex flex-wrap items-center gap-2">
                {program && (
                  <div className={`inline-flex items-center gap-1.5 border px-3 py-1.5 text-[11px] font-bold ${program.isActive ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-slate-100 text-slate-500"}`}>
                    <FaStar className="text-[9px]" />
                    {program.isActive ? "Loyalty active" : "Loyalty inactive"} · {stampsRequired} washes for {rewardDesc}
                  </div>
                )}
                <StatsBadge label="Total members" value={total} color="slate" />
                {rewardsReady > 0 && <StatsBadge label="Rewards ready" value={rewardsReady} color="amber" />}
              </div>

              {/* Controls bar */}
              <ListToolbar>
                {/* Search */}
                <div className="relative shrink-0">
                  <FaSearch className="pointer-events-none absolute left-1.5 top-1/2 -translate-y-1/2 text-[8px] text-slate-400" />
                  <ListToolbar.Input
                    ref={searchRef}
                    value={search}
                    onChange={handleSearchChange}
                    placeholder="Search name, phone or plate…"
                    width="w-56"
                    className="pl-5 pr-6"
                  />
                  {search && (
                    <button type="button" onClick={clearSearch} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
                      <FaTimes size={8} />
                    </button>
                  )}
                </div>

                {/* Dormancy filter */}
                <AppSelect
                  value={dormantDays || ""}
                  onChange={(v) => { setDormantDays(Number(v ?? 0)); setPage(1); }}
                  options={[
                    { value: 30, label: "Dormant 30+ days" },
                    { value: 60, label: "Dormant 60+ days" },
                    { value: 90, label: "Dormant 90+ days" },
                  ]}
                  placeholder="All customers"
                  compact
                  clearable
                />

                <ListToolbar.Button icon={FaRedoAlt} type="button" onClick={refetch}>Refresh</ListToolbar.Button>
                <ListToolbar.Button icon={FaTv} variant="outline" type="button" onClick={openQueueDisplay} title="Open customer queue display screen">
                  Queue Display
                </ListToolbar.Button>

                {/* Bulk SMS bar */}
                {selectedIds.size > 0 && (
                  <>
                    <ListToolbar.Divider />
                    <span className="inline-flex shrink-0 items-center gap-1 text-[9px] font-bold text-emerald-700">
                      <FaCheck className="text-[8px]" /> {selectedIds.size} selected
                    </span>
                    <ListToolbar.Button icon={FaSms} variant="accent" onClick={() => setBulkSmsOpen(true)}>Send SMS</ListToolbar.Button>
                    <ListToolbar.Button icon={FaTimes} variant="outline" onClick={() => setSelectedIds(new Set())}>Clear</ListToolbar.Button>
                  </>
                )}

                <span className="ml-auto shrink-0 pl-2 text-[9px] font-semibold text-slate-500">{total} customer{total !== 1 ? "s" : ""}</span>
                {canManage && (
                  <ListToolbar.Button icon={FaUserPlus} variant="accent" type="button" onClick={openAdd}>
                    Register Customer
                  </ListToolbar.Button>
                )}
              </ListToolbar>

              {/* Table */}
              <MilikTable
                columns={LOYALTY_COLUMNS}
                rows={customers}
                rowKey="_id"
                loading={isLoading}
                refreshing={isPlaceholderData}
                empty={error ? "Failed to load customers" : debouncedSearch ? "Try a different search term" : "Register a customer or create a job — plates enrol automatically"}
                minWidth="760px"
                checkboxes
                allChecked={allPageSelected}
                someChecked={selectedIds.size > 0 && !allPageSelected}
                onCheckAll={handleSelectAll}
                isChecked={isChecked}
                isSelected={isSelected}
                onCheckRow={onCheckRow}
                rowClassName={loyaltyRowClassName}
                renderExpanded={renderExpanded}
                renderRow={renderRow}
                renderActions={renderActions}
              />
            </div>
          </div>

          {/* Pagination */}
          <PaginationBar
            page={page}
            pages={totalPages}
            total={total}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(n) => { setPageSize(Number(n)); setPage(1); }}
            loading={isLoading}
            label="loyalty customers"
          />
        </div>
      )}

      {/* Individual SMS */}
      {smsTarget && (
        <CwSmsModal
          target={{ _id: smsTarget._id, name: smsTarget.name, phone: smsTarget.phone, maskedMsisdn: smsTarget.maskedMsisdn }}
          defaultBody=""
          templates={buildTemplates(smsTarget)}
          context={(smsTarget.plates || []).join(", ") || "Loyalty Customer"}
          onSend={sendSms}
          onClose={() => setSmsTarget(null)}
        />
      )}

      {/* Manual stamp */}
      {stampTarget && (
        <ManualStampModal
          customer={stampTarget}
          stampsRequired={stampsRequired}
          mutation={stampMutation}
          onClose={() => setStampTarget(null)}
        />
      )}

      {/* Bulk SMS */}
      {bulkSmsOpen && (
        <BulkSmsModal
          count={selectedIds.size}
          onSend={sendBulkSms}
          onClose={() => setBulkSmsOpen(false)}
          sending={bulkSmsSending}
        />
      )}

      {/* Register / edit customer */}
      {showCustomerModal && (
        <Modal
          title={editingCustomer ? "Edit Customer" : "Register Customer"}
          onClose={closeCustomerModal}
          footer={
            <>
              <button onClick={closeCustomerModal} className="border border-slate-300 px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
              {canManage && (
                <button
                  onClick={saveCustomer}
                  disabled={registerMutation.isPending || updateMutation.isPending}
                  className="bg-[#0B3B2E] px-4 py-1.5 text-xs font-black uppercase tracking-wide text-white hover:bg-[#0A3127] disabled:opacity-50"
                >
                  {(registerMutation.isPending || updateMutation.isPending) ? "Saving…" : editingCustomer ? "Update" : "Register"}
                </button>
              )}
            </>
          }
        >
          <div className="space-y-3">
            <DraftNotice draft={customerModal.draft} />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className={labelClass}>Full name *</label>
                <input className={inputClass} value={customerForm.name} onChange={e => setField("name", e.target.value)} placeholder="e.g. John Kamau" />
              </div>
              <div>
                <label className={labelClass}>Phone *</label>
                <input className={inputClass} value={customerForm.phone} onChange={e => setField("phone", e.target.value)} placeholder="e.g. 0722000000" />
              </div>
            </div>
            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className={labelClass}>Vehicle plates</label>
                <button
                  type="button"
                  onClick={() => setCustomerForm(f => ({ ...f, plates: [...f.plates, ""] }))}
                  className="text-[11px] font-bold text-emerald-700 hover:underline"
                >
                  + Add plate
                </button>
              </div>
              <div className="space-y-1.5">
                {customerForm.plates.map((p, i) => (
                  <div key={i} className="flex items-center gap-1.5">
                    <input className={`${inputClass} flex-1`} value={p} onChange={e => setPlate(i, e.target.value)} placeholder="e.g. KAA 123X" />
                    {customerForm.plates.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setCustomerForm(f => ({ ...f, plates: f.plates.filter((_, idx) => idx !== i) }))}
                        className="px-1 text-rose-400 hover:text-rose-600"
                      >
                        <FaTimes />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
            <div>
              <label className={labelClass}>Notes</label>
              <TextArea value={customerForm.notes} onChange={e => setField("notes", e.target.value)} placeholder="Optional" />
            </div>
          </div>
        </Modal>
      )}
    </CarWashShell>
  );
};

export default CarWashLoyalty;
