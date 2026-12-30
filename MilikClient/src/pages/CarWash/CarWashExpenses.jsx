import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSelector } from "react-redux";
import { selectCurrentCompany, selectCurrentUser } from "../../redux/selectors";
import { FaChevronDown, FaChevronRight, FaCog, FaEdit, FaPlus, FaRedoAlt, FaSearch, FaTimes, FaTrashAlt, FaTv } from "react-icons/fa";
import { toast } from "react-toastify";
import { carWashApi, formatMoney, getActiveBranchId, normalizeListPayload } from "../../services/carWashApi";
import CarWashShell from "./CarWashShell";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import RowSelect from "../../components/common/RowSelect";
import PaginationBar from "../../components/PaginationBar";
import AppSelect from "../../components/common/AppSelect";
import Modal from "../../components/common/Modal";
import StatusBadge from "../../components/common/StatusBadge";
import TableProgressBar from "../../components/common/TableProgressBar";
import { useConfirm } from "../../context/ConfirmContext";
import useCarWashPermission from "../../hooks/useCarWashPermission";
import useCarWashCashbooks, { cashbookLabel, preferredCashbook } from "../../hooks/useCarWashCashbooks";
import useApprovalGuard from "../../hooks/useApprovalGuard";
import { clearDraft, readDraft, writeDraft } from "../../hooks/useFormDraft";
import { useTabState } from "../../hooks/useTabState";
import { usePagedList } from "../../hooks/usePagedList";
import { useIsDesktop } from "../../hooks/useIsDesktop";
import { useStaleRows, STALE_BODY_CLASS } from "../../hooks/useStaleRows";
import { inputClass, labelClass } from "../../utils/formStyles";
import { fmtDate, fmtDateTime, todayISO, datePresetRanges, matchDatePreset, DATE_PRESET_OPTIONS } from "../../utils/dates";
import MilikLoader from "../../components/common/MilikLoader";
import TextArea from "../../components/common/TextArea";

const NS = "/carwash/expenses";
const DRAFT_KEY = "cw-expenses-form";
const DEFAULT_PAGE_SIZE = 50;
const DEFAULT_CATEGORIES = ["Supplies", "Staff Wages", "Water and Utilities", "Equipment Repair", "Rent", "Other"];
const METHOD_OPTIONS = [
  { value: "cash", label: "Cash" },
  { value: "mpesa", label: "M-Pesa" },
  { value: "bank", label: "Bank" },
  { value: "card", label: "Card" },
  { value: "other", label: "Other" },
];
const STATUS_OPTIONS = [
  { value: "draft", label: "Draft" },
  { value: "approved", label: "Approved" },
  { value: "paid", label: "Paid" },
  { value: "cancelled", label: "Cancelled" },
];
// Only the allowed forward transitions from each status
const NEXT_STATUSES = {
  draft:     ["draft", "approved", "paid", "cancelled"],
  approved:  ["approved", "paid", "cancelled"],
  paid:      ["paid", "cancelled"],
  cancelled: ["cancelled"],
};
const STATUS_MAP = {
  draft:     "border-slate-200 bg-slate-50 text-slate-700",
  approved:  "border-cyan-200 bg-cyan-50 text-cyan-700",
  paid:      "border-emerald-200 bg-emerald-50 text-emerald-700",
  cancelled: "border-red-200 bg-red-50 text-red-700",
};
const methodLabel = (m) => METHOD_OPTIONS.find((o) => o.value === m)?.label || m || "-";
const personName = (p) => p?.name || p?.username || p?.email || "-";
const canEditRow = (row) => ["draft", "approved"].includes(row.status);

const defaultFilters = () => {
  const t = todayISO();
  return { dateFrom: t, dateTo: t, status: "", category: "", method: "", cashbookAccount: "", search: "" };
};
const emptyItem = { description: "", amount: "" };
const emptyForm = () => ({
  expenseDate: todayISO(), payee: "", category: "Supplies", description: "",
  method: "cash", cashbookAccount: "", reference: "", status: "paid", notes: "",
  items: [{ ...emptyItem }], branch: "",
});

