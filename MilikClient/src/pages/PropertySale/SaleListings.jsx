import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSelector } from "react-redux";
import { Link, useLocation } from "react-router-dom";
import {
  FaBan, FaCamera, FaChevronLeft, FaChevronRight,
  FaEdit, FaEllipsisV, FaEye, FaFileImport, FaLock, FaPlus, FaPrint, FaRedoAlt,
  FaTimes, FaTrash, FaUnlockAlt,
} from "react-icons/fa";
import ImportModal from "../../components/Modals/ImportModal";
import { toast } from "react-toastify";
import PropertySaleShell from "./PropertySaleShell";
import SaleFilterBar, { FilterSearch } from "./SaleFilterBar";
import ListToolbar from "../../components/common/ListToolbar";
import PaginationBar from "../../components/PaginationBar";
import { saleApi, fmtKES } from "../../services/propertySaleApi";
import { useConfirm } from "../../context/ConfirmContext";
import useDebounce from "../../hooks/useDebounce";
import { useTerms } from "../../hooks/useTerm";
import { useTabState, useArrivalFilters } from "../../hooks/useTabState";
import AppSelect from "../../components/common/AppSelect";
import Modal from "../../components/common/Modal";
import StatusBadge from "../../components/common/StatusBadge";
import MilikTable from "../../components/common/MilikTable";
import SaleListingFormModal from "./SaleListingFormModal";
import SaleListingPanel from "./SaleListingPanel";
import { printSaleListing } from "../../utils/printSaleListing";
import { LISTING_STATUS_MAP } from "../../utils/saleListingConstants";
import useSaleFormOptions from "../../hooks/useSaleFormOptions";
import SaleListingAgent from "./SaleListingAgent";
import { listingAgentText } from "../../utils/saleAgent";
import SaleListingAdvocate from "./SaleListingAdvocate";
import { listingAdvocateText } from "../../utils/saleAdvocate";
import { blankListingForm, customFieldRows, listingFormFromRow, typeDefOf } from "../../utils/saleListingForm";
import SalePrintButton from "./SalePrintButton";
import SaleExportButton from "./SaleExportButton";
import { exportAfterFetch, fetchAllPages, money, printAfterFetch } from "./salePrint";
import { useBulkAction, usePruneSelection } from "./useBulkAction";

// Lazy-load the xlsx-backed helpers only when the Import modal is actually used.
const parseSaleListingsExcel = (file) => import("../../utils/excelTemplates").then((m) => m.parseSaleListingsExcel(file));
const downloadSaleListingsTemplate = (opts) => import("../../utils/excelTemplates").then((m) => m.downloadSaleListingsTemplate(opts));


const STATUSES       = ["available", "reserved", "blocked", "under_contract", "sold", "withdrawn"];
const PAGE_SIZE      = 50;

const STATUS_OPTIONS    = STATUSES.map((s) => ({ value: s, label: s.replace(/_/g, " ") }));

const listingTableCols = (T, withProject, withAdvocate) => [
  { label: `${T.saleListing} No.` },
  { label: "Title" },
  ...(withProject ? [{ label: `${T.saleProject} / ${T.saleUnit}` }, { label: "Block" }, { label: "Floor" }] : []),
  { label: "Type" },
  { label: "Location" },
  { label: "Standard Price", align: "right" },
  { label: T.saleAgent },
  ...(withAdvocate ? [{ label: T.saleAdvocate }] : []),
  { label: "Status" },
];


// Same compact icon-only action-button style as SaleProjects.jsx's `actionBtn` — kept consistent
// across every Property Sale list page's Actions column.
const actionBtn = "inline-flex items-center gap-1 border border-[#B7C9C0] bg-white px-2 py-0.5 text-[10px] font-bold text-[#0B3B2E] hover:bg-[#F1F6F3]";

