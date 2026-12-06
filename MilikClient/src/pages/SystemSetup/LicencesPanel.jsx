import React, { useCallback, useEffect, useMemo, useState } from "react";
import { FaEdit, FaFileContract, FaIdCard, FaLock, FaRedoAlt, FaSyncAlt } from "react-icons/fa";
import { toast } from "react-toastify";
import { useTabState } from "../../hooks/useTabState";
import { useChangeEffect } from "../../hooks/useChangeEffect";
import ListToolbar from "../../components/common/ListToolbar";
import MilikTable from "../../components/common/MilikTable";
import AppSelect from "../../components/common/AppSelect";
import StatusBadge, { DEFAULT_STATUS_MAP } from "../../components/common/StatusBadge";
import Modal from "../../components/common/Modal";
import PaginationBar from "../../components/PaginationBar";
import { adminRequests, getErrorMessage } from "../../utils/requestMethods";
import { fmtDate, fmtDateTime } from "../../utils/dates";

// System Administration → Licences. A licence links a company to the client + contract that bills it
// in the licence provider company (Milik Software Limited). Contract Management does the billing; the
// server derives Active / Grace / Suspended from that contract's unpaid invoices and locks a
// suspended company until it pays.

const CELL = "px-3 py-1.5 border-r border-gray-100 normal-case";
const LAST_CELL = "px-3 py-1.5 normal-case";
const ICON_BTN = "p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900";
const INPUT = "h-7 w-full border border-slate-300 bg-white px-2 text-xs text-slate-900 outline-none focus:border-[#0B3B2E]";
const LABEL = "mb-1 block text-xs font-bold text-slate-900";

const PLAN_OPTIONS = [
  { value: "none", label: "Not managed" },
  { value: "internal", label: "Internal (no charge)" },
  { value: "trial", label: "Free trial" },
  { value: "subscription", label: "Subscription" },
  { value: "perpetual", label: "Perpetual + support" },
];
const PLAN_LABEL = Object.fromEntries(PLAN_OPTIONS.map((o) => [o.value, o.label]));
const FREQUENCY_OPTIONS = [
  { value: "monthly", label: "Monthly" },
  { value: "quarterly", label: "Quarterly" },
  { value: "semi_annual", label: "Semi-annual" },
  { value: "annual", label: "Annual" },
];
const FREQUENCY_LABEL = { ...Object.fromEntries(FREQUENCY_OPTIONS.map((o) => [o.value, o.label])), one_off: "One-off" };
const STATUS_LABEL = { unmanaged: "Not managed", setup: "Setup", trial: "Trial", active: "Active", grace: "Grace", suspended: "Suspended" };

const STATUS_MAP = {
  ...DEFAULT_STATUS_MAP,
  "not managed": "border-slate-200 bg-slate-50 text-slate-500",
  setup: "border-slate-200 bg-slate-50 text-slate-600",
  trial: "border-blue-200 bg-blue-50 text-blue-700",
  grace: "border-amber-200 bg-amber-50 text-amber-700",
  suspended: "border-red-200 bg-red-50 text-red-700",
};

const money = (n, currency = "KES") => `${currency} ${Number(n || 0).toLocaleString("en-KE", { maximumFractionDigits: 2 })}`;
const toDateInput = (d) => (d ? new Date(d).toISOString().slice(0, 10) : "");
const todayInput = () => new Date().toISOString().slice(0, 10);

const Chip = ({ children }) => (
  <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">{children}</span>
);

const paginate = (rows, page, pageSize) => {
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const safePage = Math.min(Math.max(1, page), pages);
  return { pages, safePage, pageRows: rows.slice((safePage - 1) * pageSize, safePage * pageSize) };
};

