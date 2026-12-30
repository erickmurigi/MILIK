// Setup → Extra Cost Types: the landed costs you pick from a dropdown on Receive goods (Transport, Clearing &
// forwarding, Import duty…). Each type remembers how that cost is usually handled — how it is spread over the
// delivery, whether VAT is charged on it and at what rate, and who usually charges it — so a delivery row fills
// itself in. Anything can still be changed on the delivery.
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
import { useSuppliers } from "./invStockPickers";
import { useInvQuickCreate } from "./invQuickCreate";
import { DEFAULT_VAT_RATE } from "./invHelpers";
import { Field, ActivePill, inputClass, cell, cellLast, actionBtn, actionBtnDanger, footerBtn, footerPrimary } from "./invUi";

const NS = "/inventory/setup/cost-types";
const fetchCostTypes = () => inventoryApi.listCostTypes();
const matchType = (t, q) => [t.name, t.party?.name].some((v) => (v || "").toLowerCase().includes(q));

const SPREAD_OPTIONS = [
  { value: "value", label: "By value (dearer items carry more)" },
  { value: "qty", label: "By quantity (same per unit)" },
];
const PAY_TO_OPTIONS = [
  { value: "supplier", label: "The order's supplier" },
  { value: "other", label: "Another supplier (transporter, agent)" },
  { value: "paid", label: "Paid on the spot (cash / bank)" },
];
const payText = (t) => (t.payTo === "paid" ? "Paid on the spot" : t.payTo === "other" ? t.party?.name || "Another supplier" : "The order's supplier");

// common landed costs; VAT as usually charged (duty, levies and insurance carry none)
const SEED_TYPES = [
  { name: "Transport / freight", spreadBy: "value", vat: true, vatRate: 16, payTo: "supplier" },
  { name: "Clearing & forwarding", spreadBy: "value", vat: true, vatRate: 16, payTo: "other" },
  { name: "Import duty", spreadBy: "value", vat: false, vatRate: 16, payTo: "paid" },
  { name: "Import levies", spreadBy: "value", vat: false, vatRate: 16, payTo: "paid" },
  { name: "Insurance", spreadBy: "value", vat: false, vatRate: 16, payTo: "other" },
  { name: "Loading & offloading", spreadBy: "qty", vat: false, vatRate: 16, payTo: "paid" },
];

const COLUMNS = [
  { label: "Cost type" },
  { label: "Spread", width: "14%" },
  { label: "VAT", width: "10%" },
  { label: "Usually charged by", width: "24%" },
  { label: "Status", width: "10%" },
];

const emptyForm = () => ({ name: "", spreadBy: "value", vat: false, vatRate: String(DEFAULT_VAT_RATE), payTo: "supplier", party: "" });

