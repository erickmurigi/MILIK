import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSelector } from "react-redux";
import { Link, useNavigate } from "react-router-dom";
import { FaChevronDown, FaEdit, FaEllipsisV, FaEye, FaLock, FaRedoAlt, FaTimes, FaTrash, FaUnlockAlt } from "react-icons/fa";
import { toast } from "react-toastify";
import PropertySaleShell from "./PropertySaleShell";
import SaleFilterBar, { FilterSearch } from "./SaleFilterBar";
import ListToolbar from "../../components/common/ListToolbar";
import SaleListingFormModal from "./SaleListingFormModal";
import SaleListingAgent from "./SaleListingAgent";
import SaleListingAdvocate from "./SaleListingAdvocate";
import { listingAdvocateText } from "../../utils/saleAdvocate";
import SaleListingPanel from "./SaleListingPanel";
import { printSaleListing } from "../../utils/printSaleListing";
import { listingAgentText } from "../../utils/saleAgent";
import { errorMessage } from "./SaleProjectShared";
import { LISTING_STATUS_MAP, UNIT_STATUSES, STATUS_LABEL } from "../../utils/saleListingConstants";
import useSaleFormOptions from "../../hooks/useSaleFormOptions";
import PaginationBar from "../../components/PaginationBar";
import AppSelect from "../../components/common/AppSelect";
import StatusBadge from "../../components/common/StatusBadge";
import MilikTable from "../../components/common/MilikTable";
import { saleApi, fmtKES } from "../../services/propertySaleApi";
import { customFieldRows, listingFormFromRow, typeDefOf } from "../../utils/saleListingForm";
import useDebounce from "../../hooks/useDebounce";
import { useTerms } from "../../hooks/useTerm";
import { useTabState } from "../../hooks/useTabState";
import SalePrintButton from "./SalePrintButton";
import SaleExportButton from "./SaleExportButton";
import { exportAfterFetch, fetchAllPages, printAfterFetch } from "./salePrint";
import { useBulkAction, usePruneSelection } from "./useBulkAction";

const PAGE_SIZE = 50;

const STATUS_OPTIONS = UNIT_STATUSES.map((s) => ({ value: s, label: s.replace(/_/g, " ") }));

// Stats strip: the statuses shown in the toolbar, with their text tone
const STAT_TONES = [
  { key: "available",      tone: "text-emerald-700" },
  { key: "reserved",       tone: "text-amber-700" },
  { key: "under_contract", tone: "text-[#0B3B2E]" },
  { key: "sold",           tone: "text-slate-700" },
];

const unitTableCols = (T, withAdvocate) => [
  { label: `${T.saleUnit} No.` },
  { label: T.saleProject },
  { label: "Block" },
  { label: "Floor" },
  { label: "Type" },
  { label: "Size" },
  { label: "Asking Price", align: "right" },
  { label: T.saleAgent },
  ...(withAdvocate ? [{ label: T.saleAdvocate }] : []),
  { label: "Status" },
];

// The link must not select the row underneath it
const stopRowClick = (e) => e.stopPropagation();

// Module scope so MilikTable's React.memo isn't defeated by a fresh function identity each parent render.
const renderUnitRow = (row, withAdvocate) => (
  <>
    <td className="px-3 py-1.5 font-mono font-bold text-[#0B3B2E] border-r border-gray-100">{row.unitNumber || "—"}</td>
    <td className="px-3 py-1.5 border-r border-gray-100 max-w-[180px]">
      {row.project?._id ? (
        <Link
          to={`/sale/projects/${row.project._id}`}
          onClick={stopRowClick}
          className="block truncate font-semibold text-[#0B3B2E] hover:underline"
        >
          {row.project.name}
        </Link>
      ) : "—"}
    </td>
    <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">{row.block || "—"}</td>
    <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">{row.floor || "—"}</td>
    <td className="px-3 py-1.5 border-r border-gray-100">
      <span className="capitalize text-slate-500">{(row.propertyType || "—").replace(/_/g, " ")}</span>
    </td>
    <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600 whitespace-nowrap">
      {row.size ? `${row.size} ${row.sizeUnit ?? ""}`.trim() : "—"}
    </td>
    <td className="px-3 py-1.5 border-r border-gray-100 text-right">
      <span className="font-bold tabular-nums text-slate-900">{fmtKES(row.askingPrice)}</span>
      {row.approvedPrice != null && row.approvedPrice < row.askingPrice && (
        <p className="text-[9px] font-bold tabular-nums text-amber-600">Approved: {fmtKES(row.approvedPrice)}</p>
      )}
    </td>
    <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">
      <SaleListingAgent row={row} />
    </td>
    {withAdvocate && (
      <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">
        <SaleListingAdvocate row={row} />
      </td>
    )}
    <td className="px-3 py-1.5">
      <StatusBadge status={row.status} map={LISTING_STATUS_MAP} />
    </td>
  </>
);

