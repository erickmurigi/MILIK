// Till staff: who can sign in at a till with a PIN, who can approve with one, and which branches each
// person works at. One line per person · PIN · branches · what they can do at the till.
import React, { useCallback, useMemo, useState } from "react";
import { FaCheck, FaEdit, FaKey, FaRedoAlt, FaTimes, FaTrashAlt, FaUserLock } from "react-icons/fa";
import { useNavigate } from "react-router-dom";
import { toast } from "react-toastify";
import InventoryShell from "./InventoryShell";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import PaginationBar from "../../components/PaginationBar";
import AppSelect from "../../components/common/AppSelect";
import Modal from "../../components/common/Modal";
import { useConfirm } from "../../context/ConfirmContext";
import { posPinsApi } from "../../services/inventoryApi";
import { useInvLocations } from "./invStockPickers";
import { useInvSetupList } from "./useInvSetupList";
import { Pill, cell, cellLast, actionBtn, actionBtnDanger, footerBtn, footerPrimary } from "./invUi";
import { PinFields } from "../../components/pos/PinFields";
import { pinFieldsError, APPROVAL_LABELS } from "../../components/pos/posPinUtils";
import { usePinLength } from "../../components/pos/usePinLength";
import MyPinModal from "../../components/pos/MyPinModal";

const NS = "/inventory/pos-pins";
const fetchPins = () => posPinsApi.listPins();
const matchRow = (r, q) => [r.name, r.email].some((v) => (v || "").toLowerCase().includes(q));
const hasPin = (r) => r.hasPin;
const PIN_FILTERS = [
  { value: "active", label: "PIN set" },
  { value: "inactive", label: "No PIN" },
];

const COLUMNS = [
  { label: "Staff" },
  { label: "PIN", width: "13%" },
  { label: "Branches", width: "20%" },
  { label: "At the till", width: "30%" },
  { label: "Set on", width: "11%" },
];

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "");
const fmtTime = (d) => (d ? new Date(d).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : "");

const SetPinModal = ({ row, onClose, onSave }) => {
  const [pins, setPins] = useState({ pin: "", confirm: "" });
  const [saving, setSaving] = useState(false);
  const pinLength = usePinLength();
  const submit = async (e) => {
    e.preventDefault();
    const bad = pinFieldsError(pins, pinLength);
    if (bad) { toast.error(bad); return; }
    setSaving(true);
    if (!(await onSave(pins.pin))) setSaving(false);
  };
  return (
    <Modal
      title={`${row.hasPin ? "Reset" : "Set"} PIN · ${row.name}`}
      onClose={onClose}
      size="sm"
      footer={
        <>
          <button type="button" onClick={onClose} className={footerBtn}>Cancel</button>
          <button type="submit" form="pos-pin-form" disabled={saving} className={footerPrimary}>{saving ? "Saving…" : "Save PIN"}</button>
        </>
      }
    >
      <form id="pos-pin-form" onSubmit={submit} className="grid grid-cols-2 gap-x-3 gap-y-2">
        <PinFields value={pins} onChange={setPins} length={pinLength} />
        <p className="col-span-2 text-[11px] text-slate-600">Give the PIN to {row.name} in person. Saving also clears a locked PIN.</p>
      </form>
    </Modal>
  );
};

// Everything about one person at the till, in one place: what they may do, where, and their PIN.
// Rights and personal details live on the user (System Setup → Users), so "Change rights or details" opens
// that one editor instead of a second copy of it here. Branches: nothing ticked = every branch.
const TILL_RIGHTS = [
  { key: "sell", label: "Sell at the till" },
  { key: "override", label: "Approve price changes and big discounts" },
  { key: "void", label: "Approve voiding a sale" },
  { key: "refund", label: "Approve refunds" },
  { key: "cashout", label: "Approve taking cash out" },
  { key: "credit", label: "Sell on credit, and approve others' credit sales" },
  { key: "creditLimit", label: "Approve going over a credit limit" },
  { key: "cashDiff", label: "Approve closing a shift with a cash difference" },
];