// Module scope so MilikTable's React.memo isn't defeated by a fresh function identity each parent render.
const renderListingHead = (row) => (
  <>
    <td className="px-3 py-1.5 font-mono font-bold text-[#0B3B2E] border-r border-gray-100">{row.listingNumber}</td>
    <td className="px-3 py-1.5 border-r border-gray-100">
      <div className="flex items-center gap-1.5 max-w-[200px]">
        <span className="truncate font-semibold text-slate-900">{row.title}</span>
        {row.images?.length > 0 && (
          <span className="flex-shrink-0 inline-flex items-center gap-0.5 border border-[#B7C9C0] bg-[#F1F6F3] px-1 py-0 text-[9px] font-bold text-[#0B3B2E]">
            <FaCamera size={7} /> {row.images.length}
          </span>
        )}
      </div>
    </td>
  </>
);

const renderListingTail = (row, withAdvocate) => (
  <>
    <td className="px-3 py-1.5 border-r border-gray-100">
      <span className="capitalize text-slate-500">{(row.propertyType || "—").replace(/_/g, " ")}</span>
    </td>
    <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600 max-w-[140px] truncate">
      {[row.town, row.county].filter(Boolean).join(", ") || row.location || "—"}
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

// The link must not select the row underneath it
const stopRowClick = (e) => e.stopPropagation();

const renderListingRow = (row, withAdvocate) => <>{renderListingHead(row)}{renderListingTail(row, withAdvocate)}</>;

// Same row with a Project / Unit cell (companies that sell in projects)
const renderListingRowWithProject = (row, withAdvocate) => (
  <>
    {renderListingHead(row)}
    <td className="px-3 py-1.5 border-r border-gray-100 max-w-[180px]">
      {row.project?._id ? (
        <Link
          to={`/sale/projects/${row.project._id}`}
          onClick={stopRowClick}
          className="block truncate font-semibold text-[#0B3B2E] hover:underline"
        >
          {row.project.name}{row.unitNumber ? ` · ${row.unitNumber}` : ""}
        </Link>
      ) : <span className="text-slate-300">—</span>}
    </td>
    <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">{row.block || "—"}</td>
    <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">{row.floor || "—"}</td>
    {renderListingTail(row, withAdvocate)}
  </>
);


const SaleListings = () => {
  const T = useTerms("saleListing", "saleListings", "saleAgent", "saleAgents", "saleAdvocate", "saleUnit", "saleProject", "saleProjects");
  const confirm        = useConfirm();
  const queryClient    = useQueryClient();
  const currentCompany = useSelector((s) => s.company?.currentCompany);

  const [listingModal,   setListingModal]   = useState(null);   // { editingId, initial } while the create/edit modal is open
  const [showImportModal, setShowImportModal] = useState(false);
  // Opened from a dashboard figure: start with exactly the filters it names (Dec 2026)
  useArrivalFilters("/sale/listings", useLocation().state?.listFilters, (f) => ({ search: "", statusFilt: f.status || "", typeFilt: "", scopeFilt: f.scope || "", agentFilt: "", blockFilt: "", floorFilt: "", page: 1 }));
  const [search,     setSearch]     = useTabState("/sale/listings:search", "");
  const [statusFilt, setStatusFilt] = useTabState("/sale/listings:statusFilt", "");
  const [typeFilt,   setTypeFilt]   = useTabState("/sale/listings:typeFilt", "");
  const [scopeFilt,  setScopeFilt]  = useTabState("/sale/listings:scopeFilt", ""); // "" all | "none" standalone | "any" in a project
  const [agentFilt,  setAgentFilt]  = useTabState("/sale/listings:agentFilt", "");
  const [blockFilt,  setBlockFilt]  = useTabState("/sale/listings:blockFilt", "");
  const [floorFilt,  setFloorFilt]  = useTabState("/sale/listings:floorFilt", "");
  const [page,       setPage]       = useTabState("/sale/listings:page", 1);
  const [pageSize,   setPageSize]   = useTabState("/sale/listings:pageSize", PAGE_SIZE);
  const [selected,   setSelected]   = useTabState("/sale/listings:selected", null);
  const [statusBusy, setStatusBusy] = useState({}); // { [listingId]: true } while a Reserve/Release call is in flight
  const statusInFlight = useRef(new Set());
  const [selectedIds,    setSelectedIds]    = useState(() => new Set());
  const [actionMenuOpen, setActionMenuOpen] = useState(false);
  const actionMenuBtnRef = useRef(null);

  const debouncedSearch = useDebounce(search, 400);
  const debouncedBlock  = useDebounce(blockFilt, 400);
  const debouncedFloor  = useDebounce(floorFilt, 400);
  const biz = currentCompany?._id;

  const { saleSettings, propertyTypeOptions: PROPERTY_TYPE_OPTIONS, propertyTypeDefs, agentFormOptions, agentFilterOptions, advocateFormOptions } = useSaleFormOptions(biz);

  // Companies that sell in projects see units in this list too (with a Project / Unit column) and can narrow it
  const usesProjects = !!saleSettings?.useProjects;
  const usesAdvocates = !!saleSettings?.useAdvocates;
  const scope = usesProjects ? scopeFilt : "";
  // The import template lists the company's own property types and one column per custom field of those types
  const importTemplateOptions = useMemo(() => {
    const types = (saleSettings?.propertyTypes ?? []).filter((t) => t.isActive !== false);
    const seen = new Set();
    const extraColumns = [];
    types.forEach((t) => (t.fields || []).forEach((f) => {
      const k = f.label.toLowerCase();
      if (seen.has(k)) return;
      seen.add(k);
      extraColumns.push(`${f.label}${f.required ? " *" : ""}`);
    }));
    return { types: types.map((t) => t.name.toLowerCase()), extraColumns };
  }, [saleSettings]);
  const LISTING_TABLE_COLS = useMemo(() => listingTableCols(T, usesProjects, usesAdvocates), [T, usesProjects, usesAdvocates]);
  const renderRow = useCallback(
    (row) => (usesProjects ? renderListingRowWithProject(row, usesAdvocates) : renderListingRow(row, usesAdvocates)),
    [usesProjects, usesAdvocates]
  );
  const SCOPE_OPTIONS = useMemo(() => [
    { value: "none", label: "Standalone only" },
    { value: "any", label: `In ${T.saleProjects.toLowerCase()} only` },
  ], [T.saleProjects]);

  const { data: listingsData, isLoading: loading, isFetching, isPlaceholderData } = useQuery({
    queryKey: ["sale-listings", biz, debouncedSearch, statusFilt, typeFilt, agentFilt, debouncedBlock, debouncedFloor, page, pageSize, scope],
    queryFn:  () => saleApi.listListings({ business: biz, search: debouncedSearch, status: statusFilt, propertyType: typeFilt, agentId: agentFilt, block: debouncedBlock, floor: debouncedFloor, page, limit: pageSize, ...(scope && { project: scope }) }),
    enabled:  !!biz,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey?.[1] === biz ? prev : undefined),
    staleTime: 30_000,
  });

  const listings   = useMemo(() => listingsData?.data ?? [], [listingsData?.data]);
  const total      = listingsData?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));


  // sync panel with fresh data after mutations
  useEffect(() => {
    if (!selected) return;
    const updated = listings.find((l) => l._id === selected._id);
    if (updated) setSelected(updated);
  }, [listings]); // eslint-disable-line react-hooks/exhaustive-deps


  const invalidate = useCallback(() => Promise.all([
    queryClient.invalidateQueries({ queryKey: ["sale-listings", biz] }),
    queryClient.invalidateQueries({ queryKey: ["sale-listings-ref", biz] }),
    queryClient.invalidateQueries({ queryKey: ["sale-dashboard"] }),
  ]), [queryClient, biz]);

  const openCreate = () => {
    const firstType = PROPERTY_TYPE_OPTIONS[0]?.value ?? "plot";
    setListingModal({ editingId: "", initial: blankListingForm(firstType) });
  };
  const openEdit = useCallback((row) => {
    setListingModal({ editingId: row._id, initial: listingFormFromRow(row), project: row.project || null });
  }, []);

  const handleDelete = useCallback(async (row) => {
    if (!await confirm({ title: `Delete ${T.saleListing}`, message: `Delete "${row.title}"?`, confirmText: "Delete", isDangerous: true })) return;
    try {
      await saleApi.deleteListing(row._id);
      setSelected((prev) => (prev?._id === row._id ? null : prev));
      await invalidate();
      toast.success(`${T.saleListing} deleted`);
    } catch (err) {
      toast.error(err?.response?.data?.message || `Cannot delete this ${T.saleListing.toLowerCase()}`);
    }
  }, [confirm, invalidate, setSelected, T.saleListing]);

  const handleStatusChange = useCallback(async (row, status) => {
    if (statusInFlight.current.has(row._id)) return;
    statusInFlight.current.add(row._id);
    setStatusBusy((m) => ({ ...m, [row._id]: true }));
    try {
      await saleApi.updateListingStatus(row._id, status);
      await invalidate();
      toast.success(`${T.saleListing} marked ${status.replace(/_/g, " ")}`);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to update status");
    } finally {
      statusInFlight.current.delete(row._id);
      setStatusBusy((m) => { const { [row._id]: _done, ...rest } = m; return rest; });
    }
  }, [invalidate, T.saleListing]);

  const printListing = useCallback((row) => printSaleListing(row, { company: currentCompany, T, typeDef: typeDefOf(propertyTypeDefs, row) }), [currentCompany, T, propertyTypeDefs]);

  const handleRowClick = useCallback((row) => setSelected((prev) => (prev?._id === row._id ? null : row)), [setSelected]);
  const selectedId = selected?._id;
  const isRowSelected = useCallback((row) => selectedId === row._id, [selectedId]);

  // Checkbox selection for the bulk "Actions ▾" menu — separate from `selected` (click-to-open-panel).
  const isChecked   = useCallback((row) => selectedIds.has(row._id), [selectedIds]);
  const onCheckRow  = useCallback((row) => setSelectedIds((prev) => {
    const next = new Set(prev);
    next.has(row._id) ? next.delete(row._id) : next.add(row._id);
    return next;
  }), []);
  const allChecked  = listings.length > 0 && listings.every((l) => selectedIds.has(l._id));
  const someChecked = selectedIds.size > 0 && !allChecked;
  const onCheckAll  = useCallback(() => setSelectedIds((prev) =>
    (listings.length > 0 && listings.every((l) => prev.has(l._id))) ? new Set() : new Set(listings.map((l) => l._id))
  ), [listings]);

  const menuListing   = selectedIds.size === 1 ? listings.find((l) => selectedIds.has(l._id)) : null;
  const menuHasOneSel = !!menuListing;
  const closeMenuAnd  = (fn) => () => { setActionMenuOpen(false); fn(menuListing); };
  usePruneSelection(listings, setSelectedIds);
  const { bulkBusy, runBulkAction } = useBulkAction();
  const bulkListings = useMemo(() => listings.filter((l) => selectedIds.has(l._id)), [listings, selectedIds]);
  const handleBulkDelete = () => {
    setActionMenuOpen(false);
    runBulkAction({
      items: bulkListings, call: (l) => saleApi.deleteListing(l._id),
      verb: "Delete", pastVerb: "deleted", noun: T.saleListings.toLowerCase(), labelOf: (l) => l.listingNumber, dangerous: true,
      message: `Delete ${bulkListings.length} ${T.saleListings.toLowerCase()}? Any with offers or deals are skipped.`,
      onDone: ({ failed }) => {
        setSelected((prev) => (prev && bulkListings.some((l) => l._id === prev._id) && !failed.some((f) => f.item._id === prev._id) ? null : prev));
        setSelectedIds(new Set(failed.map((f) => f.item._id)));
        return invalidate();
      },
    });
  };

  // Print + the status toggle (Reserve/Block/Unblock/Release) are the highest-frequency per-row
  // actions and stay inline; Edit (already one click away via the detail panel) and the destructive
  // Delete move to the bulk "Actions ▾" menu so the row itself stays short. The row itself now
  // toggles checkbox selection (onRowClick={onCheckRow}), so the leading "View" icon is the only way
  // to open the detail panel.
  const renderListingActions = useCallback((row) => (
    <div className="inline-flex items-center gap-1">
      <button type="button" onClick={() => handleRowClick(row)} title="View" className={actionBtn}>
        <FaEye className="text-[9px]" />
      </button>
      <button type="button" onClick={() => printListing(row)} title="Print" className={actionBtn}>
        <FaPrint className="text-[9px]" />
      </button>
      {row.status === "available" && (
        <button type="button" disabled={!!statusBusy[row._id]} onClick={() => handleStatusChange(row, "reserved")} title="Reserve" className={`border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-700 hover:bg-amber-100 disabled:opacity-50 disabled:cursor-not-allowed`}>
          <FaLock className="text-[9px]" />
        </button>
      )}
      {row.status === "reserved" && (
        <button type="button" disabled={!!statusBusy[row._id]} onClick={() => handleStatusChange(row, "available")} title="Release" className={`border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-50 disabled:cursor-not-allowed`}>
          <FaUnlockAlt className="text-[9px]" />
        </button>
      )}
      {["available", "reserved"].includes(row.status) && (
        <button type="button" disabled={!!statusBusy[row._id]} onClick={() => handleStatusChange(row, "blocked")} title="Block (held by management)" className="border border-slate-400 bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700 hover:bg-slate-200 disabled:opacity-50 disabled:cursor-not-allowed">
          <FaBan className="text-[9px]" />
        </button>
      )}
      {row.status === "blocked" && (
        <button type="button" disabled={!!statusBusy[row._id]} onClick={() => handleStatusChange(row, "available")} title="Unblock" className="border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 disabled:cursor-not-allowed">
          <FaUnlockAlt className="text-[9px]" />
        </button>
      )}
    </div>
  ), [handleRowClick, printListing, statusBusy, handleStatusChange]);

  const buildReportFilters = () => ({
    business: biz, search: debouncedSearch, status: statusFilt, propertyType: typeFilt, agentId: agentFilt,
    block: debouncedBlock, floor: debouncedFloor,
    ...(scope && { project: scope }),
  });
  const reportColumns = [
    { label: `${T.saleListing} No.`, value: (r) => r.listingNumber },
    { label: "Title", value: (r) => r.title },
    ...(usesProjects ? [{ label: "Block", value: (r) => r.block || "—" }, { label: "Floor", value: (r) => r.floor || "—" }] : []),
    { label: "Type", value: (r) => (r.propertyType || "—").replace(/_/g, " ") },
    { label: "Location", value: (r) => [r.town, r.county].filter(Boolean).join(", ") || r.location || "—" },
    { label: "Standard Price (KES)", align: "right", value: (r) => money(r.askingPrice) },
    { label: "Approved Price (KES)", align: "right", value: (r) => (r.approvedPrice != null && r.approvedPrice < r.askingPrice ? money(r.approvedPrice) : "—") },
    { label: T.saleAgent, value: (r) => r.assignedAgent?.fullName || "—" },
    ...(usesAdvocates ? [{ label: T.saleAdvocate, value: (r) => r.assignedAdvocate?.fullName || "—" }] : []),
    { label: "Status", value: (r) => r.status },
  ];

  const [printing, setPrinting] = useState(false);
  const printReport = async () => {
    setPrinting(true);
    const described = [
      statusFilt && `Status: ${statusFilt.replace(/_/g, " ")}`,
      typeFilt && `Type: ${typeFilt.replace(/_/g, " ")}`,
      agentFilt && agentFilterOptions.find((o) => o.value === agentFilt)?.label,
      debouncedSearch && `Search: ${debouncedSearch}`,
    ].filter(Boolean);
    await printAfterFetch(() => fetchAllPages(saleApi.listListings, buildReportFilters()), ({ rows }) => ({
      title: T.saleListings,
      subtitle: described.join(" · ") || `All ${T.saleListings.toLowerCase()}`,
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
      filename: "listings",
      columns: reportColumns,
      rows,
    }));
    setExporting(false);
  };

  const resetFilters = () => { setSearch(""); setStatusFilt(""); setTypeFilt(""); setAgentFilt(""); setScopeFilt(""); setBlockFilt(""); setFloorFilt(""); setPage(1); };

  return (
    <PropertySaleShell>
      {/* Filter bar */}
      <SaleFilterBar
        onReset={resetFilters}
        activeCount={[search, statusFilt, typeFilt, agentFilt, scope, blockFilt, floorFilt].filter(Boolean).length}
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
            <ListToolbar.Button icon={FaFileImport} variant="outline" onClick={() => setShowImportModal(true)}>
              Import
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
                  {menuListing ? menuListing.listingNumber : selectedIds.size > 1 ? `${selectedIds.size} selected` : `No ${T.saleListing.toLowerCase()} selected`}
                </p>
              </div>
              <ListToolbar.MenuItem icon={FaEdit} disabled={!menuHasOneSel} onClick={closeMenuAnd(openEdit)}>
                Edit
                {!menuHasOneSel && <span className="ml-auto text-[10px] text-slate-400">select 1</span>}
              </ListToolbar.MenuItem>
              <ListToolbar.MenuItem icon={FaTrash} className="text-red-600" disabled={!menuHasOneSel} onClick={closeMenuAnd(handleDelete)}>
                Delete
                {!menuHasOneSel && <span className="ml-auto text-[10px] text-slate-400">select 1</span>}
              </ListToolbar.MenuItem>
              {selectedIds.size > 1 && (
                <ListToolbar.MenuItem icon={FaTrash} className="text-red-600" disabled={!bulkListings.length || bulkBusy} onClick={handleBulkDelete}>
                  Delete selected
                  <span className="ml-auto text-[10px] text-slate-400">{bulkListings.length || "none"}</span>
                </ListToolbar.MenuItem>
              )}
            </ListToolbar.Menu>
            <ListToolbar.Button icon={FaPlus} onClick={openCreate}>
              New {T.saleListing}
            </ListToolbar.Button>
          </>
        }
      >
        <FilterSearch
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          placeholder={`Search ${T.saleListings.toLowerCase()}...`}
        />
        <AppSelect value={statusFilt} onChange={(v) => { setStatusFilt(v ?? ""); setPage(1); }} options={STATUS_OPTIONS} placeholder="All Statuses" clearable compact />
        <AppSelect value={typeFilt} onChange={(v) => { setTypeFilt(v ?? ""); setPage(1); }} options={PROPERTY_TYPE_OPTIONS} placeholder="All Types" clearable compact />
        <AppSelect value={agentFilt} onChange={(v) => { setAgentFilt(v ?? ""); setPage(1); }} options={agentFilterOptions} placeholder={`All ${T.saleAgents}`} clearable compact searchable />
        {usesProjects && (
          <>
            <AppSelect value={scopeFilt} onChange={(v) => { setScopeFilt(v ?? ""); setPage(1); }} options={SCOPE_OPTIONS} placeholder="All items" clearable compact />
            <ListToolbar.Input width="w-[90px]" value={blockFilt} onChange={(e) => { setBlockFilt(e.target.value); setPage(1); }} placeholder="Block" />
            <ListToolbar.Input width="w-[90px]" value={floorFilt} onChange={(e) => { setFloorFilt(e.target.value); setPage(1); }} placeholder="Floor" />
          </>
        )}
      </SaleFilterBar>

      {/* Table + images panel */}
      <div className="relative flex flex-col flex-1 min-h-0 overflow-hidden">
        <div className={`flex flex-col flex-1 min-h-0 border border-slate-200 bg-white shadow-sm transition-[margin] duration-200 ${selected ? "mr-[360px]" : ""}`}>
          <MilikTable
            columns={LISTING_TABLE_COLS}
            rows={listings}
            loading={loading}
            refreshing={isPlaceholderData}
            empty={`No ${T.saleListings.toLowerCase()} found. Create your first ${T.saleListing.toLowerCase()}.`}
            minWidth={720}
            onRowClick={onCheckRow}
            isSelected={isRowSelected}
            checkboxes
            allChecked={allChecked}
            someChecked={someChecked}
            onCheckAll={onCheckAll}
            isChecked={isChecked}
            onCheckRow={onCheckRow}
            renderRow={renderRow}
            renderActions={renderListingActions}
          />

          <PaginationBar page={page} pages={totalPages} total={total} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(s) => { setPageSize(s); setPage(1); }} loading={isFetching} label={T.saleListings.toLowerCase()} />
        </div>

        {/* Dismiss overlay — clicking outside the panel closes it */}
        {selected && (
          <div className="absolute inset-0 z-[5]" onClick={() => setSelected(null)} />
        )}

        {selected && (
          <SaleListingPanel
            row={selected}
            detailsTitle="Property Details"
            detailRows={[
              ["Type", String(selected.propertyType || "").replace(/_/g, " ")],
              ...(usesProjects ? [["Block", selected.block || null], ["Floor", selected.floor || null]] : []),
              ["Standard Price", fmtKES(selected.askingPrice)],
              ...(selected.approvedPrice != null && selected.approvedPrice < selected.askingPrice
                ? [["Approved Price", fmtKES(selected.approvedPrice)]] : []),
              ["Size", selected.size ? `${selected.size} ${selected.sizeUnit}` : null],
              ["Net Area", selected.netArea != null ? `${selected.netArea} ${selected.sizeUnit}` : null],
              ["Gross Area", selected.grossArea != null ? `${selected.grossArea} ${selected.sizeUnit}` : null],
              ["Location", [selected.town, selected.county].filter(Boolean).join(", ") || selected.location],
              [T.saleAgent, listingAgentText(selected, T.saleProject.toLowerCase())],
              ...(usesAdvocates ? [[T.saleAdvocate, listingAdvocateText(selected, T.saleProject.toLowerCase())]] : []),
              ...customFieldRows(selected, typeDefOf(propertyTypeDefs, selected).fields),
            ]}
            editLabel={`Edit ${T.saleListing}`}
            onClose={() => setSelected(null)}
            onEdit={openEdit}
            onPrint={printListing}
            onChanged={invalidate}
          />
        )}
      </div>

      {/* Create/Edit Modal */}
      {listingModal && (
        <SaleListingFormModal
          project={listingModal.project || null}
          initialEditingId={listingModal.editingId}
          initialForm={listingModal.initial}
          listings={listings}
          biz={biz}
          propertyTypeOptions={PROPERTY_TYPE_OPTIONS}
          agentFormOptions={agentFormOptions}
          advocateFormOptions={advocateFormOptions}
          invalidate={invalidate}
          onClose={() => setListingModal(null)}
        />
      )}

      <ImportModal
        isOpen={showImportModal}
        onClose={() => setShowImportModal(false)}
        title={`Import ${T.saleListings}`}
        entityName={T.saleListing.toLowerCase()}
        parseFile={parseSaleListingsExcel}
        downloadTemplate={() => downloadSaleListingsTemplate(importTemplateOptions)}
        onImport={async (rows) => {
          const res = await saleApi.bulkImportListings(rows);
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: ["sale-listings", biz] }),
            queryClient.invalidateQueries({ queryKey: ["sale-listings-ref", biz] }),
            // units imported into a project change its unit counts and unit list
            ...(rows.some((r) => r.project) ? [
              queryClient.invalidateQueries({ queryKey: ["sale-projects", biz] }),
              queryClient.invalidateQueries({ queryKey: ["sale-project", biz] }),
              queryClient.invalidateQueries({ queryKey: ["sale-project-units", biz] }),
            ] : []),
          ]);
          return res;
        }}
        previewCols={[
          { header: "Title",        render: (r) => <span className="font-semibold">{r.title || (r.project ? `${r.project} – ${r.unitNumber}` : "")}</span> },
          { header: "Project / Unit", render: (r) => (r.project ? [r.project, r.block, r.unitNumber].filter(Boolean).join(" · ") : "Standalone") },
          { header: "Type",         render: (r) => r.propertyType },
          { header: "Location",     render: (r) => [r.town, r.county].filter(Boolean).join(", ") || "—" },
          { header: "Asking Price", render: (r) => <span className="font-mono">{Number(r.askingPrice).toLocaleString()}</span> },
          { header: "Status",       render: (r) => r.status },
        ]}
      />
    </PropertySaleShell>
  );
};

export default SaleListings;
