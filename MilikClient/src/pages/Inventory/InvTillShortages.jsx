// Till cash differences (/inventory/cash-differences) and shortages charged to staff (/inventory/staff-shortages).
// A shift that closed off by more than the allowed gap had to be recounted, given a reason and approved at the
// till (MilikApi services/tillShortages.js). Here a manager decides each shortage: write it off (the
// company's loss) or charge it to the cashier, who pays it back in cash or from salary. "By cashier" shows
// patterns: one shortage is a mistake, a run of them is a problem.
import React, { useCallback, useMemo, useState } from "react";
import { useSelector } from "react-redux";
import { useQuery } from "@tanstack/react-query";
import { FaBan, FaCheck, FaFileInvoice, FaMoneyBillWave, FaPrint, FaRedoAlt, FaUserTag } from "react-icons/fa";
import { toast } from "react-toastify";
import { selectCurrentCompany, selectCurrentUser } from "../../redux/selectors";
import InventoryShell from "./InventoryShell";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import PaginationBar from "../../components/PaginationBar";
import AppSelect from "../../components/common/AppSelect";
import CurrencyInput from "../../components/common/CurrencyInput";
import Modal from "../../components/common/Modal";
import TextArea from "../../components/common/TextArea";
import { useTabState } from "../../hooks/useTabState";
import { usePagedList } from "../../hooks/usePagedList";
import { useChangeEffect } from "../../hooks/useChangeEffect";
import useDebounce from "../../hooks/useDebounce";
import { hasCompanyPermission } from "../../utils/permissions";
import { inventoryApi, inventoryPages, toPage, todayISO } from "../../services/inventoryApi";
import { cashDiffReasonLabel } from "../../components/pos/posPinUtils";
import {
  NS_PAGE_SIZE, Section, Field, Pill, inputClass, cell, cellLast, actionBtn, actionBtnDanger, footerBtn, footerPrimary, footerDanger,
} from "./invUi";
import { apiError, activeBusinessId, fmtAmt, fmtDateShort } from "./invHelpers";
import { printInvList, fetchAllForPrint } from "./invPrint";

const DIFF_NS = "/inventory/cash-differences";
const CHARGES_NS = "/inventory/staff-shortages";
const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const money = (v) => (Math.abs(Number(v)) > 0.004 ? fmtAmt(v) : "-");
const kes = (v) => `KES ${fmtAmt(v)}`;
const fmtWhen = (d) => (d ? new Date(d).toLocaleString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "-");
const smallTable = "w-full table-fixed text-xs";
const smallHead = "bg-slate-50 text-[10px] font-black uppercase tracking-wide text-slate-600";

const VIEW_OPTIONS = [{ value: "shifts", label: "Shifts" }, { value: "cashiers", label: "By cashier" }];
const KIND_OPTIONS = [{ value: "", label: "Short and over" }, { value: "short", label: "Short only" }, { value: "over", label: "Over only" }];
const DECISION_OPTIONS = [
  { value: "", label: "Any decision" }, { value: "pending", label: "Waiting for a decision" },
  { value: "written_off", label: "Written off" }, { value: "charged", label: "Charged to staff" },
];
const CHARGE_STATUS_OPTIONS = [{ value: "", label: "Open and recovered" }, { value: "open", label: "Still owed" }, { value: "recovered", label: "Recovered" }, { value: "cancelled", label: "Cancelled" }];
const defaultFilters = () => ({ view: "shifts", kind: "", decision: "", from: "", to: "", status: "", search: "" });

const SHIFT_COLUMNS = [
  { label: "Closed", width: "11%" },
  { label: "Shift", width: "10%" },
  { label: "Closed by" },
  { label: "Expected", align: "right", width: "9%" },
  { label: "Counted", align: "right", width: "9%" },
  { label: "Difference", align: "right", width: "10%" },
  { label: "Reason", width: "17%" },
  { label: "Decision", width: "13%" },
];
const CASHIER_COLUMNS = [
  { label: "Cashier" },
  { label: "Shifts", align: "right", width: "7%" },
  { label: "Short", align: "right", width: "7%" },
  { label: "Short by", align: "right", width: "10%" },
  { label: "% short", align: "right", width: "7%" },
  { label: "Over", align: "right", width: "7%" },
  { label: "Over by", align: "right", width: "10%" },
  { label: "Beyond the gap", align: "right", width: "9%" },
  { label: "Last short", width: "9%" },
  { label: "Still owes", align: "right", width: "10%" },
];
const CHARGE_COLUMNS = [
  { label: "Charged", width: "9%" },
  { label: "Charge", width: "9%" },
  { label: "Staff" },
  { label: "Shift", width: "9%" },
  { label: "Got back", width: "15%" },
  { label: "Charged", align: "right", width: "9%" },
  { label: "Paid back", align: "right", width: "9%" },
  { label: "Still owed", align: "right", width: "10%" },
];

