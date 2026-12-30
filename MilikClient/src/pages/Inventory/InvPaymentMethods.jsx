import React, { useCallback, useMemo, useState } from "react";
import { settingsChanged } from "../../utils/settingsSync";
import { useSelector } from "react-redux";
import { useQuery } from "@tanstack/react-query";
import { FaEdit, FaPlus, FaRedoAlt, FaToggleOff, FaToggleOn, FaTrashAlt } from "react-icons/fa";
import { toast } from "react-toastify";
import InventoryShell from "./InventoryShell";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import PaginationBar from "../../components/PaginationBar";
import AppSelect from "../../components/common/AppSelect";
import Modal from "../../components/common/Modal";
import { selectCurrentCompany } from "../../redux/selectors";
import { useConfirm } from "../../context/ConfirmContext";
import { inventoryApi, normalizeList } from "../../services/inventoryApi";
import { useInvSetupList, STATUS_FILTER_OPTIONS } from "./useInvSetupList";
import { useInvSelection, runBulk } from "./useInvSelection";
import { BulkActions } from "./invBulk";
import {
  Field, Toggle, Pill, ActivePill, inputClass, cell, cellLast, actionBtn, actionBtnDanger, footerBtn, footerPrimary,
} from "./invUi";
import { activeBusinessId } from "./invHelpers";

const NS = "/inventory/setup/payment-methods";
const fetchMethods = () => inventoryApi.listPaymentMethods();
const matchMethod = (m, q) => [m.name, m.code, m.refLabel, m.ledgerAccount?.name].some((v) => (v || "").toLowerCase().includes(q));

// Where a method's takings are booked when no account is chosen.
const DEFAULT_ACCOUNT_LABEL = { cash: "Cash on Hand (1100)", mpesa: "M-Pesa Collections (1130)", card: "Bank Accounts (1110)", credit: "POS Trade Debtors (1280)" };
const defaultAccount = (code) => DEFAULT_ACCOUNT_LABEL[code] || "POS Receipts Control (1310)";

const COLUMNS = [
  { label: "Payment method" },
  { label: "Order", align: "right", width: "7%" },
  { label: "Reference", width: "17%" },
  { label: "Takings go to", width: "27%" },
  { label: "Status", width: "9%" },
];

const emptyForm = () => ({ name: "", code: "", icon: "", requireRef: false, refLabel: "", sortOrder: "", ledgerAccount: "" });

