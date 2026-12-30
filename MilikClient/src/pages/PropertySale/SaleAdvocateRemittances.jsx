import React, { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSelector } from "react-redux";
import { Link } from "react-router-dom";
import { FaMoneyCheckAlt, FaRedoAlt, FaHistory } from "react-icons/fa";
import { toast } from "react-toastify";
import PropertySaleShell from "./PropertySaleShell";
import SaleFilterBar from "./SaleFilterBar";
import PaginationBar from "../../components/PaginationBar";
import Modal from "../../components/common/Modal";
import { saleApi, fmtKES, todayISO } from "../../services/propertySaleApi";
import { useTabState } from "../../hooks/useTabState";
import AppSelect from "../../components/common/AppSelect";
import MilikTable from "../../components/common/MilikTable";
import { inputClass, labelClass } from "../../utils/formStyles";
import { useTerms } from "../../hooks/useTerm";
import SaleRecordPicker from "./SaleRecordPicker";
import SaleAdvocateTrustPosition from "./SaleAdvocateTrustPosition";
import TextArea from "../../components/common/TextArea";

const PAGE_SIZE = 50;

const outstandingColumns = [
  { label: "Owner" }, { label: "Voucher" }, { label: "Due" }, { label: "Amount", align: "right" },
  { label: "Outstanding", align: "right" },
];

const renderOutstandingRow = (row) => (
  <>
    <td className="px-3 py-1.5 border-r border-gray-100 text-slate-700">
      {row.owner?.fullName || "—"}
      {row.projectName ? <span className="ml-1 text-[10px] text-slate-400">· {row.projectName}</span> : null}
    </td>
    <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">
      <span className="font-mono text-xs">{row.voucherNo || "—"}</span>
      {row.narration ? <span className="ml-1 text-[11px] text-slate-400">{row.narration}</span> : (row.payeeName ? <span className="ml-1 text-[11px] text-slate-400">Paid to {row.payeeName}</span> : null)}
    </td>
    <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">{row.dueDate ? new Date(row.dueDate).toLocaleDateString() : "—"}</td>
    <td className="px-3 py-1.5 border-r border-gray-100 text-right font-mono text-slate-500">{fmtKES(row.amount)}</td>
    <td className="px-3 py-1.5 text-right font-mono font-black text-[#0B3B2E]">{fmtKES(row.outstanding)}</td>
  </>
);

const blankRechargeForm = { amount: "", date: todayISO(), cashbook: "", reference: "", notes: "", source: "owner_trust", deal: "" };

const PAID_FROM = [
  { value: "owner_trust", label: "Owner's trust money" },
  { value: "direct", label: "Paid separately" },
];

// Where the advocate took the money from. Normally the owner's trust money on one of their deals — that
// also lowers what's held in trust for that deal and what's still owed to the owner.
function PaidFromFields({ form, setForm, ownerId }) {
  const T = useTerms("saleDeal");
  return (
    <div className="grid grid-cols-2 gap-2">
      <AppSelect label="Paid from" required value={form.source} onChange={(v) => setForm((p) => ({ ...p, source: v || "owner_trust", deal: v === "direct" ? "" : p.deal }))} options={PAID_FROM} size="sm" />
      {form.source === "owner_trust" ? (
        <SaleRecordPicker
          kind="deal"
          label={`${T.saleDeal} whose trust money was used`}
          required
          value={form.deal}
          onChange={(v) => setForm((p) => ({ ...p, deal: v || "" }))}
          params={{ ownerId }}
          size="sm"
        />
      ) : (
        <p className="self-end pb-1 text-[10px] text-slate-500">Not from trust — only the recoverable balance is cleared.</p>
      )}
    </div>
  );
}

