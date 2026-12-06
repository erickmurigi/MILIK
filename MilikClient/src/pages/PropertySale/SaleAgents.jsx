import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSelector } from "react-redux";
import { useNavigate } from "react-router-dom";
import { FaChartLine, FaEdit, FaExchangeAlt, FaPlus, FaPrint, FaRedoAlt, FaTimes, FaTrash } from "react-icons/fa";
import useSaleFormOptions from "../../hooks/useSaleFormOptions";
import { toast } from "react-toastify";
import { printDocument } from "../../utils/printKit";
import PropertySaleShell from "./PropertySaleShell";
import SaleFilterBar, { FilterSearch } from "./SaleFilterBar";
import PaginationBar from "../../components/PaginationBar";
import { saleApi, fmtKES } from "../../services/propertySaleApi";
import SaleImportButton from "./SaleImportButton";
import { useConfirm } from "../../context/ConfirmContext";
import useDebounce from "../../hooks/useDebounce";
import { useTabState } from "../../hooks/useTabState";
import AppSelect from "../../components/common/AppSelect";
import Modal from "../../components/common/Modal";
import MilikTable from "../../components/common/MilikTable";
import { inputClass, labelClass } from "../../utils/formStyles";
import { useTerms, TERM_DEFAULTS } from "../../hooks/useTerm";
import { adminRequests } from "../../utils/requestMethods";
import SalePrintButton from "./SalePrintButton";
import SaleExportButton from "./SaleExportButton";
import { exportAfterFetch, fetchAllPages, printAfterFetch } from "./salePrint";

// Import preview: the first rows of the file, before anything is saved
const AGENT_IMPORT_PREVIEW = [
  { header: "Full Name", render: (r) => <span className="font-semibold">{r.fullName}</span> },
  { header: "Phone", render: (r) => r.phone || "—" },
  { header: "Commission", render: (r) => (r.commissionRate === "" || r.commissionRate == null ? "Default" : `${r.commissionRate}${(r.commissionType || "percentage") === "percentage" ? "%" : " flat"}`) },
  { header: "Status", render: (r) => r.status || "active" },
];

const PAGE_SIZE = 50;

const blankForm = {
  fullName: "", phone: "", email: "", idNumber: "", userId: "",
  commissionRate: 3, commissionType: "percentage", agentType: "broker", status: "active", notes: "",
  whtMode: "default", whtRate: "", whtCertificate: "",
};
const AGENT_TYPE_OPTIONS = [
  { value: "broker", label: "Broker (outside agent)" },
  { value: "employee", label: "Employee (staff on commission)" },
];


const STATUS_OPTIONS         = [{ value: "active", label: "Active" }, { value: "inactive", label: "Inactive" }];
const COMM_TYPE_FILTER_OPTIONS = [{ value: "percentage", label: "Percentage" }, { value: "flat", label: "Flat" }];
const COMM_TYPE_FORM_OPTIONS = [{ value: "percentage", label: "Percentage (%)" }, { value: "flat", label: "Flat Amount (KES)" }];
const agentColumns = (T) => [{ label: `${T.saleAgent} No.` }, { label: "Name" }, { label: "Phone" }, { label: "Email" }, { label: "Commission" }, { label: T.saleDeals, align: "right" }, { label: "Status" }];
// The stock word keeps its "Sales" prefix ("Sales Agent"); a renamed word stands on its own.
const salesAgentLabel = (agent) => (agent === TERM_DEFAULTS.saleAgent ? `Sales ${agent}` : agent);

// Module scope so MilikTable's React.memo isn't defeated by a fresh function identity each parent render.
// Commission terms are hidden from an own-records-only sales agent for every agent but themselves
const commText = (r) => (r.commissionRate == null ? "—" : r.commissionType === "percentage" ? `${r.commissionRate}%` : fmtKES(r.commissionRate));

