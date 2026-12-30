import React, { useCallback, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSelector } from "react-redux";
import { toast } from "react-toastify";
import { FaBan, FaLink, FaPlus, FaRedoAlt } from "react-icons/fa";
import PropertySaleShell from "./PropertySaleShell";
import SaleFilterBar, { FilterDateRange } from "./SaleFilterBar";
import ListToolbar from "../../components/common/ListToolbar";
import PaginationBar from "../../components/PaginationBar";
import Modal from "../../components/common/Modal";
import AppSelect from "../../components/common/AppSelect";
import MilikTable from "../../components/common/MilikTable";
import CurrencyInput from "../../components/common/CurrencyInput";
import { fmtKES, saleApi, todayISO } from "../../services/propertySaleApi";
import { useTabState } from "../../hooks/useTabState";
import { useTerms } from "../../hooks/useTerm";
import { fmtDate } from "../../utils/dates";
import { hasCompanyPermission } from "../../utils/permissions";
import { selectCurrentCompany, selectCurrentUser } from "../../redux/selectors";
import SaleExportButton from "./SaleExportButton";
import { exportAfterFetch, fetchAllPages, money } from "./salePrint";

// Agency commission on deposit-only deals is earned when the buyer's deposit completes and is then OWED
// by the payer (the project's owner record — e.g. a programme like Boma Yangu). The payer settles later,
// in whatever lumps it likes; each receipt here records one such payment and matches it to the
// commissions it covers — oldest first, chosen deals, or kept on account to match later.
const PAGE_SIZE = 50;
const EPS = 0.005;
const R = "/sale/commission-receipts";
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const num = (v) => Number(String(v ?? "").replace(/,/g, "")) || 0;

const labelClass = "mb-1 block text-xs font-bold text-slate-900";
const inputClass = "h-7 w-full border bg-white px-2.5 text-sm text-slate-900 placeholder:text-slate-500 outline-none transition focus:ring-1 border-slate-300 focus:border-[#0B3B2E] focus:ring-[#0B3B2E]/20";
const tableInputClass = "h-7 w-full border border-slate-300 bg-white px-2 text-right text-xs tabular-nums text-slate-900 outline-none focus:border-[#0B3B2E]";
const Required = () => <span className="ml-0.5 font-black text-red-600">*</span>;
const btnCancel = "h-8 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50";
const btnSave = "inline-flex h-8 items-center gap-1.5 bg-[#0B3B2E] px-4 text-xs font-black text-white transition hover:bg-[#0A3127] disabled:cursor-not-allowed disabled:opacity-60";
const btnDanger = "inline-flex h-8 items-center gap-1.5 bg-red-600 px-4 text-xs font-black text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60";

const STATUS_OPTIONS = [
  { value: "active", label: "Active" },
  { value: "void", label: "Void" },
  { value: "all", label: "All" },
];

const MATCH_MODES = [
  { value: "oldest", label: "Clear the oldest commissions first", hint: "The payment pays off this payer's oldest earned commissions, in order, until it runs out." },
  { value: "manual", label: "Choose the deals", hint: "Type how much of the payment goes to each commission. Anything left over stays on account." },
  { value: "on_account", label: "Keep on account — match later", hint: "Use this when the payer sent no breakdown. Match it to deals once you know." },
];

const COLUMNS = [
  { label: "Receipt No.", width: "11%" },
  { label: "Date", width: "8%" },
  { label: "Payer", width: "16%" },
  { label: "Received", align: "right", width: "10%" },
  { label: "WHT", align: "right", width: "8%" },
  { label: "Gross", align: "right", width: "10%" },
  { label: "Matched", align: "right", width: "10%" },
  { label: "On Account", align: "right", width: "10%" },
  { label: "Reference", width: "10%" },
  { label: "Status", width: "7%" },
];

const cell = "px-3 py-1.5 border-r border-gray-100";
const moneyCell = `${cell} text-right font-mono tabular-nums`;

