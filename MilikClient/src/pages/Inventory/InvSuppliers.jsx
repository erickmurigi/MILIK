import React, { useCallback, useMemo, useState } from "react";
import { useSelector } from "react-redux";
import { useQueryClient } from "@tanstack/react-query";
import { FaEdit, FaPlus, FaRedoAlt, FaSyncAlt, FaToggleOff, FaToggleOn, FaTrashAlt } from "react-icons/fa";
import { toast } from "react-toastify";
import { selectCurrentCompany } from "../../redux/selectors";
import InventoryShell from "./InventoryShell";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import PaginationBar from "../../components/PaginationBar";
import AppSelect from "../../components/common/AppSelect";
import Modal from "../../components/common/Modal";
import { useConfirm } from "../../context/ConfirmContext";
import { useTabState } from "../../hooks/useTabState";
import { usePagedList } from "../../hooks/usePagedList";
import { useChangeEffect } from "../../hooks/useChangeEffect";
import useDebounce from "../../hooks/useDebounce";
import { inventoryApi, inventoryPages, toPage } from "../../services/inventoryApi";
import { useInvSelection, runBulk } from "./useInvSelection";
import { BulkActions } from "./invBulk";
import {
  NS_PAGE_SIZE, Field, Pill, ActivePill, inputClass, textareaClass, cell, cellLast,
  actionBtn, actionBtnDanger, footerBtn, footerPrimary,
} from "./invUi";
import { apiError, activeBusinessId } from "./invHelpers";

const NS = "/inventory/suppliers";
const STATUS_OPTIONS = [{ value: "active", label: "Active" }, { value: "inactive", label: "Inactive" }];
const defaultFilters = () => ({ search: "", status: "" });
const emptyForm = () => ({ name: "", contactName: "", phone: "", email: "", kraPin: "", address: "", notes: "" });

const COLUMNS = [
  { label: "Supplier" },
  { label: "Phone", width: "13%" },
  { label: "Email", width: "20%" },
  { label: "KRA PIN", width: "12%" },
  { label: "Status", width: "9%" },
];

// ── Supplier form ─────────────────────────────────────────────────────────────
const SupplierModal = ({ editing, onClose, onSaved }) => {
  const [form, setForm] = useState(() => (editing ? {
    name: editing.name, contactName: editing.contactName || "", phone: editing.phone || "", email: editing.email || "",
    kraPin: editing.kraPin || "", address: editing.address || "", notes: editing.notes || "",
  } : emptyForm()));
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const save = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!form.name.trim()) { toast.error("Enter the supplier name"); return; }
    setSaving(true);
    const payload = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v.trim()]));
    try {
      if (editing) await inventoryApi.updateSupplier(editing._id, payload);
      else await inventoryApi.createSupplier(payload);
      toast.success(editing ? "Supplier updated" : "Supplier created");
      onSaved();
    } catch (err) {
      toast.error(apiError(err, "Could not save the supplier"));
      setSaving(false);
    }
  };

  return (
    <Modal
      title={editing ? `Edit supplier · ${editing.name}` : "New supplier"}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={footerBtn}>Cancel</button>
          {!editing && <button type="button" onClick={() => setForm(emptyForm())} className={footerBtn}>Reset</button>}
          <button type="submit" form="inv-supplier-form" disabled={saving} className={footerPrimary}>{saving ? "Saving…" : "Save supplier"}</button>
        </>
      }
    >
      <form id="inv-supplier-form" onSubmit={save} className="grid grid-cols-2 gap-x-3 gap-y-2">
        <Field label="Supplier name" required>
          <input autoFocus className={inputClass} value={form.name} onChange={set("name")} placeholder="e.g. Bidco Distributors" />
        </Field>
        <Field label="Contact person">
          <input className={inputClass} value={form.contactName} onChange={set("contactName")} placeholder="Optional" />
        </Field>
        <Field label="Phone">
          <input type="tel" className={inputClass} value={form.phone} onChange={set("phone")} placeholder="Optional" />
        </Field>
        <Field label="Email">
          <input type="email" className={inputClass} value={form.email} onChange={set("email")} placeholder="Optional" />
        </Field>
        <Field label="KRA PIN">
          <input className={`${inputClass} uppercase placeholder:normal-case`} value={form.kraPin} onChange={set("kraPin")} placeholder="e.g. P051234567B" />
        </Field>
        <Field label="Address">
          <input className={inputClass} value={form.address} onChange={set("address")} placeholder="Optional" />
        </Field>
        <Field label="Notes" className="col-span-2">
          <textarea rows={2} className={textareaClass} value={form.notes} onChange={set("notes")} placeholder="Optional" />
        </Field>
        {!editing && (
          <p className="col-span-2 text-[11px] text-slate-600">A supplier account (under Accounts Payable) is created for this supplier automatically.</p>
        )}
      </form>
    </Modal>
  );
};