const PaymentMethodModal = ({ editing, onClose, onSave }) => {
  const [form, setForm] = useState(() => (editing ? {
    name: editing.name, code: editing.code, icon: editing.icon || "", requireRef: !!editing.requireRef,
    refLabel: editing.refLabel || "", sortOrder: String(editing.sortOrder ?? ""),
    ledgerAccount: editing.ledgerAccount?._id || editing.ledgerAccount || "",
  } : emptyForm()));
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const setVal = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const business = activeBusinessId(useSelector(selectCurrentCompany));
  const { data: accounts = [] } = useQuery({
    queryKey: ["inv-takings-accounts", business],
    queryFn: async () => normalizeList(await inventoryApi.listTakingsAccounts(), "data"),
    staleTime: 10 * 60_000,
  });
  const accountOptions = useMemo(() => [
    { value: "", label: `Default · ${defaultAccount(form.code)}` },
    ...accounts.map((a) => ({ value: a._id, label: `${a.code} · ${a.name}` })),
  ], [accounts, form.code]);

  const submit = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) { toast.error("Enter the method name"); return; }
    if (!form.code.trim()) { toast.error("Enter a short code, e.g. bank"); return; }
    setSaving(true);
    const ok = await onSave({
      name: form.name.trim(),
      code: form.code.trim(),
      icon: form.icon.trim(),
      requireRef: form.requireRef,
      refLabel: form.requireRef ? form.refLabel.trim() : "",
      sortOrder: form.sortOrder !== "" ? Number(form.sortOrder) : undefined,
      ledgerAccount: form.ledgerAccount || null,
    });
    if (!ok) setSaving(false);
  };

  return (
    <Modal
      title={editing ? `Edit payment method · ${editing.name}` : "New payment method"}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={footerBtn}>Cancel</button>
          {!editing && <button type="button" onClick={() => setForm(emptyForm())} className={footerBtn}>Reset</button>}
          <button type="submit" form="inv-pm-form" disabled={saving} className={footerPrimary}>{saving ? "Saving…" : "Save method"}</button>
        </>
      }
    >
      <form id="inv-pm-form" onSubmit={submit} className="grid grid-cols-4 gap-x-3 gap-y-2">
        <Field label="Name" required className="col-span-2">
          <input autoFocus className={inputClass} value={form.name} onChange={set("name")} placeholder="e.g. Bank transfer" />
        </Field>
        <Field label="Code" required hint={editing ? "Can't be changed" : undefined}>
          <input className={inputClass} value={form.code} disabled={!!editing} onChange={(e) => setVal("code", e.target.value.toLowerCase())} placeholder="e.g. bank" />
        </Field>
        <Field label="Order">
          <input type="number" min="0" className={inputClass} value={form.sortOrder} onChange={set("sortOrder")} placeholder="e.g. 5" />
        </Field>
        <Field label="Takings go to" className="col-span-3" hint="The cash, bank or M-Pesa account this method's sales are booked to.">
          <AppSelect value={form.ledgerAccount} onChange={(v) => setVal("ledgerAccount", v ?? "")} options={accountOptions} size="sm" searchable />
        </Field>
        <Field label="Icon (emoji)">
          <input className={inputClass} value={form.icon} onChange={set("icon")} placeholder="e.g. 🏦" />
        </Field>
        <div className="col-span-2 flex items-end">
          <Toggle checked={form.requireRef} onChange={(v) => setVal("requireRef", v)} label="Ask for a reference at checkout" />
        </div>
        {form.requireRef && (
          <Field label="Reference label" className="col-span-2">
            <input className={inputClass} value={form.refLabel} onChange={set("refLabel")} placeholder="e.g. Transaction code" />
          </Field>
        )}
      </form>
    </Modal>
  );
};