const renderRow = (r) => {
  const onAccount = Number(r.unallocatedAmount || 0);
  return (
    <>
      <td className={`${cell} font-mono font-black text-[#0B3B2E]`}>{r.receiptNumber}</td>
      <td className={`${cell} font-mono tabular-nums text-slate-600`}>{fmtDate(r.date)}</td>
      <td className={`${cell} normal-case font-semibold text-slate-900`}>
        {r.owner?.fullName || "—"}
        {r.owner?.ownerNumber && <span className="ml-1.5 font-normal text-slate-500">· {r.owner.ownerNumber}</span>}
      </td>
      <td className={`${moneyCell} font-black text-slate-900`}>{fmtKES(r.amountReceived)}</td>
      <td className={`${moneyCell} text-slate-500`}>{fmtKES(r.whtAmount)}</td>
      <td className={`${moneyCell} text-slate-700`}>{fmtKES(r.grossAmount)}</td>
      <td className={`${moneyCell} text-slate-700`}>{fmtKES(round2(Number(r.grossAmount || 0) - onAccount))}</td>
      <td className={`${moneyCell} ${onAccount > EPS && r.status === "active" ? "font-bold text-amber-700" : "text-slate-400"}`}>{fmtKES(onAccount)}</td>
      <td className={`${cell} normal-case truncate font-mono text-[10px] text-slate-500`}>{r.reference || "—"}</td>
      <td className="px-3 py-1.5">
        <span className={`inline-block border px-1.5 py-0.5 text-[9px] font-black uppercase ${r.status === "void" ? "border-rose-200 bg-rose-50 text-rose-600" : "border-emerald-200 bg-emerald-50 text-emerald-700"}`}>
          {r.status === "void" ? "Void" : "Active"}
        </span>
      </td>
    </>
  );
};

