import React, { useCallback, useState } from "react";
import { FaEdit, FaListUl, FaPlus, FaRedoAlt, FaToggleOff, FaToggleOn, FaTrashAlt } from "react-icons/fa";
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

const NS = "/inventory/setup/units";
const fetchUnits = () => inventoryApi.listUnits();
const matchUnit = (u, q) => [u.name, u.abbreviation, u.description].some((v) => (v || "").toLowerCase().includes(q));

const SEED_UNITS = [
  { name: "Pieces", abbreviation: "pcs" },
  { name: "Kilograms", abbreviation: "kg" },
  { name: "Grams", abbreviation: "g" },
  { name: "Litres", abbreviation: "ltr" },
  { name: "Millilitres", abbreviation: "ml" },
  { name: "Metres", abbreviation: "m" },
  { name: "Boxes", abbreviation: "box" },
  { name: "Dozens", abbreviation: "doz" },
  { name: "Cartons", abbreviation: "ctn" },
  { name: "Packets", abbreviation: "pkt" },
  { name: "Bags", abbreviation: "bag" },
  { name: "Pairs", abbreviation: "pr" },
];

const COLUMNS = [
  { label: "Unit" },
  { label: "Short form", width: "14%" },
  { label: "Status", width: "10%" },
];

const emptyForm = () => ({ name: "", abbreviation: "", description: "" });

// also opened by "+ Add new unit" from the product form (invQuickCreate.jsx)
export const UnitModal = ({ editing, onClose, onSave }) => {
  const [form, setForm] = useState(() => (editing
    ? { name: editing.name, abbreviation: editing.abbreviation, description: editing.description || "" }
    : emptyForm()));
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) { toast.error("Enter the unit name"); return; }
    if (!form.abbreviation.trim()) { toast.error("Enter the short form"); return; }
    setSaving(true);
    const ok = await onSave({ name: form.name.trim(), abbreviation: form.abbreviation.trim(), description: form.description.trim() });
    if (!ok) setSaving(false);
  };

  return (
    <Modal
      title={editing ? `Edit unit · ${editing.name}` : "New unit"}
      onClose={onClose}
      size="sm"
      footer={
        <>
          <button type="button" onClick={onClose} className={footerBtn}>Cancel</button>
          {!editing && <button type="button" onClick={() => setForm(emptyForm())} className={footerBtn}>Reset</button>}
          <button type="submit" form="inv-unit-form" disabled={saving} className={footerPrimary}>{saving ? "Saving…" : "Save unit"}</button>
        </>
      }
    >
      <form id="inv-unit-form" onSubmit={submit} className="grid grid-cols-3 gap-x-3 gap-y-2">
        <Field label="Unit name" required className="col-span-2">
          <input autoFocus className={inputClass} value={form.name} onChange={set("name")} placeholder="e.g. Kilograms" />
        </Field>
        <Field label="Short form" required hint={editing ? "Products use this. Changing it does not update them." : undefined}>
          <input className={inputClass} value={form.abbreviation} onChange={set("abbreviation")} placeholder="e.g. kg" />
        </Field>
        <Field label="Description" className="col-span-3">
          <TextArea maxLength={500} value={form.description} onChange={set("description")} placeholder="Optional" />
        </Field>
      </form>
    </Modal>
  );
};

