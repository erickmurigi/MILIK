import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { clearDraft, readDraft, writeDraft } from "../../hooks/useFormDraft";
import {
  FaChevronDown, FaChevronRight, FaEdit, FaPiggyBank, FaPlus,
  FaRedoAlt, FaSearch, FaTv, FaWallet,
} from "react-icons/fa";
import { toast } from "react-toastify";
import { carWashApi, formatMoney, normalizeListPayload } from "../../services/carWashApi";
import CarWashShell from "./CarWashShell";
import ListToolbar from "../../components/common/ListToolbar";
import PaginationBar from "../../components/PaginationBar";
import useCarWashPermission from "../../hooks/useCarWashPermission";
import { useTabState } from "../../hooks/useTabState";
import { useStaleRows, STALE_BODY_CLASS } from "../../hooks/useStaleRows";
import TableProgressBar from "../../components/common/TableProgressBar";
import AppSelect from "../../components/common/AppSelect";
import { inputClass, labelClass } from "../../utils/formStyles";
import { fmtDate } from "../../utils/dates";

import Modal from "../../components/common/Modal";
import CurrencyInput from "../../components/common/CurrencyInput";
import MilikLoader from "../../components/common/MilikLoader";
import TextArea from "../../components/common/TextArea";

const GRN = "#0B3B2E";
const emptyForm = { name: "", phone: "", role: "", startDate: "", active: true, branch: "", commissionEligible: true };
const DEFAULT_PAGE_SIZE = 50;
const fmt = formatMoney;

// ─── Stat tile ────────────────────────────────────────────────────────────────
const StatTile = ({ label, value, sub, color = "slate" }) => {
  const colors = {
    slate:   "border-slate-200  bg-slate-50   text-slate-700",
    green:   "border-emerald-200 bg-emerald-50 text-emerald-700",
    orange:  "border-orange-200 bg-orange-50  text-orange-700",
    blue:    "border-blue-200   bg-blue-50    text-blue-700",
    red:     "border-red-200    bg-red-50     text-red-600",
    amber:   "border-amber-200  bg-amber-50   text-amber-700",
  };
  return (
    <div className={`border px-3 py-2 ${colors[color] || colors.slate}`}>
      <p className="text-[9px] font-black uppercase tracking-widest opacity-70">{label}</p>
      <p className="mt-0.5 text-sm font-black tabular-nums">{value}</p>
      {sub && <p className="mt-0.5 text-[10px] opacity-60">{sub}</p>}
    </div>
  );
};

// ─── Savings Payout Modal ─────────────────────────────────────────────────────
const SavingsPayoutModal = ({ staff, balance, cashbooks, onClose, onSuccess }) => {
  const [amount, setAmount]   = useState(String(balance));
  const [cashbook, setCashbook] = useState(cashbooks[0]?._id || "");
  const [notes, setNotes]     = useState("");
  const [saving, setSaving]   = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    const amt = Number(amount);
    if (!(amt >= 1)) return toast.error("Enter an amount of at least 1.");
    if (amt > balance) return toast.error(`Amount cannot exceed the available balance of ${fmt(balance)}.`);
    setSaving(true);
    try {
      await carWashApi.createSavingsPayout({
        staff:           staff._id,
        amount:          amt,
        cashbookAccount: cashbook,
        notes,
      });
      toast.success(`Savings payout recorded for ${staff.name}`);
      onSuccess();
      onClose();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Savings payout failed");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={`Savings Payout — ${staff.name}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100">Cancel</button>
          <button type="submit" form="savings-payout-form" disabled={saving} className="bg-[#0B3B2E] px-4 py-2 text-xs font-bold text-white hover:bg-[#0A3127] disabled:opacity-50">
            {saving ? "Processing…" : "Confirm Payout"}
          </button>
        </>
      }
    >
      <form id="savings-payout-form" onSubmit={submit} className="space-y-4">
        <div className="border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          Available savings balance: <strong>{fmt(balance)}</strong>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className={labelClass}>Amount <span className="text-red-500">*</span></label>
            <CurrencyInput
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </div>
          <div>
            <AppSelect
              label="Cashbook Account"
              required
              value={cashbook}
              onChange={(v) => setCashbook(v ?? "")}
              options={cashbooks.map((cb) => ({ value: cb._id, label: `${cb.code} – ${cb.name}` }))}
              placeholder="— Select —"
              size="md"
              searchable
            />
          </div>
        </div>
        <div>
          <label className={labelClass}>Notes</label>
          <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Annual savings payout…" />
        </div>
      </form>
    </Modal>
  );
};