// ─── Editor ───────────────────────────────────────────────────────────────────
const LicenceEditor = ({ row, onClose, onSaved }) => {
  const lic = row.licence || {};
  const [options, setOptions] = useState({ loaded: false, provider: null, clients: [], contracts: [] });
  const [form, setForm] = useState({
    plan: lic.plan || "none",
    client: lic.client ? String(lic.client) : "",
    contract: lic.contract ? String(lic.contract) : "",
    // an existing open-ended trial stays open-ended; 14 days is only the suggestion for a new trial
    trialEndsAt: toDateInput(lic.trialEndsAt) || (lic.plan === "trial" ? "" : toDateInput(new Date(Date.now() + 14 * 864e5))),
    graceDays: lic.graceDays ?? 7,
    maxUsers: lic.maxUsers ?? 0,
    autoSuspend: lic.autoSuspend !== false,
    notes: lic.notes || "",
  });
  const [draft, setDraft] = useState({ fee: "", frequency: "monthly", implementationFee: "", startDate: todayInput(), billingDay: 1, paymentTermsDays: 7, autoBill: true });
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false);

  const set = (key) => (value) => setForm((f) => ({ ...f, [key]: value }));
  const setD = (key) => (value) => setDraft((d) => ({ ...d, [key]: value }));

  const loadOptions = () =>
    adminRequests.get("/licences/options")
      .then((res) => setOptions({ loaded: true, ...res.data }))
      .catch((err) => { setOptions((o) => ({ ...o, loaded: true })); toast.error(getErrorMessage(err, "Failed to load clients")); });

  useEffect(() => { loadOptions(); }, []);

  const paid = form.plan === "subscription" || form.plan === "perpetual";
  const clientOptions = useMemo(() => options.clients.map((c) => ({ value: String(c._id), label: `${c.clientCode} · ${c.name}` })), [options.clients]);
  const clientContracts = useMemo(() => options.contracts.filter((c) => String(c.client) === form.client), [options.contracts, form.client]);
  const contractOptions = useMemo(() => clientContracts.map((c) => ({
    value: String(c._id),
    label: `${c.contractNumber} · ${money(c.fee, c.currency)} ${FREQUENCY_LABEL[c.billingFrequency] || ""} · ${c.status}`,
  })), [clientContracts]);
  const selectedContract = clientContracts.find((c) => String(c._id) === form.contract) || null;

  // Creates the licence contract in the provider company with Contract Management's own endpoints,
  // so it gets the same numbering, tax, approval and billing schedule as any other contract.
  const createContract = async () => {
    const fee = Number(draft.fee);
    const implementationFee = Number(draft.implementationFee || 0);
    if (!(fee > 0)) return toast.error("Enter the subscription fee");
    if (!draft.startDate) return toast.error("Enter the start date");
    const providerId = options.provider?._id;
    if (!providerId) return toast.error("No licence provider company is set");
    const headers = { "x-company-id": String(providerId) };
    const lines = [
      { itemName: "Milik subscription", description: `Milik subscription — ${row.companyName}`, quantity: 1, unitPrice: fee, billingFrequency: draft.frequency, billingTiming: "advance" },
    ];
    if (implementationFee > 0) {
      lines.push({ itemName: "Implementation fee", description: `Setup, data migration and training — ${row.companyName}`, quantity: 1, unitPrice: implementationFee, billingFrequency: "one_off", billingTiming: "advance", startDate: draft.startDate });
    }
    setCreating(true);
    try {
      const res = await adminRequests.post("/clients/contracts", {
        client: form.client,
        description: `Milik licence — ${row.companyName}`,
        contractType: "subscription",
        startDate: draft.startDate,
        openEnded: true,
        billingDay: Number(draft.billingDay) || 1,
        paymentTermsDays: Number(draft.paymentTermsDays) || 0,
        autoBill: !!draft.autoBill,
        noticePeriodDays: 30,
        escalationPercent: 0,
        lines,
      }, { headers });
      const contract = res?.data?.contract || res?.data?.data;
      let activated = true;
      try {
        await adminRequests.patch(`/clients/contracts/${contract._id}/activate`, {}, { headers });
      } catch (err) {
        activated = false;
        toast.warn(`Contract ${contract.contractNumber} saved as draft: ${getErrorMessage(err, "it could not be activated")}`);
      }
      if (activated) toast.success(`Contract ${contract.contractNumber} created and active`);
      await loadOptions();
      set("contract")(String(contract._id));
    } catch (err) {
      toast.error(getErrorMessage(err, "Failed to create the contract"));
    } finally {
      setCreating(false);
    }
  };

  const save = async () => {
    if (paid && !form.client) return toast.error("Pick the client this company is billed to");
    // a limit below today's head count blocks new users (existing ones keep working) — confirm first
    const maxUsers = Number(form.maxUsers) || 0;
    const usersNow = Number(row.usersCount) || 0;
    if (maxUsers && maxUsers < usersNow && maxUsers !== Number(lic.maxUsers || 0)
      && !window.confirm(`${row.companyName} already has ${usersNow} users, more than the new limit of ${maxUsers}. No more users can be added until some are removed. Save anyway?`)) return;
    setSaving(true);
    try {
      const res = await adminRequests.put(`/licences/${row._id}`, {
        ...form,
        client: paid ? form.client : null,
        contract: paid ? form.contract || null : null,
        trialEndsAt: form.plan === "trial" ? form.trialEndsAt || null : null,
      });
      const status = res?.data?.licence?.status;
      toast.success(`Licence saved — ${STATUS_LABEL[status] || status}${res?.data?.locked ? " (company locked)" : ""}`);
      onSaved();
      onClose();
    } catch (err) {
      toast.error(getErrorMessage(err, "Failed to save the licence"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={`Licence — ${row.companyName}`}
      icon={<FaIdCard size={12} />}
      onClose={onClose}
      size="wide"
      footer={(
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="inline-flex h-7 items-center border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
          <button type="button" onClick={save} disabled={saving || creating} className="inline-flex h-7 items-center bg-[#0B3B2E] px-4 text-xs font-bold text-white hover:bg-[#0A3127] disabled:opacity-50">
            {saving ? "Saving…" : "Save Licence"}
          </button>
        </div>
      )}
    >
      <div className="space-y-3 text-xs">
        <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
          <div>
            <label className={LABEL}>Plan</label>
            <AppSelect value={form.plan} onChange={(v) => set("plan")(v || "none")} options={PLAN_OPTIONS} size="sm" />
          </div>
          {form.plan === "trial" && (
            <div>
              <label className={LABEL}>Trial Ends</label>
              <input type="date" className={INPUT} value={form.trialEndsAt} onChange={(e) => set("trialEndsAt")(e.target.value)} />
            </div>
          )}
          {paid && (
            <div>
              <label className={LABEL}>Grace Days</label>
              <input type="number" min={0} max={90} className={INPUT} value={form.graceDays} onChange={(e) => set("graceDays")(e.target.value)} />
            </div>
          )}
          <div>
            <label className={LABEL}>Users Allowed</label>
            <input type="number" min={0} className={INPUT} value={form.maxUsers} onChange={(e) => set("maxUsers")(e.target.value)} title="0 = unlimited" />
          </div>
          {form.plan !== "none" && form.plan !== "internal" && (
            <label className="flex items-end gap-1.5 pb-1.5 font-bold text-slate-900">
              <input type="checkbox" checked={form.autoSuspend} onChange={(e) => set("autoSuspend")(e.target.checked)} />
              Lock automatically when suspended
            </label>
          )}
        </div>

        {paid && (
          <div className="border border-slate-200">
            <div className="border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-700">
              Billing — {options.provider?.companyName || "Milik Software Limited"} · Contract Management
            </div>
            <div className="space-y-2 p-3">
              <div className="grid grid-cols-1 gap-x-3 gap-y-2 md:grid-cols-2">
                <div>
                  <label className={LABEL}>Billed To (Client)</label>
                  <AppSelect
                    value={form.client}
                    onChange={(v) => setForm((f) => ({ ...f, client: v || "", contract: "" }))}
                    options={clientOptions}
                    placeholder={options.loaded ? "Pick a client" : "Loading…"}
                    searchable
                    clearable
                    size="sm"
                  />
                </div>
                {form.client && (
                  <div>
                    <label className={LABEL}>Contract</label>
                    <AppSelect
                      value={form.contract}
                      onChange={(v) => set("contract")(v || "")}
                      options={contractOptions}
                      placeholder={contractOptions.length ? "Pick the licence contract" : "No contract yet — create one below"}
                      clearable
                      size="sm"
                    />
                  </div>
                )}
              </div>

              {selectedContract && (
                <div className="flex flex-wrap gap-x-4 gap-y-1 border border-slate-200 bg-slate-50 px-3 py-1.5 text-slate-700">
                  <span><span className="font-bold">Fee:</span> {money(selectedContract.fee, selectedContract.currency)} {FREQUENCY_LABEL[selectedContract.billingFrequency] || ""}</span>
                  {selectedContract.implementationFee > 0 && <span><span className="font-bold">Implementation:</span> {money(selectedContract.implementationFee, selectedContract.currency)}</span>}
                  <span><span className="font-bold">Started:</span> {fmtDate(selectedContract.startDate)}</span>
                  <span><span className="font-bold">Status:</span> {selectedContract.status}</span>
                </div>
              )}

              {form.client && !form.contract && (
                <div className="border border-dashed border-slate-300 p-2">
                  <div className="mb-2 font-bold text-slate-900">New licence contract</div>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
                    <div>
                      <label className={LABEL}>Subscription Fee</label>
                      <input type="number" min={0} className={INPUT} value={draft.fee} onChange={(e) => setD("fee")(e.target.value)} placeholder="e.g. 15000" />
                    </div>
                    <div>
                      <label className={LABEL}>Billed</label>
                      <AppSelect value={draft.frequency} onChange={(v) => setD("frequency")(v || "monthly")} options={FREQUENCY_OPTIONS} size="sm" />
                    </div>
                    <div>
                      <label className={LABEL}>Implementation Fee</label>
                      <input type="number" min={0} className={INPUT} value={draft.implementationFee} onChange={(e) => setD("implementationFee")(e.target.value)} placeholder="First invoice, one-off" />
                    </div>
                    <div>
                      <label className={LABEL}>Start Date</label>
                      <input type="date" className={INPUT} value={draft.startDate} onChange={(e) => setD("startDate")(e.target.value)} />
                    </div>
                    <div>
                      <label className={LABEL}>Billing Day</label>
                      <input type="number" min={1} max={28} className={INPUT} value={draft.billingDay} onChange={(e) => setD("billingDay")(e.target.value)} />
                    </div>
                    <div>
                      <label className={LABEL}>Payment Terms (days)</label>
                      <input type="number" min={0} className={INPUT} value={draft.paymentTermsDays} onChange={(e) => setD("paymentTermsDays")(e.target.value)} />
                    </div>
                    <label className="flex items-end gap-1.5 pb-1.5 font-bold text-slate-900">
                      <input type="checkbox" checked={draft.autoBill} onChange={(e) => setD("autoBill")(e.target.checked)} />
                      Invoice automatically
                    </label>
                    <div className="flex items-end">
                      <button type="button" onClick={createContract} disabled={creating} className="inline-flex h-7 items-center gap-1.5 bg-[#0B3B2E] px-3 text-xs font-bold text-white hover:bg-[#0A3127] disabled:opacity-50">
                        <FaFileContract size={10} /> {creating ? "Creating…" : "Create Contract"}
                      </button>
                    </div>
                  </div>
                  <p className="mt-2 text-[11px] text-slate-500">
                    Creates an open-ended subscription contract in Contract Management: the fee recurs on the billing day; the implementation fee is billed once with the first invoice. Tax follows Milik Software Limited&apos;s default tax code.
                  </p>
                </div>
              )}
            </div>
          </div>
        )}

        <div>
          <label className={LABEL}>Notes</label>
          <textarea rows={2} className="w-full border border-slate-300 px-2 py-1 text-xs outline-none focus:border-[#0B3B2E]" value={form.notes} onChange={(e) => set("notes")(e.target.value)} placeholder="Agreed terms, discounts, contacts…" />
        </div>

        {row.licence?.statusReason && (
          <div className="text-[11px] text-slate-500">
            Current status: <span className="font-bold text-slate-700">{STATUS_LABEL[row.licence.status] || row.licence.status}</span> — {row.licence.statusReason}
            {row.licence.checkedAt && <> · checked {fmtDateTime(row.licence.checkedAt)}</>}
          </div>
        )}
      </div>
    </Modal>
  );
};

// ─── Panel ────────────────────────────────────────────────────────────────────
export default function LicencesPanel() {
  const [search, setSearch] = useTabState("/system-setup/licences:search", "");
  const [statusFilter, setStatusFilter] = useTabState("/system-setup/licences:status", "");
  const [page, setPage] = useTabState("/system-setup/licences:page", 1);
  const [pageSize, setPageSize] = useTabState("/system-setup/licences:pageSize", 50);
  const [refreshKey, setRefreshKey] = useState(0);
  const [result, setResult] = useState({ key: null, rows: [], provider: null });
  const [editing, setEditing] = useState(null);
  const [checking, setChecking] = useState(false);
  const loading = result.key !== refreshKey;

  useEffect(() => {
    let cancelled = false;
    adminRequests.get("/licences")
      .then((res) => { if (!cancelled) setResult({ key: refreshKey, rows: res?.data?.companies || [], provider: res?.data?.provider || null }); })
      .catch((err) => {
        if (cancelled) return;
        setResult((prev) => ({ ...prev, key: refreshKey }));
        toast.error(getErrorMessage(err, "Failed to load licences"));
      });
    return () => { cancelled = true; };
  }, [refreshKey]);

  const reload = () => setRefreshKey((k) => k + 1);

  const checkNow = async () => {
    setChecking(true);
    try {
      const res = await adminRequests.post("/licences/refresh");
      const r = res?.data || {};
      toast.success(`Checked ${r.checked || 0} licence(s): ${r.changed || 0} changed, ${r.locked || 0} locked, ${r.unlocked || 0} unlocked`);
      reload();
    } catch (err) {
      toast.error(getErrorMessage(err, "Licence check failed"));
    } finally {
      setChecking(false);
    }
  };

  const rows = result.rows;
  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return rows.filter((r) => {
      const status = r.licence?.status || "unmanaged";
      if (statusFilter && status !== statusFilter) return false;
      if (!needle) return true;
      return [r.companyName, r.companyCode, r.client?.name, r.client?.clientCode, r.contract?.contractNumber].filter(Boolean).join(" ").toLowerCase().includes(needle);
    });
  }, [rows, search, statusFilter]);

  const counts = useMemo(() => {
    const c = { managed: 0, grace: 0, suspended: 0, mrr: 0 };
    for (const r of rows) {
      const s = r.licence?.status || "unmanaged";
      if (s !== "unmanaged") c.managed += 1;
      if (s === "grace") c.grace += 1;
      if (s === "suspended") c.suspended += 1;
      if (r.contract && ["active", "grace"].includes(s)) c.mrr += Number(r.contract.mrr || 0);
    }
    return c;
  }, [rows]);

  const { pages, safePage, pageRows } = paginate(filtered, page, pageSize);
  useChangeEffect(() => { setPage(1); }, [search, statusFilter, pageSize]);

  const renderLicenceRow = useCallback((r) => {
    const lic = r.licence || {};
    const status = lic.status || "unmanaged";
    return (
      <>
        <td className={CELL}>
          <div className="flex items-center gap-1 truncate">
            {r.locked && <FaLock size={9} className="shrink-0 text-red-600" title={lic.lockedByLicence ? "Locked — licence suspended" : "Locked"} />}
            <span className="truncate font-bold text-slate-900">{r.companyName}</span>
            {r.companyCode && <span className="shrink-0 text-slate-500">· {r.companyCode}</span>}
          </div>
        </td>
        <td className={`${CELL} truncate text-slate-700`}>
          {r.client ? <>{r.client.name}<span className="ml-1 text-slate-500">· {r.client.clientCode}</span></> : "—"}
        </td>
        <td className={`${CELL} truncate text-slate-700`}>{PLAN_LABEL[lic.plan || "none"]}</td>
        <td className={`${CELL} truncate tabular-nums text-slate-700`}>
          {r.contract ? <>{money(r.contract.fee, r.contract.currency)}<span className="ml-1 text-slate-500">{FREQUENCY_LABEL[r.contract.billingFrequency] || ""}</span></> : "—"}
        </td>
        <td className={`${CELL} text-right tabular-nums`}>{r.usersCount}{lic.maxUsers ? ` / ${lic.maxUsers}` : ""}</td>
        <td className={`${CELL} text-center`}><StatusBadge status={STATUS_LABEL[status] || status} map={STATUS_MAP} /></td>
        <td className={`${LAST_CELL} truncate text-slate-600`} title={lic.statusReason || ""}>
          {r.contract && <span className="mr-1.5 font-semibold text-slate-800">{r.contract.contractNumber}</span>}
          {lic.statusReason || (status === "unmanaged" ? "Not billed through Milik" : "—")}
        </td>
      </>
    );
  }, []);

  const renderLicenceActions = useCallback((r) => (
    <div className="flex justify-end">
      <button type="button" onClick={() => setEditing(r)} className={ICON_BTN} title="Edit licence"><FaEdit size={12} /></button>
    </div>
  ), []);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListToolbar>
        <Chip>Licensed: {counts.managed}</Chip>
        <Chip>Monthly revenue: {money(counts.mrr)}</Chip>
        {counts.grace > 0 && <Chip>Grace: {counts.grace}</Chip>}
        {counts.suspended > 0 && <Chip>Suspended: {counts.suspended}</Chip>}
        <ListToolbar.Divider />
        <ListToolbar.Input width="w-56" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search company, client, contract…" />
        <AppSelect
          value={statusFilter}
          onChange={(v) => setStatusFilter(v || "")}
          options={Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }))}
          placeholder="Status"
          clearable
          compact
        />
        <ListToolbar.Divider />
        <ListToolbar.Button variant="outline" icon={FaRedoAlt} onClick={reload} disabled={loading}>Refresh</ListToolbar.Button>
        <ListToolbar.Button icon={FaSyncAlt} onClick={checkNow} disabled={checking}>{checking ? "Checking…" : "Check Payments Now"}</ListToolbar.Button>
      </ListToolbar>

      {!loading && !result.provider && (
        <div className="border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-800">
          No company is set as the licence provider, so paid licences cannot be linked to a contract yet.
        </div>
      )}

      <MilikTable
        columns={[
          { label: "Company", width: "20%" },
          { label: "Billed To", width: "17%" },
          { label: "Plan", width: "11%" },
          { label: "Fee", width: "13%" },
          { label: "Users", align: "right", width: "6%" },
          { label: "Status", align: "center", width: "8%" },
          { label: "Detail", width: "25%" },
        ]}
        rows={pageRows}
        loading={loading && rows.length === 0}
        empty="No companies match these filters."
        tableFixed
        actionsWidth="50px"
        renderRow={renderLicenceRow}
        renderActions={renderLicenceActions}
      />

      <PaginationBar page={safePage} pages={pages} total={filtered.length} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} label="companies" />

      {editing && <LicenceEditor row={editing} onClose={() => setEditing(null)} onSaved={reload} />}
    </div>
  );
}