const SaleUnits = () => {
  const T = useTerms("saleListing", "saleProject", "saleProjects", "saleUnit", "saleUnits", "saleAgent", "saleAgents", "saleAdvocate");
  const queryClient = useQueryClient();
  const navigate    = useNavigate();
  const biz         = useSelector((s) => s.company?.currentCompany?._id);

  const [search,      setSearch]      = useTabState("/sale/units:search", "");
  const [projectFilt, setProjectFilt] = useTabState("/sale/units:projectFilt", "");
  const [statusFilt,  setStatusFilt]  = useTabState("/sale/units:statusFilt", "");
  const [blockFilt,   setBlockFilt]   = useTabState("/sale/units:blockFilt", "");
  const [floorFilt,   setFloorFilt]   = useTabState("/sale/units:floorFilt", "");
  const [agentFilt,   setAgentFilt]   = useTabState("/sale/units:agentFilt", "");
  const [page,        setPage]        = useTabState("/sale/units:page", 1);
  const [pageSize,    setPageSize]    = useTabState("/sale/units:pageSize", PAGE_SIZE);
  const [selected,    setSelected]    = useTabState("/sale/units:selected", null);
  const [unitModal,   setUnitModal]   = useState(null); // { editingId, initial, project } while the edit modal is open
  const [statusBusy,  setStatusBusy]  = useState({});   // { [unitId]: true } while a Reserve/Release call is in flight
  const statusInFlight = useRef(new Set());
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [actionMenuOpen, setActionMenuOpen] = useState(false);
  const actionMenuBtnRef = useRef(null);
  const [showStats, setShowStats] = useState(false);
  const statsBtnRef = useRef(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  const debouncedSearch = useDebounce(search, 400);
  const debouncedBlock  = useDebounce(blockFilt, 400);
  const debouncedFloor  = useDebounce(floorFilt, 400);

  const { data: unitsData, isLoading: loading, isFetching, isPlaceholderData } = useQuery({
    queryKey: ["sale-listings", biz, "units", debouncedSearch, projectFilt, statusFilt, debouncedBlock, debouncedFloor, agentFilt, page, pageSize],
    queryFn: () => saleApi.listListings({
      project: projectFilt ? undefined : "any",
      projectId: projectFilt || undefined,
      status: statusFilt || undefined,
      block: (projectFilt && debouncedBlock) || undefined,
      floor: (projectFilt && debouncedFloor) || undefined,
      search: debouncedSearch || undefined,
      agentId: agentFilt || undefined,
      page,
      limit: pageSize,
    }),
    enabled: !!biz,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey?.[1] === biz ? prev : undefined),
    staleTime: 30_000,
  });

  const { data: projectsData } = useQuery({
    queryKey: ["sale-projects-ref", biz, "unit-filter"],
    queryFn: () => saleApi.listProjects({ limit: 200 }),
    enabled: !!biz,
    staleTime: 5 * 60_000,
  });

  const { propertyTypeOptions, propertyTypeDefs, agentFormOptions, agentFilterOptions, advocateFormOptions, saleSettings } = useSaleFormOptions(biz);
  const usesAdvocates = !!saleSettings?.useAdvocates;
  const UNIT_TABLE_COLS = useMemo(() => unitTableCols(T, usesAdvocates), [T, usesAdvocates]);
  const renderRow = useCallback((row) => renderUnitRow(row, usesAdvocates), [usesAdvocates]);

  const units      = useMemo(() => unitsData?.data ?? [], [unitsData?.data]);
  const total      = unitsData?.total ?? 0;
  const stats      = unitsData?.stats;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const projectOptions     = useMemo(() => (projectsData?.data ?? []).map((p) => ({ value: p._id, label: p.name })), [projectsData]);

  const currentCompany = useSelector((s) => s.company?.currentCompany);
  const printListing = useCallback((row) => printSaleListing(row, { company: currentCompany, T, typeDef: typeDefOf(propertyTypeDefs, row) }), [currentCompany, T, propertyTypeDefs]);

  // sync panel with fresh data after mutations
  useEffect(() => {
    if (!selected) return;
    const updated = units.find((u) => u._id === selected._id);
    if (updated) setSelected(updated);
  }, [units]); // eslint-disable-line react-hooks/exhaustive-deps

  const invalidate = useCallback(() => Promise.all([
    queryClient.invalidateQueries({ queryKey: ["sale-listings", biz] }),
    queryClient.invalidateQueries({ queryKey: ["sale-listings-ref", biz] }),
    queryClient.invalidateQueries({ queryKey: ["sale-projects", biz] }),
    queryClient.invalidateQueries({ queryKey: ["sale-project", biz] }),
    queryClient.invalidateQueries({ queryKey: ["sale-project-units", biz] }),
    queryClient.invalidateQueries({ queryKey: ["sale-dashboard"] }),
  ]), [queryClient, biz]);

  const openEdit = useCallback((row) => {
    setUnitModal({ editingId: row._id, initial: listingFormFromRow(row), project: row.project || null });
  }, []);

  const handleStatusChange = useCallback(async (row, status) => {
    if (statusInFlight.current.has(row._id)) return;
    statusInFlight.current.add(row._id);
    setStatusBusy((m) => ({ ...m, [row._id]: true }));
    try {
      await saleApi.updateListingStatus(row._id, status);
      await invalidate();
      toast.success(`${T.saleUnit} marked ${status.replace(/_/g, " ")}`);
    } catch (err) {
      toast.error(errorMessage(err, "Failed to update status"));
    } finally {
      statusInFlight.current.delete(row._id);
      setStatusBusy((m) => { const { [row._id]: _done, ...rest } = m; return rest; });
    }
  }, [invalidate, T.saleUnit]);

  const handleRowClick = useCallback((row) => setSelected((prev) => (prev?._id === row._id ? null : row)), [setSelected]);
  const selectedId = selected?._id;
  const isRowSelected = useCallback((row) => selectedId === row._id, [selectedId]);

  // Checkbox selection — the row itself now toggles this (onRowClick={onCheckRow}) instead of
  // opening the detail panel; the panel opens only via the leading "View" icon below.
  const isChecked   = useCallback((row) => selectedIds.has(row._id), [selectedIds]);
  const onCheckRow  = useCallback((row) => setSelectedIds((prev) => {
    const next = new Set(prev);
    next.has(row._id) ? next.delete(row._id) : next.add(row._id);
    return next;
  }), []);
  const allChecked  = units.length > 0 && units.every((u) => selectedIds.has(u._id));
  const someChecked = selectedIds.size > 0 && !allChecked;
  const onCheckAll  = useCallback(() => setSelectedIds((prev) =>
    (units.length > 0 && units.every((u) => prev.has(u._id))) ? new Set() : new Set(units.map((u) => u._id))
  ), [units]);

  const menuUnit       = selectedIds.size === 1 ? units.find((u) => selectedIds.has(u._id)) : null;
  const menuHasOneSel  = !!menuUnit;
  const closeMenuAnd   = (fn) => () => { setActionMenuOpen(false); fn(menuUnit); };
  usePruneSelection(units, setSelectedIds);
  const { bulkBusy: bulkDeleting, runBulkAction } = useBulkAction();
  const bulkDeletableUnits = useMemo(() => units.filter((u) => selectedIds.has(u._id)), [units, selectedIds]);
  const handleBulkDelete = () => {
    setActionMenuOpen(false);
    runBulkAction({
      items: bulkDeletableUnits, call: (u) => saleApi.deleteListing(u._id),
      verb: "Delete", pastVerb: "deleted", noun: T.saleUnits.toLowerCase(), labelOf: (u) => u.unitNumber || u.listingNumber, dangerous: true,
      message: `Delete ${bulkDeletableUnits.length} ${T.saleUnits.toLowerCase()}? Any with offers or deals are skipped.`,
      onDone: ({ failed }) => { setSelectedIds(new Set(failed.map((f) => f.item._id))); return invalidate(); },
    });
  };

  const selectedAvailableCount = useMemo(() => units.filter((u) => selectedIds.has(u._id) && u.status === "available").length, [units, selectedIds]);
  const selectedReservedCount  = useMemo(() => units.filter((u) => selectedIds.has(u._id) && u.status === "reserved").length, [units, selectedIds]);

  const handleBulkStatusChange = useCallback(async (status) => {
    const fromStatus = status === "reserved" ? "available" : "reserved";
    const targets = units.filter((u) => selectedIds.has(u._id) && u.status === fromStatus);
    if (!targets.length) return;
    setBulkBusy(true);
    try {
      for (const u of targets) {
        await saleApi.updateListingStatus(u._id, status);
      }
      await invalidate();
      toast.success(`${targets.length} ${T.saleUnits.toLowerCase()} marked ${status.replace(/_/g, " ")}`);
      setSelectedIds(new Set());
    } catch (err) {
      toast.error(errorMessage(err, "Failed to update status"));
    } finally {
      setBulkBusy(false);
    }
  }, [units, selectedIds, invalidate, T.saleUnits]);

  const renderUnitActions = useCallback((row) => (
    <div className="inline-flex items-center gap-1">
      <button type="button" onClick={() => handleRowClick(row)} title="View" className="border border-[#B7C9C0] bg-white px-2 py-0.5 text-[10px] font-bold text-[#0B3B2E] hover:bg-[#F1F6F3]">
        <FaEye className="text-[9px]" />
      </button>
      <button type="button" onClick={() => openEdit(row)} title="Edit" className="border border-[#B7C9C0] bg-white px-2 py-0.5 text-[10px] font-bold text-[#0B3B2E] hover:bg-[#F1F6F3]">
        <FaEdit className="text-[9px]" />
      </button>
      {row.status === "available" && (
        <button type="button" disabled={!!statusBusy[row._id]} onClick={() => handleStatusChange(row, "reserved")} title="Reserve" className="border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-700 hover:bg-amber-100 disabled:opacity-50 disabled:cursor-not-allowed">
          <FaLock className="text-[9px]" />
        </button>
      )}
      {row.status === "reserved" && (
        <button type="button" disabled={!!statusBusy[row._id]} onClick={() => handleStatusChange(row, "available")} title="Release" className="border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-50 disabled:cursor-not-allowed">
          <FaUnlockAlt className="text-[9px]" />
        </button>
      )}
    </div>
  ), [handleRowClick, openEdit, statusBusy, handleStatusChange]);

  const emptyState = useMemo(() => (
    <span>
      No {T.saleUnits.toLowerCase()} found. {T.saleUnits} are added from a{" "}
      <Link to="/sale/projects" className="font-bold text-[#0B3B2E] hover:underline">{T.saleProject.toLowerCase()} page</Link>.
    </span>
  ), [T.saleUnits, T.saleProject]);

  const statsStrip = (
    <div className="relative shrink-0">
      <ListToolbar.Button ref={statsBtnRef} variant="outline" onClick={() => setShowStats((o) => !o)}>
        Stats <FaChevronDown size={7} />
      </ListToolbar.Button>
      <ListToolbar.Menu open={showStats} onClose={() => setShowStats(false)} anchorRef={statsBtnRef} width="w-60">
        {STAT_TONES.map(({ key, tone }) => (
          <div key={key} className="flex items-center justify-between gap-3 border-b border-gray-100 px-3 py-1.5 last:border-b-0">
            <span className="text-[9px] font-black uppercase tracking-widest text-slate-500">{STATUS_LABEL[key]}</span>
            <span className={`font-mono text-[10px] font-black tabular-nums ${tone}`}>{stats?.[key]?.count ?? 0}</span>
            <span className="text-[9px] text-slate-400 tabular-nums">{fmtKES(stats?.[key]?.totalValue ?? 0)}</span>
          </div>
        ))}
      </ListToolbar.Menu>
    </div>
  );

  const resetFilters = () => { setSearch(""); setProjectFilt(""); setStatusFilt(""); setBlockFilt(""); setFloorFilt(""); setAgentFilt(""); setPage(1); };

  const buildReportFilters = () => ({
    business: biz,
    project: projectFilt ? undefined : "any",
    projectId: projectFilt || undefined,
    status: statusFilt || undefined,
    block: (projectFilt && debouncedBlock) || undefined,
    floor: (projectFilt && debouncedFloor) || undefined,
    search: debouncedSearch || undefined,
    agentId: agentFilt || undefined,
  });
  const reportColumns = [
    { label: `${T.saleUnit} No.`, value: (r) => r.unitNumber || "—" },
    { label: T.saleProject, value: (r) => r.project?.name || "—" },
    { label: "Block", value: (r) => r.block || "—" },
    { label: "Floor", value: (r) => r.floor || "—" },
    { label: "Type", value: (r) => (r.propertyType || "—").replace(/_/g, " ") },
    { label: "Size", value: (r) => (r.size ? `${r.size} ${r.sizeUnit ?? ""}`.trim() : "—") },
    { label: "Standard Price (KES)", align: "right", value: (r) => fmtKES(r.askingPrice) },
    { label: "Approved Price (KES)", align: "right", value: (r) => (r.approvedPrice != null && r.approvedPrice < r.askingPrice ? fmtKES(r.approvedPrice) : "—") },
    { label: T.saleAgent, value: (r) => r.assignedAgent?.fullName || "—" },
    ...(usesAdvocates ? [{ label: T.saleAdvocate, value: (r) => r.assignedAdvocate?.fullName || "—" }] : []),
    { label: "Status", value: (r) => r.status },
  ];

  const [printing, setPrinting] = useState(false);
  const printReport = async () => {
    setPrinting(true);
    const described = [
      projectFilt && projectOptions.find((o) => o.value === projectFilt)?.label,
      statusFilt && `Status: ${statusFilt.replace(/_/g, " ")}`,
      agentFilt && agentFilterOptions.find((o) => o.value === agentFilt)?.label,
      debouncedSearch && `Search: ${debouncedSearch}`,
    ].filter(Boolean);
    await printAfterFetch(() => fetchAllPages(saleApi.listListings, buildReportFilters()), ({ rows }) => ({
      title: T.saleUnits,
      subtitle: described.join(" · ") || `All ${T.saleUnits.toLowerCase()}`,
      company: currentCompany,
      columns: reportColumns,
      rows,
    }));
    setPrinting(false);
  };

  const [exporting, setExporting] = useState(false);
  const exportReport = async () => {
    setExporting(true);
    await exportAfterFetch(() => fetchAllPages(saleApi.listListings, buildReportFilters()), ({ rows }) => ({
      filename: "units",
      columns: reportColumns,
      rows,
    }));
    setExporting(false);
  };

  return (
    <PropertySaleShell>
      <SaleFilterBar
        leading={statsStrip}
        onReset={resetFilters}
        activeCount={[search, projectFilt, statusFilt, blockFilt, floorFilt, agentFilt].filter(Boolean).length}
        trailing={
          <>
            <SalePrintButton onClick={printReport} busy={printing} disabled={loading || total === 0} />
            <SaleExportButton onClick={exportReport} busy={exporting} disabled={loading || total === 0} />
            <ListToolbar.Button
              variant="outline"
              onClick={() => queryClient.invalidateQueries({ queryKey: ["sale-listings", biz] })}
            >
              <FaRedoAlt size={7} className={isFetching ? "animate-spin" : ""} /> Refresh
            </ListToolbar.Button>
            {selectedIds.size > 0 && (
              <span className="shrink-0 text-[10px] font-semibold text-slate-500 tabular-nums">{selectedIds.size} selected</span>
            )}
            <ListToolbar.Button ref={actionMenuBtnRef} icon={FaEllipsisV} variant="outline" onClick={() => setActionMenuOpen((open) => !open)}>
              Actions
            </ListToolbar.Button>
            <ListToolbar.Menu open={actionMenuOpen} onClose={() => setActionMenuOpen(false)} anchorRef={actionMenuBtnRef} width="w-56">
              <div className="border-b border-gray-100 bg-slate-50 px-3 py-2">
                <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                  {menuUnit ? menuUnit.unitNumber : selectedIds.size > 1 ? `${selectedIds.size} selected` : `No ${T.saleUnit.toLowerCase()} selected`}
                </p>
              </div>
              <ListToolbar.MenuItem icon={FaEdit} disabled={!menuHasOneSel} onClick={closeMenuAnd(openEdit)}>
                Edit
                {!menuHasOneSel && <span className="ml-auto text-[10px] text-slate-400">select 1</span>}
              </ListToolbar.MenuItem>
              <ListToolbar.MenuItem icon={FaLock} disabled={selectedAvailableCount === 0 || bulkBusy} onClick={() => { setActionMenuOpen(false); handleBulkStatusChange("reserved"); }}>
                Reserve
                {selectedAvailableCount > 0 ? <span className="ml-auto text-[10px] text-slate-400">{selectedAvailableCount}</span> : <span className="ml-auto text-[10px] text-slate-400">none available</span>}
              </ListToolbar.MenuItem>
              <ListToolbar.MenuItem icon={FaUnlockAlt} disabled={selectedReservedCount === 0 || bulkBusy} onClick={() => { setActionMenuOpen(false); handleBulkStatusChange("available"); }}>
                Release
                {selectedReservedCount > 0 ? <span className="ml-auto text-[10px] text-slate-400">{selectedReservedCount}</span> : <span className="ml-auto text-[10px] text-slate-400">none reserved</span>}
              </ListToolbar.MenuItem>
              {selectedIds.size > 0 && (
                <ListToolbar.MenuItem icon={FaTrash} className="text-red-600" disabled={!bulkDeletableUnits.length || bulkDeleting} onClick={handleBulkDelete}>
                  Delete
                  <span className="ml-auto text-[10px] text-slate-400">{bulkDeletableUnits.length || "none"}</span>
                </ListToolbar.MenuItem>
              )}
            </ListToolbar.Menu>
          </>
        }
      >
        <FilterSearch
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          placeholder={`Search ${T.saleUnits.toLowerCase()}...`}
        />
        <AppSelect
          value={projectFilt}
          onChange={(v) => { setProjectFilt(v ?? ""); setBlockFilt(""); setFloorFilt(""); setPage(1); }}
          options={projectOptions}
          placeholder={`All ${T.saleProjects}`}
          clearable compact searchable
        />
        <AppSelect value={statusFilt} onChange={(v) => { setStatusFilt(v ?? ""); setPage(1); }} options={STATUS_OPTIONS} placeholder="All Statuses" clearable compact />
        <ListToolbar.Input
          width="w-[90px]"
          value={blockFilt}
          disabled={!projectFilt}
          onChange={(e) => { setBlockFilt(e.target.value); setPage(1); }}
          placeholder="Block"
          title={projectFilt ? undefined : `Choose a ${T.saleProject.toLowerCase()} to filter by block`}
          className="disabled:cursor-not-allowed disabled:bg-slate-50"
        />
        <ListToolbar.Input
          width="w-[90px]"
          value={floorFilt}
          disabled={!projectFilt}
          onChange={(e) => { setFloorFilt(e.target.value); setPage(1); }}
          placeholder="Floor"
          title={projectFilt ? undefined : `Choose a ${T.saleProject.toLowerCase()} to filter by floor`}
          className="disabled:cursor-not-allowed disabled:bg-slate-50"
        />
        <AppSelect value={agentFilt} onChange={(v) => { setAgentFilt(v ?? ""); setPage(1); }} options={agentFilterOptions} placeholder={`All ${T.saleAgents}`} clearable compact searchable />
      </SaleFilterBar>

      {/* Table + detail panel */}
      <div className="relative flex flex-col flex-1 min-h-0 overflow-hidden">
        <div className={`flex flex-col flex-1 min-h-0 border border-slate-200 bg-white shadow-sm transition-[margin] duration-200 ${selected ? "mr-[360px]" : ""}`}>
          <MilikTable
            columns={UNIT_TABLE_COLS}
            rows={units}
            loading={loading}
            refreshing={isPlaceholderData}
            empty={emptyState}
            minWidth={820}
            onRowClick={onCheckRow}
            isSelected={isRowSelected}
            checkboxes
            allChecked={allChecked}
            someChecked={someChecked}
            onCheckAll={onCheckAll}
            isChecked={isChecked}
            onCheckRow={onCheckRow}
            renderRow={renderRow}
            renderActions={renderUnitActions}
          />

          <PaginationBar page={page} pages={totalPages} total={total} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(s) => { setPageSize(s); setPage(1); }} loading={isFetching} label={T.saleUnits.toLowerCase()} />
        </div>

        {/* Dismiss overlay — clicking outside the panel closes it */}
        {selected && (
          <div className="absolute inset-0 z-[5]" onClick={() => setSelected(null)} />
        )}

        {selected && (
          <SaleListingPanel
            row={selected}
            detailsTitle={`${T.saleUnit} Details`}
            detailRows={[
              [`${T.saleUnit} No.`, selected.unitNumber],
              [T.saleProject, selected.project?._id ? (
                <button key="project" type="button" onClick={() => navigate(`/sale/projects/${selected.project._id}`)} className="font-semibold text-[#0B3B2E] hover:underline text-left">
                  {selected.project.name}
                </button>
              ) : null],
              ["Block", selected.block],
              ["Floor", selected.floor],
              ["Type", String(selected.propertyType || "").replace(/_/g, " ")],
              ["Standard Price", fmtKES(selected.askingPrice)],
              ...(selected.approvedPrice != null && selected.approvedPrice < selected.askingPrice
                ? [["Approved Price", fmtKES(selected.approvedPrice)]] : []),
              ["Size", selected.size ? `${selected.size} ${selected.sizeUnit ?? ""}`.trim() : null],
              ["Net Area", selected.netArea != null ? `${selected.netArea} ${selected.sizeUnit ?? ""}`.trim() : null],
              ["Gross Area", selected.grossArea != null ? `${selected.grossArea} ${selected.sizeUnit ?? ""}`.trim() : null],
              ["Location", [selected.town, selected.county].filter(Boolean).join(", ") || selected.location],
              [T.saleAgent, listingAgentText(selected, T.saleProject.toLowerCase())],
              ...(usesAdvocates ? [[T.saleAdvocate, listingAdvocateText(selected, T.saleProject.toLowerCase())]] : []),
              ...customFieldRows(selected, typeDefOf(propertyTypeDefs, selected).fields),
            ]}
            editLabel={`Edit ${T.saleUnit}`}
            onClose={() => setSelected(null)}
            onEdit={openEdit}
            onPrint={printListing}
            onChanged={invalidate}
            statusBusy={statusBusy}
            onStatusChange={handleStatusChange}
            emptyHint={`Upload photos to showcase this ${T.saleUnit.toLowerCase()} to buyers`}
          />
        )}
      </div>

      {unitModal && (
        <SaleListingFormModal
          project={unitModal.project}
          initialEditingId={unitModal.editingId}
          initialForm={unitModal.initial}
          listings={units}
          biz={biz}
          propertyTypeOptions={propertyTypeOptions}
          agentFormOptions={agentFormOptions}
          advocateFormOptions={advocateFormOptions}
          invalidate={invalidate}
          onClose={() => setUnitModal(null)}
        />
      )}
    </PropertySaleShell>
  );
};

export default SaleUnits;
