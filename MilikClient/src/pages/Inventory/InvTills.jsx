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
import { useTabState } from "../../hooks/useTabState";
import { useChangeEffect } from "../../hooks/useChangeEffect";
import { inventoryApi } from "../../services/inventoryApi";
import { useInvSetupList, STATUS_FILTER_OPTIONS } from "./useInvSetupList";
import { useInvSelection, runBulk } from "./useInvSelection";
import { BulkActions } from "./invBulk";
import {
  Field, Pill, ActivePill, inputClass, cell, cellLast, actionBtn, actionBtnDanger, footerBtn, footerPrimary,
} from "./invUi";
import { personName } from "./invHelpers";
import { useInvLocations } from "./invStockPickers";
import { useInvQuickCreate } from "./invQuickCreate";
import TextArea from "../../components/common/TextArea";

const NS = "/inventory/tills";
const ALSO = ["pos-my-tills"]; // the till's own list of tills (POS Terminal)
const fetchTills = () => inventoryApi.listTills();
const matchTill = (t, q) => [t.name, t.description, t.location?.name].some((v) => (v || "").toLowerCase().includes(q));
const tillActive = (t) => t.isActive !== false;

const COLUMNS = [
  { label: "Till" },
  { label: "Location", width: "20%" },
  { label: "Shift", width: "30%" },
  { label: "Status", width: "9%" },
];

const fmtOpened = (d) => (d ? new Date(d).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "");

const emptyForm = () => ({ location: "", name: "", description: "" });

const TillModal = ({ editing, locationOptions, defaultLocation, onClose, onSave }) => {
  const [form, setForm] = useState(() => (editing
    ? { location: editing.location?._id || editing.location || "", name: editing.name, description: editing.description || "" }
    : { ...emptyForm(), location: defaultLocation }));
  const quick = useInvQuickCreate();
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    if (!form.location) { toast.error("Choose the location"); return; }
    if (!form.name.trim()) { toast.error("Enter the till name"); return; }
    setSaving(true);
    const body = { name: form.name.trim(), description: form.description.trim() };
    const ok = await onSave(editing ? body : { ...body, location: form.location });
    if (!ok) setSaving(false);
  };

  return (
    <Modal
      title={editing ? `Edit till · ${editing.name}` : "New till"}
      onClose={onClose}
      size="sm"
      footer={
        <>
          <button type="button" onClick={onClose} className={footerBtn}>Cancel</button>
          {!editing && <button type="button" onClick={() => setForm({ ...emptyForm(), location: defaultLocation })} className={footerBtn}>Reset</button>}
          <button type="submit" form="inv-till-form" disabled={saving} className={footerPrimary}>{saving ? "Saving…" : "Save till"}</button>
        </>
      }
    >
      <form id="inv-till-form" onSubmit={submit} className="grid grid-cols-2 gap-x-3 gap-y-2">
        <Field label="Branch" required hint={editing ? "Can't be moved to another branch" : "Only shops and counters. Warehouses don't sell."}>
          {editing
            ? <input className={inputClass} value={editing.location?.name || "-"} disabled />
            : <AppSelect value={form.location} onChange={(v) => setForm((f) => ({ ...f, location: v ?? "" }))} options={locationOptions} placeholder="Choose branch" size="sm" searchable
                createLabel="Add new branch" onCreate={() => quick.open("branch", { onCreated: (l) => setForm((f) => ({ ...f, location: l._id })) })} />}
        </Field>
        <Field label="Till name" required>
          <input autoFocus className={inputClass} value={form.name} onChange={set("name")} placeholder="e.g. Till 1, Counter" />
        </Field>
        <Field label="Description" className="col-span-2">
          <TextArea maxLength={500} value={form.description} onChange={set("description")} placeholder="Optional" />
        </Field>
        <p className="col-span-2 text-[11px] text-slate-600">
          A till is one cash register. A cashier opens a shift on it before selling and closes it at the end of the day.
        </p>
      </form>
      {quick.element}
    </Modal>
  );
};