const StaffModal = ({ row, locations, onClose, onSave, onPin, onEditUser }) => {
  const [picked, setPicked] = useState(() => new Set(row.branches || []));
  const [saving, setSaving] = useState(false);
  const all = picked.size === 0;
  const toggle = (id) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const has = (k) => (k === "sell" ? row.canSell : (row.approves || []).includes(k));
  const submit = async () => {
    setSaving(true);
    if (!(await onSave([...picked]))) setSaving(false);
  };
  return (
    <Modal
      title={`Till staff · ${row.name}`}
      onClose={onClose}
      size="md"
      footer={
        <>
          <button type="button" onClick={onClose} className={footerBtn}>Cancel</button>
          <button type="button" onClick={submit} disabled={saving} className={footerPrimary}>{saving ? "Saving…" : "Save branches"}</button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="border border-slate-200">
          <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-2.5 py-1.5">
            <span className="text-[11px] font-black uppercase tracking-wide text-slate-800">What they can do at the till</span>
            <button type="button" onClick={onEditUser} className="text-[11px] font-bold text-[#0B3B2E] hover:underline">Change rights or details →</button>
          </div>
          {TILL_RIGHTS.map((r) => (
            <div key={r.key} className="flex h-7 items-center gap-2 border-b border-slate-100 px-2.5 text-xs last:border-b-0">
              {has(r.key) ? <FaCheck className="text-[10px] text-emerald-600" /> : <FaTimes className="text-[10px] text-slate-300" />}
              <span className={has(r.key) ? "text-slate-800" : "text-slate-400"}>{r.label}</span>
            </div>
          ))}
          <p className="border-t border-slate-100 px-2.5 py-1.5 text-[10px] text-slate-500">
            Rights come from this person's user access (Inventory → Point of sale). Admins can do everything.
          </p>
        </div>

        <div className="border border-slate-200">
          <div className="border-b border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-black uppercase tracking-wide text-slate-800">Branches they work at</div>
          <div className="px-2.5">
            <label className="flex h-7 items-center gap-2 border-b border-slate-100 text-xs font-bold text-slate-900">
              <input type="checkbox" checked={all} onChange={() => setPicked(new Set())} /> Every branch
            </label>
            {locations.map((l) => (
              <label key={l._id} className="flex h-7 items-center gap-2 border-b border-slate-100 text-xs text-slate-800 last:border-b-0">
                <input type="checkbox" checked={picked.has(l._id)} onChange={() => toggle(l._id)} /> {l.name}
              </label>
            ))}
            {!locations.length && <p className="py-3 text-center text-xs text-slate-500">No branches (locations) yet.</p>}
          </div>
          <p className="border-t border-slate-100 px-2.5 py-1.5 text-[10px] text-slate-500">
            They can only open, sell, refund and move cash on tills at these branches. A till belongs to a branch, so there's no till to pick per person.
          </p>
        </div>

        <div className="flex items-center justify-between border border-slate-200 px-2.5 py-2">
          <span className="text-xs text-slate-800">
            <span className="font-bold">Till PIN:</span>{" "}
            {row.pinLockedUntil ? <span className="text-red-600">locked till {fmtTime(row.pinLockedUntil)}</span> : row.pinNeedsReset ? <span className="text-amber-700">the wrong length for this company — reset it</span> : row.hasPin ? <>set{row.pinSetAt ? ` on ${fmtDate(row.pinSetAt)}` : ""}</> : <span className="text-slate-500">not set</span>}
          </span>
          <button type="button" onClick={onPin} className="inline-flex h-7 items-center gap-1.5 border border-slate-300 bg-white px-3 text-[11px] font-bold text-slate-700 hover:bg-slate-50">
            <FaKey className="text-[10px]" /> {row.hasPin ? "Reset PIN" : "Set PIN"}
          </button>
        </div>
      </div>
    </Modal>
  );
};

const POSPins = () => {
  const confirm = useConfirm();
  const navigate = useNavigate();
  const list = useInvSetupList({ ns: NS, queryKey: "pos-pins", fetchList: fetchPins, matches: matchRow, isActive: hasPin });
  const { write, refresh } = list;
  const [editing, setEditing] = useState(null);
  const [myPin, setMyPin] = useState(false);
  const [branchesFor, setBranchesFor] = useState(null);
  const locations = useInvLocations();
  const locName = useMemo(() => new Map(locations.map((l) => [String(l._id), l.name])), [locations]);
  const saveBranches = (ids) => write(() => posPinsApi.setUserBranches(branchesFor.userId, ids), `Branches saved for ${branchesFor.name}`, "Could not save the branches")
    .then((ok) => { if (ok) setBranchesFor(null); return ok; });
  const lockedCount = useMemo(() => list.all.filter((r) => r.pinLockedUntil).length, [list.all]);

  const save = (pin) => write(() => posPinsApi.setUserPin(editing.userId, pin), `PIN saved for ${editing.name}`, "Could not save the PIN")
    .then((ok) => { if (ok) setEditing(null); return ok; });

  const remove = useCallback(async (r) => {
    if (!(await confirm({ title: "Remove PIN", message: `Remove ${r.name}'s till PIN? They won't be able to sign in or approve at a till with a PIN.`, confirmText: "Remove", isDangerous: true }))) return;
    write(() => posPinsApi.removeUserPin(r.userId), `PIN removed for ${r.name}`, "Could not remove the PIN");
  }, [confirm, write]);

  const renderRow = useCallback((r) => {
    const approves = (r.approves || []).map((a) => APPROVAL_LABELS[a] || a);
    const rights = [r.canSell ? "Sell" : "", approves.length ? `Approves ${approves.join(", ").toLowerCase()}` : ""].filter(Boolean).join(" · ");
    return (
      <>
        <td className={`${cell} truncate normal-case`} title={[r.name, r.email].filter(Boolean).join(" · ")}>
          <button type="button" onClick={() => setBranchesFor(r)} className="font-semibold text-slate-900 hover:text-[#0B3B2E] hover:underline">{r.name}</button>
          {r.email && <span className="ml-1.5 text-slate-500">· {r.email}</span>}
          {r.locked && <span className="ml-1.5"><Pill tone="red">Account locked</Pill></span>}
        </td>
        <td className={`${cell} truncate normal-case`}>
          {r.pinLockedUntil
            ? <><Pill tone="red">Locked</Pill><span className="ml-1.5 text-slate-500">· till {fmtTime(r.pinLockedUntil)}</span></>
            : r.pinNeedsReset ? <Pill tone="amber">Reset needed</Pill> : r.hasPin ? <Pill tone="green">Set</Pill> : <Pill tone="slate">No PIN</Pill>}
        </td>
        {(() => {
          const names = (r.branches || []).map((id) => locName.get(String(id))).filter(Boolean);
          return (
            <td className={`${cell} truncate normal-case ${names.length ? "text-slate-800" : "text-slate-500"}`} title={names.join(", ") || "Every branch"}>
              {names.length ? names.join(", ") : "Every branch"}
            </td>
          );
        })()}
        <td className={`${cell} truncate normal-case text-slate-700`} title={rights || undefined}>
          {rights || <span className="text-slate-400">Nothing at the till</span>}
        </td>
        <td className={`${cellLast} truncate normal-case text-slate-700`}>{fmtDate(r.pinSetAt) || "-"}</td>
      </>
    );
  }, [locName]);

  const renderActions = useCallback((r) => (
    <div className="flex items-center justify-end gap-0.5">
      <button type="button" title="Edit: rights, branches and PIN" onClick={() => setBranchesFor(r)} className={actionBtn}><FaEdit size={11} /></button>
      <button type="button" title={r.hasPin ? "Reset PIN" : "Set PIN"} onClick={() => setEditing(r)} className={actionBtn}><FaKey size={11} /></button>
      <button type="button" title={r.hasPin ? "Remove PIN" : "No PIN to remove"} disabled={!r.hasPin} onClick={() => remove(r)} className={actionBtnDanger}><FaTrashAlt size={11} /></button>
    </div>
  ), [remove]);

  const hasFilters = !!(list.search || list.status);
  const resetFilters = () => { list.setSearch(""); list.setStatus(""); };

  return (
    <InventoryShell>
      <ListToolbar className="mb-1">
        <ListToolbar.Stat label="Staff" value={list.all.length} />
        <ListToolbar.Stat label="PIN set" value={list.activeCount} />
        <ListToolbar.Stat label="Locked" value={lockedCount} />
        <ListToolbar.Divider />
        <ListToolbar.Input width="w-[170px]" placeholder="Search staff…" value={list.search} onChange={(e) => list.setSearch(e.target.value)} />
        <AppSelect value={list.status} onChange={(v) => list.setStatus(v ?? "")} options={PIN_FILTERS} placeholder="All staff" clearable compact />
        {hasFilters && <ListToolbar.Button onClick={resetFilters} icon={FaRedoAlt} variant="dark">Reset</ListToolbar.Button>}
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={refresh} icon={FaRedoAlt} variant="outline" iconClassName={list.loading ? "animate-spin" : ""}>Refresh</ListToolbar.Button>
        <ListToolbar.Divider />
        <ListToolbar.Button onClick={() => setMyPin(true)} icon={FaUserLock}>My PIN</ListToolbar.Button>
      </ListToolbar>

      <div className="flex min-h-0 flex-1 flex-col border border-slate-200 bg-white shadow-sm">
        <MilikTable
          columns={COLUMNS}
          rows={list.rows}
          rowKey="userId"
          loading={list.blank}
          tableFixed
          minWidth="760px"
          actionsWidth="104px"
          empty={hasFilters ? "No staff match these filters." : "No staff in this company yet."}
          renderRow={renderRow}
          renderActions={renderActions}
        />
        <PaginationBar
          page={list.page}
          pages={list.pages}
          total={list.filteredCount}
          label="staff"
          pageSize={list.pageSize}
          onPageChange={list.setPage}
          onPageSizeChange={list.setPageSize}
        />
      </div>

      {editing && <SetPinModal row={editing} onClose={() => setEditing(null)} onSave={save} />}
      {myPin && <MyPinModal onClose={() => setMyPin(false)} onSaved={refresh} />}
      {branchesFor && (
        <StaffModal
          row={branchesFor}
          locations={locations}
          onClose={() => setBranchesFor(null)}
          onSave={saveBranches}
          onPin={() => { setEditing(branchesFor); setBranchesFor(null); }}
          onEditUser={() => navigate(`/users/${branchesFor.userId}/edit`, { state: { returnTo: NS, tabTitle: `Edit ${branchesFor.name}` } })}
        />
      )}
    </InventoryShell>
  );
};

export default POSPins;