const DecisionPill = ({ s }) => {
  if (s.cashVariance > 0) return <span className="text-slate-500">Over (company gain)</span>;
  if (s.varianceDecision === "pending") return <Pill tone="amber">Waiting</Pill>;
  if (s.varianceDecision === "charged") {
    const c = s.charge;
    return <span className="truncate"><Pill tone="blue">Charged</Pill>{c && <span className="ml-1 text-slate-600">{c.staffName}</span>}</span>;
  }
  return <span title={s.varianceDecisionNote || undefined}><Pill tone="slate">{s.beyondGap ? "Written off" : "Within the gap"}</Pill></span>;
};

// ── Write a shortage off ─────────────────────────────────────────────────────
const WriteOffModal = ({ shift, onClose, onDone }) => {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      await inventoryApi.writeOffShortage(shift._id, note.trim());
      toast.success("Written off — the company takes the loss");
      onDone();
      onClose();
    } catch (err) {
      toast.error(apiError(err, "Could not write it off"));
    } finally { setBusy(false); }
  };
  return (
    <Modal
      title={`Write off · ${shift.sessionNumber}`}
      onClose={onClose}
      size="sm"
      footer={<>
        <button type="button" onClick={onClose} className={footerBtn}>Cancel</button>
        <button type="button" onClick={submit} disabled={busy} className={footerPrimary}><FaCheck size={10} /> {busy ? "Saving…" : "Write off"}</button>
      </>}
    >
      <p className="mb-2 text-xs text-slate-700">
        {kes(Math.abs(shift.cashVariance))} short, closed by {shift.closedByName}. It stays a company loss in Cash Short / Over (5020).
      </p>
      <Field label="Note">
        <TextArea autoFocus minRows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional, e.g. Till fault confirmed" />
      </Field>
    </Modal>
  );
};

// ── Charge a shortage to the cashier ─────────────────────────────────────────
const ChargeModal = ({ shift, onClose, onDone }) => {
  const short = r2(Math.abs(shift.cashVariance));
  const [form, setForm] = useState({ amount: String(short), recoverBy: "cash", employee: "", installment: "", note: "" });
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const { data: staff } = useQuery({ queryKey: ["inv-shortage-staff"], queryFn: () => inventoryApi.shortageStaff(), staleTime: 5 * 60_000 });
  const employees = useMemo(() => staff?.employees ?? [], [staff]);
  const employeeOptions = useMemo(() => employees.map((e) => ({ value: e._id, label: `${e.name}${e.employeeNumber ? ` · ${e.employeeNumber}` : ""}` })), [employees]);
  // the employee whose name matches the cashier's, picked for them when switching to salary
  const guess = useMemo(() => {
    const n = String(shift.closedByName || "").toLowerCase().split(/\s+/).filter(Boolean);
    return employees.find((e) => n.length && n.every((w) => e.name.toLowerCase().includes(w)))?._id || "";
  }, [employees, shift.closedByName]);
  const payroll = form.recoverBy === "payroll";

  const submit = async (e) => {
    e?.preventDefault();
    const amount = r2(form.amount);
    if (!(amount > 0)) { toast.error("Enter the amount to charge"); return; }
    if (amount > short + 0.005) { toast.error(`The shift was ${kes(short)} short`); return; }
    if (payroll && !Number.isInteger(amount)) { toast.error("Salary deductions are in whole shillings"); return; }
    if (payroll && !form.employee) { toast.error("Choose the employee"); return; }
    if (!form.note.trim()) { toast.error("Note how this was agreed"); return; }
    setBusy(true);
    try {
      await inventoryApi.chargeShortage(shift._id, {
        amount,
        staffUser: shift.closedBy?._id || undefined,
        staffName: shift.closedByName,
        recoverBy: form.recoverBy,
        ...(payroll ? { employee: form.employee, installment: form.installment ? Number(form.installment) : null } : {}),
        note: form.note.trim(),
      });
      toast.success(`Charged ${kes(amount)} to ${shift.closedByName}`);
      onDone();
      onClose();
    } catch (err) {
      toast.error(apiError(err, "Could not charge it"));
    } finally { setBusy(false); }
  };

  return (
    <Modal
      title={`Charge to staff · ${shift.sessionNumber}`}
      onClose={onClose}
      footer={<>
        <button type="button" onClick={onClose} className={footerBtn}>Cancel</button>
        <button type="submit" form="inv-shortage-charge-form" disabled={busy} className={footerPrimary}><FaUserTag size={10} /> {busy ? "Saving…" : "Charge"}</button>
      </>}
    >
      <form id="inv-shortage-charge-form" onSubmit={submit} className="space-y-2">
        <div className="flex flex-wrap items-center gap-1">
          <ListToolbar.Stat label="Short by" value={kes(short)} tone="bad" />
          <ListToolbar.Stat label="Closed by" value={shift.closedByName} />
          {shift.reasonLabel && <ListToolbar.Stat label="Reason" value={shift.reasonLabel} />}
        </div>
        <div className="grid grid-cols-2 gap-x-3 gap-y-2">
          <Field label="Amount to charge" required>
            <CurrencyInput autoFocus value={form.amount} onChange={(e) => set("amount", e.target.value)} />
          </Field>
          <Field label="Paid back" required>
            <AppSelect
              value={form.recoverBy}
              onChange={(v) => setForm((f) => ({ ...f, recoverBy: v || "cash", employee: v === "payroll" ? (f.employee || guess) : f.employee }))}
              options={[{ value: "cash", label: "In cash / M-Pesa" }, ...(staff?.payroll ? [{ value: "payroll", label: "From salary (payroll)" }] : [])]}
              size="sm"
            />
          </Field>
          {payroll && <>
            <Field label="Employee" required>
              <AppSelect value={form.employee} onChange={(v) => set("employee", v ?? "")} options={employeeOptions} placeholder="Whose salary" searchable size="sm" />
            </Field>
            <Field label="Most per pay run (KES)">
              <CurrencyInput value={form.installment} onChange={(e) => set("installment", e.target.value)} placeholder="Blank = all next run" />
            </Field>
          </>}
          <Field label="How it was agreed" required className="col-span-2">
            <TextArea minRows={2} maxLength={1000} value={form.note} onChange={(e) => set("note", e.target.value)} placeholder="e.g. Jane agreed in writing on 2 Jan; signed form on file" />
          </Field>
        </div>
        <p className="text-[11px] text-slate-500">
          Moves it from the company's loss (5020) to Staff Till Shortages (1285). {payroll ? "It comes off their next payroll runs as a deduction, cleared when each run is approved." : "Record what they pay back from Staff Shortages."}
          {" "}Charge staff only where the law and their contract allow it.
        </p>
      </form>
    </Modal>
  );
};

