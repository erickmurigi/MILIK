import React, { useCallback, useMemo, useState } from "react";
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
import TextArea from "../../components/common/TextArea";
import {
  Field, ActivePill, inputClass, cell, cellLast, actionBtn, actionBtnDanger, footerBtn, footerPrimary,
} from "./invUi";

const NS = "/inventory/categories";
const fetchCategories = () => inventoryApi.listCategories({ withCounts: "1" });
const matchCategory = (c, q) => c.name.toLowerCase().includes(q) || (c.description || "").toLowerCase().includes(q);
const ALSO = ["inv-categories-ref"];

const COLUMNS = [
  { label: "Category" },
  { label: "Products", align: "right", width: "12%" },
  { label: "Status", width: "10%" },
];

// also opened by "+ Add new category" from other forms (invQuickCreate.jsx)
export const CategoryModal = ({ editing, onClose, onSave }) => {
  const [form, setForm] = useState(() => ({ name: editing?.name || "", description: editing?.description || "" }));
  const [saving, setSaving] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) { toast.error("Enter the category name"); return; }
    setSaving(true);
    const ok = await onSave({ name: form.name.trim(), description: form.description.trim() });
    if (!ok) setSaving(false);
  };
  return (
    <Modal
      title={editing ? `Edit category · ${editing.name}` : "New category"}
      onClose={onClose}
      size="sm"
      footer={
        <>
          <button type="button" onClick={onClose} className={footerBtn}>Cancel</button>
          <button type="submit" form="inv-category-form" disabled={saving} className={footerPrimary}>{saving ? "Saving…" : "Save category"}</button>
        </>
      }
    >
      <form id="inv-category-form" onSubmit={submit} className="space-y-2">
        <Field label="Category name" required>
          <input autoFocus className={inputClass} value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="e.g. Beverages" />
        </Field>
        <Field label="Description">
          <TextArea maxLength={500} value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} placeholder="Optional" />
        </Field>
      </form>
    </Modal>
  );
};

const InvCategories = () => {
  const confirm = useConfirm();
  const list = useInvSetupList({ ns: NS, queryKey: "inv-categories", fetchList: fetchCategories, matches: matchCategory, alsoInvalidate: ALSO });
  const { write } = list;
  const [modal, setModal] = useState(null); // null | { editing }

  const save = (body) => write(
    () => (modal.editing ? inventoryApi.updateCategory(modal.editing._id, body) : inventoryApi.createCategory(body)),
    modal.editing ? "Category updated" : "Category created",
  ).then((ok) => { if (ok) setModal(null); return ok; });

  const toggle = useCallback((c) => write(
    () => inventoryApi.updateCategory(c._id, { active: c.active === false }),
    c.active === false ? "Category activated" : "Category deactivated",
  ), [write]);

  const remove = useCallback(async (c) => {
    if (!(await confirm(`Delete the category ${c.name}?`))) return;
    write(() => inventoryApi.deleteCategory(c._id), "Category deleted", "Could not delete the category");
  }, [confirm, write]);

  const renderRow = useCallback((c) => (
    <>
      <td className={`${cell} truncate normal-case`} title={[c.name, c.description].filter(Boolean).join(" · ")}>
        <span className="font-semibold text-slate-900">{c.name}</span>
        {c.description && <span className="ml-1.5 text-slate-500">· {c.description}</span>}
      </td>
      <td className={`${cell} text-right tabular-nums text-slate-900`}>{c.productCount ?? "-"}</td>
      <td className={cellLast}><ActivePill active={c.active !== false} /></td>
    </>
  ), []);

  const renderActions = useCallback((c) => (
    <div className="flex items-center justify-end gap-0.5">
      <button type="button" title="Edit" onClick={() => setModal({ editing: c })} className={actionBtn}><FaEdit size={12} /></button>
      <button type="button" title={c.active === false ? "Activate" : "Deactivate"} onClick={() => toggle(c)} className={actionBtn}>
        {c.active === false ? <FaToggleOff size={12} /> : <FaToggleOn size={12} />}
      </button>
      <button type="button" title={c.productCount ? "Has products: deactivate it instead" : "Delete"} disabled={c.productCount > 0} onClick={() => remove(c)} className={actionBtnDanger}><FaTrashAlt size={11} /></button>
    </div>
  ), [toggle, remove]);

  const hasFilters = !!(list.search || list.status);
  const emptyText = useMemo(() => (hasFilters ? "No categories match these filters." : "No categories yet. Add one to group your products."), [hasFilters]);

  return (
    <InventoryShell>
      <ListToolbar className="mb-1">
        <ListToolbar.Stat label="Categories" value={list.all.length} />
        <ListToolbar.Stat label="Active" value={list.activeCount} />
        <ListToolbar.Divider />
        <ListToolbar.Input width="w-[180px]" placeholder="Search categories…" value={list.search} onChange={(e) => list.setSearch(e.target.value)} />
        <AppSelect value={list.status} onChange={(v) => list.setStatus(v ?? "")} options={STATUS_FILTER_OPTIONS} placeholder="All statuses" clearable compact />
        {hasFilters && <ListToolbar.Button onClick={() => { list.setSearch(""); list.setStatus(""); }} icon={FaRedoAlt} variant="dark">Reset</ListToolbar.Button>}
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={list.refresh} icon={FaRedoAlt} variant="outline" iconClassName={list.loading ? "animate-spin" : ""}>Refresh</ListToolbar.Button>
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={() => setModal({ editing: null })} icon={FaPlus}>New Category</ListToolbar.Button>
      </ListToolbar>

      <div className="flex min-h-0 flex-1 flex-col border border-slate-200 bg-white shadow-sm">
        <MilikTable
          columns={COLUMNS}
          rows={list.rows}
          loading={list.blank}
          tableFixed
          minWidth="600px"
          actionsWidth="108px"
          empty={emptyText}
          renderRow={renderRow}
          renderActions={renderActions}
        />
        <PaginationBar
          page={list.page}
          pages={list.pages}
          total={list.filteredCount}
          label="categories"
          pageSize={list.pageSize}
          onPageChange={list.setPage}
          onPageSizeChange={list.setPageSize}
        />
      </div>

      {modal && <CategoryModal editing={modal.editing} onClose={() => setModal(null)} onSave={save} />}
    </InventoryShell>
  );
};

export default InvCategories;
