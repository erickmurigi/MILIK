import React, { useCallback, useState } from "react";
import { FaEdit, FaPlus, FaRedoAlt, FaStar, FaToggleOff, FaToggleOn, FaTrashAlt } from "react-icons/fa";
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
import {
  Field, Toggle, Pill, ActivePill, inputClass, cell, cellLast, actionBtn, actionBtnDanger, footerBtn, footerPrimary,
} from "./invUi";

const NS = "/inventory/locations";
const fetchLocations = () => inventoryApi.listLocations();
const matchLocation = (l, q) => [l.name, l.code, l.address, l.phone].some((v) => (v || "").toLowerCase().includes(q));
const ALSO = ["inv-locations-ref"];

// A branch is a location you sell from (it can have tills); a warehouse only stores stock.
const TYPE_LABELS = { retail: "Branch (shop)", warehouse: "Warehouse (storage)", counter: "Counter" };
const TYPE_OPTIONS = Object.entries(TYPE_LABELS).map(([value, label]) => ({ value, label }));
const SELLING_TYPE_OPTIONS = TYPE_OPTIONS.filter((o) => o.value !== "warehouse");

const COLUMNS = [
  { label: "Location" },
  { label: "Type", width: "11%" },
  { label: "Address", width: "24%" },
  { label: "Phone", width: "13%" },
  { label: "Status", width: "9%" },
];

const emptyForm = () => ({ name: "", code: "", type: "retail", address: "", phone: "", isDefault: false });

// also opened by "+ Add new location / branch" from other forms (invQuickCreate.jsx);
// sellingOnly (a till's branch) leaves out the warehouse type, since warehouses don't sell
export const LocationModal = ({ editing, sellingOnly = false, onClose, onSave }) => {
  const [form, setForm] = useState(() => (editing ? {
    name: editing.name, code: editing.code || "", type: editing.type || "retail",
    address: editing.address || "", phone: editing.phone || "", isDefault: !!editing.isDefault,
  } : emptyForm()));
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) { toast.error("Enter the location name"); return; }
    setSaving(true);
    const ok = await onSave({ ...form, name: form.name.trim(), code: form.code.trim(), address: form.address.trim(), phone: form.phone.trim() });
    if (!ok) setSaving(false);
  };

  return (
    <Modal
      title={editing ? `Edit branch / location · ${editing.name}` : "New branch / location"}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={footerBtn}>Cancel</button>
          {!editing && <button type="button" onClick={() => setForm(emptyForm())} className={footerBtn}>Reset</button>}
          <button type="submit" form="inv-location-form" disabled={saving} className={footerPrimary}>{saving ? "Saving…" : "Save location"}</button>
        </>
      }
    >
      <form id="inv-location-form" onSubmit={submit} className="grid grid-cols-2 gap-x-3 gap-y-2">
        <Field label="Branch / location name" required className="col-span-2">
          <input autoFocus className={inputClass} value={form.name} onChange={set("name")} placeholder="e.g. Westlands branch" />
        </Field>
        <Field label="Code">
          <input className={`${inputClass} uppercase placeholder:normal-case`} value={form.code} onChange={set("code")} placeholder="Blank = Milik makes one" />
        </Field>
        <Field label="Type" required>
          <AppSelect value={form.type} onChange={(v) => setForm((f) => ({ ...f, type: v || "retail" }))} options={sellingOnly ? SELLING_TYPE_OPTIONS : TYPE_OPTIONS} size="sm" />
        </Field>
        <Field label="Address" className="col-span-2">
          <input className={inputClass} value={form.address} onChange={set("address")} placeholder="Optional" />
        </Field>
        <Field label="Phone">
          <input type="tel" className={inputClass} value={form.phone} onChange={set("phone")} placeholder="Optional" />
        </Field>
        <div className="flex items-end">
          <Toggle
            checked={form.isDefault}
            disabled={!!editing?.isDefault}
            onChange={(v) => setForm((f) => ({ ...f, isDefault: v }))}
            label="Default location"
            title={editing?.isDefault ? "Already the default: make another location the default to change it" : "Used first on new sales, orders and adjustments"}
          />
        </div>
      </form>
    </Modal>
  );
};