// also opened by "+ Add new cost type" from the Receive goods dropdown (invQuickCreate.jsx)
export const CostTypeModal = ({ editing, onClose, onSave }) => {
  const suppliers = useSuppliers();
  const quick = useInvQuickCreate();
  const [form, setForm] = useState(() => (editing
    ? { name: editing.name, spreadBy: editing.spreadBy || "value", vat: !!editing.vat, vatRate: String(editing.vatRate ?? DEFAULT_VAT_RATE),
      payTo: editing.payTo || "supplier", party: editing.party?._id || editing.party || "" }
    : emptyForm()));
  const [saving, setSaving] = useState(false);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) { toast.error("Enter the cost name"); return; }
    const rate = Number(form.vatRate);
    if (form.vat && !(form.vatRate !== "" && rate > 0 && rate <= 100)) { toast.error("Enter the VAT % (1–100), or untick VAT"); return; }
    setSaving(true);
    const ok = await onSave({
      name: form.name.trim(), spreadBy: form.spreadBy, vat: form.vat, vatRate: form.vat ? rate : DEFAULT_VAT_RATE,
      payTo: form.payTo, party: form.payTo === "other" ? form.party || null : null,
    });
    if (!ok) setSaving(false);
  };

  return (
    <Modal
      title={editing ? `Edit cost type · ${editing.name}` : "New extra cost type"}
      onClose={onClose}
      size="sm"
      footer={
        <>
          <button type="button" onClick={onClose} className={footerBtn}>Cancel</button>
          {!editing && <button type="button" onClick={() => setForm(emptyForm())} className={footerBtn}>Reset</button>}
          <button type="submit" form="inv-cost-type-form" disabled={saving} className={footerPrimary}>{saving ? "Saving…" : "Save cost type"}</button>
        </>
      }
    >
      <form id="inv-cost-type-form" onSubmit={submit} className="grid grid-cols-2 gap-x-3 gap-y-2">
        <Field label="Name" required className="col-span-2">
          <input autoFocus className={inputClass} value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Transport / freight" maxLength={80} />
        </Field>
        <Field label="Spread over the delivery" className="col-span-2" hint="How the cost is shared out across the items received.">
          <AppSelect value={form.spreadBy} onChange={(v) => set("spreadBy", v || "value")} options={SPREAD_OPTIONS} size="sm" />
        </Field>
        <Field label="VAT" hint={form.vat ? "Claimed back, so kept out of the stock's cost." : "Tick when VAT is charged on this cost."}>
          <div className="flex h-7 items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-slate-800">
              <input type="checkbox" className="h-3.5 w-3.5 accent-[#0B3B2E]" checked={form.vat} onChange={(e) => set("vat", e.target.checked)} />
              VAT charged
            </label>
            {form.vat && (
              <span className="inline-flex items-center gap-1">
                <input type="number" min="0" max="100" step="any" className={`${inputClass} w-16 text-right tabular-nums`} value={form.vatRate} onChange={(e) => set("vatRate", e.target.value)} aria-label="VAT %" />
                <span className="text-xs text-slate-500">%</span>
              </span>
            )}
          </div>
        </Field>
        <Field label="Usually charged by">
          <AppSelect value={form.payTo} onChange={(v) => set("payTo", v || "supplier")} options={PAY_TO_OPTIONS} size="sm" />
        </Field>
        {form.payTo === "other" && (
          <Field label="Their usual supplier" className="col-span-2" hint="Optional. Filled in on the delivery, still changeable.">
            <AppSelect value={form.party} onChange={(v) => set("party", v ?? "")} options={suppliers} placeholder="e.g. your transporter" searchable clearable size="sm"
              createLabel="Add new supplier" onCreate={() => quick.open("supplier", { onCreated: (s) => set("party", s._id) })} />
          </Field>
        )}
      </form>
      {quick.element}
    </Modal>
  );
};