const InvUnitsOfMeasure = () => {
  const confirm = useConfirm();
  const list = useInvSetupList({ ns: NS, queryKey: "inv-units", fetchList: fetchUnits, matches: matchUnit });
  const { write, refresh } = list;
  const [modal, setModal] = useState(null); // null | { editing }
  const [seeding, setSeeding] = useState(false);
  const sel = useInvSelection(list.rows, `${list.search}|${list.status}|${list.page}|${list.pageSize}`);

  const save = (body) => write(
    () => (modal.editing ? inventoryApi.updateUnit(modal.editing._id, body) : inventoryApi.createUnit(body)),
    modal.editing ? "Unit updated" : "Unit created",
  ).then((ok) => { if (ok) setModal(null); return ok; });

  const toggle = useCallback((u) => write(
    () => inventoryApi.updateUnit(u._id, { active: u.active === false }),
    u.active === false ? "Unit activated" : "Unit deactivated",
  ), [write]);

  const remove = useCallback(async (u) => {
    if (!(await confirm({ title: "Delete unit", message: `Delete ${u.name} (${u.abbreviation})? A unit used by products can only be deactivated.`, confirmText: "Delete", isDangerous: true }))) return;
    write(() => inventoryApi.deleteUnit(u._id), "Unit deleted", "Could not delete the unit");
  }, [confirm, write]);

  const bulkActive = async (active) => {
    await runBulk([...sel.selected], (id) => inventoryApi.updateUnit(id, { active }), { noun: "unit", verb: active ? "activated" : "deactivated" });
    sel.clear();
    refresh();
  };

  const seedDefaults = async () => {
    const have = new Set(list.all.map((u) => u.abbreviation.toLowerCase()));
    const missing = SEED_UNITS.filter((u) => !have.has(u.abbreviation));
    if (!missing.length) { toast.info("All the standard units are already here"); return; }
    if (!(await confirm({ title: "Add standard units", message: `Add ${missing.length} standard units (${missing.map((u) => u.abbreviation).join(", ")})?`, confirmText: "Add units" }))) return;
    setSeeding(true);
    await runBulk(missing, (u) => inventoryApi.createUnit(u), { noun: "unit", verb: "added" });
    setSeeding(false);
    refresh();
  };

  const renderRow = useCallback((u) => (
    <>
      <td className={`${cell} truncate normal-case`} title={[u.name, u.description].filter(Boolean).join(" · ")}>
        <span className="font-semibold text-slate-900">{u.name}</span>
        {u.description && <span className="ml-1.5 text-slate-500">· {u.description}</span>}
      </td>
      <td className={`${cell} truncate normal-case font-bold text-slate-900`}>{u.abbreviation}</td>
      <td className={cellLast}><ActivePill active={u.active !== false} /></td>
    </>
  ), []);

  const renderActions = useCallback((u) => (
    <div className="flex items-center justify-end gap-0.5">
      <button type="button" title="Edit" onClick={() => setModal({ editing: u })} className={actionBtn}><FaEdit size={12} /></button>
      <button type="button" title={u.active === false ? "Activate" : "Deactivate"} onClick={() => toggle(u)} className={actionBtn}>
        {u.active === false ? <FaToggleOff size={12} /> : <FaToggleOn size={12} />}
      </button>
      <button type="button" title="Delete" onClick={() => remove(u)} className={actionBtnDanger}><FaTrashAlt size={11} /></button>
    </div>
  ), [toggle, remove]);

  const hasFilters = !!(list.search || list.status);

  return (
    <InventoryShell>
      <ListToolbar className="mb-1">
        <ListToolbar.Stat label="Units" value={list.all.length} />
        <ListToolbar.Stat label="Active" value={list.activeCount} />
        <ListToolbar.Divider />
        <ListToolbar.Input width="w-[180px]" placeholder="Search units…" value={list.search} onChange={(e) => list.setSearch(e.target.value)} />
        <AppSelect value={list.status} onChange={(v) => list.setStatus(v ?? "")} options={STATUS_FILTER_OPTIONS} placeholder="All statuses" clearable compact />
        {hasFilters && <ListToolbar.Button onClick={() => { list.setSearch(""); list.setStatus(""); }} icon={FaRedoAlt} variant="dark">Reset</ListToolbar.Button>}
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={refresh} icon={FaRedoAlt} variant="outline" iconClassName={list.loading ? "animate-spin" : ""}>Refresh</ListToolbar.Button>
        <ListToolbar.Button onClick={seedDefaults} icon={FaListUl} variant="outline" disabled={seeding || list.blank} title="Add the common units (pcs, kg, ltr…) you don't have yet">
          {seeding ? "Adding…" : "Add standard units"}
        </ListToolbar.Button>
        <BulkActions
          disabled={!sel.count}
          items={[
            { label: "Activate", icon: FaToggleOn, onClick: () => bulkActive(true) },
            { label: "Deactivate", icon: FaToggleOff, onClick: () => bulkActive(false) },
          ]}
        />
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={() => setModal({ editing: null })} icon={FaPlus}>New Unit</ListToolbar.Button>
      </ListToolbar>

      <div className="flex min-h-0 flex-1 flex-col border border-slate-200 bg-white shadow-sm">
        <MilikTable
          columns={COLUMNS}
          rows={list.rows}
          loading={list.blank}
          tableFixed
          minWidth="600px"
          actionsWidth="108px"
          empty={hasFilters ? "No units match these filters." : "No units yet. Click Add standard units, or add your own (kg, pcs, ltr…)."}
          renderRow={renderRow}
          renderActions={renderActions}
          {...sel.tableProps}
        />
        <PaginationBar
          page={list.page}
          pages={list.pages}
          total={list.filteredCount}
          label="units"
          pageSize={list.pageSize}
          onPageChange={list.setPage}
          onPageSizeChange={list.setPageSize}
          leftExtra={sel.leftExtra}
        />
      </div>

      {modal && <UnitModal editing={modal.editing} onClose={() => setModal(null)} onSave={save} />}
    </InventoryShell>
  );
};

export default InvUnitsOfMeasure;