// ── Pay back in cash ─────────────────────────────────────────────────────────
const RepayModal = ({ charge, onClose, onDone }) => {
  const [form, setForm] = useState({ amount: String(charge.remaining), cashbookAccountId: "", date: todayISO(), reference: "" });
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const { data: cashbooks = [] } = useQuery({ queryKey: ["inv-shortage-cashbooks"], queryFn: () => inventoryApi.shortageCashbooks(), staleTime: 10 * 60_000 });
  const options = useMemo(() => cashbooks.map((a) => ({ value: a._id, label: `${a.code} · ${a.name}` })), [cashbooks]);
  const submit = async (e) => {
    e?.preventDefault();
    const amount = r2(form.amount);
    if (!(amount > 0)) { toast.error("Enter an amount above zero"); return; }
    if (amount > charge.remaining + 0.005) { toast.error(`Only ${kes(charge.remaining)} is still owed`); return; }
    if (!form.cashbookAccountId) { toast.error("Pick the account the money went into"); return; }
    setBusy(true);
    try {
      await inventoryApi.repayShortage(charge._id, { amount, cashbookAccountId: form.cashbookAccountId, date: form.date, reference: form.reference.trim() });
      toast.success("Repayment recorded");
      onDone();
      onClose();
    } catch (err) {
      toast.error(apiError(err, "Could not record it"));
    } finally { setBusy(false); }
  };
  return (
    <Modal
      title={`Paid back · ${charge.chargeNumber}`}
      onClose={onClose}
      footer={<>
        <button type="button" onClick={onClose} className={footerBtn}>Cancel</button>
        <button type="submit" form="inv-shortage-repay-form" disabled={busy} className={footerPrimary}><FaMoneyBillWave size={10} /> {busy ? "Posting…" : "Record repayment"}</button>
      </>}
    >
      <form id="inv-shortage-repay-form" onSubmit={submit} className="grid grid-cols-2 gap-x-3 gap-y-2">
        <div className="col-span-2 flex flex-wrap items-center gap-1">
          <ListToolbar.Stat label="Staff" value={charge.staffName} />
          <ListToolbar.Stat label="Still owed" value={kes(charge.remaining)} tone="warn" />
        </div>
        <Field label="Amount" required><CurrencyInput autoFocus value={form.amount} onChange={(e) => set("amount", e.target.value)} /></Field>
        <Field label="Date" required><input type="date" className={inputClass} value={form.date} max={todayISO()} onChange={(e) => set("date", e.target.value)} /></Field>
        <Field label="Received into" required className="col-span-2">
          <AppSelect value={form.cashbookAccountId} onChange={(v) => set("cashbookAccountId", v ?? "")} options={options} placeholder="Cash, bank or M-Pesa account" searchable size="sm" />
        </Field>
        <Field label="Reference" className="col-span-2">
          <input className={inputClass} value={form.reference} onChange={(e) => set("reference", e.target.value)} placeholder="M-Pesa code / receipt no." />
        </Field>
      </form>
    </Modal>
  );
};

// ── Reason prompt (cancel a charge, void a repayment) ────────────────────────
const ReasonModal = ({ title, text, action, onSubmit, onClose }) => {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!reason.trim()) { toast.error("Enter the reason"); return; }
    setBusy(true);
    try { await onSubmit(reason.trim()); onClose(); }
    catch (err) { toast.error(apiError(err, "Could not do that")); }
    finally { setBusy(false); }
  };
  return (
    <Modal
      title={title}
      onClose={onClose}
      size="sm"
      footer={<>
        <button type="button" onClick={onClose} className={footerBtn}>Back</button>
        <button type="button" onClick={submit} disabled={busy || !reason.trim()} className={footerDanger}>{busy ? "Working…" : action}</button>
      </>}
    >
      <p className="mb-2 text-xs text-slate-700">{text}</p>
      <Field label="Reason" required>
        <TextArea autoFocus minRows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </Modal>
  );
};

