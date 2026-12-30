import React, { useCallback, useState } from "react";
import { FaEdit, FaPlus, FaRedoAlt, FaToggleOff, FaToggleOn, FaTrashAlt } from "react-icons/fa";
import { toast } from "react-toastify";
import InventoryShell from "./InventoryShell";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import PaginationBar from "../../components/PaginationBar";
import AppSelect from "../../components/common/AppSelect";
import Modal from "../../components/common/Modal";
import { useConfirm } from "../../context/ConfirmContext";
import { inventoryApi } from "../../services/inventoryApi";
import { useInvSetupList, STATUS_FILTER_OPTIONS } from "./useInvSetupList";
import { useInvSelection, runBulk } from "./useInvSelection";
import { BulkActions } from "./invBulk";
import TextArea from "../../components/common/TextArea";
import {
  Field, ActivePill, inputClass, cell, cellLast, actionBtn, actionBtnDanger, footerBtn, footerPrimary,
} from "./invUi";

const NS = "/inventory/setup/tax-groups";
const fetchTaxGroups = () => inventoryApi.listTaxGroups();
const matchTaxGroup = (t, q) => t.name.toLowerCase().includes(q) || (t.description || "").toLowerCase().includes(q);

const TYPE_LABELS = { standard: "Standard", zero: "Zero-rated", exempt: "Exempt" };
const TYPE_OPTIONS = Object.entries(TYPE_LABELS).map(([value, label]) => ({ value, label }));

const COLUMNS = [
  { label: "Tax group" },
  { label: "Rate", align: "right", width: "10%" },
  { label: "Type", width: "14%" },
  { label: "Status", width: "10%" },
];

const emptyForm = () => ({ name: "", rate: "", type: "standard", description: "" });

const TaxGroupModal = ({ editing, onClose, onSave }) => {
  const [form, setForm] = useState(() => (editing
    ? { name: editing.name, rate: String(editing.rate ?? ""), type: editing.type || "standard", description: editing.description || "" }
    : emptyForm()));
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  // zero-rated and exempt groups are always 0%
  const setType = (v) => setForm((f) => ({ ...f, type: v || "standard", rate: v && v !== "standard" ? "0" : f.rate }));

  const submit = async (e) => {
    e.preventDefault();
    const rate = Number(form.rate);
    if (!form.name.trim()) { toast.error("Enter the tax group name"); return; }
    if (form.rate === "" || !Number.isFinite(rate) || rate < 0 || rate > 100) { toast.error("Enter a rate between 0 and 100"); return; }
    setSaving(true);
    const ok = await onSave({ name: form.name.trim(), rate, type: form.type, description: form.description.trim() });
    if (!ok) setSaving(false);
  };

  return (
    <Modal
      title={editing ? `Edit tax group · ${editing.name}` : "New tax group"}
      onClose={onClose}
      size="sm"
      footer={
        <>
          <button type="button" onClick={onClose} className={footerBtn}>Cancel</button>
          {!editing && <button type="button" onClick={() => setForm(emptyForm())} className={footerBtn}>Reset</button>}
          <button type="submit" form="inv-tax-group-form" disabled={saving} className={footerPrimary}>{saving ? "Saving…" : "Save tax group"}</button>
        </>
      }
    >
      <form id="inv-tax-group-form" onSubmit={submit} className="grid grid-cols-2 gap-x-3 gap-y-2">
        <Field label="Tax group name" required className="col-span-2">
          <input autoFocus className={inputClass} value={form.name} onChange={set("name")} placeholder="e.g. Standard VAT" />
        </Field>
        <Field label="Type" required>
          <AppSelect value={form.type} onChange={setType} options={TYPE_OPTIONS} size="sm" />
        </Field>
        <Field label="Rate (%)" required>
          <input type="number" min="0" max="100" step="0.01" className={inputClass} value={form.rate} onChange={set("rate")} disabled={form.type !== "standard"} placeholder="e.g. 16" />
        </Field>
        <Field label="Description" className="col-span-2">
          <TextArea maxLength={500} value={form.description} onChange={set("description")} placeholder="Optional" />
        </Field>
      </form>
    </Modal>
  );
};