// ── Expense form body (shared create / edit) ──────────────────────────────────
const ExpenseForm = ({ form, setForm, cashbooks, cashbookOptions, categories, isEditing, branches = [], isConsolidated = false, approvalBlocked = false }) => {
  const itemsTotal = form.items.reduce((s, i) => s + (Number(i.amount) || 0), 0);
  // maker-checker: a new expense can't be saved straight as approved/paid when someone else must approve it
  useEffect(() => {
    if (approvalBlocked && !isEditing && form.status !== "draft") setForm((p) => ({ ...p, status: "draft" }));
  }, [approvalBlocked, isEditing, form.status, setForm]);

  const addItem    = () => setForm((p) => ({ ...p, items: [...p.items, { ...emptyItem }] }));
  const removeItem = (idx) => setForm((p) => ({ ...p, items: p.items.filter((_, i) => i !== idx) }));
  const setItem    = (idx, field, val) =>
    setForm((p) => ({ ...p, items: p.items.map((item, i) => i === idx ? { ...item, [field]: val } : item) }));

  return (
    <div className="space-y-4">
      {/* Branch picker — only in All Branches view */}
      {isConsolidated && !isEditing && (
        <div>
          <label className={labelClass}>Branch <span className="text-red-500">*</span></label>
          <AppSelect
            value={form.branch}
            onChange={(v) => setForm((p) => ({ ...p, branch: v ?? "" }))}
            options={branches.map((b) => ({ value: b._id, label: b.name }))}
            placeholder="— Select branch —"
            searchable
            clearable
            size="md"
          />
        </div>
      )}

      {/* Row 1 */}
      <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3">
        <div>
          <label className={labelClass}>Expense Date *</label>
          <input type="date" className={inputClass} required value={form.expenseDate}
            onChange={(e) => setForm((p) => ({ ...p, expenseDate: e.target.value }))} />
        </div>
        <div>
          <label className={labelClass}>Payee</label>
          <input className={inputClass} placeholder="Supplier, staff, utility…" value={form.payee}
            onChange={(e) => setForm((p) => ({ ...p, payee: e.target.value }))} />
        </div>
        <div>
          <label className={labelClass}>Category *</label>
          <AppSelect
            value={form.category}
            onChange={(v) => setForm((p) => ({ ...p, category: v ?? "" }))}
            options={categories.map((c) => ({ value: c, label: c }))}
            size="md"
          />
        </div>
      </div>

      {/* Row 2 */}
      <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4">
        <div>
          <label className={labelClass}>Method</label>
          <AppSelect
            value={form.method}
            onChange={(v) => setForm((p) => ({ ...p, method: v ?? "cash", cashbookAccount: preferredCashbook(cashbooks, v ?? "cash") }))}
            options={METHOD_OPTIONS}
            size="md"
          />
        </div>
        {!isEditing && (
          <div>
            <label className={labelClass}>Status</label>
            <AppSelect
              value={form.status}
              onChange={(v) => setForm((p) => ({ ...p, status: v ?? "" }))}
              options={[
                { value: "paid", label: "Paid", disabled: approvalBlocked },
                { value: "approved", label: "Approved", disabled: approvalBlocked },
                { value: "draft", label: "Draft" },
              ]}
              hint={approvalBlocked ? (typeof approvalBlocked === "string" ? `${approvalBlocked} It is saved as a draft.` : "A different person must approve this expense, so it is saved as a draft.") : ""}
              size="md"
            />
          </div>
        )}
        <div>
          <label className={labelClass}>Cashbook {form.status === "paid" ? "*" : ""}</label>
          <AppSelect
            value={form.cashbookAccount}
            onChange={(v) => setForm((p) => ({ ...p, cashbookAccount: v ?? "" }))}
            options={cashbookOptions}
            placeholder="Select cashbook…"
            searchable
            clearable
            size="md"
          />
        </div>
        <div>
          <label className={labelClass}>Reference</label>
          <input className={inputClass} placeholder="Receipt, M-Pesa code…" value={form.reference}
            onChange={(e) => setForm((p) => ({ ...p, reference: e.target.value }))} />
        </div>
      </div>

      {/* Expense Items */}
      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <span className={labelClass + " mb-0"}>Expense Items *</span>
          <span className="text-[11px] font-extrabold text-[#0B3B2E]">
            Total: {formatMoney(itemsTotal)}
          </span>
        </div>
        <div className="border border-slate-200">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-[#0B3B2E] text-white">
                <th className="px-2 py-1.5 text-left font-bold uppercase tracking-wide">Description</th>
                <th className="w-32 px-2 py-1.5 text-right font-bold uppercase tracking-wide">Amount (KES)</th>
                <th className="w-8" />
              </tr>
            </thead>
            <tbody>
              {form.items.map((item, idx) => (
                <tr key={idx} className="border-b border-slate-100">
                  <td className="px-2 py-1">
                    <input
                      className="h-7 w-full border-0 bg-transparent text-xs text-slate-800 placeholder-slate-400 focus:outline-none"
                      placeholder={`Item ${idx + 1} description…`}
                      value={item.description}
                      onChange={(e) => setItem(idx, "description", e.target.value)}
                    />
                  </td>
                  <td className="px-2 py-1">
                    <input
                      type="number" min="0" step="any"
                      className="h-7 w-full border-0 bg-transparent text-right text-xs font-semibold text-slate-800 focus:outline-none"
                      placeholder="0"
                      value={item.amount}
                      onChange={(e) => setItem(idx, "amount", e.target.value)}
                    />
                  </td>
                  <td className="px-1 py-1 text-center">
                    {form.items.length > 1 && (
                      <button type="button" onClick={() => removeItem(idx)}
                        className="text-slate-300 hover:text-red-500">
                        <FaTimes size={10} />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="border-t border-slate-100 bg-slate-50 px-2 py-1">
            <button type="button" onClick={addItem}
              className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0B3B2E] hover:text-[#F85A00]">
              <FaPlus size={8} /> Add Item
            </button>
          </div>
        </div>
      </div>

      {/* Description + Notes */}
      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <label className={labelClass}>Description</label>
          <TextArea placeholder="What was this expense for?" value={form.description}
            onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))} />
        </div>
        <div>
          <label className={labelClass}>Notes</label>
          <TextArea placeholder="Internal notes…" value={form.notes}
            onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))} />
        </div>
      </div>
    </div>
  );
};