const InvPaymentMethods = () => {
  const confirm = useConfirm();
  const list = useInvSetupList({ ns: NS, queryKey: "inv-payment-methods", fetchList: fetchMethods, matches: matchMethod });
  const { write, refresh } = list;
  const [modal, setModal] = useState(null); // null | { editing }
  const sel = useInvSelection(list.rows, `${list.search}|${list.status}|${list.page}|${list.pageSize}`);

  // the till's Return screen and the takings accounts follow every change at once
  const announce = (ok) => { if (ok) settingsChanged("paymentMethods"); return ok; };

  const save = (body) => write(
    () => (modal.editing ? inventoryApi.updatePaymentMethod(modal.editing._id, body) : inventoryApi.createPaymentMethod(body)),
    modal.editing ? "Payment method updated" : "Payment method created",
  ).then(announce).then((ok) => { if (ok) setModal(null); return ok; });

  const toggle = useCallback((m) => write(
    () => inventoryApi.updatePaymentMethod(m._id, { active: m.active === false }),
    `${m.name} ${m.active === false ? "turned on" : "turned off"}`,
  ).then(announce), [write]);

  const remove = useCallback(async (m) => {
    if (!(await confirm({ title: "Delete payment method", message: `Delete ${m.name}?`, confirmText: "Delete", isDangerous: true }))) return;
    write(() => inventoryApi.deletePaymentMethod(m._id), "Payment method deleted", "Could not delete the payment method").then(announce);
  }, [confirm, write]);

  const bulkActive = async (active) => {
    await runBulk([...sel.selected], (id) => inventoryApi.updatePaymentMethod(id, { active }), { noun: "method", verb: active ? "turned on" : "turned off" });
    sel.clear();
    refresh();
    settingsChanged("paymentMethods");
  };

  const renderRow = useCallback((m) => (
    <>
      <td className={`${cell} truncate normal-case`} title={`${m.name} · ${m.code}`}>
        {m.icon && <span className="mr-1.5">{m.icon}</span>}
        <span className="font-semibold text-slate-900">{m.name}</span>
        <span className="ml-1.5 text-slate-500">· {m.code}</span>
        {m.builtIn && <span className="ml-1.5"><Pill>Built-in</Pill></span>}
      </td>
      <td className={`${cell} text-right tabular-nums text-slate-700`}>{m.sortOrder ?? "-"}</td>
      <td className={`${cell} truncate normal-case text-slate-700`}>{m.requireRef ? (m.refLabel || "Required") : <span className="text-slate-400">Not asked</span>}</td>
      <td className={`${cell} truncate normal-case`} title={m.ledgerAccount?.name ? undefined : "Default account for this method"}>
        {m.ledgerAccount?.name
          ? <span className="text-slate-900">{m.ledgerAccount.name}<span className="ml-1.5 text-slate-500">· {m.ledgerAccount.code}</span></span>
          : <span className="text-slate-500">{defaultAccount(m.code)}</span>}
      </td>
      <td className={cellLast}><ActivePill active={m.active !== false} /></td>
    </>
  ), []);

  const renderActions = useCallback((m) => (
    <div className="flex items-center justify-end gap-0.5">
      <button type="button" title="Edit" onClick={() => setModal({ editing: m })} className={actionBtn}><FaEdit size={12} /></button>
      <button type="button" title={m.active === false ? "Turn on" : "Turn off"} onClick={() => toggle(m)} className={actionBtn}>
        {m.active === false ? <FaToggleOff size={12} /> : <FaToggleOn size={12} />}
      </button>
      <button type="button" title={m.builtIn ? "Built-in methods can't be deleted: turn it off instead" : "Delete"} disabled={m.builtIn} onClick={() => remove(m)} className={actionBtnDanger}><FaTrashAlt size={11} /></button>
    </div>
  ), [toggle, remove]);

  const hasFilters = !!(list.search || list.status);

  return (
    <InventoryShell>
      <ListToolbar className="mb-1">
        <ListToolbar.Stat label="Methods" value={list.all.length} />
        <ListToolbar.Stat label="On at checkout" value={list.activeCount} title="Active methods show on the POS checkout, in Order" />
        <ListToolbar.Divider />
        <ListToolbar.Input width="w-[180px]" placeholder="Name, code, account…" value={list.search} onChange={(e) => list.setSearch(e.target.value)} />
        <AppSelect value={list.status} onChange={(v) => list.setStatus(v ?? "")} options={STATUS_FILTER_OPTIONS} placeholder="All statuses" clearable compact />
        {hasFilters && <ListToolbar.Button onClick={() => { list.setSearch(""); list.setStatus(""); }} icon={FaRedoAlt} variant="dark">Reset</ListToolbar.Button>}
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={refresh} icon={FaRedoAlt} variant="outline" iconClassName={list.loading ? "animate-spin" : ""}>Refresh</ListToolbar.Button>
        <BulkActions
          disabled={!sel.count}
          items={[
            { label: "Turn on", icon: FaToggleOn, onClick: () => bulkActive(true) },
            { label: "Turn off", icon: FaToggleOff, onClick: () => bulkActive(false) },
          ]}
        />
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={() => setModal({ editing: null })} icon={FaPlus}>New Method</ListToolbar.Button>
      </ListToolbar>

      <div className="flex min-h-0 flex-1 flex-col border border-slate-200 bg-white shadow-sm">
        <MilikTable
          columns={COLUMNS}
          rows={list.rows}
          loading={list.blank}
          tableFixed
          minWidth="820px"
          actionsWidth="108px"
          empty={hasFilters ? "No payment methods match these filters." : "No payment methods yet. Cash, M-Pesa, Card and Credit are added automatically."}
          renderRow={renderRow}
          renderActions={renderActions}
          {...sel.tableProps}
        />
        <PaginationBar
          page={list.page}
          pages={list.pages}
          total={list.filteredCount}
          label="methods"
          pageSize={list.pageSize}
          onPageChange={list.setPage}
          onPageSizeChange={list.setPageSize}
          leftExtra={sel.leftExtra}
        />
      </div>

      {modal && <PaymentMethodModal editing={modal.editing} onClose={() => setModal(null)} onSave={save} />}
    </InventoryShell>
  );
};

export default InvPaymentMethods;