// ── Page ──────────────────────────────────────────────────────────────────────
const InvSuppliers = () => {
  const currentCompany = useSelector(selectCurrentCompany);
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const business = activeBusinessId(currentCompany);

  const [filters, setFilters] = useTabState(`${NS}:filters`, defaultFilters);
  const [page, setPage] = useTabState(`${NS}:page`, 1);
  const [pageSize, setPageSize] = useTabState(`${NS}:pageSize`, NS_PAGE_SIZE);
  const [modal, setModal] = useState(null); // null | { editing }
  const [working, setWorking] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const search = useDebounce(filters.search, 350);
  const setF = useCallback((k, v) => setFilters((p) => ({ ...p, [k]: v })), [setFilters]);
  useChangeEffect(() => setPage(1), [search, filters.status, pageSize]);

  const params = useMemo(() => (business ? {
    business,
    search: search || undefined,
    active: filters.status === "active" ? true : filters.status === "inactive" ? false : undefined,
    page,
    limit: pageSize,
  } : null), [business, search, filters.status, page, pageSize]);
  const fetchPage = useCallback(({ business: _b, ...p }, opts) => inventoryPages.suppliers(p, opts).then(toPage), []);
  const onError = useCallback(() => toast.error("Could not load suppliers"), []);
  const { rows, total, pages, loading, reload, prefetchPage } = usePagedList(NS, params, fetchPage, { onError });
  const sel = useInvSelection(rows, JSON.stringify(params));

  const afterWrite = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["inv-suppliers-ref"] });
    return reload();
  }, [queryClient, reload]);

  // ── actions ──
  const setActive = useCallback(async (s) => {
    try {
      await inventoryApi.updateSupplier(s._id, { active: s.active === false });
      toast.success(s.active === false ? "Supplier activated" : "Supplier deactivated");
      afterWrite();
    } catch (err) { toast.error(apiError(err, "Could not update the supplier")); }
  }, [afterWrite]);

  const deleteOne = useCallback(async (s) => {
    if (!(await confirm({ title: "Delete supplier", message: `Delete ${s.name}? A supplier with purchase orders can only be deactivated.`, confirmText: "Delete", isDangerous: true }))) return;
    try {
      await inventoryApi.deleteSupplier(s._id);
      toast.success("Supplier deleted");
      afterWrite();
    } catch (err) { toast.error(apiError(err, "Could not delete the supplier")); }
  }, [confirm, afterWrite]);

  const bulk = async (kind) => {
    const ids = [...sel.selected];
    if (kind === "delete" && !(await confirm({ title: "Delete suppliers", message: `Delete ${ids.length} supplier(s)? Any with purchase orders are skipped.`, confirmText: "Delete", isDangerous: true }))) return;
    setWorking(true);
    await runBulk(
      ids,
      (id) => (kind === "delete" ? inventoryApi.deleteSupplier(id) : inventoryApi.updateSupplier(id, { active: kind === "activate" })),
      { noun: "supplier", verb: kind === "delete" ? "deleted" : kind === "activate" ? "activated" : "deactivated", failHint: kind === "delete" ? "they have purchase orders" : "" },
    );
    sel.clear();
    setWorking(false);
    afterWrite();
  };

  const syncAccounts = async () => {
    setSyncing(true);
    try {
      const result = await inventoryApi.backfillSupplierApAccounts();
      toast.success(result?.message || "Supplier accounts are up to date");
      afterWrite();
    } catch (err) {
      toast.error(apiError(err, "Could not create the supplier accounts"));
    } finally {
      setSyncing(false);
    }
  };

  // ── table ──
  const renderRow = useCallback((s) => (
    <>
      <td className={`${cell} truncate normal-case`} title={[s.name, s.contactName, s.address].filter(Boolean).join(" · ")}>
        <span className="font-semibold text-slate-900">{s.name}</span>
        {s.contactName && <span className="ml-1.5 text-slate-500">· {s.contactName}</span>}
        {!s.apAccountId && <span className="ml-1.5"><Pill tone="amber" title="No payables account yet: click Sync accounts">No account</Pill></span>}
      </td>
      <td className={`${cell} truncate normal-case text-slate-700`}>{s.phone || "-"}</td>
      <td className={`${cell} truncate normal-case text-slate-700`} title={s.email || undefined}>{s.email || "-"}</td>
      <td className={`${cell} truncate text-slate-700`}>{s.kraPin || "-"}</td>
      <td className={cellLast}><ActivePill active={s.active !== false} /></td>
    </>
  ), []);

  const renderActions = useCallback((s) => (
    <div className="flex items-center justify-end gap-0.5">
      <button type="button" title="Edit" onClick={() => setModal({ editing: s })} className={actionBtn}><FaEdit size={12} /></button>
      <button type="button" title={s.active === false ? "Activate" : "Deactivate"} onClick={() => setActive(s)} className={actionBtn}>
        {s.active === false ? <FaToggleOff size={12} /> : <FaToggleOn size={12} />}
      </button>
      <button type="button" title="Delete" onClick={() => deleteOne(s)} className={actionBtnDanger}><FaTrashAlt size={11} /></button>
    </div>
  ), [setActive, deleteOne]);

  const hasFilters = !!(filters.search || filters.status);

  return (
    <InventoryShell>
      <ListToolbar className="mb-1">
        <ListToolbar.Stat label="Suppliers" value={total.toLocaleString()} />
        <ListToolbar.Divider />
        <ListToolbar.Input width="w-[200px]" placeholder="Name, contact, email, phone…" value={filters.search} onChange={(e) => setF("search", e.target.value)} />
        <AppSelect value={filters.status} onChange={(v) => setF("status", v ?? "")} options={STATUS_OPTIONS} placeholder="All statuses" clearable compact />
        {hasFilters && <ListToolbar.Button onClick={() => setFilters(defaultFilters())} icon={FaRedoAlt} variant="dark">Reset</ListToolbar.Button>}
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={reload} icon={FaRedoAlt} variant="outline" iconClassName={loading ? "animate-spin" : ""}>Refresh</ListToolbar.Button>
        <ListToolbar.Button onClick={syncAccounts} icon={FaSyncAlt} variant="outline" disabled={syncing} iconClassName={syncing ? "animate-spin" : ""} title="Create the missing payables (Accounts Payable) account for every supplier">
          Sync accounts
        </ListToolbar.Button>
        <BulkActions
          disabled={!sel.count || working}
          items={[
            { label: "Activate", icon: FaToggleOn, onClick: () => bulk("activate") },
            { label: "Deactivate", icon: FaToggleOff, onClick: () => bulk("deactivate") },
            { label: "Delete", icon: FaTrashAlt, danger: true, onClick: () => bulk("delete") },
          ]}
        />
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={() => setModal({ editing: null })} icon={FaPlus}>New Supplier</ListToolbar.Button>
      </ListToolbar>

      <div className="flex min-h-0 flex-1 flex-col border border-slate-200 bg-white shadow-sm">
        <MilikTable
          columns={COLUMNS}
          rows={rows}
          loading={loading && rows.length === 0}
          refreshing={loading && rows.length > 0}
          tableFixed
          minWidth="860px"
          actionsWidth="108px"
          empty={hasFilters ? "No suppliers match these filters." : "No suppliers yet. Add the people you buy stock from."}
          renderRow={renderRow}
          renderActions={renderActions}
          {...sel.tableProps}
        />
        <PaginationBar
          page={page}
          pages={pages}
          total={total}
          label="suppliers"
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          loading={loading}
          onPrefetch={prefetchPage}
          leftExtra={sel.leftExtra}
        />
      </div>

      {modal && (
        <SupplierModal
          editing={modal.editing}
          onClose={() => setModal(null)}
          onSaved={() => { setModal(null); afterWrite(); }}
        />
      )}
    </InventoryShell>
  );
};

export default InvSuppliers;