const renderAgentRow = (row) => (
  <>
    <td className="px-3 py-1.5 border-r border-gray-100 font-mono font-black text-[#0B3B2E]">{row.agentNumber}</td>
    <td className="px-3 py-1.5 border-r border-gray-100 font-bold text-slate-900">
      {row.fullName}
      {row.agentType === "employee" && <span className="ml-1.5 border border-sky-200 bg-sky-50 px-1 py-0.5 text-[9px] font-bold uppercase text-sky-700">Employee</span>}
    </td>
    <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">{row.phone || "—"}</td>
    <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">{row.email || "—"}</td>
    <td className="px-3 py-1.5 border-r border-gray-100 font-black text-[#0B3B2E]">
      {commText(row)}
      {row.commissionType && <span className="ml-1 text-[10px] font-normal text-slate-400">({row.commissionType})</span>}
    </td>
    <td className="px-3 py-1.5 border-r border-gray-100 text-right font-black text-slate-700 tabular-nums">{row.dealCount ?? 0}</td>
    <td className="px-3 py-1.5">
      <span className={`border px-1.5 py-0.5 text-[9px] font-bold uppercase ${row.status === "active" ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-slate-50 text-slate-600"}`}>
        {row.status}
      </span>
    </td>
  </>
);

// Managers: move all of an agent's leads and customers to another agent (offers, deals and commissions stay put).
function TransferBookModal({ agent, agentOptions, saving, onTransfer, onClose }) {
  const T = useTerms("saleAgent");
  const [toAgent, setToAgent] = useState("");
  const [reason, setReason] = useState("");
  const options = useMemo(() => agentOptions.filter((o) => String(o.value) !== String(agent._id)), [agentOptions, agent._id]);
  return (
    <Modal
      title={`Transfer ${agent.fullName}'s leads and customers`}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="border border-slate-200 bg-white px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
          <button type="button" disabled={saving || !toAgent || !reason.trim()} onClick={() => onTransfer({ toAgent, reason: reason.trim() })}
            className="bg-[#0B3B2E] px-4 py-1.5 text-xs font-black text-white hover:bg-[#0A3127] disabled:opacity-60">
            {saving ? "Transferring…" : "Transfer"}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <AppSelect label={`Transfer to (active ${T.saleAgent.toLowerCase()})`} value={toAgent} onChange={(v) => setToAgent(v ?? "")} options={options} size="md" />
        <div>
          <label className={labelClass}>Reason</label>
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Left the company, long leave" className={inputClass} />
        </div>
        <p className="text-[10px] text-slate-500">Every lead and customer moves. Offers, deals and commissions stay with {agent.fullName}, so who-sold-what and commission history don't change. The transfer is recorded in the audit log.</p>
      </div>
    </Modal>
  );
}