const InvCostTypes = () => {
  const confirm = useConfirm();
  const list = useInvSetupList({ ns: NS, queryKey: "inv-cost-types", fetchList: fetchCostTypes, matches: matchType });
  const { write, refresh } = list;
  const [modal, setModal] = useState(null); // null | { editing }
  const [seeding, setSeeding] = useState(false);
  const sel = useInvSelection(list.rows, `${list.search}|${list.status}|${list.page}|${list.pageSize}`);

  const save = (body) => write(
    () => (modal.editing ? inventoryApi.updateCostType(modal.editing._id, body) : inventoryApi.createCostType(body)),
    modal.editing ? "Cost type updated" : "Cost type created",
  ).then((ok) => { if (ok) setModal(null); return ok; });

  const toggle = useCallback((t) => write(
    () => inventoryApi.updateCostType(t._id, { active: t.active === false }),
    t.active === false ? "Cost type activated" : "Cost type deactivated",
  ), [write]);

  const remove = useCallback(async (t) => {
    if (!(await confirm({ title: "Delete cost type", message: `Delete ${t.name}? A type already used on a delivery can only be deactivated.`, confirmText: "Delete", isDangerous: true }))) return;
    write(() => inventoryApi.deleteCostType(t._id), "Cost type deleted", "Could not delete the cost type");
  }, [confirm, write]);

  const bulkActive = async (active) => {
    await runBulk([...sel.selected], (id) => inventoryApi.updateCostType(id, { active }), { noun: "cost type", verb: active ? "activated" : "deactivated" });
    sel.clear();
    refresh();
  };

  const seedDefaults = async () => {
    const have = new Set(list.all.map((t) => t.name.toLowerCase()));
    const missing = SEED_TYPES.filter((t) => !have.has(t.name.toLowerCase()));
    if (!missing.length) { toast.info("All the common cost types are already here"); return; }
    if (!(await confirm({ title: "Add common cost types", message: `Add ${missing.length} common cost types (${missing.map((t) => t.name).join(", ")})? You can change any of them after.`, confirmText: "Add types" }))) return;
    setSeeding(true);
    await runBulk(missing, (t) => inventoryApi.createCostType(t), { noun: "cost type", verb: "added" });
    setSeeding(false);
    refresh();
  };

  const renderRow = useCallback((t) => (
    <>
      <td className={`${cell} truncate normal-case font-semibold text-slate-900`} title={t.name}>{t.name}</td>
      <td className={`${cell} truncate normal-case text-slate-700`}>{t.spreadBy === "qty" ? "By quantity" : "By value"}</td>
      <td className={`${cell} truncate normal-case tabular-nums text-slate-700`}>{t.vat ? `${Number(t.vatRate)}%` : "No VAT"}</td>
      <td className={`${cell} truncate normal-case text-slate-700`} title={payText(t)}>{payText(t)}</td>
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
        <ListToolbar.Stat label="Cost types" value={list.all.length} />
        <ListToolbar.Stat label="Active" value={list.activeCount} />
        <ListToolbar.Divider />
        <ListToolbar.Input width="w-[180px]" placeholder="Search cost types…" value={list.search} onChange={(e) => list.setSearch(e.target.value)} />
        <AppSelect value={list.status} onChange={(v) => list.setStatus(v ?? "")} options={STATUS_FILTER_OPTIONS} placeholder="All statuses" clearable compact />
        {hasFilters && <ListToolbar.Button onClick={() => { list.setSearch(""); list.setStatus(""); }} icon={FaRedoAlt} variant="dark">Reset</ListToolbar.Button>}
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={refresh} icon={FaRedoAlt} variant="outline" iconClassName={list.loading ? "animate-spin" : ""}>Refresh</ListToolbar.Button>
        <ListToolbar.Button onClick={seedDefaults} icon={FaListUl} variant="outline" disabled={seeding || list.blank} title="Add the common landed costs (transport, clearing, duty…) you don't have yet">
          {seeding ? "Adding…" : "Add common types"}
        </ListToolbar.Button>
        <BulkActions
          disabled={!sel.count}
          items={[
            { label: "Activate", icon: FaToggleOn, onClick: () => bulkActive(true) },
            { label: "Deactivate", icon: FaToggleOff, onClick: () => bulkActive(false) },
          ]}
        />
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={() => setModal({ editing: null })} icon={FaPlus}>New Cost Type</ListToolbar.Button>
      </ListToolbar>

      <div className="flex min-h-0 flex-1 flex-col border border-slate-200 bg-white shadow-sm">
        <MilikTable
          columns={COLUMNS}
          rows={list.rows}
          loading={list.blank}
          tableFixed
          minWidth="720px"
          actionsWidth="108px"
          empty={hasFilters ? "No cost types match these filters." : "No extra cost types yet. Click Add common types, or add your own (transport, clearing, duty…)."}
          renderRow={renderRow}
          renderActions={renderActions}
          {...sel.tableProps}
        />
        <PaginationBar
          page={list.page}
          pages={list.pages}
          total={list.filteredCount}
          label="cost types"
          pageSize={list.pageSize}
          onPageChange={list.setPage}
          onPageSizeChange={list.setPageSize}
          leftExtra={sel.leftExtra}
        />
      </div>

      {modal && <CostTypeModal editing={modal.editing} onClose={() => setModal(null)} onSave={save} />}
    </InventoryShell>
  );
};

export default InvCostTypes;