const ExpenseDetails = ({ row }) => {
  const item = (label, value) => (
    <div><span className="font-extrabold uppercase text-slate-400">{label}</span><div className="mt-0.5 font-semibold">{value || "-"}</div></div>
  );
  return (
    <div className="grid gap-3 text-[11px] text-slate-600 sm:grid-cols-3 lg:grid-cols-6">
      {item("Cashbook", cashbookLabel(row.cashbookAccount))}
      {item("Reference", row.reference)}
      {item("Created By", personName(row.createdBy))}
      {item("Approved By", personName(row.approvedBy))}
      {item("Paid By", personName(row.paidBy))}
      {item("Paid At", row.paidAt ? fmtDateTime(row.paidAt) : "-")}
      {row.description && <div className="sm:col-span-3">{item("Description", row.description)}</div>}
      {row.notes && <div className="sm:col-span-3">{item("Notes", row.notes)}</div>}
      {row.items?.length > 0 && (
        <div className="max-w-xl sm:col-span-3 lg:col-span-6">
          <span className="font-extrabold uppercase text-slate-400">Items</span>
          <ul className="mt-0.5 divide-y divide-slate-200">
            {row.items.map((it, i) => (
              <li key={i} className="flex justify-between gap-4 py-0.5">
                <span className="min-w-0 break-words">{it.description}</span>
                <span className="font-semibold tabular-nums text-slate-800">{formatMoney(it.amount)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

const CategoriesModal = ({ categories, onClose, onSaved }) => {
  const [list, setList] = useState(() => [...categories]);
  const [input, setInput] = useState("");
  const [saving, setSaving] = useState(false);
  const add = () => {
    const v = input.trim();
    if (!v) return;
    if (list.some((c) => c.toLowerCase() === v.toLowerCase())) { toast.error("That category already exists"); return; }
    setList((p) => [...p, v]);
    setInput("");
  };
  const save = async () => {
    if (!list.length) { toast.error("At least one category is required"); return; }
    setSaving(true);
    try {
      const res = await carWashApi.updateExpenseCategories(list);
      toast.success("Categories saved");
      onSaved(Array.isArray(res?.categories) ? res.categories : list);
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to save categories");
      setSaving(false);
    }
  };
  return (
    <Modal
      title="Expense Categories"
      size="sm"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100">Cancel</button>
          <button type="button" onClick={save} disabled={saving} className="bg-[#0B3B2E] px-4 py-2 text-xs font-bold text-white hover:bg-[#0A3127] disabled:opacity-60">{saving ? "Saving…" : "Save Categories"}</button>
        </>
      }
    >
      <div className="mb-3 flex gap-2">
        <input className={inputClass} placeholder="New category name…" value={input} onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
        <button type="button" onClick={add} className="inline-flex items-center gap-1 bg-[#0B3B2E] px-3 text-xs font-bold text-white hover:bg-[#0A3127]"><FaPlus size={9} /> Add</button>
      </div>
      <ul className="divide-y divide-slate-200 border border-slate-200">
        {list.map((cat) => (
          <li key={cat} className="flex items-center justify-between px-3 py-1 text-xs font-semibold text-slate-800">
            {cat}
            <button type="button" title={`Remove ${cat}`} onClick={() => setList((p) => p.filter((c) => c !== cat))} className="p-1 text-slate-400 hover:text-red-500"><FaTimes size={10} /></button>
          </li>
        ))}
        {!list.length && <li className="py-4 text-center text-xs text-slate-400">No categories. Add at least one.</li>}
      </ul>
    </Modal>
  );
};

const CarWashExpenses = () => {
  const currentCompany = useSelector(selectCurrentCompany);
  const currentUser = useSelector(selectCurrentUser);
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const isConsolidated = !getActiveBranchId();
  const isDesktop = useIsDesktop();
  const canCreate = useCarWashPermission("carwash-expenses", "create");
  const canUpdate = useCarWashPermission("carwash-expenses", "update");
  const canDelete = useCarWashPermission("carwash-expenses", "delete");
  const canApprove = useCarWashPermission("carwash-expenses", "approve");
  const approvalBlock = useApprovalGuard();
  const noApproveRight = canApprove ? "" : "You don't have the right to approve Car Wash expenses.";
  const createApprovalBlock = noApproveRight || approvalBlock(currentUser?._id || currentUser?.id, "expense");

  // ":range" keys: the filters moved from one date to a from–to range
  const [filters, setFilters] = useTabState(`${NS}:rangeFilters`, defaultFilters);
  const [appliedFilters, setAppliedFilters] = useTabState(`${NS}:rangeApplied`, defaultFilters);
  const [page, setPage] = useTabState(`${NS}:page`, 1);
  const [pageSize, setPageSize] = useTabState(`${NS}:pageSize`, DEFAULT_PAGE_SIZE);
  const [form, setForm] = useTabState("/carwash/expenses:form", () => readDraft(DRAFT_KEY) || emptyForm());
  const [editingRow, setEditingRow] = useTabState("/carwash/expenses:editingRow", null); // null = new expense
  const [showModal, setShowModal] = useTabState("/carwash/expenses:showModal", false);
  const [showCategories, setShowCategories] = useState(false);
  const [saving, setSaving] = useState(false);
  const [expandedMobile, setExpandedMobile] = useState(null);

  // ── List (shared loader) ──
  const listBusiness = localStorage.getItem("milik_active_company_id") || currentCompany?._id || "";
  const listParams = useMemo(() => (listBusiness ? {
    business: listBusiness,
    startDate: appliedFilters.dateFrom || undefined,
    endDate: appliedFilters.dateTo || undefined,
    status: appliedFilters.status || undefined,
    category: appliedFilters.category || undefined,
    method: appliedFilters.method || undefined,
    cashbookAccount: appliedFilters.cashbookAccount || undefined,
    search: appliedFilters.search || undefined,
    page,
    limit: pageSize,
  } : null), [listBusiness, appliedFilters, page, pageSize]);
  const fetchPage = useCallback(async ({ business: _business, ...params }, opts) => {
    const payload = await carWashApi.listExpenses(params, opts);
    return {
      data: normalizeListPayload(payload, "expenses"),
      total: payload?.pagination?.total,
      pages: payload?.pagination?.pages,
      meta: payload?.summary ?? null,
    };
  }, []);
  const onListError = useCallback(() => toast.error("Failed to load Car Wash expenses"), []);
  const { rows, total, pages, meta: summary, loading, reload, prefetchPage } = usePagedList(NS, listParams, fetchPage, { onError: onListError });
  const { displayRows, stale, showSpinner, spinnerVisible } = useStaleRows(rows, loading && !rows.length, loading && rows.length > 0);

  // ── Reference data ──
  const { cashbooks, cashbookOptions } = useCarWashCashbooks();
  const categoriesKey = useMemo(() => ["cw-expense-categories", listBusiness], [listBusiness]);
  const { data: categoriesRaw } = useQuery({
    queryKey: categoriesKey,
    queryFn: async () => {
      const res = await carWashApi.getExpenseCategories();
      const list = Array.isArray(res?.categories) ? res.categories : res;
      return Array.isArray(list) && list.length ? list : DEFAULT_CATEGORIES;
    },
    staleTime: 5 * 60_000,
  });
  const categories = categoriesRaw ?? DEFAULT_CATEGORIES;
  const categoryOptions = useMemo(() => categories.map((c) => ({ value: c, label: c })), [categories]);

  const { data: branchesRaw } = useQuery({
    queryKey: ["cw-branches-all"],
    queryFn: () => carWashApi.listBranches({ limit: 100 }),
    enabled: isConsolidated,
    staleTime: 5 * 60_000,
  });
  const branches = useMemo(() => normalizeListPayload(branchesRaw, "branches"), [branchesRaw]);

  // Pick a cashbook for a new expense as soon as the list arrives
  useEffect(() => {
    if (!cashbooks.length || editingRow) return;
    setForm((p) => (p.cashbookAccount ? p : { ...p, cashbookAccount: preferredCashbook(cashbooks, p.method) }));
  }, [cashbooks, editingRow]);

  // Auto-save the draft of a new expense (never of an edit)
  useEffect(() => {
    if (editingRow) return undefined;
    const dirty = form.items.some((i) => i.description || i.amount) || form.payee || form.description;
    if (!dirty) { clearDraft(DRAFT_KEY); return undefined; }
    const t = setTimeout(() => writeDraft(DRAFT_KEY, form), 400);
    return () => clearTimeout(t);
  }, [form, editingRow]);

  // ── Filters ──
  const setF = useCallback((key, val) => setFilters((prev) => ({ ...prev, [key]: val })), [setFilters]);
  const dateRanges = useMemo(() => datePresetRanges(), []);
  const quickPickActive = matchDatePreset(filters.dateFrom, filters.dateTo, dateRanges);
  const applyFilters = (e) => { e.preventDefault(); setPage(1); setAppliedFilters({ ...filters }); };
  const resetFilters = () => { const d = defaultFilters(); setFilters(d); setPage(1); setAppliedFilters(d); };

  // ── Form ──
  const openEdit = useCallback((row) => {
    setEditingRow(row);
    setForm({
      expenseDate: (row.expenseDate || todayISO()).slice(0, 10),
      payee: row.payee || "",
      category: row.category || "Supplies",
      description: row.description || "",
      method: row.method || "cash",
      cashbookAccount: row.cashbookAccount?._id || row.cashbookAccount || "",
      reference: row.reference || "",
      status: row.status || "draft",
      notes: row.notes || "",
      items: row.items?.length
        ? row.items.map((i) => ({ description: i.description, amount: String(i.amount) }))
        : [{ description: row.description || "", amount: String(row.amount || "") }],
    });
    setShowModal(true);
  }, []);
  const closeModal = () => {
    if (!editingRow) clearDraft(DRAFT_KEY);
    setShowModal(false);
    setEditingRow(null);
    setForm({ ...emptyForm(), cashbookAccount: preferredCashbook(cashbooks, "cash") });
  };
  const saveExpense = async (event) => {
    event.preventDefault();
    if (saving) return;
    if (isConsolidated && !editingRow && !form.branch) { toast.error("Select a branch for this expense"); return; }
    const items = form.items
      .map((i) => ({ description: String(i.description).trim(), amount: Number(i.amount) }))
      .filter((i) => i.description && i.amount > 0);
    if (!items.length) { toast.error("Add at least one item with a description and amount"); return; }
    if (form.status === "paid" && !form.cashbookAccount) { toast.error("Select the cashbook for this paid expense"); return; }
    const payload = { ...form, items, amount: items.reduce((s, i) => s + i.amount, 0), cashbookAccount: form.cashbookAccount || null };
    setSaving(true);
    try {
      if (editingRow) await carWashApi.updateExpense(editingRow._id, payload);
      else await carWashApi.createExpense(payload);
      toast.success(editingRow ? "Expense updated" : "Expense recorded");
      closeModal();
      await reload();
    } catch (error) {
      toast.error(error?.response?.data?.message || "Unable to save expense");
    } finally {
      setSaving(false);
    }
  };

  // ── Row actions ──
  const updateStatus = useCallback(async (row, status) => {
    if (status === row.status) return;
    const notes = status === "cancelled" ? window.prompt(`Reason for cancelling ${row.expenseNumber}?`, row.notes || "") : row.notes || "";
    if (notes === null) return; // cancelled the prompt
    const cashbookAccount = row.cashbookAccount?._id || row.cashbookAccount || (status === "paid" ? preferredCashbook(cashbooks, row.method) : null);
    if (status === "paid" && !cashbookAccount) { toast.error("Edit the expense and select its cashbook before marking it as paid"); return; }
    try {
      await carWashApi.updateExpenseStatus(row._id, { status, notes, cashbookAccount });
      await reload();
      toast.success("Expense status updated");
    } catch (error) {
      toast.error(error?.response?.data?.message || "Unable to update expense");
    }
  }, [cashbooks, reload]);

  const deleteExpense = useCallback(async (row) => {
    if (!(await confirm(`Delete draft expense ${row.expenseNumber}? This cannot be undone.`))) return;
    try {
      await carWashApi.deleteExpense(row._id);
      await reload();
      toast.success("Expense deleted");
    } catch (error) {
      toast.error(error?.response?.data?.message || "Unable to delete expense");
    }
  }, [confirm, reload]);

  const openQueueDisplay = () => {
    const activeId = localStorage.getItem("milik_active_company_id");
    if (activeId) window.open(`/display/carwash/${activeId}`, "_blank", "noopener,noreferrer");
  };

  const statusCell = useCallback((row, large = false) => {
    const status = row.status || "draft";
    if (!canUpdate || status === "cancelled") return <StatusBadge status={status} map={STATUS_MAP} />;
    // Approving (or paying an unapproved expense) is blocked for its preparer: shown disabled, reason on hover
    const block = row.approvedAt ? "" : (noApproveRight || approvalBlock(row.createdBy, "expense"));
    const options = STATUS_OPTIONS
      .filter((o) => NEXT_STATUSES[status]?.includes(o.value))
      .map((o) => (block && o.value !== status && ["approved", "paid"].includes(o.value) ? { ...o, disabled: true } : o));
    return (
      <RowSelect value={status} onChange={(v) => updateStatus(row, v)} large={large} className="w-24" options={options}
        title={block ? (typeof block === "string" ? block : "A different person must approve this expense.") : undefined} />
    );
  }, [canUpdate, noApproveRight, approvalBlock, updateStatus]);

  // ── Table ──
  const cell = "px-3 py-1.5 border-r border-gray-100";
  const columns = useMemo(() => [
    { label: "Date", width: "9%" },
    { label: "Expense", width: "10%" },
    { label: "Payee · Category" },
    { label: "Method", width: "7%" },
    { label: "Cashbook", width: isConsolidated ? "14%" : "18%" },
    ...(isConsolidated ? [{ label: "Branch", width: "9%" }] : []),
    { label: "Status", width: "12%" },
    { label: "Amount", align: "right", width: "9%" },
  ], [isConsolidated]);

  const renderRow = useCallback((row) => (
    <>
      <td className={`${cell} truncate text-slate-600`}>{fmtDate(row.expenseDate)}</td>
      <td className={`${cell} truncate font-bold text-slate-900`}>{row.expenseNumber || "-"}</td>
      <td className={`${cell} truncate`} title={[row.payee, row.category, row.description].filter(Boolean).join(" · ")}>
        {row.payee && <span className="font-semibold text-slate-800">{row.payee} · </span>}
        <span className={row.payee ? "text-slate-500" : "font-semibold text-slate-800"}>{row.category || "-"}</span>
      </td>
      <td className={`${cell} truncate text-slate-700`}>{methodLabel(row.method)}</td>
      <td className={`${cell} truncate text-slate-700`} title={cashbookLabel(row.cashbookAccount)}>{cashbookLabel(row.cashbookAccount)}</td>
      {isConsolidated && <td className={`${cell} truncate text-slate-700`}>{row.branch?.name || "-"}</td>}
      <td className="px-3 py-0 border-r border-gray-100">{statusCell(row)}</td>
      <td className={`${cell} text-right font-bold tabular-nums text-slate-900`}>{formatMoney(row.amount)}</td>
    </>
  ), [isConsolidated, statusCell]);

  const renderActions = useCallback((row) => (
    <div className="flex items-center justify-end gap-1">
      {canUpdate && canEditRow(row) && (
        <button type="button" onClick={() => openEdit(row)} title="Edit expense" className="p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900"><FaEdit size={12} /></button>
      )}
      {canDelete && row.status === "draft" && (
        <button type="button" onClick={() => deleteExpense(row)} title="Delete draft" className="p-1 text-red-500 hover:bg-red-50 hover:text-red-700"><FaTrashAlt size={11} /></button>
      )}
    </div>
  ), [canUpdate, canDelete, openEdit, deleteExpense]);

  const renderExpanded = useCallback((row) => <ExpenseDetails row={row} />, []);

  const unpaid = (summary?.draft?.amount || 0) + (summary?.approved?.amount || 0);
  const emptyText = "No Car Wash expenses found for the selected filters.";

  return (
    <CarWashShell showToolbar={false}>
      <form onSubmit={applyFilters}>
        <ListToolbar className="mb-1">
          {summary && (
            <>
              <ListToolbar.Stat label="Expenses" value={summary.totalCount ?? 0} />
              <ListToolbar.Stat label="Amount" value={`KES ${formatMoney(summary.totalAmount)}`} title="Draft + approved + paid (cancelled excluded)" />
              <ListToolbar.Stat label="Unpaid" value={`KES ${formatMoney(unpaid)}`} tone={unpaid > 0 ? "warn" : "neutral"}
                title={`${summary.draft?.count || 0} draft, ${summary.approved?.count || 0} approved but not paid`} />
              <ListToolbar.Divider />
            </>
          )}
          <ListToolbar.Input width="w-[150px]" placeholder="Payee / ref / description" value={filters.search} onChange={(e) => setF("search", e.target.value)} />
          <AppSelect value={filters.status} onChange={(v) => setF("status", v ?? "")} options={STATUS_OPTIONS} placeholder="All Statuses" clearable compact />
          <AppSelect value={filters.category} onChange={(v) => setF("category", v ?? "")} options={categoryOptions} placeholder="All Categories" searchable clearable compact />
          <AppSelect value={filters.method} onChange={(v) => setF("method", v ?? "")} options={METHOD_OPTIONS} placeholder="All Methods" clearable compact />
          <AppSelect value={filters.cashbookAccount} onChange={(v) => setF("cashbookAccount", v ?? "")} options={cashbookOptions} placeholder="All Cashbooks" searchable clearable compact />
          <AppSelect
            value={quickPickActive}
            onChange={(v) => { const r = dateRanges[v]; if (r) setFilters((p) => ({ ...p, dateFrom: r.from, dateTo: r.to })); }}
            options={DATE_PRESET_OPTIONS}
            placeholder="Quick pick…"
            clearable
            compact
          />
          <ListToolbar.Input type="date" title="From" width="w-[110px]" value={filters.dateFrom} onChange={(e) => setF("dateFrom", e.target.value)} />
          <span className="shrink-0 text-[10px] text-slate-400">—</span>
          <ListToolbar.Input type="date" title="To" width="w-[110px]" value={filters.dateTo} min={filters.dateFrom} onChange={(e) => setF("dateTo", e.target.value)} />
          <ListToolbar.Button type="submit" icon={FaSearch} variant="accent">Search</ListToolbar.Button>
          <ListToolbar.Button type="button" onClick={resetFilters} icon={FaRedoAlt} variant="dark">Reset</ListToolbar.Button>
          <ListToolbar.Divider />
          <ListToolbar.Button type="button" onClick={reload} icon={FaRedoAlt} variant="outline" iconClassName={loading ? "animate-spin" : ""}>Refresh</ListToolbar.Button>
          {canUpdate && <ListToolbar.Button type="button" onClick={() => setShowCategories(true)} icon={FaCog} variant="outline">Categories</ListToolbar.Button>}
          <ListToolbar.Button type="button" onClick={openQueueDisplay} icon={FaTv} variant="outline" title="Open customer queue display screen">Queue Display</ListToolbar.Button>
          {canCreate && (
            <>
              <ListToolbar.Divider />
              <ListToolbar.Button type="button" onClick={() => setShowModal(true)} icon={FaPlus} variant="primary">New Expense</ListToolbar.Button>
            </>
          )}
        </ListToolbar>
      </form>

      <div className="flex flex-col flex-1 min-h-0 border border-slate-200 bg-white shadow-sm">
        {isDesktop ? (
          <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
            <MilikTable
              columns={columns}
              rows={rows}
              rowKey="_id"
              loading={loading}
              minWidth="1000px"
              tableFixed
              actionsWidth="70px"
              empty={emptyText}
              renderRow={renderRow}
              renderActions={renderActions}
              renderExpanded={renderExpanded}
            />
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto">
            {stale && <TableProgressBar />}
            <div className={`divide-y divide-slate-200 ${stale ? STALE_BODY_CLASS : ""}`}>
              {showSpinner ? (
                <div className={`py-10 text-center text-xs font-semibold text-slate-400 ${spinnerVisible ? "" : "invisible"}`}><MilikLoader size="md" /></div>
              ) : displayRows.length ? displayRows.map((row) => {
                const expanded = expandedMobile === row._id;
                return (
                  <div key={row._id} className="p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-extrabold text-slate-900">{row.expenseNumber || "-"}</div>
                        <div className="mt-0.5 font-bold text-slate-700">{row.payee || row.category || "-"}{row.payee && <span className="font-normal text-slate-500"> · {row.category}</span>}</div>
                        <div className="text-[10px] text-slate-400">{fmtDate(row.expenseDate)} · {methodLabel(row.method)}</div>
                      </div>
                      <div className="flex-shrink-0 text-right">
                        <div className="font-extrabold text-slate-900">{formatMoney(row.amount)}</div>
                        <div className="mt-1">{statusCell(row, true)}</div>
                      </div>
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <button type="button" onClick={() => setExpandedMobile(expanded ? null : row._id)} className="inline-flex items-center gap-1 border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-500">
                        {expanded ? <FaChevronDown className="text-[9px]" /> : <FaChevronRight className="text-[9px]" />} Details
                      </button>
                      {renderActions(row)}
                    </div>
                    {expanded && <div className="mt-2 border border-slate-200 bg-[#F8FBF9] p-2"><ExpenseDetails row={row} /></div>}
                  </div>
                );
              }) : (
                <div className="py-10 text-center text-xs font-semibold text-slate-500">{emptyText}</div>
              )}
            </div>
          </div>
        )}
        <PaginationBar
          page={page}
          pages={pages}
          total={total}
          label="expenses"
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          loading={loading}
          onPrefetch={prefetchPage}
        />
      </div>

      {showModal && (
        <Modal
          title={editingRow ? `Edit Expense ${editingRow.expenseNumber || ""}` : "Record Expense"}
          onClose={closeModal}
          wide
          footer={
            <>
              <button type="button" onClick={closeModal} className="border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100">Cancel</button>
              <button type="submit" form="carwash-expense-form" disabled={saving} className="bg-[#0B3B2E] px-4 py-2 text-xs font-bold text-white hover:bg-[#0A3127] disabled:opacity-60">
                {saving ? "Saving…" : editingRow ? "Save Changes" : "Save Expense"}
              </button>
            </>
          }
        >
          <form id="carwash-expense-form" onSubmit={saveExpense}>
            {editingRow?.status === "approved" && (
              <p className="mb-3 border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800">Saving changes sends this approved expense back to draft, to be approved again.</p>
            )}
            <ExpenseForm form={form} setForm={setForm} cashbooks={cashbooks} cashbookOptions={cashbookOptions} categories={categories}
              isEditing={!!editingRow} branches={branches} isConsolidated={isConsolidated} approvalBlocked={createApprovalBlock || false} />
          </form>
        </Modal>
      )}

      {showCategories && (
        <CategoriesModal
          categories={categories}
          onClose={() => setShowCategories(false)}
          onSaved={(list) => { queryClient.setQueryData(categoriesKey, list); setShowCategories(false); }}
        />
      )}
    </CarWashShell>
  );
};

export default CarWashExpenses;