// Modal owns its form state so keystrokes never re-render the page or its rows.
function AgentFormModal({ editingId, initial, saving, onClose, onSubmit, companyId, companyWhtRate = 5 }) {
  const T = useTerms("saleAgent");
  const [form, setForm] = useState(initial);
  const f = (key) => (e) => setForm((p) => ({ ...p, [key]: e.target.value }));

  // names only (/users/lookup): picking a login doesn't need user-management rights
  const { data: users = [] } = useQuery({
    queryKey: ["user-lookup", companyId],
    queryFn: () => adminRequests.get("/users/lookup", { params: { companyId } }).then((r) => r.data?.users || []),
    enabled: !!companyId,
    staleTime: 60_000,
  });
  // Every agent's login link (active and inactive), so a login already used by another agent is labelled
  // here — the server refuses a second link either way (one login ↔ one agent per company).
  const { data: linkData } = useQuery({
    queryKey: ["sale-agents-links", companyId],
    queryFn: () => saleApi.listAgents({ business: companyId, limit: 500 }),
    enabled: !!companyId,
    staleTime: 60_000,
  });
  const linkedTo = useMemo(() => {
    const map = new Map();
    for (const a of linkData?.data ?? []) {
      if (a.userId && String(a._id) !== String(editingId)) map.set(String(a.userId), a.fullName);
    }
    return map;
  }, [linkData, editingId]);
  const userOptions = useMemo(
    () => (Array.isArray(users) ? users : []).map((u) => {
      const name = `${u.otherNames || ""} ${u.surname || ""}`.trim() || u.email || u._id;
      const other = linkedTo.get(String(u._id));
      return { value: u._id, label: other ? `${name} — already linked to ${other}` : name };
    }),
    [users, linkedTo]
  );
  const linkClash = form.userId ? linkedTo.get(String(form.userId)) : null;
  return (
    <Modal
      title={editingId ? `Edit ${T.saleAgent}` : `New ${salesAgentLabel(T.saleAgent)}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="border border-slate-200 bg-white px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
          <button type="button" onClick={() => onSubmit(form)} disabled={saving} className="bg-[#0B3B2E] px-4 py-1.5 text-xs font-black text-white hover:bg-[#0A3127] disabled:opacity-60">
            {saving ? "Saving…" : editingId ? `Update ${T.saleAgent}` : `Save ${T.saleAgent}`}
          </button>
        </>
      }
    >
      <div className="grid gap-3 md:grid-cols-2">
        <div className="md:col-span-2">
          <label className={labelClass}>Full Name</label>
          <input value={form.fullName} onChange={f("fullName")} className={inputClass} />
        </div>
        <div>
          <label className={labelClass}>Phone</label>
          <input value={form.phone} onChange={f("phone")} className={inputClass} />
        </div>
        <div>
          <label className={labelClass}>Email</label>
          <input type="email" value={form.email} onChange={f("email")} className={inputClass} />
        </div>
        <div>
          <label className={labelClass}>National ID</label>
          <input value={form.idNumber} onChange={f("idNumber")} className={inputClass} />
        </div>
        <div>
          <AppSelect label="Status" value={form.status} onChange={(v) => setForm((p) => ({ ...p, status: v ?? "" }))} options={STATUS_OPTIONS} size="md" />
        </div>
        <div className="md:col-span-2">
          <AppSelect label="Type" value={form.agentType || "broker"} onChange={(v) => setForm((p) => ({ ...p, agentType: v || "broker" }))} options={AGENT_TYPE_OPTIONS} size="md" />
          <p className="mt-1 text-[10px] text-slate-400">
            {form.agentType === "employee"
              ? "Commission is part of salary: no withholding tax is deducted here — it is taxed through PAYE when paid via payroll."
              : "Withholding tax is deducted from each commission as set below (a deal can still set its own rate)."}
          </p>
        </div>
        {form.agentType !== "employee" && (
          <>
            <div>
              <AppSelect
                label="Withholding tax"
                value={form.whtMode || "default"}
                onChange={(v) => setForm((p) => ({ ...p, whtMode: v || "default" }))}
                options={[
                  { value: "default", label: `Company default (${companyWhtRate}%)` },
                  { value: "exempt", label: "Exempt (certificate)" },
                  { value: "custom", label: "Own rate" },
                ]}
                size="md"
              />
            </div>
            <div>
              {form.whtMode === "custom" ? (
                <>
                  <label className={labelClass}>WHT rate (%)</label>
                  <input type="number" min="0" max="30" step="0.01" value={form.whtRate} onChange={f("whtRate")} className={inputClass} />
                </>
              ) : form.whtMode === "exempt" ? (
                <>
                  <label className={labelClass}>Exemption certificate no.</label>
                  <input value={form.whtCertificate} onChange={f("whtCertificate")} className={inputClass} placeholder="Optional" />
                </>
              ) : null}
            </div>
            <p className="md:col-span-2 -mt-2 text-[10px] text-slate-400">Changing this updates the agent's open commissions that have nothing paid out yet.</p>
          </>
        )}
        <div>
          <AppSelect label="Commission Type" value={form.commissionType} onChange={(v) => setForm((p) => ({ ...p, commissionType: v ?? "" }))} options={COMM_TYPE_FORM_OPTIONS} size="md" />
        </div>
        <div>
          <label className={labelClass}>Rate {form.commissionType === "percentage" ? "(%)" : "(KES)"}</label>
          <input type="number" value={form.commissionRate} onChange={f("commissionRate")} className={inputClass} />
          {form.commissionType === "percentage" && (
            <p className="mt-1 text-[10px] text-slate-400">Of the sale price — of the deposit on deposit-only projects.</p>
          )}
        </div>
        <div className="md:col-span-2">
          <AppSelect label="Link to user account" value={form.userId} onChange={(v) => setForm((p) => ({ ...p, userId: v ?? "" }))} options={userOptions} size="md" clearable placeholder="Not linked" />
          {linkClash ? (
            <p className="mt-1 text-[10px] font-bold text-rose-600">This login is already linked to {linkClash}. Unlink it there first — one login can belong to only one agent.</p>
          ) : (
            <p className="mt-1 text-[10px] text-slate-400">Optional — link this record to a user's login. Unless their role can see all sales records (Sales Manager), they then see only their own leads, buyers, offers, deals and payments.</p>
          )}
        </div>
        <div className="md:col-span-2">
          <label className={labelClass}>Notes</label>
          <textarea rows={2} value={form.notes} onChange={f("notes")} className="w-full border border-slate-200 bg-white px-3 py-2 text-xs focus:border-[#0B3B2E] focus:outline-none" />
        </div>
      </div>
    </Modal>
  );
}

const SaleAgents = () => {
  const T              = useTerms("saleAgent", "saleAgents", "saleDeals");
  const confirm        = useConfirm();
  const queryClient    = useQueryClient();
  const currentCompany = useSelector((s) => s.company?.currentCompany);
  const navigate       = useNavigate();
  const [saving,    setSaving]    = useState(false);
  const [agentModal, setAgentModal] = useState(null);   // { editingId, initial } while the form is open
  const [search,       setSearch]       = useTabState("/sale/agents:search", "");
  const debouncedSearch = useDebounce(search, 400);
  const [statusFilter, setStatusFilter] = useTabState("/sale/agents:statusFilter", "");
  const [commTypeFilt, setCommTypeFilt] = useTabState("/sale/agents:commTypeFilt", "");
  const [page,         setPage]         = useTabState("/sale/agents:page", 1);
  const [pageSize,     setPageSize]     = useTabState("/sale/agents:pageSize", PAGE_SIZE);

  const biz = currentCompany?._id;
  const AGENT_COLUMNS = useMemo(() => agentColumns(T), [T]);
  // An own-records-only sales agent views the team list only — no adding, editing, removing or transfers
  const { ownRecordsOnly, agentFormOptions } = useSaleFormOptions(biz);
  const canManage = !ownRecordsOnly;
  const [transferFor, setTransferFor] = useState(null);
  const [transferring, setTransferring] = useState(false);

  const { data: agentsData, isLoading: loading, isFetching, error, isPlaceholderData } = useQuery({
    queryKey: ["sale-agents", biz, debouncedSearch, statusFilter, commTypeFilt, page, pageSize],
    queryFn:  () => saleApi.listAgents({ business: biz, search: debouncedSearch, status: statusFilter || undefined, commissionType: commTypeFilt, page, limit: pageSize }),
    enabled:  !!biz,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey?.[1] === biz ? prev : undefined),
    staleTime: 30_000,
  });

  useEffect(() => { if (error) toast.error(`Failed to load ${T.saleAgents.toLowerCase()}`); }, [error, T.saleAgents]);

  const { data: saleSettings } = useQuery({
    queryKey: ["sale-settings", biz],
    queryFn:  () => saleApi.getSettings(),
    enabled:  !!biz,
    staleTime: 10 * 60_000,
  });

  const agents     = useMemo(() => agentsData?.data ?? [], [agentsData]);
  const total      = agentsData?.total  ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const invalidate = useCallback(() => Promise.all([
    queryClient.invalidateQueries({ queryKey: ["sale-agents", biz] }),
    queryClient.invalidateQueries({ queryKey: ["sale-agents-ref", biz] }),
    queryClient.invalidateQueries({ queryKey: ["sale-agents-links", biz] }),
    queryClient.invalidateQueries({ queryKey: ["sale-agents-perf-list", biz] }),
    // Editing an agent's commissionRate/commissionType triggers the backend's
    // recalculateCommissionsForAgent resync of every one of their still-open commissions
    // (agentsController.js's updateAgent) — the DB is already correct, this just tells the
    // Commissions page to refetch so the change is visible without a manual reload.
    queryClient.invalidateQueries({ queryKey: ["sale-commissions", biz] }),
    queryClient.invalidateQueries({ queryKey: ["sale-dashboard"] }),
  ]), [queryClient, biz]);

  const editingId = agentModal?.editingId || "";
  const openCreate = () => {
    const def = saleSettings?.commissionDefaults;
    setAgentModal({ editingId: "", initial: { ...blankForm, commissionRate: def?.rate ?? 3, commissionType: def?.commissionType ?? "percentage" } });
  };
  const openEdit   = useCallback((row) => {
    setAgentModal({
      editingId: row._id,
      initial: {
        fullName: row.fullName || "", phone: row.phone || "", email: row.email || "",
        idNumber: row.idNumber || "", commissionRate: row.commissionRate ?? 3,
        commissionType: row.commissionType || "percentage", agentType: row.agentType || "broker", status: row.status || "active", notes: row.notes || "",
        whtMode: row.whtMode || "default", whtRate: row.whtRate ?? "", whtCertificate: row.whtCertificate || "",
        userId: row.userId || row.user?._id || "",
      },
    });
  }, []);

  const handleSave = async (form) => {
    if (!form.fullName.trim()) return toast.warning("Full name is required");
    if (Number(form.commissionRate) < 0) return toast.warning("Commission rate cannot be negative");
    if (form.agentType !== "employee" && form.whtMode === "custom" && (form.whtRate === "" || Number(form.whtRate) < 0 || Number(form.whtRate) > 30)) {
      return toast.warning("Enter the agent's WHT rate (0 to 30%)");
    }
    setSaving(true);
    try {
      const payload = { ...form, business: biz, commissionRate: Number(form.commissionRate) };
      if (editingId) await saleApi.updateAgent(editingId, payload);
      else await saleApi.createAgent(payload);
      invalidate();
      setAgentModal(null);
      toast.success(`${T.saleAgent} ${editingId ? "updated" : "registered"}`);
    } catch (err) {
      toast.error(err?.response?.data?.message || `Failed to save ${T.saleAgent.toLowerCase()}`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = useCallback(async (row) => {
    if (!await confirm({ title: `Remove ${T.saleAgent}`, message: `Remove ${T.saleAgent.toLowerCase()} "${row.fullName}"?`, confirmText: "Remove", isDangerous: true })) return;
    try {
      await saleApi.deleteAgent(row._id);
      invalidate();
      toast.success(`${T.saleAgent} removed`);
    } catch (err) {
      toast.error(err?.response?.data?.message || `Cannot remove this ${T.saleAgent.toLowerCase()}`);
    }
  }, [confirm, invalidate, T.saleAgent]);

  const printAgent = useCallback((row) => {
    const commDisplay = row.commissionType === "percentage" ? `${row.commissionRate}%` : `${fmtKES(row.commissionRate)} flat`;
    const printed = printDocument({
      company: currentCompany,
      docType: `${salesAgentLabel(T.saleAgent)} Profile`,
      docNumber: row.agentNumber || "",
      status: { label: row.status || "", tone: row.status === "active" ? "success" : "neutral" },
      parties: [{ heading: `${T.saleAgent} details`, name: row.fullName, lines: [row.phone, row.email, row.idNumber ? `ID: ${row.idNumber}` : ""] }],
      details: { heading: "Commission", rows: [["Rate", commDisplay], ["Type", row.commissionType || "—"], [`${T.saleAgent} code`, row.agentNumber || "—"], ["Status", row.status || "—"]] },
      notes: row.notes ? [{ heading: "Notes", text: row.notes }] : [],
    });
    if (!printed) toast.warn(`Allow pop-ups to print the ${T.saleAgent.toLowerCase()} profile`);
  }, [currentCompany, T.saleAgent]);

  const handlePerformance = useCallback((id) => navigate(`/sale/agents/${id}/performance`), [navigate]);

  const handleTransfer = async ({ toAgent, reason }) => {
    setTransferring(true);
    try {
      const res = await saleApi.transferAgentBook(transferFor._id, { toAgent, reason, business: biz });
      toast.success(`Moved ${res?.leads ?? 0} lead(s) and ${res?.buyers ?? 0} customer(s) to ${res?.to || "the new agent"}`);
      setTransferFor(null);
      invalidate();
      queryClient.invalidateQueries({ queryKey: ["sale-buyers", biz] });
      queryClient.invalidateQueries({ queryKey: ["sale-leads", biz] });
    } catch (err) {
      toast.error(err?.response?.data?.message || "Transfer failed");
    } finally {
      setTransferring(false);
    }
  };

  const renderAgentActions = useCallback((row) => (
    <div className="inline-flex gap-1">
      <button type="button" onClick={() => handlePerformance(row._id)} title="Performance" className="border border-violet-200 bg-violet-50 px-2 py-0.5 text-[11px] font-bold text-violet-700 hover:bg-violet-100"><FaChartLine className="text-[9px]" /></button>
      {canManage && (
        <>
          <button type="button" onClick={() => printAgent(row)} className="border border-[#B7C9C0] bg-white px-2 py-0.5 text-[11px] font-bold text-[#0B3B2E] hover:bg-[#F1F6F3]"><FaPrint className="text-[9px]" /></button>
          <button type="button" onClick={() => openEdit(row)} className="border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-bold text-blue-700 hover:bg-blue-100"><FaEdit className="text-[9px]" /></button>
          <button type="button" onClick={() => setTransferFor(row)} title="Transfer leads and customers" className="border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-700 hover:bg-amber-100"><FaExchangeAlt className="text-[9px]" /></button>
          <button type="button" onClick={() => handleDelete(row)} className="border border-red-200 bg-white px-2 py-0.5 text-[11px] font-bold text-red-600 hover:bg-red-50"><FaTrash className="text-[9px]" /></button>
        </>
      )}
    </div>
  ), [handlePerformance, printAgent, openEdit, handleDelete, canManage]);

  const reportColumns = [
    { label: `${T.saleAgent} No.`, value: (r) => r.agentNumber },
    { label: "Name", value: (r) => r.fullName },
    { label: "Phone", value: (r) => r.phone || "—" },
    { label: "Email", value: (r) => r.email || "—" },
    { label: "Commission", value: commText },
    { label: T.saleDeals, value: (r) => r.dealCount ?? 0 },
    { label: "Status", value: (r) => r.status },
  ];

  const [printing, setPrinting] = useState(false);
  const printReport = async () => {
    setPrinting(true);
    const described = [
      statusFilter && `Status: ${statusFilter}`,
      commTypeFilt && `Commission: ${commTypeFilt}`,
      debouncedSearch && `Search: ${debouncedSearch}`,
    ].filter(Boolean);
    await printAfterFetch(() => fetchAllPages(saleApi.listAgents, { business: biz, search: debouncedSearch, status: statusFilter || undefined, commissionType: commTypeFilt }), ({ rows }) => ({
      title: T.saleAgents,
      subtitle: described.join(" · ") || `All ${T.saleAgents.toLowerCase()}`,
      company: currentCompany,
      columns: reportColumns,
      rows,
    }));
    setPrinting(false);
  };

  const [exporting, setExporting] = useState(false);
  const exportReport = async () => {
    setExporting(true);
    await exportAfterFetch(() => fetchAllPages(saleApi.listAgents, { business: biz, search: debouncedSearch, status: statusFilter || undefined, commissionType: commTypeFilt }), ({ rows }) => ({
      filename: "agents",
      columns: reportColumns,
      rows,
    }));
    setExporting(false);
  };

  return (
    <PropertySaleShell>
      <SaleFilterBar
        leading={<span className="shrink-0 font-mono text-[10px] font-black text-slate-500">{total} {(total === 1 ? T.saleAgent : T.saleAgents).toLowerCase()}</span>}
        onReset={() => { setSearch(""); setStatusFilter(""); setCommTypeFilt(""); setPage(1); }}
        activeCount={[search, statusFilter, commTypeFilt].filter(Boolean).length}
        trailing={
          <>
            <SalePrintButton onClick={printReport} busy={printing} disabled={loading || total === 0} />
            <SaleExportButton onClick={exportReport} busy={exporting} disabled={loading || total === 0} />
            <button type="button" onClick={() => queryClient.invalidateQueries({ queryKey: ["sale-agents", biz] })} className="inline-flex h-7 items-center gap-1 border border-[#B7C9C0] bg-white px-2.5 text-xs font-bold text-[#0B3B2E] hover:bg-[#F1F6F3]">
              <FaRedoAlt size={8} className={isFetching ? "animate-spin" : ""} /> Refresh
            </button>
            {canManage && (
              <>
                <SaleImportButton
                  kind="agents"
                  title={`Import ${T.saleAgents}`}
                  entityName={T.saleAgent.toLowerCase()}
                  importFn={saleApi.bulkImportAgents}
                  onImported={invalidate}
                  previewCols={AGENT_IMPORT_PREVIEW}
                />
                <button type="button" onClick={openCreate} className="inline-flex h-7 items-center gap-1 bg-[#0B3B2E] px-3 text-xs font-bold text-white hover:bg-[#0A3127]">
                  <FaPlus size={8} /> New {T.saleAgent}
                </button>
              </>
            )}
          </>
        }
      >
        <FilterSearch value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder={`Search ${T.saleAgents.toLowerCase()}…`} />
        <AppSelect value={statusFilter} onChange={(v) => { setStatusFilter(v ?? ""); setPage(1); }} options={STATUS_OPTIONS} placeholder="All Statuses" clearable size="sm" />
        <AppSelect value={commTypeFilt} onChange={(v) => { setCommTypeFilt(v ?? ""); setPage(1); }} options={COMM_TYPE_FILTER_OPTIONS} placeholder="All Comm. Types" clearable size="sm" />
      </SaleFilterBar>

      {/* Table */}
      <div className="flex flex-col flex-1 min-h-0 border border-slate-200 bg-white shadow-sm">
        <MilikTable
          columns={AGENT_COLUMNS}
          rows={agents}
          rowKey="_id"
          loading={loading}
          refreshing={isPlaceholderData}
          empty={`No ${T.saleAgents.toLowerCase()} found.`}
          minWidth={640}
          renderRow={renderAgentRow}
          renderActions={renderAgentActions}
        />

        <PaginationBar page={page} pages={totalPages} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(s) => { setPageSize(s); setPage(1); }} loading={isFetching} />
      </div>

      {transferFor && (
        <TransferBookModal agent={transferFor} agentOptions={agentFormOptions} saving={transferring} onTransfer={handleTransfer} onClose={() => setTransferFor(null)} />
      )}

      {/* New / Edit Agent Modal */}
      {agentModal && (
        <AgentFormModal editingId={agentModal.editingId} initial={agentModal.initial} saving={saving} onClose={() => setAgentModal(null)} onSubmit={handleSave} companyId={biz} companyWhtRate={saleSettings?.commissionDefaults?.whtRate ?? 5} />
      )}
    </PropertySaleShell>
  );
};

export default SaleAgents;