// ─── Wallet drawer ────────────────────────────────────────────────────────────
const WalletDrawer = ({ row, cashbooks, onPayoutSuccess }) => {
  const [wallet, setWallet]   = useState(null);
  const [loading, setLoading] = useState(true);
  const [showPayout, setShowPayout] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await carWashApi.getStaffWallet(row._id);
      setWallet(data);
    } catch {
      toast.error("Failed to load wallet");
    } finally {
      setLoading(false);
    }
  }, [row._id]);

  useEffect(() => { load(); }, [load]);

  if (loading) return (
    <tr className="border-b border-slate-200 bg-[#F8FBF9]">
      <td colSpan={7} className="px-10 py-4 text-center text-xs text-slate-400">Loading wallet…</td>
    </tr>
  );

  const c   = wallet?.commissions || {};
  const sav = wallet?.savings     || {};
  const recentSavings = wallet?.recentSavings || [];

  const typeTag = (type) => type === "disbursement"
    ? <span className="border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[9px] font-bold uppercase text-emerald-700">Paid Out</span>
    : <span className="border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-700">Saved</span>;

  return (
    <>
      <tr className="border-b border-slate-100 bg-[#F8FBF9]">
        <td colSpan={7} className="px-6 py-4">
          <div className="space-y-4">

            {/* Commission summary */}
            <div>
              <p className="mb-2 text-[9px] font-black uppercase tracking-widest text-slate-400 flex items-center gap-1">
                <FaWallet size={9} /> Commission Account
              </p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <StatTile label="Earned"   value={fmt(c.earned?.amount   || 0)} sub={`${c.earned?.count   || 0} jobs`} color="orange" />
                <StatTile label="Payable"  value={fmt(c.payable?.amount  || 0)} sub={`${c.payable?.count  || 0} jobs`} color="blue" />
                <StatTile label="Paid Out" value={fmt(c.paid?.amount     || 0)} sub={`${c.paid?.count     || 0} payouts`} color="green" />
                <StatTile label="Total Earned" value={fmt(c.total?.amount || 0)} sub={`${c.total?.count   || 0} total`} color="slate" />
              </div>
            </div>

            {/* Savings summary */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-[9px] font-black uppercase tracking-widest text-slate-400 flex items-center gap-1">
                  <FaPiggyBank size={9} /> Savings Account
                </p>
                {sav.balance > 0 && (
                  <button
                    onClick={() => setShowPayout(true)}
                    className="inline-flex items-center gap-1 border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800 hover:bg-amber-100"
                  >
                    <FaPiggyBank size={8} /> Disburse Savings
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <StatTile label="Total Saved"      value={fmt(sav.totalDaily     || sav.totalAccrued || 0)} sub="daily standing order" color="amber" />
                <StatTile label="Pending Deduction" value={fmt(sav.pendingToHold || 0)} sub="next payout" color="orange" />
                <StatTile label="Disbursed"        value={fmt(sav.totalDisbursed || 0)} color="green" />
                <StatTile label="Balance" value={fmt(sav.balance || 0)} sub="available" color={sav.balance > 0 ? "blue" : "slate"} />
              </div>
            </div>

            {/* Recent savings transactions */}
            {recentSavings.length > 0 && (
              <div>
                <p className="mb-1.5 text-[9px] font-black uppercase tracking-widest text-slate-400">Recent Savings Transactions</p>
                <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 border border-slate-200 bg-white">
                  {recentSavings.map((rec) => (
                    <div key={rec._id} className="flex items-center justify-between px-3 py-1.5 text-[11px]">
                      <div className="flex items-center gap-2">
                        {typeTag(rec.type)}
                        <span className="text-slate-600">
                          {rec.job ? `Job #${rec.jobNumber || rec.job?.jobNumber || ""}` : rec.savingsPayoutNumber || "—"}
                        </span>
                        {rec.job?.plateNumber && <span className="font-mono text-slate-400">{rec.job.plateNumber}</span>}
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-[10px] text-slate-400">{fmtDate(rec.date)}</span>
                        <span className={`font-black tabular-nums ${rec.type === "disbursement" ? "text-emerald-700" : "text-amber-700"}`}>
                          {rec.type === "disbursement" ? "−" : "+"}{fmt(rec.amount)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </td>
      </tr>

      {showPayout && (
        <SavingsPayoutModal
          staff={row}
          balance={sav.balance || 0}
          cashbooks={cashbooks}
          onClose={() => setShowPayout(false)}
          onSuccess={() => { load(); onPayoutSuccess(); }}
        />
      )}
    </>
  );
};

// ─── Main component ───────────────────────────────────────────────────────────
const CarWashStaff = () => {
  const queryClient = useQueryClient();
  const [form, setForm]         = useTabState("/carwash/staff:form", emptyForm);
  const [editingId, setEditingId] = useTabState("/carwash/staff:editingId", "");
  const [filters, setFilters]   = useTabState("/carwash/staff:filters", { search: "", status: "" });
  const setFilter = (key) => (e) => setFilters((prev) => ({ ...prev, [key]: e.target.value }));
  const [appliedFilters, setAppliedFilters] = useTabState("/carwash/staff:appliedFilters", { search: "", status: "" });
  const [expandedIds, setExpandedIds] = useState([]);
  const [page, setPage]         = useTabState("/carwash/staff:page", 1);
  const [pageSize, setPageSize] = useTabState("/carwash/staff:pageSize", DEFAULT_PAGE_SIZE);
  const [showModal, setShowModal] = useTabState("/carwash/staff:showModal", false);
  const canManage = useCarWashPermission("carwash-staff", "manage");

  const staffQueryKey = ["cw-staff", appliedFilters, page, pageSize];

  const { data: staffData, isLoading: loading, error, refetch, isPlaceholderData } = useQuery({
    queryKey: staffQueryKey,
    queryFn: async () => {
      const [payload, cbRes] = await Promise.all([
        carWashApi.listStaff({ limit: pageSize, page, search: appliedFilters.search || undefined, active: appliedFilters.status === "active" ? true : appliedFilters.status === "inactive" ? false : undefined }),
        carWashApi.listCashbooks(),
      ]);
      return { staffPayload: payload, cashbooksPayload: cbRes };
    },
    placeholderData: (prev) => prev,
    staleTime: 30_000,
  });

  useEffect(() => { if (error) toast.error("Failed to load staff"); }, [error]);
  useEffect(() => { setExpandedIds([]); }, [staffData]);

  const rows = useMemo(() => normalizeListPayload(staffData?.staffPayload, "staff"), [staffData]);
  const { displayRows, stale, showSpinner, spinnerVisible } = useStaleRows(rows, loading, isPlaceholderData);
  const pagination = staffData?.staffPayload?.pagination || { page, limit: pageSize, total: 0, pages: 1 };
  const cashbooks = normalizeListPayload(staffData?.cashbooksPayload, "accounts");

  const { data: branchesData } = useQuery({
    queryKey: ["cw-branches-all"],
    queryFn: () => carWashApi.listBranches({ limit: 100 }),
    staleTime: 5 * 60_000,
  });
  const branches = normalizeListPayload(branchesData, "branches");

  const rowStats = useMemo(() => {
    let active = 0, inactive = 0;
    rows.forEach((r) => { if (r.active !== false) active++; else inactive++; });
    return { active, inactive };
  }, [rows]);


  // Auto-save staff form draft while modal is open
  useEffect(() => {
    if (!showModal || !form.name) return;
    const key = editingId ? `cw-staff-edit-${editingId}` : "cw-staff-create";
    const t = setTimeout(() => writeDraft(key, form), 400);
    return () => clearTimeout(t);
  }, [form, showModal, editingId]);

  const closeModal = () => {
    const key = editingId ? `cw-staff-edit-${editingId}` : "cw-staff-create";
    clearDraft(key);
    setShowModal(false); setEditingId(""); setForm(emptyForm);
  };
  const openCreate = () => {
    const draft = readDraft("cw-staff-create");
    setEditingId(""); setForm(draft ?? emptyForm); setShowModal(true);
  };
  const openEdit = (row) => {
    const draft = readDraft(`cw-staff-edit-${row._id}`);
    setEditingId(row._id);
    setForm(draft ?? { name: row.name || "", phone: row.phone || "", role: row.role || "", startDate: row.startDate ? row.startDate.slice(0, 10) : "", active: row.active !== false, branch: row.branch?._id || row.branch || "", commissionEligible: row.commissionEligible !== false });
    setShowModal(true);
  };

  const submit = async (e) => {
    e.preventDefault();
    try {
      if (editingId) await carWashApi.updateStaff(editingId, form);
      else await carWashApi.createStaff(form);
      closeModal();
      await queryClient.invalidateQueries({ queryKey: ["cw-staff"] });
      toast.success("Staff saved");
    } catch (err) {
      toast.error(err?.response?.data?.message || "Unable to save staff");
    }
  };

  const applyFilters = (e) => { e.preventDefault(); setPage(1); setAppliedFilters({ ...filters }); };
  const resetFilters = () => { setFilters({ search: "", status: "" }); setPage(1); setAppliedFilters({ search: "", status: "" }); };
  const toggleExpanded = (id) => setExpandedIds((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]);

  // CarWashShell no longer renders its own header strip (showToolbar={false} below), so the
  // "Queue Display" button it used to carry is duplicated here, same handler, inside our own toolbar.
  const openQueueDisplay = () => {
    const activeId = localStorage.getItem("milik_active_company_id");
    if (!activeId) return;
    window.open(`/display/carwash/${activeId}`, "_blank", "noopener,noreferrer");
  };

  return (
    <CarWashShell showToolbar={false}>
      <ListToolbar className="mb-1">
        <ListToolbar.Button variant="outline" onClick={() => refetch()}>
          <FaRedoAlt size={9} className={loading ? "animate-spin" : ""} /> Refresh
        </ListToolbar.Button>
        <ListToolbar.Button icon={FaTv} variant="outline" onClick={openQueueDisplay} title="Open customer queue display screen">
          Queue Display
        </ListToolbar.Button>
        <ListToolbar.Divider />
        {canManage && (
          <ListToolbar.Button icon={FaPlus} variant="accent" onClick={openCreate}>
            New Staff
          </ListToolbar.Button>
        )}
      </ListToolbar>
      <form onSubmit={applyFilters} className="mb-2 flex-shrink-0 grid gap-2 border border-slate-200 bg-white p-2 shadow-sm grid-cols-1 md:grid-cols-[1fr_220px_auto_auto]">
        <input
          className="h-8 border border-slate-300 px-2 text-xs font-semibold text-slate-700 focus:border-[#0B3B2E] focus:outline-none"
          placeholder="Search name / phone / role"
          value={filters.search}
          onChange={setFilter("search")}
        />
        <AppSelect
          value={filters.status}
          onChange={(v) => setFilters((prev) => ({ ...prev, status: v ?? "" }))}
          options={[
            { value: "active", label: "Active" },
            { value: "inactive", label: "Inactive" },
          ]}
          placeholder="All status"
          size="sm"
          clearable
        />
        <button type="submit" className="inline-flex h-8 items-center justify-center gap-1.5 bg-[#F85A00] px-4 text-xs font-bold text-white hover:bg-[#D94E00]">
          <FaSearch /> Search
        </button>
        <button type="button" onClick={resetFilters} className="inline-flex h-8 items-center justify-center gap-1.5 bg-[#0B3B2E] px-4 text-xs font-bold text-white hover:bg-[#0A3127]">
          <FaRedoAlt /> Reset
        </button>
      </form>

      <div className="flex flex-col flex-1 min-h-0 border border-slate-200 bg-white shadow-sm">
        <div className="flex-shrink-0 flex flex-wrap min-h-8 items-center gap-x-5 gap-y-1 border-b border-slate-200 bg-[#EDF5F1] px-3 py-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-600">
          <span>Showing: <strong className="text-[#0B3B2E]">{rows.length}</strong> / {pagination.total}</span>
          <span>Page: <strong className="text-[#0B3B2E]">{pagination.page}</strong> / {pagination.pages}</span>
          <span>Active: <strong className="text-[#0B3B2E]">{rowStats.active}</strong></span>
          <span>Inactive: <strong className="text-[#F85A00]">{rowStats.inactive}</strong></span>
        </div>
        {/* Mobile card list */}
        <div className="sm:hidden flex-1 min-h-0 overflow-y-auto">
          {stale && <TableProgressBar />}
          <div className={`divide-y divide-slate-200 ${stale ? STALE_BODY_CLASS : ""}`}>
          {showSpinner ? (
            <p className={`px-3 py-10 text-center text-xs font-semibold text-slate-400 ${spinnerVisible ? "" : "invisible"}`}><MilikLoader size="md" /></p>
          ) : displayRows.length ? displayRows.map((row) => (
            <div key={row._id} className="p-3 space-y-1.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-extrabold text-slate-900">{row.name}</p>
                  <p className="text-xs text-slate-500">{row.role || "—"}</p>
                </div>
                <span className={`inline-flex border px-2 py-0.5 text-[11px] font-bold uppercase ${row.active === false ? "border-orange-200 bg-orange-50 text-orange-700" : "border-emerald-200 bg-emerald-50 text-emerald-700"}`}>
                  {row.active === false ? "Inactive" : "Active"}
                </span>
              </div>
              {row.phone && <p className="text-xs text-slate-600">{row.phone}</p>}
              <p className="text-[11px] text-slate-500">
                {row.commissionEligible === false ? "Salaried — no commission" : "Commission eligible"}
              </p>
              {canManage && (
                <button type="button" onClick={() => openEdit(row)} title="Edit staff" className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900">
                  <FaEdit size={12} />
                </button>
              )}
            </div>
          )) : (
            <p className="px-3 py-10 text-center text-xs font-semibold text-slate-500">No Car Wash staff found.</p>
          )}
          </div>
        </div>
        <div className="hidden sm:flex sm:flex-col sm:flex-1 sm:min-h-0 sm:overflow-hidden">
        <div className="flex-1 overflow-y-auto overflow-x-auto">
        <table className="w-full min-w-[820px] text-xs">
          <thead className="sticky top-0 z-10 bg-[#0B3B2E] text-white">
            <tr>
              <th className="w-8 px-2 py-1.5 text-left" />
              <th className="px-2 py-1.5 text-left font-bold uppercase tracking-wide">Name</th>
              <th className="px-2 py-1.5 text-left font-bold uppercase tracking-wide">Phone</th>
              <th className="px-2 py-1.5 text-left font-bold uppercase tracking-wide">Role</th>
              <th className="px-2 py-1.5 text-left font-bold uppercase tracking-wide">Branch</th>
              <th className="px-2 py-1.5 text-left font-bold uppercase tracking-wide">Status</th>
              <th className="px-2 py-1.5 text-left font-bold uppercase tracking-wide">Commission</th>
              <th className="px-2 py-1.5 text-right font-bold uppercase tracking-wide">Action</th>
            </tr>
            {stale && <TableProgressBar colSpan={8} />}
          </thead>
          <tbody className={stale ? STALE_BODY_CLASS : undefined}>
            {showSpinner ? (
              <tr><td colSpan={8} className={`px-3 py-10 text-center text-xs font-semibold text-slate-400 ${spinnerVisible ? "" : "invisible"}`}><MilikLoader size="md" /></td></tr>
            ) : displayRows.length ? displayRows.map((row) => {
              const expanded = expandedIds.includes(row._id);
              return (
                <React.Fragment key={row._id}>
                  <tr className="border-b border-slate-200 hover:bg-slate-50">
                    <td className="px-2 py-1">
                      <button
                        type="button"
                        onClick={() => toggleExpanded(row._id)}
                        className="text-[#0B3B2E] hover:text-[#F85A00]"
                        title={expanded ? "Hide wallet" : "View wallet"}
                      >
                        {expanded ? <FaChevronDown /> : <FaChevronRight />}
                      </button>
                    </td>
                    <td className="px-2 py-1">
                      <span className="font-extrabold text-slate-900">{row.name}</span>
                    </td>
                    <td className="px-2 py-1 text-slate-700">{row.phone || "—"}</td>
                    <td className="px-2 py-1 text-slate-700">{row.role || "—"}</td>
                    <td className="px-2 py-1">
                      {row.branch?.name
                        ? <span className="inline-flex border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-bold text-blue-700">{row.branch.name}</span>
                        : <span className="text-[11px] text-slate-400">—</span>}
                    </td>
                    <td className="px-2 py-1">
                      <span className={`inline-flex border px-2 py-0.5 text-[11px] font-bold uppercase ${row.active === false ? "border-orange-200 bg-orange-50 text-orange-700" : "border-emerald-200 bg-emerald-50 text-emerald-700"}`}>
                        {row.active === false ? "Inactive" : "Active"}
                      </span>
                    </td>
                    <td className="px-2 py-1">
                      {row.commissionEligible === false
                        ? <span className="text-[11px] text-slate-400">Salaried</span>
                        : <span className="text-[11px] font-semibold text-slate-700">Commission</span>}
                    </td>
                    <td className="px-2 py-1 text-right">
                      {canManage && (
                        <button type="button" onClick={() => openEdit(row)} title="Edit staff" className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900">
                          <FaEdit size={12} />
                        </button>
                      )}
                    </td>
                  </tr>
                  {expanded && (
                    <WalletDrawer
                      key={`wallet-${row._id}`}
                      row={row}
                      cashbooks={cashbooks}
                      onPayoutSuccess={() => queryClient.invalidateQueries({ queryKey: ["cw-staff"] })}
                    />
                  )}
                </React.Fragment>
              );
            }) : (
              <tr>
                <td colSpan={7} className="px-3 py-10 text-center text-xs font-semibold text-slate-500">No Car Wash staff found.</td>
              </tr>
            )}
          </tbody>
        </table>
        </div>{/* end scroll */}
        </div>{/* end desktop table */}
        <PaginationBar
          page={pagination.page}
          pages={pagination.pages}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          loading={loading}
        />
      </div>

      {showModal && (
        <Modal
          title={editingId ? "Edit Staff" : "New Staff"}
          onClose={closeModal}
          footer={
            <>
              <button type="button" onClick={closeModal} className="border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100">Cancel</button>
              {canManage && <button type="submit" form="carwash-staff-form" className="bg-[#0B3B2E] px-4 py-2 text-xs font-bold text-white hover:bg-[#0A3127]">Save Staff</button>}
            </>
          }
        >
          <form id="carwash-staff-form" onSubmit={submit} className="grid gap-3 md:grid-cols-2">
            <div>
              <label className={labelClass}>Name <span className="text-red-500">*</span></label>
              <input className={inputClass} value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} required autoFocus />
            </div>
            <div>
              <label className={labelClass}>Phone</label>
              <input className={inputClass} value={form.phone} onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))} />
            </div>
            <div>
              <label className={labelClass}>Role</label>
              <input className={inputClass} value={form.role} onChange={(e) => setForm((p) => ({ ...p, role: e.target.value }))} />
            </div>
            <div>
              <label className={labelClass}>Start Date <span className="text-red-500">*</span></label>
              <input type="date" className={inputClass} value={form.startDate} onChange={(e) => setForm((p) => ({ ...p, startDate: e.target.value }))} required />
            </div>
            <div>
              <AppSelect
                label="Branch"
                value={form.branch}
                onChange={(v) => setForm((p) => ({ ...p, branch: v ?? "" }))}
                options={branches.map((b) => ({ value: b._id, label: b.name }))}
                placeholder="— No branch assigned —"
                size="md"
                searchable
              />
            </div>
            <label className="flex items-center gap-2 text-sm font-bold text-slate-700">
              <input type="checkbox" checked={form.active} onChange={(e) => setForm((p) => ({ ...p, active: e.target.checked }))} />
              Active
            </label>
            <label className="flex items-center gap-2 text-sm font-bold text-slate-700">
              <input type="checkbox" checked={form.commissionEligible} onChange={(e) => setForm((p) => ({ ...p, commissionEligible: e.target.checked }))} />
              Eligible for Commission
            </label>
            <p className="md:col-span-2 -mt-2 text-[10px] text-slate-400">
              Uncheck for salaried attendants who should never earn per-job commission, regardless of any commission rule set up for them.
            </p>
          </form>
        </Modal>
      )}
    </CarWashShell>
  );
};

export default CarWashStaff;