const paidFromProblem = (form) => (form.source === "owner_trust" && !form.deal ? "Pick the deal whose trust money the advocate used" : null);
const paidFromPayload = (form) => ({ source: form.source, ...(form.source === "owner_trust" && { deal: form.deal }) });
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// Splits one lump sum across several vouchers, oldest-due-first, each capped at its own outstanding —
// same "oldest first" idiom this module already uses for matching a deposit-only commission receipt
// (depositOnlyService.js). `vouchers` is assumed already sorted oldest-due-first (the outstanding list
// this page shows already is, server-side).
const splitAllocations = (vouchers, totalAmount) => {
  let left = round2(totalAmount);
  const allocations = [];
  for (const v of vouchers) {
    if (left <= 0.005) break;
    const take = round2(Math.min(v.outstanding, left));
    if (take <= 0) continue;
    allocations.push({ voucher: v, amount: take });
    left = round2(left - take);
  }
  return { allocations, unallocated: left };
};

// One voucher at a time — the backend endpoint itself supports settling several vouchers in one
// remittance (allocations is an array); see RemitMultipleModal below for that case (one cheque covering
// several outstanding vouchers for the same owner).
function RemitVoucherModal({ voucher, cashbookOptions, saving, onClose, onSubmit }) {
  const [form, setForm] = useState({ ...blankRechargeForm, amount: String(voucher.outstanding) });
  return (
    <Modal
      title={`Remit — ${voucher.voucherNo || "Recoverable Expense"}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="border border-slate-200 bg-white px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
          <button type="button" onClick={() => onSubmit(form)} disabled={saving} className="bg-[#0B3B2E] px-4 py-1.5 text-xs font-black text-white hover:bg-[#0A3127] disabled:opacity-60">
            {saving ? "Saving…" : "Confirm Remittance"}
          </button>
        </>
      }
    >
      <div className="mb-3 grid grid-cols-2 gap-px border border-slate-200 bg-slate-200 text-center">
        <div className="bg-slate-50 px-3 py-2">
          <div className="text-[9px] font-black uppercase tracking-wider text-slate-400">Owner</div>
          <div className="text-sm font-black text-slate-800">{voucher.owner?.fullName || "—"}</div>
        </div>
        <div className="bg-emerald-50 px-3 py-2">
          <div className="text-[9px] font-black uppercase tracking-wider text-emerald-600">Outstanding</div>
          <div className="text-sm font-black text-emerald-800">{fmtKES(voucher.outstanding)}</div>
        </div>
      </div>
      <div className="flex flex-col gap-3">
        <div>
          <label className={labelClass}>Amount to Remit Now</label>
          <input type="number" min="0" max={voucher.outstanding} value={form.amount} onChange={(e) => setForm((p) => ({ ...p, amount: e.target.value }))} className={inputClass} />
        </div>
        <div>
          <label className={labelClass}>Date</label>
          <input type="date" value={form.date} onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))} className={inputClass} />
        </div>
        <PaidFromFields form={form} setForm={setForm} ownerId={voucher.owner?._id} />
        <div>
          <AppSelect label="Received Into" value={form.cashbook} onChange={(v) => setForm((p) => ({ ...p, cashbook: v ?? "" }))} options={cashbookOptions} placeholder="Cashbook…" size="md" clearable />
        </div>
        <div>
          <label className={labelClass}>Reference</label>
          <input value={form.reference} onChange={(e) => setForm((p) => ({ ...p, reference: e.target.value }))} className={inputClass} placeholder="e.g. M-Pesa ref, EFT reference…" />
        </div>
        <div>
          <label className={labelClass}>Notes</label>
          <TextArea value={form.notes} onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))} />
        </div>
      </div>
    </Modal>
  );
}

// One cheque covering several outstanding vouchers for ONE owner — the advocate pays a single lump sum,
// which this splits oldest-due-first across the selected vouchers (each capped at its own outstanding),
// and posts as a single remittance with one allocation per voucher. The backend's own createRechargeRemittance
// already requires every allocation to belong to the same owner, so this is never offered across a mixed
// selection (see the `mixedOwners` check below, in the main component).
function RemitMultipleModal({ vouchers, owner, cashbookOptions, saving, onClose, onSubmit }) {
  const totalOutstanding = useMemo(() => round2(vouchers.reduce((s, v) => s + v.outstanding, 0)), [vouchers]);
  const [form, setForm] = useState({ ...blankRechargeForm, amount: String(totalOutstanding) });
  const { allocations, unallocated } = useMemo(
    () => splitAllocations(vouchers, Number(form.amount) || 0),
    [vouchers, form.amount]
  );

  return (
    <Modal
      title={`Remit ${vouchers.length} vouchers — ${owner?.fullName || "Owner"}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="border border-slate-200 bg-white px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
          <button type="button" onClick={() => onSubmit(form, allocations)} disabled={saving || !allocations.length || unallocated > 0.01} className="bg-[#0B3B2E] px-4 py-1.5 text-xs font-black text-white hover:bg-[#0A3127] disabled:opacity-60">
            {saving ? "Saving…" : "Confirm Remittance"}
          </button>
        </>
      }
    >
      <div className="mb-3 grid grid-cols-2 gap-px border border-slate-200 bg-slate-200 text-center">
        <div className="bg-slate-50 px-3 py-2">
          <div className="text-[9px] font-black uppercase tracking-wider text-slate-400">Owner</div>
          <div className="text-sm font-black text-slate-800">{owner?.fullName || "—"}</div>
        </div>
        <div className="bg-emerald-50 px-3 py-2">
          <div className="text-[9px] font-black uppercase tracking-wider text-emerald-600">Total Outstanding ({vouchers.length})</div>
          <div className="text-sm font-black text-emerald-800">{fmtKES(totalOutstanding)}</div>
        </div>
      </div>
      <div className="flex flex-col gap-3">
        <div>
          <label className={labelClass}>Amount Received (this cheque)</label>
          <input type="number" min="0" max={totalOutstanding} value={form.amount} onChange={(e) => setForm((p) => ({ ...p, amount: e.target.value }))} className={inputClass} />
        </div>
        <div>
          <label className={labelClass}>Date</label>
          <input type="date" value={form.date} onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))} className={inputClass} />
        </div>
        <PaidFromFields form={form} setForm={setForm} ownerId={owner?._id} />
        <div>
          <AppSelect label="Received Into" value={form.cashbook} onChange={(v) => setForm((p) => ({ ...p, cashbook: v ?? "" }))} options={cashbookOptions} placeholder="Cashbook…" size="md" clearable />
        </div>
        <div>
          <label className={labelClass}>Reference</label>
          <input value={form.reference} onChange={(e) => setForm((p) => ({ ...p, reference: e.target.value }))} className={inputClass} placeholder="e.g. cheque no., EFT reference…" />
        </div>
        <div>
          <label className={labelClass}>Notes</label>
          <TextArea value={form.notes} onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))} />
        </div>
        <div>
          <div className={labelClass}>How this will be allocated (oldest due date first)</div>
          <div className="max-h-48 overflow-y-auto border border-slate-200">
            {allocations.map(({ voucher, amount }) => (
              <div key={voucher.voucherId} className="flex items-center justify-between border-b border-slate-100 px-2 py-1 text-xs last:border-b-0">
                <span className="font-mono text-slate-600">{voucher.voucherNo}</span>
                <span className="font-black text-slate-800">{fmtKES(amount)}{amount < voucher.outstanding ? <span className="ml-1 font-normal text-amber-600">(partial of {fmtKES(voucher.outstanding)})</span> : null}</span>
              </div>
            ))}
            {vouchers.filter((v) => !allocations.some((a) => a.voucher.voucherId === v.voucherId)).map((v) => (
              <div key={v.voucherId} className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-2 py-1 text-xs italic text-slate-400 last:border-b-0">
                <span className="font-mono">{v.voucherNo}</span>
                <span>not reached by this amount</span>
              </div>
            ))}
          </div>
          {unallocated > 0.01 && (
            <div className="mt-1 text-[11px] font-bold text-amber-600">
              KES {unallocated.toLocaleString()} of this amount is more than the selected vouchers' outstanding — reduce it to match.
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

// What this advocate still owes Pink House for costs paid on an owner's behalf (a "sale_owner_expense"
// PaymentVoucher) — and a running history of what's already been remitted to recover it. Owner/broker/
// agency-commission payouts straight from trust are handled on their own pages (Owner Statements, Broker
// Commissions, Agency Commissions) — this page is single-purpose, not a general advocate-trust ledger.
const SaleAdvocateRemittances = () => {
  const T              = useTerms("saleAdvocate", "saleAdvocates");
  const queryClient    = useQueryClient();
  const currentCompany = useSelector((s) => s.company?.currentCompany);
  const biz = currentCompany?._id;

  const [advocateId, setAdvocateId] = useTabState("/sale/advocate-remittances:advocate", "");
  const [outstandingPage, setOutstandingPage] = useTabState("/sale/advocate-remittances:outstandingPage", 1);
  const [remitTarget, setRemitTarget] = useState(null);
  const [remitSaving, setRemitSaving] = useState(false);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [bulkRemitOpen, setBulkRemitOpen] = useState(false);
  const [bulkSaving, setBulkSaving] = useState(false);

  const { data: advocatesData } = useQuery({
    queryKey: ["sale-advocates-ref", biz],
    queryFn:  () => saleApi.listAdvocates({ business: biz, status: "active", limit: 500 }),
    enabled:  !!biz,
    staleTime: 60_000,
  });
  const advocateOptions = useMemo(
    () => (advocatesData?.data ?? []).map((a) => ({ value: a._id, label: a.firm ? `${a.fullName} (${a.firm})` : a.fullName })),
    [advocatesData]
  );
  // An advocate-scoped login only ever gets back their own single record (listAdvocates scopes it
  // server-side) — there's nothing to "choose", so auto-select it and show their firm as a plain label
  // instead of a dropdown they'd otherwise have to click every visit just to see their own remittances.
  useEffect(() => {
    if (advocateOptions.length === 1 && !advocateId) setAdvocateId(advocateOptions[0].value);
  }, [advocateOptions, advocateId, setAdvocateId]);

  const { data: cashbookAccounts } = useQuery({
    queryKey: ["sale-cashbook-accounts", biz],
    queryFn:  () => saleApi.listCashbookAccounts({ business: biz }),
    enabled:  !!biz,
    staleTime: 60_000,
  });
  const cashbookOptions = useMemo(() => (cashbookAccounts ?? []).map((a) => ({ value: a._id, label: a.name })), [cashbookAccounts]);

  const { data: outstandingData, isLoading: loadingOutstanding, isFetching: fetchingOutstanding } = useQuery({
    queryKey: ["sale-outstanding-recharges", biz, advocateId],
    queryFn:  () => saleApi.listOutstandingRecharges({ business: biz, advocate: advocateId }),
    enabled:  !!biz && !!advocateId,
    staleTime: 15_000,
  });
  // Memoized so the `[]` fallback (a fresh array every render while loading) doesn't change identity
  // on every render — selectedVouchers/pagedOutstanding below depend on this reference, not just its
  // contents, to avoid recomputing their own filters/slices needlessly.
  const outstandingRecharges = useMemo(() => outstandingData?.data ?? [], [outstandingData]);

  // Paginated client-side — listOutstandingRecharges has no server-side paging (the "outstanding > 0"
  // filter only resolves after joining against recharge remittances, so it can't cheaply skip/limit at
  // the DB level), and one advocate's full outstanding list is a manageable single fetch; this just
  // avoids rendering hundreds of rows into the DOM at once.
  const outstandingTotalPages = Math.max(1, Math.ceil(outstandingRecharges.length / PAGE_SIZE));
  const pagedOutstanding = useMemo(
    () => outstandingRecharges.slice((outstandingPage - 1) * PAGE_SIZE, outstandingPage * PAGE_SIZE),
    [outstandingRecharges, outstandingPage]
  );
  useEffect(() => {
    if (outstandingPage > outstandingTotalPages) setOutstandingPage(1);
  }, [outstandingPage, outstandingTotalPages, setOutstandingPage]);

  const invalidateRecharge = () => {
    queryClient.invalidateQueries({ queryKey: ["sale-outstanding-recharges", biz, advocateId] });
    queryClient.invalidateQueries({ queryKey: ["sale-recharge-remittances", biz, advocateId] });
    queryClient.invalidateQueries({ queryKey: ["sale-advocate-trust-position", advocateId] });
  };

  // Selection is keyed by voucherId and cleared whenever the underlying list changes shape (a different
  // advocate chosen, or a remittance just posted and the list refetched) — a stale selection pointing at
  // a voucher that's no longer outstanding (or no longer even in view) would silently vanish from the
  // allocation split below rather than error, which is worse than just starting fresh.
  useEffect(() => { setSelectedIds(new Set()); }, [advocateId, outstandingRecharges.length]);
  useEffect(() => { setOutstandingPage(1); }, [advocateId, setOutstandingPage]);

  const toggleRow = (voucherId) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(voucherId)) next.delete(voucherId); else next.add(voucherId);
      return next;
    });
  };
  const allSelected = outstandingRecharges.length > 0 && outstandingRecharges.every((v) => selectedIds.has(v.voucherId));
  const toggleAll = () => {
    setSelectedIds(allSelected ? new Set() : new Set(outstandingRecharges.map((v) => v.voucherId)));
  };

  const selectedVouchers = useMemo(
    () => outstandingRecharges.filter((v) => selectedIds.has(v.voucherId)),
    [outstandingRecharges, selectedIds]
  );
  // A remittance can only ever settle vouchers for ONE owner (the backend requires it — every allocation
  // must belong to the owner named on the remittance) — an advocate handling several owners' projects can
  // still select across them by mistake, so this is caught here with a clear message rather than letting
  // the API reject it after the modal's already been filled in.
  const selectedOwnerIds = useMemo(() => new Set(selectedVouchers.map((v) => String(v.owner?._id))), [selectedVouchers]);
  const mixedOwners = selectedOwnerIds.size > 1;
  const selectedTotal = useMemo(() => round2(selectedVouchers.reduce((s, v) => s + v.outstanding, 0)), [selectedVouchers]);

  const handleBulkRemit = async (remitForm, allocations) => {
    const sourceError = paidFromProblem(remitForm);
    if (sourceError) return toast.warning(sourceError);
    setBulkSaving(true);
    try {
      await saleApi.createRechargeRemittance({
        business: biz, advocate: advocateId, owner: selectedVouchers[0]?.owner?._id,
        allocations: allocations.map((a) => ({ voucher: a.voucher.voucherId, amount: a.amount })),
        date: remitForm.date, cashbook: remitForm.cashbook || undefined,
        reference: remitForm.reference, notes: remitForm.notes, ...paidFromPayload(remitForm),
      });
      invalidateRecharge();
      setSelectedIds(new Set());
      setBulkRemitOpen(false);
      toast.success(`Recharge remittance recorded across ${allocations.length} voucher${allocations.length === 1 ? "" : "s"}`);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to record recharge remittance");
    } finally {
      setBulkSaving(false);
    }
  };

  const handleRemit = async (remitForm) => {
    const amount = Number(remitForm.amount);
    if (!Number.isFinite(amount) || amount <= 0) return toast.warning("Enter an amount greater than 0");
    const sourceError = paidFromProblem(remitForm);
    if (sourceError) return toast.warning(sourceError);
    setRemitSaving(true);
    try {
      await saleApi.createRechargeRemittance({
        business: biz, advocate: advocateId, owner: remitTarget.owner?._id,
        allocations: [{ voucher: remitTarget.voucherId, amount }],
        date: remitForm.date, cashbook: remitForm.cashbook || undefined,
        reference: remitForm.reference, notes: remitForm.notes, ...paidFromPayload(remitForm),
      });
      invalidateRecharge();
      setRemitTarget(null);
      toast.success("Recharge remittance recorded");
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to record recharge remittance");
    } finally {
      setRemitSaving(false);
    }
  };

  return (
    <PropertySaleShell>
      <SaleFilterBar
        trailing={
          <>
            {selectedVouchers.length > 0 && (
              mixedOwners ? (
                <span className="inline-flex h-7 items-center border border-amber-200 bg-amber-50 px-2.5 text-[10px] font-bold text-amber-700" title="One remittance can only cover one owner at a time">
                  Selected vouchers span more than one owner
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => setBulkRemitOpen(true)}
                  className="inline-flex h-7 items-center gap-1 border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-bold text-emerald-700 hover:bg-emerald-100"
                >
                  <FaMoneyCheckAlt size={9} /> Remit {selectedVouchers.length} Selected · {fmtKES(selectedTotal)}
                </button>
              )
            )}
            <button type="button" onClick={invalidateRecharge} className="inline-flex h-7 items-center gap-1 border border-[#B7C9C0] bg-white px-2.5 text-xs font-bold text-[#0B3B2E] hover:bg-[#F1F6F3]">
              <FaRedoAlt size={8} className={fetchingOutstanding ? "animate-spin" : ""} /> Refresh
            </button>
          </>
        }
      >
        {advocateOptions.length === 1 ? (
          <span className="inline-flex h-7 items-center border border-slate-200 bg-slate-50 px-2.5 text-xs font-bold text-slate-700">
            {advocateOptions[0].label}
          </span>
        ) : (
          <AppSelect
            value={advocateId}
            onChange={(v) => { setAdvocateId(v ?? ""); setOutstandingPage(1); }}
            options={advocateOptions}
            placeholder={`Choose a ${T.saleAdvocate.toLowerCase()}…`}
            clearable
            size="sm"
          />
        )}
        <Link to="/sale/advocate-remittances/history" className="inline-flex h-7 items-center gap-1 border border-[#B7C9C0] bg-white px-2.5 text-xs font-bold text-[#0B3B2E] hover:bg-[#F1F6F3]">
          <FaHistory size={9} /> Recharge History
        </Link>
      </SaleFilterBar>

      <SaleAdvocateTrustPosition advocateId={advocateId} />

      {!advocateId ? (
        <div className="flex flex-1 items-center justify-center border border-slate-200 bg-white text-sm text-slate-400">
          Choose a {T.saleAdvocate.toLowerCase()} to see their rechargeable expenses.
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col border border-slate-200 bg-white shadow-sm">
          <MilikTable
            columns={outstandingColumns}
            rows={pagedOutstanding}
            rowKey="voucherId"
            loading={loadingOutstanding}
            empty="Nothing outstanding — every recoverable expense has been remitted."
            minWidth={640}
            renderRow={renderOutstandingRow}
            checkboxes
            allChecked={allSelected}
            isChecked={(row) => selectedIds.has(row.voucherId)}
            onCheckRow={(row) => toggleRow(row.voucherId)}
            onCheckAll={toggleAll}
            onRowClick={(row) => toggleRow(row.voucherId)}
            renderActions={(row) => (
              <button type="button" onClick={() => setRemitTarget(row)} title="Remit this recharge" className="inline-flex items-center gap-1 border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 hover:bg-emerald-100">
                <FaMoneyCheckAlt size={9} /> Remit
              </button>
            )}
          />
          <PaginationBar page={outstandingPage} pages={outstandingTotalPages} pageSize={PAGE_SIZE} onPageChange={setOutstandingPage} loading={fetchingOutstanding} />
        </div>
      )}

      {remitTarget && (
        <RemitVoucherModal
          voucher={remitTarget}
          cashbookOptions={cashbookOptions}
          saving={remitSaving}
          onClose={() => setRemitTarget(null)}
          onSubmit={handleRemit}
        />
      )}
      {bulkRemitOpen && !mixedOwners && selectedVouchers.length > 0 && (
        <RemitMultipleModal
          vouchers={selectedVouchers}
          owner={selectedVouchers[0]?.owner}
          cashbookOptions={cashbookOptions}
          saving={bulkSaving}
          onClose={() => setBulkRemitOpen(false)}
          onSubmit={handleBulkRemit}
        />
      )}
    </PropertySaleShell>
  );
};

export default SaleAdvocateRemittances;