const InvLocations = () => {
  const confirm = useConfirm();
  const list = useInvSetupList({ ns: NS, queryKey: "inv-locations", fetchList: fetchLocations, matches: matchLocation, alsoInvalidate: ALSO });
  const { write, refresh } = list;
  const [modal, setModal] = useState(null); // null | { editing }
  const sel = useInvSelection(list.rows, `${list.search}|${list.status}|${list.page}|${list.pageSize}`);

  const save = (body) => write(
    () => (modal.editing ? inventoryApi.updateLocation(modal.editing._id, body) : inventoryApi.createLocation(body)),
    modal.editing ? "Location updated" : "Location created",
  ).then((ok) => { if (ok) setModal(null); return ok; });

  const toggle = useCallback((l) => write(
    () => inventoryApi.updateLocation(l._id, { active: l.active === false }),
    l.active === false ? "Location activated" : "Location deactivated",
  ), [write]);

  const makeDefault = useCallback((l) => write(
    () => inventoryApi.updateLocation(l._id, { isDefault: true }),
    `${l.name} is now the default location`,
  ), [write]);

  const remove = useCallback(async (l) => {
    if (!(await confirm({ title: "Delete location", message: `Delete ${l.name}? A location with stock movements can only be deactivated.`, confirmText: "Delete", isDangerous: true }))) return;
    write(() => inventoryApi.deleteLocation(l._id), "Location deleted", "Could not delete the location");
  }, [confirm, write]);

  const bulkActive = async (active) => {
    await runBulk([...sel.selected], (id) => inventoryApi.updateLocation(id, { active }), { noun: "location", verb: active ? "activated" : "deactivated" });
    sel.clear();
    refresh();
  };

  const renderRow = useCallback((l) => (
    <>
      <td className={`${cell} truncate normal-case`} title={[l.name, l.code].filter(Boolean).join(" · ")}>
        <span className="font-semibold text-slate-900">{l.name}</span>
        {l.code && <span className="ml-1.5 text-slate-500">· {l.code}</span>}
        {l.isDefault && <span className="ml-1.5"><Pill tone="blue">Default</Pill></span>}
      </td>
      <td className={`${cell} truncate normal-case text-slate-700`}>{TYPE_LABELS[l.type] || l.type}</td>
      <td className={`${cell} truncate normal-case text-slate-600`} title={l.address || undefined}>{l.address || "-"}</td>
      <td className={`${cell} truncate normal-case text-slate-600`}>{l.phone || "-"}</td>
      <td className={cellLast}><ActivePill active={l.active !== false} /></td>
    </>
  ), []);

  const renderActions = useCallback((l) => (
    <div className="flex items-center justify-end gap-0.5">
      <button type="button" title="Edit" onClick={() => setModal({ editing: l })} className={actionBtn}><FaEdit size={12} /></button>
      <button type="button" title={l.isDefault ? "Default location" : "Make default"} disabled={l.isDefault || l.active === false} onClick={() => makeDefault(l)} className={actionBtn}><FaStar size={12} /></button>
      <button type="button" title={l.active === false ? "Activate" : "Deactivate"} onClick={() => toggle(l)} className={actionBtn}>
        {l.active === false ? <FaToggleOff size={12} /> : <FaToggleOn size={12} />}
      </button>
      <button type="button" title={l.isDefault ? "The default location cannot be deleted" : "Delete"} disabled={l.isDefault} onClick={() => remove(l)} className={actionBtnDanger}><FaTrashAlt size={11} /></button>
    </div>
  ), [toggle, makeDefault, remove]);

  const hasFilters = !!(list.search || list.status);

  return (
    <InventoryShell>
      <ListToolbar className="mb-1">
        <ListToolbar.Stat label="Locations" value={list.all.length} />
        <ListToolbar.Stat label="Active" value={list.activeCount} />
        <ListToolbar.Divider />
        <ListToolbar.Input width="w-[190px]" placeholder="Name, code, address…" value={list.search} onChange={(e) => list.setSearch(e.target.value)} />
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
        <ListToolbar.Button onClick={() => setModal({ editing: null })} icon={FaPlus}>New Branch / Location</ListToolbar.Button>
      </ListToolbar>

      <div className="flex min-h-0 flex-1 flex-col border border-slate-200 bg-white shadow-sm">
        <MilikTable
          columns={COLUMNS}
          rows={list.rows}
          loading={list.blank}
          tableFixed
          minWidth="760px"
          actionsWidth="136px"
          empty={hasFilters ? "No locations match these filters." : "No locations yet. Add your shop, store or warehouse."}
          renderRow={renderRow}
          renderActions={renderActions}
          {...sel.tableProps}
        />
        <PaginationBar
          page={list.page}
          pages={list.pages}
          total={list.filteredCount}
          label="locations"
          pageSize={list.pageSize}
          onPageChange={list.setPage}
          onPageSizeChange={list.setPageSize}
          leftExtra={sel.leftExtra}
        />
      </div>

      {modal && <LocationModal editing={modal.editing} onClose={() => setModal(null)} onSave={save} />}
    </InventoryShell>
  );
};

export default InvLocations;