const InvTills = () => {
  const confirm = useConfirm();
  const [location, setLocation] = useTabState(`${NS}:location`, "");
  const byLocation = useCallback((t) => String(t.location?._id || t.location) === location, [location]);
  const list = useInvSetupList({
    ns: NS, queryKey: "inv-tills", fetchList: fetchTills, matches: matchTill, isActive: tillActive,
    where: location ? byLocation : undefined, alsoInvalidate: ALSO,
  });
  const { write, refresh, setPage } = list;
  useChangeEffect(() => setPage(1), [location]);
  const [modal, setModal] = useState(null); // null | { editing }
  const sel = useInvSelection(list.rows, `${list.search}|${list.status}|${location}|${list.page}|${list.pageSize}`);

  const locations = useInvLocations();
  // tills only sit where you sell: a warehouse (storage) never has a cash register
  const sellingLocations = useMemo(() => locations.filter((l) => l.type !== "warehouse"), [locations]);
  const locationOptions = useMemo(() => sellingLocations.map((l) => ({ value: l._id, label: l.name })), [sellingLocations]);
  const defaultLocation = location || sellingLocations.find((l) => l.isDefault)?._id || sellingLocations[0]?._id || "";
  const openCount = useMemo(() => list.all.filter((t) => t.openSession).length, [list.all]);

  const save = (body) => write(
    () => (modal.editing ? inventoryApi.updateTill(modal.editing._id, body) : inventoryApi.createTill(body)),
    modal.editing ? "Till updated" : "Till created",
  ).then((ok) => { if (ok) setModal(null); return ok; });

  const toggle = useCallback((t) => write(
    () => inventoryApi.updateTill(t._id, { isActive: !tillActive(t) }),
    tillActive(t) ? "Till deactivated" : "Till activated",
  ), [write]);

  const remove = useCallback(async (t) => {
    if (!(await confirm({ title: "Delete till", message: `Delete ${t.name}? This can't be undone.`, confirmText: "Delete", isDangerous: true }))) return;
    write(() => inventoryApi.deleteTill(t._id), "Till deleted", "Could not delete the till");
  }, [confirm, write]);

  const bulk = async (kind) => {
    const ids = [...sel.selected];
    if (kind === "delete" && !(await confirm({ title: "Delete tills", message: `Delete ${ids.length} till(s)? Tills with a shift open are skipped.`, confirmText: "Delete", isDangerous: true }))) return;
    await runBulk(
      ids,
      (id) => (kind === "delete" ? inventoryApi.deleteTill(id) : inventoryApi.updateTill(id, { isActive: kind === "activate" })),
      { noun: "till", verb: kind === "delete" ? "deleted" : kind === "activate" ? "activated" : "deactivated" },
    );
    sel.clear();
    refresh();
  };

  const renderRow = useCallback((t) => {
    const s = t.openSession;
    const who = s?.openedBy ? personName(s.openedBy) : "";
    return (
      <>
        <td className={`${cell} truncate normal-case`} title={[t.name, t.description].filter(Boolean).join(" · ")}>
          <span className="font-semibold text-slate-900">{t.name}</span>
          {t.description && <span className="ml-1.5 text-slate-500">· {t.description}</span>}
        </td>
        <td className={`${cell} truncate normal-case text-slate-700`}>{t.location?.name || "-"}</td>
        <td className={`${cell} truncate normal-case`} title={s ? `Shift ${s.sessionNumber || ""} opened ${fmtOpened(s.openedAt)}${who ? ` by ${who}` : ""}` : undefined}>
          {s ? (
            <>
              <Pill tone="amber">Open</Pill>
              <span className="ml-1.5 text-slate-900">{who || s.sessionNumber || "Shift"}</span>
              {s.openedAt && <span className="ml-1.5 text-slate-500">· since {fmtOpened(s.openedAt)}</span>}
            </>
          ) : <span className="text-slate-400">No shift open</span>}
        </td>
        <td className={cellLast}><ActivePill active={tillActive(t)} /></td>
      </>
    );
  }, []);

  const renderActions = useCallback((t) => (
    <div className="flex items-center justify-end gap-0.5">
      <button type="button" title="Edit" onClick={() => setModal({ editing: t })} className={actionBtn}><FaEdit size={12} /></button>
      <button type="button" title={tillActive(t) ? "Deactivate" : "Activate"} onClick={() => toggle(t)} className={actionBtn}>
        {tillActive(t) ? <FaToggleOn size={12} /> : <FaToggleOff size={12} />}
      </button>
      <button type="button" title={t.openSession ? "Close the open shift first" : "Delete"} disabled={!!t.openSession} onClick={() => remove(t)} className={actionBtnDanger}><FaTrashAlt size={11} /></button>
    </div>
  ), [toggle, remove]);

  const hasFilters = !!(list.search || list.status || location);
  const resetFilters = () => { list.setSearch(""); list.setStatus(""); setLocation(""); };

  return (
    <InventoryShell>
      <ListToolbar className="mb-1">
        <ListToolbar.Stat label="Tills" value={list.all.length} />
        <ListToolbar.Stat label="Active" value={list.activeCount} />
        <ListToolbar.Stat label="Shifts open" value={openCount} />
        <ListToolbar.Divider />
        <ListToolbar.Input width="w-[170px]" placeholder="Search tills…" value={list.search} onChange={(e) => list.setSearch(e.target.value)} />
        <AppSelect value={location} onChange={(v) => setLocation(v ?? "")} options={locationOptions} placeholder="All locations" searchable clearable compact />
        <AppSelect value={list.status} onChange={(v) => list.setStatus(v ?? "")} options={STATUS_FILTER_OPTIONS} placeholder="All statuses" clearable compact />
        {hasFilters && <ListToolbar.Button onClick={resetFilters} icon={FaRedoAlt} variant="dark">Reset</ListToolbar.Button>}
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={refresh} icon={FaRedoAlt} variant="outline" iconClassName={list.loading ? "animate-spin" : ""}>Refresh</ListToolbar.Button>
        <BulkActions
          disabled={!sel.count}
          items={[
            { label: "Activate", icon: FaToggleOn, onClick: () => bulk("activate") },
            { label: "Deactivate", icon: FaToggleOff, onClick: () => bulk("deactivate") },
            { label: "Delete", icon: FaTrashAlt, danger: true, onClick: () => bulk("delete") },
          ]}
        />
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={() => setModal({ editing: null })} icon={FaPlus}>New Till</ListToolbar.Button>
      </ListToolbar>

      <div className="flex min-h-0 flex-1 flex-col border border-slate-200 bg-white shadow-sm">
        <MilikTable
          columns={COLUMNS}
          rows={list.rows}
          loading={list.blank}
          tableFixed
          minWidth="760px"
          actionsWidth="108px"
          empty={hasFilters ? "No tills match these filters." : "No tills yet. Add one for each cash register at your locations."}
          renderRow={renderRow}
          renderActions={renderActions}
          {...sel.tableProps}
        />
        <PaginationBar
          page={list.page}
          pages={list.pages}
          total={list.filteredCount}
          label="tills"
          pageSize={list.pageSize}
          onPageChange={list.setPage}
          onPageSizeChange={list.setPageSize}
          leftExtra={sel.leftExtra}
        />
      </div>

      {modal && (
        <TillModal
          editing={modal.editing}
          locationOptions={locationOptions}
          defaultLocation={defaultLocation}
          onClose={() => setModal(null)}
          onSave={save}
        />
      )}
    </InventoryShell>
  );
};

export default InvTills;
