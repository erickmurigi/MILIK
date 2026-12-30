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
import { labelClass } from "../../utils/formStyles";
import { useTerms, TERM_DEFAULTS } from "../../hooks/useTerm";
import SalePrintButton from "./SalePrintButton";
import SaleExportButton from "./SaleExportButton";
import { exportAfterFetch, fetchAllPages, printAfterFetch } from "./salePrint";
import { agentPayTo } from "./saleCommissionStatementPrint";
import TextArea from "../../components/common/TextArea";

// Import preview: the first rows of the file, before anything is saved
const AGENT_IMPORT_PREVIEW = [
  { header: "Full Name", render: (r) => <span className="font-semibold">{r.fullName}</span> },
  { header: "Phone", render: (r) => r.phone || "—" },
  { header: "Commission", render: (r) => (r.commissionRate === "" || r.commissionRate == null ? "Default" : `${r.commissionRate}${(r.commissionType || "percentage") === "percentage" ? "%" : " flat"}`) },
  { header: "Status", render: (r) => r.status || "active" },
];

const PAGE_SIZE = 50;



const STATUS_OPTIONS         = [{ value: "active", label: "Active" }, { value: "inactive", label: "Inactive" }];
const COMM_TYPE_FILTER_OPTIONS = [{ value: "percentage", label: "Percentage" }, { value: "flat", label: "Flat" }];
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
          <TextArea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Left the company, long leave" />
        </div>
        <p className="text-[10px] text-slate-500">Every lead and customer moves. Offers, deals and commissions stay with {agent.fullName}, so who-sold-what and commission history don't change. The transfer is recorded in the audit log.</p>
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

  // New / edit open as full pages (SaleAgentForm.jsx); Save and Cancel come back here
  const openCreate = () => navigate("/sale/agents/new", { state: { returnTo: "/sale/agents" } });
  const openEdit   = useCallback((row) => navigate(`/sale/agents/${row._id}/edit`, { state: { returnTo: "/sale/agents" } }), [navigate]);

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
    const payTo = agentPayTo(row);
    const commDisplay = row.commissionType === "percentage" ? `${row.commissionRate}%` : `${fmtKES(row.commissionRate)} flat`;
    const printed = printDocument({
      company: currentCompany,
      docType: `${salesAgentLabel(T.saleAgent)} Profile`,
      docNumber: row.agentNumber || "",
      status: { label: row.status || "", tone: row.status === "active" ? "success" : "neutral" },
      parties: [{ heading: `${T.saleAgent} details`, name: row.fullName, lines: [row.phone, row.email, row.idNumber ? `ID: ${row.idNumber}` : "", row.kraPin ? `KRA PIN: ${row.kraPin}` : ""] }],
      details: { heading: "Commission", rows: [["Rate", commDisplay], ["Type", row.commissionType || "—"], [`${T.saleAgent} code`, row.agentNumber || "—"], ["Status", row.status || "—"], ...(payTo ? [["Pay commission to", payTo]] : [])] },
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

    </PropertySaleShell>
  );
};

export default SaleAgents;