// ── One charge: what was got back, and how ───────────────────────────────────
const ChargeDetailModal = ({ chargeId, canDecide, canCollect, onClose, onChanged }) => {
  const [sub, setSub] = useState(null);
  const { data: c, refetch } = useQuery({ queryKey: ["inv-shortage-charge", chargeId], queryFn: () => inventoryApi.getShortageCharge(chargeId), staleTime: 0 });
  const { data: staff } = useQuery({ queryKey: ["inv-shortage-staff"], queryFn: () => inventoryApi.shortageStaff(), staleTime: 5 * 60_000, enabled: canDecide });
  const [edit, setEdit] = useState(null);
  const changed = () => { refetch(); onChanged(); };
  const saveRecovery = async () => {
    try {
      await inventoryApi.updateShortageCharge(chargeId, { recoverBy: edit.recoverBy, employee: edit.employee || undefined, installment: edit.installment ? Number(edit.installment) : null });
      toast.success("Saved");
      setEdit(null);
      changed();
    } catch (err) { toast.error(apiError(err, "Could not save")); }
  };
  const employeeOptions = useMemo(() => (staff?.employees ?? []).map((e) => ({ value: e._id, label: `${e.name}${e.employeeNumber ? ` · ${e.employeeNumber}` : ""}` })), [staff]);
  const open = c?.status === "open";

  return (
    <Modal title={`Staff shortage · ${c?.chargeNumber || "…"}`} onClose={onClose} wide
      footer={<>
        {canCollect && open && Number(c.recovered || 0) < 0.005 && (
          <button type="button" onClick={() => setSub("cancel")} className={footerBtn}>Cancel the charge</button>
        )}
        {canCollect && open && <button type="button" onClick={() => setSub("repay")} className={footerPrimary}><FaMoneyBillWave size={10} /> Paid back</button>}
        <button type="button" onClick={onClose} className={footerBtn}>Close</button>
      </>}
    >
      {!c ? <p className="text-xs text-slate-500">Loading…</p> : (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1">
            <ListToolbar.Stat label="Staff" value={c.staffName} />
            <ListToolbar.Stat label="Shift" value={c.sessionNumber} />
            <ListToolbar.Stat label="Charged" value={kes(c.amount)} />
            <ListToolbar.Stat label="Paid back" value={kes(c.recovered)} />
            <ListToolbar.Stat label="Still owed" value={kes(c.remaining)} tone={c.remaining > 0 ? "warn" : "neutral"} />
            <Pill tone={c.status === "open" ? "amber" : c.status === "recovered" ? "green" : "slate"}>{c.status === "open" ? "Owed" : c.status}</Pill>
          </div>
          <Section title="How it is got back" right={canDecide && open && !edit && (
            <button type="button" onClick={() => setEdit({ recoverBy: c.recoverBy, employee: c.employee?._id || "", installment: c.installment ?? "" })} className="text-[11px] font-bold text-[#0B3B2E] hover:underline">Change</button>
          )}>
            {edit ? (
              <div className="grid grid-cols-3 gap-2">
                <Field label="Paid back">
                  <AppSelect value={edit.recoverBy} onChange={(v) => setEdit((x) => ({ ...x, recoverBy: v || "cash" }))} size="sm"
                    options={[{ value: "cash", label: "In cash / M-Pesa" }, ...(staff?.payroll ? [{ value: "payroll", label: "From salary (payroll)" }] : [])]} />
                </Field>
                {edit.recoverBy === "payroll" && <>
                  <Field label="Employee"><AppSelect value={edit.employee} onChange={(v) => setEdit((x) => ({ ...x, employee: v ?? "" }))} options={employeeOptions} searchable size="sm" /></Field>
                  <Field label="Most per pay run"><CurrencyInput value={edit.installment} onChange={(e) => setEdit((x) => ({ ...x, installment: e.target.value }))} placeholder="Blank = all" /></Field>
                </>}
                <div className="col-span-3 flex justify-end gap-2">
                  <button type="button" onClick={() => setEdit(null)} className={footerBtn}>Cancel</button>
                  <button type="button" onClick={saveRecovery} className={footerPrimary}>Save</button>
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-700">
                {c.recoverBy === "payroll"
                  ? `From ${c.employee ? `${c.employee.surname} ${c.employee.otherNames}` : "the employee"}'s salary${c.installment ? `, at most ${kes(c.installment)} per pay run` : ", all in the next pay run"}.`
                  : "In cash, bank or M-Pesa, recorded here."}
                {c.note && <span className="block text-slate-500">Agreed: {c.note}</span>}
                {c.status === "cancelled" && <span className="block text-red-700">Cancelled: {c.cancelReason}</span>}
              </p>
            )}
          </Section>
          <Section title="Paid back" bodyClass="p-0">
            {!c.recoveries?.length ? <p className="px-3 py-2 text-xs text-slate-600">Nothing yet.</p> : (
              <table className={smallTable}>
                <thead className={smallHead}>
                  <tr>
                    <th className="w-24 px-2 py-1 text-left">Date</th>
                    <th className="w-24 px-2 py-1 text-left">No.</th>
                    <th className="px-2 py-1 text-left">How</th>
                    <th className="w-28 px-2 py-1 text-right">Amount</th>
                    <th className="w-10 px-2 py-1" />
                  </tr>
                </thead>
                <tbody>
                  {c.recoveries.map((r) => (
                    <tr key={r._id} className="border-t border-slate-100">
                      <td className="px-2 py-1 text-slate-700">{fmtDateShort(r.date)}</td>
                      <td className="truncate px-2 py-1 font-semibold text-slate-900">{r.recoveryNumber}{r.status === "voided" && <span className="ml-1"><Pill tone="red" title={r.voidReason}>Voided</Pill></span>}</td>
                      <td className="truncate px-2 py-1 text-slate-700">{r.kind === "payroll" ? `Salary · ${r.periodLabel}` : `${r.accountName}${r.reference ? ` · ${r.reference}` : ""}`}</td>
                      <td className={`px-2 py-1 text-right font-semibold tabular-nums ${r.status === "voided" ? "text-slate-400 line-through" : "text-slate-900"}`}>{fmtAmt(r.amount)}</td>
                      <td className="px-1 py-0.5 text-right">
                        {canCollect && r.kind === "cash" && r.status === "confirmed" && (
                          <button type="button" title="Void repayment" onClick={() => setSub({ voidRec: r })} className={actionBtnDanger}><FaBan size={10} /></button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Section>
        </div>
      )}
      {sub === "repay" && c && <RepayModal charge={c} onClose={() => setSub(null)} onDone={changed} />}
      {sub === "cancel" && c && (
        <ReasonModal title={`Cancel ${c.chargeNumber}`} action="Cancel the charge" onClose={() => setSub(null)}
          text={`${c.staffName} no longer owes ${kes(c.amount)}; it goes back to being the company's loss.`}
          onSubmit={async (reason) => { await inventoryApi.cancelShortageCharge(c._id, reason); toast.success("Charge cancelled"); changed(); }} />
      )}
      {sub?.voidRec && (
        <ReasonModal title={`Void ${sub.voidRec.recoveryNumber}`} action="Void" onClose={() => setSub(null)}
          text={`${kes(sub.voidRec.amount)} goes back on what ${c.staffName} owes, and its journal is reversed.`}
          onSubmit={async (reason) => { await inventoryApi.voidShortageRepayment(sub.voidRec._id, reason); toast.success("Repayment voided"); changed(); }} />
      )}
    </Modal>
  );
};

// ── Page ──────────────────────────────────────────────────────────────────────
const InvTillShortages = ({ mode = "differences" }) => {
  const company = useSelector(selectCurrentCompany);
  const currentUser = useSelector(selectCurrentUser);
  const business = activeBusinessId(company);
  const canDecide = hasCompanyPermission(currentUser, company, "pos-shortages", "decide", "inventory");
  const canCollect = hasCompanyPermission(currentUser, company, "pos-shortages", "collect", "inventory");
  const isCharges = mode === "charges";
  const NS = isCharges ? CHARGES_NS : DIFF_NS;

  const [filters, setFilters] = useTabState(`${NS}:filters`, defaultFilters);
  const [page, setPage] = useTabState(`${NS}:page`, 1);
  const [pageSize, setPageSize] = useTabState(`${NS}:pageSize`, NS_PAGE_SIZE);
  const [modal, setModal] = useState(null);
  const [printing, setPrinting] = useState(false);
  const setF = useCallback((k, v) => setFilters((p) => ({ ...p, [k]: v })), [setFilters]);
  const search = useDebounce(filters.search, 350);
  const view = isCharges ? "charges" : filters.view === "cashiers" ? "cashiers" : "shifts";
  useChangeEffect(() => setPage(1), [view, filters.kind, filters.decision, filters.from, filters.to, filters.status, search, pageSize]);

  const params = useMemo(() => {
    if (!business) return null;
    const range = { from: filters.from || undefined, to: filters.to || undefined };
    if (view === "charges") return { business, view, status: filters.status || undefined, search: search || undefined, ...range, page, limit: pageSize };
    if (view === "cashiers") return { business, view, ...range };
    return { business, view, kind: filters.kind || undefined, decision: filters.decision || undefined, ...range, page, limit: pageSize };
  }, [business, view, filters.kind, filters.decision, filters.from, filters.to, filters.status, search, page, pageSize]);
  const fetchPage = useCallback(({ business: _b, view: v, ...p }, opts) => {
    const fn = v === "charges" ? inventoryPages.shortageCharges : v === "cashiers" ? inventoryPages.cashDiffByCashier : inventoryPages.cashDifferences;
    return fn(p, opts).then(toPage);
  }, []);
  const onError = useCallback(() => toast.error("Could not load till differences"), []);
  const { rows, total, pages, meta: summary, loading, reload, prefetchPage } = usePagedList(`${NS}:${view}`, params, fetchPage, { onError });

  const renderShift = useCallback((s) => (
    <>
      <td className={`${cell} text-slate-600`}>{fmtWhen(s.closedAt)}</td>
      <td className={`${cell} truncate font-bold text-slate-900`} title={[s.till?.name, s.location?.name].filter(Boolean).join(" · ") || undefined}>{s.sessionNumber}</td>
      <td className={`${cell} truncate normal-case`}>
        <span className="font-semibold text-slate-900">{s.closedByName}</span>
        {s.till?.name && <span className="ml-1.5 text-slate-500">· {s.till.name}</span>}
      </td>
      <td className={`${cell} text-right tabular-nums text-slate-700`}>{fmtAmt(s.expectedCash)}</td>
      <td className={`${cell} text-right tabular-nums text-slate-700`} title={(s.countAttempts || []).length > 1 ? `Counts: ${s.countAttempts.map((c) => fmtAmt(c.total)).join(" → ")}` : undefined}>
        {fmtAmt(s.closingFloat)}{(s.countAttempts || []).length > 1 && <span className="ml-1 text-[9px] font-bold text-amber-700">×{s.countAttempts.length}</span>}
      </td>
      <td className={`${cell} text-right font-bold tabular-nums ${s.cashVariance < 0 ? "text-red-700" : "text-amber-700"}`}>{s.cashVariance < 0 ? "−" : "+"}{fmtAmt(Math.abs(s.cashVariance))}</td>
      <td className={`${cell} truncate normal-case text-slate-700`} title={[s.reasonLabel, s.varianceNote, s.varianceApprovedByName && `approved by ${s.varianceApprovedByName}`].filter(Boolean).join(" · ") || undefined}>
        {s.reasonLabel || (s.beyondGap ? "-" : <span className="text-slate-400">Within the gap</span>)}
        {s.varianceNote && <span className="ml-1 text-slate-500">· {s.varianceNote}</span>}
      </td>
      <td className={`${cellLast} normal-case`}><DecisionPill s={s} /></td>
    </>
  ), []);
  const renderCashier = useCallback((c) => (
    <>
      <td className={`${cell} truncate font-semibold normal-case text-slate-900`}>{c.name}</td>
      <td className={`${cell} text-right tabular-nums text-slate-700`}>{c.shifts}</td>
      <td className={`${cell} text-right tabular-nums text-slate-700`}>{c.shortCount || "-"}</td>
      <td className={`${cell} text-right font-semibold tabular-nums ${c.shortTotal > 0 ? "text-red-700" : "text-slate-700"}`}>{money(c.shortTotal)}</td>
      <td className={`${cell} text-right tabular-nums ${c.shortRate >= 20 ? "font-bold text-red-700" : "text-slate-700"}`}>{c.shortRate ? `${c.shortRate}%` : "-"}</td>
      <td className={`${cell} text-right tabular-nums text-slate-700`}>{c.overCount || "-"}</td>
      <td className={`${cell} text-right tabular-nums text-slate-700`}>{money(c.overTotal)}</td>
      <td className={`${cell} text-right tabular-nums ${c.beyondCount > 1 ? "font-bold text-red-700" : "text-slate-700"}`}>{c.beyondCount || "-"}</td>
      <td className={`${cell} text-slate-600`}>{c.lastShortAt ? fmtDateShort(c.lastShortAt) : "-"}</td>
      <td className={`${cellLast} text-right font-bold tabular-nums text-slate-900`}>{money(c.stillOwed)}</td>
    </>
  ), []);
  const renderCharge = useCallback((c) => (
    <>
      <td className={`${cell} text-slate-600`}>{fmtDateShort(c.chargedAt)}</td>
      <td className={`${cell} truncate font-bold text-slate-900`}>
        {c.chargeNumber}{c.status === "cancelled" && <span className="ml-1.5"><Pill tone="slate" title={c.cancelReason}>Cancelled</Pill></span>}
        {c.status === "recovered" && <span className="ml-1.5"><Pill tone="green">Recovered</Pill></span>}
      </td>
      <td className={`${cell} truncate font-semibold normal-case text-slate-900`}>{c.staffName}</td>
      <td className={`${cell} text-slate-700`}>{c.sessionNumber}</td>
      <td className={`${cell} truncate normal-case text-slate-700`}>
        {c.recoverBy === "payroll" ? `Salary${c.installment ? ` · ${fmtAmt(c.installment)}/run` : ""}${c.employeeName ? ` · ${c.employeeName}` : ""}` : "Cash / M-Pesa"}
      </td>
      <td className={`${cell} text-right tabular-nums text-slate-700`}>{fmtAmt(c.amount)}</td>
      <td className={`${cell} text-right tabular-nums text-slate-700`}>{money(c.recovered)}</td>
      <td className={`${cellLast} text-right font-bold tabular-nums ${c.remaining > 0 && c.status === "open" ? "text-red-700" : "text-slate-900"}`}>{c.status === "cancelled" ? "-" : money(c.remaining)}</td>
    </>
  ), []);

  const renderActions = useCallback((row) => {
    if (view === "charges") return (
      <div className="flex items-center justify-end gap-0.5">
        {canCollect && row.status === "open" && <button type="button" title="Paid back" onClick={() => setModal({ kind: "repay", charge: row })} className={actionBtn}><FaMoneyBillWave size={12} /></button>}
        <button type="button" title="Details" onClick={() => setModal({ kind: "charge", id: row._id })} className={actionBtn}><FaFileInvoice size={12} /></button>
      </div>
    );
    if (view === "cashiers") return null;
    const decidable = canDecide && row.cashVariance < 0 && row.varianceDecision !== "charged";
    return (
      <div className="flex items-center justify-end gap-0.5">
        {decidable && <button type="button" title="Charge to the cashier" onClick={() => setModal({ kind: "chargeShift", shift: row })} className={actionBtn}><FaUserTag size={12} /></button>}
        {decidable && row.varianceDecision === "pending" && <button type="button" title="Write off (company's loss)" onClick={() => setModal({ kind: "writeOff", shift: row })} className={actionBtn}><FaCheck size={11} /></button>}
        {row.charge && <button type="button" title="The charge" onClick={() => setModal({ kind: "charge", id: row.charge._id })} className={actionBtn}><FaFileInvoice size={12} /></button>}
      </div>
    );
  }, [view, canDecide, canCollect]);

  const rangeText = filters.from || filters.to ? `${filters.from ? fmtDateShort(filters.from) : "Start"} to ${filters.to ? fmtDateShort(filters.to) : "today"}` : "All dates";
  const print = async () => {
    setPrinting(true);
    const fetcher = view === "charges" ? inventoryPages.shortageCharges : view === "cashiers" ? inventoryPages.cashDiffByCashier : inventoryPages.cashDifferences;
    const pg = await fetchAllForPrint(fetcher, (({ business: _b, view: _v, ...p }) => p)(params));
    setPrinting(false);
    if (!pg) return;
    const common = { kicker: "Point of Sale", subtitle: rangeText, company, rows: pg.data };
    if (view === "charges") {
      printInvList({
        ...common, title: "Till shortages charged to staff",
        summaryItems: [["Still owed", kes(summary?.owed)], ["Open", String(summary?.open || 0)]],
        columns: [
          { label: "Charged", value: (c) => fmtDateShort(c.chargedAt) },
          { label: "Charge", bold: true, value: (c) => `${c.chargeNumber}${c.status === "cancelled" ? " (cancelled)" : ""}` },
          { label: "Staff", value: (c) => c.staffName },
          { label: "Shift", value: (c) => c.sessionNumber },
          { label: "Got back", value: (c) => (c.recoverBy === "payroll" ? "Salary" : "Cash") },
          { label: "Charged (KES)", align: "right", value: (c) => fmtAmt(c.amount) },
          { label: "Paid back", align: "right", value: (c) => money(c.recovered) },
          { label: "Still owed (KES)", align: "right", bold: true, value: (c) => (c.status === "cancelled" ? "-" : money(c.remaining)), sum: (c) => (c.status === "open" ? c.remaining : 0), format: fmtAmt },
        ],
        noun: ["charge", "charges"],
      });
    } else if (view === "cashiers") {
      printInvList({
        ...common, title: "Till differences by cashier",
        columns: [
          { label: "Cashier", bold: true, value: (c) => c.name },
          { label: "Shifts", align: "right", value: (c) => String(c.shifts) },
          { label: "Short", align: "right", value: (c) => String(c.shortCount || 0) },
          { label: "Short by (KES)", align: "right", value: (c) => money(c.shortTotal), sum: (c) => c.shortTotal, format: fmtAmt },
          { label: "% short", align: "right", value: (c) => `${c.shortRate}%` },
          { label: "Over by (KES)", align: "right", value: (c) => money(c.overTotal), sum: (c) => c.overTotal, format: fmtAmt },
          { label: "Beyond the gap", align: "right", value: (c) => String(c.beyondCount || 0) },
          { label: "Still owes (KES)", align: "right", bold: true, value: (c) => money(c.stillOwed), sum: (c) => c.stillOwed, format: fmtAmt },
        ],
        noun: ["cashier", "cashiers"],
      });
    } else {
      printInvList({
        ...common, title: "Till cash differences",
        summaryItems: [["Short", kes(summary?.shortTotal)], ["Over", kes(summary?.overTotal)], ["Waiting", String(summary?.pendingCount || 0)]],
        columns: [
          { label: "Closed", value: (s) => fmtWhen(s.closedAt) },
          { label: "Shift", bold: true, value: (s) => s.sessionNumber },
          { label: "Closed by", value: (s) => s.closedByName },
          { label: "Expected", align: "right", value: (s) => fmtAmt(s.expectedCash) },
          { label: "Counted", align: "right", value: (s) => fmtAmt(s.closingFloat) },
          { label: "Difference (KES)", align: "right", bold: true, value: (s) => `${s.cashVariance < 0 ? "−" : "+"}${fmtAmt(Math.abs(s.cashVariance))}`, sum: (s) => s.cashVariance, format: fmtAmt },
          { label: "Reason", value: (s) => [cashDiffReasonLabel(s.varianceReason), s.varianceNote].filter(Boolean).join(": ") },
          { label: "Decision", value: (s) => (s.cashVariance > 0 ? "Over" : { pending: "Waiting", charged: "Charged to staff", written_off: "Written off" }[s.varianceDecision] || "") },
        ],
        noun: ["shift", "shifts"],
      });
    }
  };

  const hasFilters = !!(filters.from || filters.to || (isCharges ? (filters.status || filters.search) : (filters.kind || filters.decision)));
  const columns = view === "charges" ? CHARGE_COLUMNS : view === "cashiers" ? CASHIER_COLUMNS : SHIFT_COLUMNS;
  const resetFilters = () => setFilters((p) => ({ ...defaultFilters(), view: p.view }));

  return (
    <InventoryShell>
      <ListToolbar className="mb-1">
        {view === "shifts" && summary && (
          <>
            <ListToolbar.Stat label="Short" value={kes(summary.shortTotal)} tone={summary.shortTotal > 0 ? "bad" : "neutral"} />
            <ListToolbar.Stat label="Over" value={kes(summary.overTotal)} />
            <ListToolbar.Stat label="Waiting for a decision" value={summary.pendingCount} tone={summary.pendingCount ? "warn" : "neutral"}
              onClick={() => setF("decision", filters.decision === "pending" ? "" : "pending")} active={filters.decision === "pending"} />
          </>
        )}
        {view === "charges" && summary && (
          <>
            <ListToolbar.Stat label="Still owed" value={kes(summary.owed)} tone={summary.owed > 0 ? "warn" : "neutral"} />
            <ListToolbar.Stat label="Open" value={summary.open} />
          </>
        )}
        {view === "cashiers" && <ListToolbar.Stat label="Cashiers" value={total} />}
        <ListToolbar.Divider />
        {!isCharges && <AppSelect value={filters.view} onChange={(v) => setF("view", v || "shifts")} options={VIEW_OPTIONS} compact />}
        {view === "shifts" && (
          <>
            <AppSelect value={filters.kind} onChange={(v) => setF("kind", v ?? "")} options={KIND_OPTIONS} compact />
            <AppSelect value={filters.decision} onChange={(v) => setF("decision", v ?? "")} options={DECISION_OPTIONS} compact />
          </>
        )}
        {isCharges && (
          <>
            <ListToolbar.Input width="w-[170px]" placeholder="Staff, charge or shift…" value={filters.search} onChange={(e) => setF("search", e.target.value)} />
            <AppSelect value={filters.status} onChange={(v) => setF("status", v ?? "")} options={CHARGE_STATUS_OPTIONS} compact />
          </>
        )}
        <ListToolbar.DateRange from={filters.from} to={filters.to} onChange={({ from, to }) => setFilters((p) => ({ ...p, from, to }))} />
        {hasFilters && <ListToolbar.Button onClick={resetFilters} icon={FaRedoAlt} variant="dark">Reset</ListToolbar.Button>}
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={reload} icon={FaRedoAlt} variant="outline" iconClassName={loading ? "animate-spin" : ""}>Refresh</ListToolbar.Button>
        <ListToolbar.Button onClick={print} icon={FaPrint} variant="outline" disabled={printing || !total}>{printing ? "Preparing…" : "Print"}</ListToolbar.Button>
      </ListToolbar>

      <div className="flex min-h-0 flex-1 flex-col border border-slate-200 bg-white shadow-sm">
        <MilikTable
          columns={columns}
          rows={rows}
          rowKey={view === "cashiers" ? "key" : "_id"}
          loading={loading && rows.length === 0}
          refreshing={loading && rows.length > 0}
          tableFixed
          minWidth="1000px"
          actionsWidth={view === "cashiers" ? undefined : "84px"}
          empty={view === "charges"
            ? (hasFilters ? "No charges match these filters." : "No shortages have been charged to staff.")
            : hasFilters ? "No shifts match these filters." : "Every shift so far closed with the drawer matching the till."}
          renderRow={view === "charges" ? renderCharge : view === "cashiers" ? renderCashier : renderShift}
          renderActions={view === "cashiers" ? undefined : renderActions}
        />
        {view !== "cashiers" && (
          <PaginationBar
            page={page}
            pages={pages}
            total={total}
            label={view === "charges" ? "charges" : "shifts"}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
            loading={loading}
            onPrefetch={prefetchPage}
          />
        )}
      </div>

      {modal?.kind === "writeOff" && <WriteOffModal shift={modal.shift} onClose={() => setModal(null)} onDone={reload} />}
      {modal?.kind === "chargeShift" && <ChargeModal shift={modal.shift} onClose={() => setModal(null)} onDone={reload} />}
      {modal?.kind === "repay" && <RepayModal charge={modal.charge} onClose={() => setModal(null)} onDone={reload} />}
      {modal?.kind === "charge" && <ChargeDetailModal chargeId={modal.id} canDecide={canDecide} canCollect={canCollect} onClose={() => setModal(null)} onChanged={reload} />}
    </InventoryShell>
  );
};

export default InvTillShortages;