const renderExpanded = (r) => (
  <div className="space-y-1.5 normal-case">
    <div className="flex flex-wrap gap-x-4 text-[10px] text-slate-500">
      <span>Into: <b className="text-slate-700">{r.cashbook ? `${r.cashbook.code ? `${r.cashbook.code} — ` : ""}${r.cashbook.name}` : "—"}</b></span>
      {r.notes && <span>Notes: <b className="text-slate-700">{r.notes}</b></span>}
      {r.status === "void" && <span className="text-rose-600">Voided: <b>{r.voidReason || "—"}</b></span>}
    </div>
    {r.allocations?.length ? (
      <table className="w-full max-w-2xl text-[10px]">
        <thead>
          <tr className="text-left text-slate-400">
            <th className="pb-1 pr-4 font-black uppercase">Deal</th>
            <th className="pb-1 pr-4 font-black uppercase">Commission</th>
            <th className="pb-1 pr-4 font-black uppercase">Matched On</th>
            <th className="pb-1 text-right font-black uppercase">Amount</th>
          </tr>
        </thead>
        <tbody>
          {r.allocations.map((a, i) => (
            <tr key={i} className="border-t border-slate-200">
              <td className="py-1 pr-4 font-mono font-bold text-slate-700">{a.deal?.dealNumber || "—"}</td>
              <td className="py-1 pr-4 font-mono text-slate-600">{a.ownerCommission?.commissionNumber || "—"}</td>
              <td className="py-1 pr-4 text-slate-500">{a.allocatedAt ? fmtDate(a.allocatedAt) : "—"}</td>
              <td className="py-1 text-right font-mono font-bold tabular-nums text-slate-800">{fmtKES(a.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    ) : (
      <div className="text-[10px] text-slate-400">Not matched to any commission yet — the whole amount is on account.</div>
    )}
  </div>
);

// Matching choice + (for "Choose the deals") the payer's open commissions with an amount per row.
// `budget` is the gross amount available to match; amounts are kept as { [commissionId]: string }.
function MatchPicker({ biz, owner, budget, mode, setMode, amounts, setAmounts, allowOnAccount }) {
  const { data: open = [], isFetching } = useQuery({
    queryKey: ["sale-open-owner-commissions", biz, owner],
    queryFn: () => saleApi.listOpenOwnerCommissions(owner),
    enabled: !!biz && !!owner,
    staleTime: 15_000,
  });
  const totalOwed = useMemo(() => open.reduce((s, c) => s + Number(c.outstandingAmount || 0), 0), [open]);
  const matched = useMemo(() => Object.values(amounts).reduce((s, v) => s + num(v), 0), [amounts]);
  const left = round2(budget - matched);

  const fill = (c) => {
    const others = matched - num(amounts[c._id]);
    const v = round2(Math.max(0, Math.min(Number(c.outstandingAmount || 0), budget - others)));
    setAmounts((p) => ({ ...p, [c._id]: v > 0 ? String(v) : "" }));
  };

  const modes = allowOnAccount ? MATCH_MODES : MATCH_MODES.filter((m) => m.value !== "on_account");

  return (
    <div className="border border-slate-200 bg-white">
      <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-1.5">
        <h3 className="text-[11px] font-black uppercase tracking-wide text-slate-800">How should this payment be matched?</h3>
        {owner && (
          <span className="border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">
            Payer owes: {isFetching && !open.length ? "…" : fmtKES(totalOwed)} · {open.length} open
          </span>
        )}
      </div>
      <div className="space-y-1.5 p-2.5">
        {modes.map((m) => (
          <label key={m.value} className="flex cursor-pointer items-start gap-2">
            <input type="radio" name="matchMode" className="mt-0.5 accent-[#0B3B2E]" checked={mode === m.value} onChange={() => setMode(m.value)} />
            <span>
              <span className="block text-xs font-bold text-slate-900">{m.label}</span>
              <span className="block text-[10px] text-slate-500">{m.hint}</span>
            </span>
          </label>
        ))}

        {mode === "manual" && (
          !owner ? (
            <div className="text-[11px] text-slate-500">Choose the payer first.</div>
          ) : !open.length ? (
            <div className="text-[11px] text-slate-500">{isFetching ? "Loading…" : "This payer has no earned commissions waiting for payment."}</div>
          ) : (
            <div className="border border-slate-200">
              <div className="max-h-64 overflow-y-auto">
                <table className="w-full text-[11px]">
                  <thead className="sticky top-0 bg-[#0B3B2E] text-[10px] font-black uppercase tracking-wider text-white">
                    <tr>
                      <th className="px-2 py-1 text-left">Deal</th>
                      <th className="px-2 py-1 text-left">Buyer · Unit</th>
                      <th className="px-2 py-1 text-left">Earned</th>
                      <th className="px-2 py-1 text-right">Outstanding</th>
                      <th className="w-32 px-2 py-1 text-right">Amount</th>
                      <th className="w-10 px-1 py-1" />
                    </tr>
                  </thead>
                  <tbody>
                    {open.map((c) => (
                      <tr key={c._id} className="border-t border-gray-100">
                        <td className="px-2 py-1">
                          <span className="font-mono font-bold text-slate-800">{c.deal?.dealNumber || "—"}</span>
                          <span className="block text-[10px] text-slate-500">{[c.commissionNumber, c.deal?.programmeReference].filter(Boolean).join(" · ")}</span>
                        </td>
                        <td className="px-2 py-1 text-slate-700">
                          {c.buyer?.fullName || "—"}
                          <span className="block text-[10px] text-slate-500">{c.listing?.unitNumber || c.listing?.title || ""}</span>
                        </td>
                        <td className="px-2 py-1 font-mono text-slate-500">{c.earnedAt ? fmtDate(c.earnedAt) : "—"}</td>
                        <td className="px-2 py-1 text-right font-mono font-bold tabular-nums text-slate-800">{fmtKES(c.outstandingAmount)}</td>
                        <td className="px-2 py-1">
                          <CurrencyInput value={amounts[c._id] ?? ""} onChange={(e) => setAmounts((p) => ({ ...p, [c._id]: e.target.value }))} prefix={null} placeholder="" inputClassName={tableInputClass} />
                        </td>
                        <td className="px-1 py-1 text-center">
                          <button type="button" onClick={() => fill(c)} className="border border-slate-300 px-1.5 py-0.5 text-[10px] font-bold text-slate-700 hover:bg-slate-100" title="Put as much of the remaining payment here as this commission needs">Fill</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className={`flex justify-between border-t border-slate-200 px-2 py-1 text-[11px] font-bold ${left < -EPS ? "bg-rose-50 text-rose-700" : "bg-slate-50 text-slate-700"}`}>
                <span>Matched: {fmtKES(matched)} of {fmtKES(budget)}</span>
                <span>{left < -EPS ? `Over by ${fmtKES(-left)}` : `Left to match: ${fmtKES(left)}${left > EPS ? " (stays on account)" : ""}`}</span>
              </div>
            </div>
          )
        )}
      </div>
    </div>
  );
}

// Returns { matchMode, allocations } or a warning string.
const buildMatch = (mode, amounts, budget) => {
  if (mode !== "manual") return { matchMode: mode, allocations: [] };
  const allocations = Object.entries(amounts).map(([ownerCommission, v]) => ({ ownerCommission, amount: round2(num(v)) })).filter((a) => a.amount > 0);
  if (!allocations.length) return "Enter an amount against at least one deal, or pick another matching option";
  const total = allocations.reduce((s, a) => s + a.amount, 0);
  if (total > budget + EPS) return `The amounts matched (${fmtKES(total)}) are more than the ${fmtKES(budget)} available`;
  return { matchMode: "manual", allocations };
};

function RecordPaymentModal({ biz, owners, ownerOptions, cashbookOptions, initialOwner, onClose, onSaved }) {
  const [form, setForm] = useState({ owner: initialOwner || "", date: todayISO(), amountReceived: "", cashbook: "", reference: "", notes: "" });
  const [whtPctInput, setWhtPctInput] = useState(null); // null = follow the default (payer's rate, else company)
  const [mode, setMode] = useState("oldest");
  const [amounts, setAmounts] = useState({});
  const [saving, setSaving] = useState(false);
  const set = (k) => (v) => setForm((p) => ({ ...p, [k]: v }));

  // Default tax withheld %: the payer's own rate (Owners → Commission terms), else the company rate set in
  // Operational Settings → Commission Release. Typing a different % overrides it for this receipt only.
  const { data: saleSettings } = useQuery({ queryKey: ["sale-settings", biz], queryFn: () => saleApi.getSettings(), enabled: !!biz, staleTime: 5 * 60_000 });
  const payerTerms = owners.find((o) => o._id === form.owner)?.commissionTerms;
  const payerRate = payerTerms?.whtRate;
  const payerVat = payerTerms?.vatApplies ? Number(payerTerms.vatRate ?? 16) : 0;
  const defaultPct = payerRate != null ? Number(payerRate) : Number(saleSettings?.commissionReceiptDefaults?.whtRate ?? 0);
  const defaultSource = payerRate != null ? "payer's rate" : "company rate";
  const whtPct = whtPctInput ?? String(defaultPct);
  const pct = Math.min(Math.max(num(whtPct), 0), 99.99);
  const received = num(form.amountReceived);
  // tax withheld is a % of the fee before VAT: received = fee × (1 + VAT − WHT), same as the server
  const whtAmount = pct > 0 && received > 0 ? round2((received / (1 + payerVat / 100 - pct / 100)) * (pct / 100)) : 0;
  const gross = round2(received + whtAmount);

  const submit = async () => {
    if (!form.owner) return toast.warning("Choose who paid");
    if (!(received > 0)) return toast.warning("Enter the amount received");
    if (!form.cashbook) return toast.warning("Choose the cashbook the money went into");
    const match = buildMatch(mode, amounts, gross);
    if (typeof match === "string") return toast.warning(match);
    setSaving(true);
    try {
      const r = await saleApi.createCommissionReceipt({ ...form, amountReceived: received, whtRate: pct, ...match });
      toast.success(`Receipt ${r?.receiptNumber || ""} recorded`);
      onSaved();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to record payment");
      setSaving(false);
    }
  };

  return (
    <Modal
      title="Record Commission Payment"
      size="wide"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={btnCancel}>Cancel</button>
          <button type="button" onClick={submit} disabled={saving} className={btnSave}>{saving ? "Saving…" : "Save"}</button>
        </>
      }
    >
      <div className="space-y-2.5">
        <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
          <div className="col-span-2">
            <label className={labelClass}>Payer<Required /></label>
            <AppSelect value={form.owner} onChange={(v) => { set("owner")(v ?? ""); setAmounts({}); setWhtPctInput(null); }} options={ownerOptions} placeholder="Who paid…" size="sm" searchable />
          </div>
          <div>
            <label className={labelClass}>Date<Required /></label>
            <input type="date" value={form.date} max={todayISO()} onChange={(e) => set("date")(e.target.value)} className={inputClass} />
          </div>
          <div>
            <label className={labelClass}>Received Into<Required /></label>
            <AppSelect value={form.cashbook} onChange={(v) => set("cashbook")(v ?? "")} options={cashbookOptions} placeholder="Cashbook…" size="sm" searchable />
          </div>
          <div>
            <label className={labelClass}>Amount Received<Required /></label>
            <CurrencyInput value={form.amountReceived} onChange={(e) => set("amountReceived")(e.target.value)} />
          </div>
          <div>
            <label htmlFor="receipt-wht-pct" className={labelClass} title="Withholding tax the payer kept back and remits to KRA for you">
              Tax Withheld (%)
              {whtPctInput === null
                ? <span className="ml-1 font-normal text-slate-500">({defaultSource})</span>
                : <button type="button" onClick={() => setWhtPctInput(null)} className="ml-1 font-normal text-[#0B3B2E] underline">reset to {defaultPct}%</button>}
            </label>
            <div className="flex h-7 items-center border border-slate-200 bg-white focus-within:border-[#0B3B2E]">
              <input
                id="receipt-wht-pct" type="number" min="0" max="99" step="0.1" inputMode="decimal"
                value={whtPct} onChange={(e) => setWhtPctInput(e.target.value)}
                className="h-full w-full min-w-0 bg-transparent px-2.5 text-right font-mono text-sm tabular-nums outline-none"
              />
              <span className="pr-2.5 text-xs font-bold text-slate-400">%</span>
            </div>
            <p className="mt-0.5 text-[10px] text-slate-500">= {fmtKES(whtAmount)} withheld</p>
          </div>
          <div>
            <label className={labelClass}>Gross Settled</label>
            <div className="flex h-7 items-center justify-end border border-slate-200 bg-slate-50 px-2.5 font-mono text-sm font-bold tabular-nums text-slate-900">{fmtKES(gross)}</div>
          </div>
          <div>
            <label className={labelClass}>Reference</label>
            <input value={form.reference} onChange={(e) => set("reference")(e.target.value)} className={inputClass} placeholder="EFT / cheque no." />
          </div>
          <div className="col-span-2 md:col-span-4">
            <label className={labelClass}>Notes</label>
            <input value={form.notes} onChange={(e) => set("notes")(e.target.value)} className={inputClass} placeholder="e.g. covers March batch per remittance advice" />
          </div>
        </div>
        <MatchPicker biz={biz} owner={form.owner} budget={gross} mode={mode} setMode={setMode} amounts={amounts} setAmounts={setAmounts} allowOnAccount />
      </div>
    </Modal>
  );
}

function AllocateModal({ biz, receipt, onClose, onSaved }) {
  const [mode, setMode] = useState("oldest");
  const [amounts, setAmounts] = useState({});
  const [saving, setSaving] = useState(false);
  const budget = Number(receipt.unallocatedAmount || 0);

  const submit = async () => {
    const match = buildMatch(mode, amounts, budget);
    if (typeof match === "string") return toast.warning(match);
    setSaving(true);
    try {
      await saleApi.allocateCommissionReceipt(receipt._id, match);
      toast.success("On-account balance matched");
      onSaved();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to match");
      setSaving(false);
    }
  };

  return (
    <Modal
      title={`Match On-Account Balance — ${receipt.receiptNumber}`}
      size="wide"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={btnCancel}>Cancel</button>
          <button type="button" onClick={submit} disabled={saving} className={btnSave}>{saving ? "Saving…" : "Match"}</button>
        </>
      }
    >
      <div className="space-y-2.5">
        <div className="grid grid-cols-3 gap-px border border-slate-200 bg-slate-200 text-center">
          {[["Payer", receipt.owner?.fullName || "—"], ["Receipt Gross", fmtKES(receipt.grossAmount)], ["On Account", fmtKES(budget)]].map(([k, v]) => (
            <div key={k} className="bg-slate-50 px-3 py-2">
              <div className="text-[9px] font-black uppercase tracking-wider text-slate-400">{k}</div>
              <div className="text-sm font-black text-slate-800">{v}</div>
            </div>
          ))}
        </div>
        <MatchPicker biz={biz} owner={receipt.owner?._id} budget={budget} mode={mode} setMode={setMode} amounts={amounts} setAmounts={setAmounts} />
      </div>
    </Modal>
  );
}

function VoidModal({ receipt, onClose, onSaved }) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    if (!reason.trim()) return toast.warning("Give a reason for voiding this receipt");
    setSaving(true);
    try {
      await saleApi.voidCommissionReceipt(receipt._id, reason.trim());
      toast.success(`Receipt ${receipt.receiptNumber} voided`);
      onSaved();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to void receipt");
      setSaving(false);
    }
  };
  return (
    <Modal
      title={`Void Receipt — ${receipt.receiptNumber}`}
      size="sm"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={btnCancel}>Cancel</button>
          <button type="button" onClick={submit} disabled={saving} className={btnDanger}>{saving ? "Voiding…" : "Void Receipt"}</button>
        </>
      }
    >
      <p className="mb-2 text-xs text-slate-600">
        This reverses the {fmtKES(receipt.amountReceived)} received from {receipt.owner?.fullName || "the payer"} and puts every commission it covered back to owed.
      </p>
      <label className={labelClass}>Reason<Required /></label>
      <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} autoFocus className="w-full border border-slate-300 px-2.5 py-1.5 text-sm outline-none focus:border-[#0B3B2E]" />
    </Modal>
  );
}

export default function SaleCommissionReceipts() {
  const T = useTerms("saleOwners");
  const queryClient = useQueryClient();
  const company = useSelector(selectCurrentCompany);
  const currentUser = useSelector(selectCurrentUser);
  const biz = company?._id;
  const canProcess = hasCompanyPermission(currentUser || {}, company, "sale-commissions", "process", "propertySale");

  const [ownerFilt, setOwnerFilt] = useTabState(`${R}:owner`, "");
  const [status, setStatus] = useTabState(`${R}:status`, "active");
  const [onAccountOnly, setOnAccountOnly] = useTabState(`${R}:onAccount`, false);
  const [dateFrom, setDateFrom] = useTabState(`${R}:dateFrom`, "");
  const [dateTo, setDateTo] = useTabState(`${R}:dateTo`, "");
  const [page, setPage] = useTabState(`${R}:page`, 1);
  const [pageSize, setPageSize] = useTabState(`${R}:pageSize`, PAGE_SIZE);
  const [dialog, setDialog] = useState(null); // { kind: "record" | "allocate" | "void", receipt? }

  const { data: ownersData } = useQuery({
    queryKey: ["sale-owners-ref", biz, "all"],
    queryFn: () => saleApi.listOwners({ business: biz, limit: 200 }),
    enabled: !!biz,
    staleTime: 5 * 60_000,
  });
  const owners = useMemo(() => ownersData?.data ?? [], [ownersData]);
  const ownerOptions = useMemo(() => owners.map((o) => ({ value: o._id, label: `${o.fullName}${o.ownerNumber ? ` (${o.ownerNumber})` : ""}` })), [owners]);

  const { data: cashbookAccounts = [] } = useQuery({
    queryKey: ["sale-cashbook-accounts", biz],
    queryFn: () => saleApi.listCashbookAccounts({ business: biz }),
    enabled: !!biz && !!dialog,
    staleTime: 10 * 60_000,
  });
  const cashbookOptions = useMemo(() => cashbookAccounts.map((a) => ({ value: a._id, label: `${a.code ? `${a.code} — ` : ""}${a.name}` })), [cashbookAccounts]);

  const { data, isLoading, isFetching, isPlaceholderData } = useQuery({
    queryKey: ["sale-commission-receipts", biz, ownerFilt, status, onAccountOnly, dateFrom, dateTo, page, pageSize],
    queryFn: () => saleApi.listCommissionReceipts({
      business: biz, page, limit: pageSize, status,
      ...(ownerFilt && { owner: ownerFilt }),
      ...(onAccountOnly && { onAccount: "true" }),
      ...(dateFrom && { dateFrom }),
      ...(dateTo && { dateTo }),
    }),
    enabled: !!biz,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey?.[1] === biz ? prev : undefined),
    staleTime: 30_000,
  });
  const rows = useMemo(() => data?.data ?? [], [data]);
  const total = data?.total ?? 0;
  const totals = data?.totals ?? {};

  const refresh = useCallback(() => queryClient.invalidateQueries({ queryKey: ["sale-commission-receipts", biz] }), [queryClient, biz]);
  const afterChange = useCallback(() => {
    setDialog(null);
    ["sale-commission-receipts", "sale-open-owner-commissions", "sale-owner-commissions", "sale-commission-receivable", "sale-commission-earned-vs-received", "sale-dashboard"]
      .forEach((k) => queryClient.invalidateQueries({ queryKey: [k] }));
  }, [queryClient]);

  const renderActions = useCallback((r) => {
    if (!canProcess || r.status !== "active") return null;
    return (
      <div className="flex items-center gap-0.5">
        {Number(r.unallocatedAmount || 0) > EPS && (
          <button type="button" onClick={() => setDialog({ kind: "allocate", receipt: r })} title="Match on-account balance" className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900">
            <FaLink size={12} />
          </button>
        )}
        <button type="button" onClick={() => setDialog({ kind: "void", receipt: r })} title="Void" className="p-1 text-red-600 hover:bg-red-50 hover:text-red-800">
          <FaBan size={12} />
        </button>
      </div>
    );
  }, [canProcess]);

  const [exporting, setExporting] = useState(false);
  const exportReceipts = async () => {
    setExporting(true);
    const filters = { business: biz, status, ...(ownerFilt && { owner: ownerFilt }), ...(onAccountOnly && { onAccount: "true" }), ...(dateFrom && { dateFrom }), ...(dateTo && { dateTo }) };
    await exportAfterFetch(() => fetchAllPages(saleApi.listCommissionReceipts, filters), ({ rows: all }) => ({
      filename: "commission-receipts",
      columns: [
        { label: "Receipt No.", value: (r) => r.receiptNumber },
        { label: "Date", value: (r) => fmtDate(r.date) },
        { label: "Payer", value: (r) => r.owner?.fullName || "—" },
        { label: "Received (KES)", value: (r) => money(r.amountReceived) },
        { label: "WHT (KES)", value: (r) => money(r.whtAmount) },
        { label: "Gross (KES)", value: (r) => money(r.grossAmount) },
        { label: "Matched (KES)", value: (r) => money(round2(Number(r.grossAmount || 0) - Number(r.unallocatedAmount || 0))) },
        { label: "On Account (KES)", value: (r) => money(r.unallocatedAmount) },
        { label: "Into", value: (r) => (r.cashbook ? `${r.cashbook.code ? `${r.cashbook.code} — ` : ""}${r.cashbook.name}` : "—") },
        { label: "Reference", value: (r) => r.reference || "" },
        { label: "Status", value: (r) => (r.status === "void" ? `Void: ${r.voidReason || ""}` : "Active") },
      ],
      rows: all,
    }));
    setExporting(false);
  };

  const resetFilters = () => { setOwnerFilt(""); setStatus("active"); setOnAccountOnly(false); setDateFrom(""); setDateTo(""); setPage(1); };
  const activeCount = [ownerFilt, status !== "active", onAccountOnly, dateFrom, dateTo].filter(Boolean).length;
  const ft = "px-3 py-1.5 border-r border-slate-200 text-right font-mono tabular-nums";

  return (
    <PropertySaleShell>
      <div className="flex h-full flex-col gap-1.5">
        <SaleFilterBar
          leading={<span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">On account: {fmtKES(totals.onAccount)}</span>}
          onReset={resetFilters}
          activeCount={activeCount}
          trailing={
            <>
              <ListToolbar.Button variant="outline" onClick={refresh}>
                <FaRedoAlt size={7} className={isFetching ? "animate-spin" : ""} /> Refresh
              </ListToolbar.Button>
              <SaleExportButton onClick={exportReceipts} busy={exporting} disabled={isLoading || total === 0} />
              {canProcess && (
                <ListToolbar.Button icon={FaPlus} onClick={() => setDialog({ kind: "record" })}>Record payment</ListToolbar.Button>
              )}
            </>
          }
        >
          <AppSelect value={ownerFilt} onChange={(v) => { setOwnerFilt(v ?? ""); setPage(1); }} options={ownerOptions} placeholder={`All ${T.saleOwners}`} clearable compact searchable />
          <AppSelect value={status} onChange={(v) => { setStatus(v || "active"); setPage(1); }} options={STATUS_OPTIONS} compact />
          <ListToolbar.Button variant={onAccountOnly ? "dark" : "outline"} onClick={() => { setOnAccountOnly((v) => !v); setPage(1); }}>
            On account only
          </ListToolbar.Button>
          <FilterDateRange from={dateFrom} to={dateTo} onChange={({ from, to }) => { setDateFrom(from); setDateTo(to); setPage(1); }} />
        </SaleFilterBar>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden border border-slate-200 bg-white">
          <MilikTable
            columns={COLUMNS}
            rows={rows}
            loading={isLoading}
            refreshing={isPlaceholderData}
            empty="No commission receipts yet."
            minWidth={980}
            renderRow={renderRow}
            renderExpanded={renderExpanded}
            renderActions={renderActions}
            rowClassName={(r) => (r.status === "void" ? "text-slate-400" : "")}
            renderFooter={() => (
              <>
                <td className="px-3 py-1.5 border-r border-slate-200 text-[10px] uppercase tracking-wide text-slate-500">Total</td>
                <td className="px-3 py-1.5 border-r border-slate-200" />
                <td className="px-3 py-1.5 border-r border-slate-200" />
                <td className={ft}>{fmtKES(totals.received)}</td>
                <td className={ft}>{fmtKES(totals.wht)}</td>
                <td className={ft}>{fmtKES(totals.gross)}</td>
                <td className={ft}>{fmtKES(round2(Number(totals.gross || 0) - Number(totals.onAccount || 0)))}</td>
                <td className={ft}>{fmtKES(totals.onAccount)}</td>
                <td className="px-3 py-1.5 border-r border-slate-200" />
                <td className="px-3 py-1.5" />
              </>
            )}
          />
          <PaginationBar
            page={page}
            pages={data?.pages ?? 1}
            total={total}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(s) => { setPageSize(s); setPage(1); }}
            loading={isFetching}
            label="receipts"
          />
        </div>
      </div>

      {dialog?.kind === "record" && (
        <RecordPaymentModal biz={biz} owners={owners} ownerOptions={ownerOptions} cashbookOptions={cashbookOptions} initialOwner={ownerFilt} onClose={() => setDialog(null)} onSaved={afterChange} />
      )}
      {dialog?.kind === "allocate" && <AllocateModal biz={biz} receipt={dialog.receipt} onClose={() => setDialog(null)} onSaved={afterChange} />}
      {dialog?.kind === "void" && <VoidModal receipt={dialog.receipt} onClose={() => setDialog(null)} onSaved={afterChange} />}
    </PropertySaleShell>
  );
}