const InvTaxGroups = () => {
  const confirm = useConfirm();
  const list = useInvSetupList({ ns: NS, queryKey: "inv-tax-groups", fetchList: fetchTaxGroups, matches: matchTaxGroup });
  const { write, refresh } = list;
  const [modal, setModal] = useState(null); // null | { editing }
  const sel = useInvSelection(list.rows, `${list.search}|${list.status}|${list.page}|${list.pageSize}`);

  const save = (body) => write(
    () => (modal.editing ? inventoryApi.updateTaxGroup(modal.editing._id, body) : inventoryApi.createTaxGroup(body)),
    modal.editing ? "Tax group updated" : "Tax group created",
  ).then((ok) => { if (ok) setModal(null); return ok; });

  const toggle = useCallback((t) => write(
    () => inventoryApi.updateTaxGroup(t._id, { active: t.active === false }),
    t.active === false ? "Tax group activated" : "Tax group deactivated",
  ), [write]);

  const remove = useCallback(async (t) => {
    if (!(await confirm({ title: "Delete tax group", message: `Delete ${t.name}?`, confirmText: "Delete", isDangerous: true }))) return;
    write(() => inventoryApi.deleteTaxGroup(t._id), "Tax group deleted", "Could not delete the tax group");
  }, [confirm, write]);

  const bulkActive = async (active) => {
    await runBulk([...sel.selected], (id) => inventoryApi.updateTaxGroup(id, { active }), { noun: "tax group", verb: active ? "activated" : "deactivated" });
    sel.clear();
    refresh();
  };

  const renderRow = useCallback((t) => (
    <>
      <td className={`${cell} truncate normal-case`} title={[t.name, t.description].filter(Boolean).join(" · ")}>
        <span className="font-semibold text-slate-900">{t.name}</span>
        {t.description && <span className="ml-1.5 text-slate-500">· {t.description}</span>}
      </td>
      <td className={`${cell} text-right font-bold tabular-nums text-slate-900`}>{Number(t.rate || 0)}%</td>
      <td className={`${cell} truncate normal-case text-slate-700`}>{TYPE_LABELS[t.type || "standard"] || t.type}</td>
      <td className={cellLast}><ActivePill active={t.active !== false} /></td>
    </>
  ), []);

  const renderActions = useCallback((t) => (
    <div className="flex items-center justify-end gap-0.5">
      <button type="button" title="Edit" onClick={() => setModal({ editing: t })} className={actionBtn}><FaEdit size={12} /></button>
      <button type="button" title={t.active === false ? "Activate" : "Deactivate"} onClick={() => toggle(t)} className={actionBtn}>
        {t.active === false ? <FaToggleOff size={12} /> : <FaToggleOn size={12} />}
      </button>
      <button type="button" title="Delete" onClick={() => remove(t)} className={actionBtnDanger}><FaTrashAlt size={11} /></button>
    </div>
  ), [toggle, remove]);

  const hasFilters = !!(list.search || list.status);

  return (
    <InventoryShell>
      <ListToolbar className="mb-1">
        <ListToolbar.Stat label="Tax groups" value={list.all.length} />
        <ListToolbar.Stat label="Active" value={list.activeCount} />
        <ListToolbar.Divider />
        <ListToolbar.Input width="w-[180px]" placeholder="Search tax groups…" value={list.search} onChange={(e) => list.setSearch(e.target.value)} />
        <AppSelect value={list.status} onChange={(v) => list.setStatus(v ?? "")} options={STATUS_FILTER_OPTIONS} placeholder="All statuses" clearable compact />
        {hasFilters && <ListToolbar.Button onClick={() => { list.setSearch(""); list.setStatus(""); }} icon={FaRedoAlt} variant="dark">Reset</ListToolbar.Button>}
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={refresh} icon={FaRedoAlt} variant="outline" iconClassName={list.loading ? "animate-spin" : ""}>Refresh</ListToolbar.Button>
        <BulkActions
          disabled={!sel.count}
          items={[
            { label: "Activate", icon: FaToggleOn, onClick: () => bulkActive(true) },
            { label: "Deactivate", icon: FaToggleOff, onClick: () => bulkActive(false) },
          ]}
        />
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={() => setModal({ editing: null })} icon={FaPlus}>New Tax Group</ListToolbar.Button>
      </ListToolbar>

      <div className="flex min-h-0 flex-1 flex-col border border-slate-200 bg-white shadow-sm">
        <MilikTable
          columns={COLUMNS}
          rows={list.rows}
          loading={list.blank}
          tableFixed
          minWidth="640px"
          actionsWidth="108px"
          empty={hasFilters ? "No tax groups match these filters." : "No tax groups yet. Add your VAT rates, e.g. 16% Standard, 0% Zero-rated, Exempt."}
          renderRow={renderRow}
          renderActions={renderActions}
          {...sel.tableProps}
        />
        <PaginationBar
          page={list.page}
          pages={list.pages}
          total={list.filteredCount}
          label="tax groups"
          pageSize={list.pageSize}
          onPageChange={list.setPage}
          onPageSizeChange={list.setPageSize}
          leftExtra={sel.leftExtra}
        />
      </div>

      {modal && <TaxGroupModal editing={modal.editing} onClose={() => setModal(null)} onSave={save} />}
    </InventoryShell>
  );
};

export default InvTaxGroups;
