import React, { useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSelector } from "react-redux";
import { FaSearchLocation, FaTable, FaThLarge } from "react-icons/fa";
import PropertySaleShell from "./PropertySaleShell";
import SaleFilterBar, { FilterSearch, FilterNumberRange, FilterAmountRange } from "./SaleFilterBar";
import ListToolbar from "../../components/common/ListToolbar";
import PaginationBar from "../../components/PaginationBar";
import MilikTable from "../../components/common/MilikTable";
import StatusBadge from "../../components/common/StatusBadge";
import AppSelect from "../../components/common/AppSelect";
import SaleProjectUnitGrid from "./SaleProjectUnitGrid";
import SaleUnitCompareModal from "./SaleUnitCompareModal";
import SalePrintButton from "./SalePrintButton";
import SaleExportButton from "./SaleExportButton";
import { exportAfterFetch, fetchAllPages, money, printAfterFetch } from "./salePrint";
import { saleApi, fmtKES } from "../../services/propertySaleApi";
import useSaleFormOptions from "../../hooks/useSaleFormOptions";
import useDebounce from "../../hooks/useDebounce";
import { useTabState } from "../../hooks/useTabState";
import { useTerms } from "../../hooks/useTerm";
import { LISTING_STATUS_MAP, UNIT_STATUSES, STATUS_LABEL } from "../../utils/saleListingConstants";

const PAGE_SIZE = 50;
const MAX_COMPARE = 4;

const STATUS_OPTIONS = UNIT_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] }));

const tableCols = (T) => [
  { label: `${T.saleListing} No.` },
  { label: T.saleProject },
  { label: "Block" },
  { label: "Floor" },
  { label: "Type" },
  { label: "Area" },
  { label: "Price", align: "right" },
  { label: "Status" },
];

const renderRow = (row) => (
  <>
    <td className="px-3 py-1.5 font-mono font-bold text-[#0B3B2E] border-r border-gray-100">{row.listingNumber}</td>
    <td className="px-3 py-1.5 border-r border-gray-100 max-w-[160px] truncate">
      {row.project?.name ? `${row.project.name}${row.unitNumber ? ` · ${row.unitNumber}` : ""}` : (row.title || "—")}
    </td>
    <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">{row.block || "—"}</td>
    <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">{row.floor || "—"}</td>
    <td className="px-3 py-1.5 border-r border-gray-100 capitalize text-slate-500">{(row.propertyType || "—").replace(/_/g, " ")}</td>
    <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600 whitespace-nowrap">
      {row.grossArea != null ? `${row.grossArea} ${row.sizeUnit || ""}`.trim() : row.size ? `${row.size} ${row.sizeUnit || ""}`.trim() : "—"}
    </td>
    <td className="px-3 py-1.5 border-r border-gray-100 text-right">
      <span className="font-bold tabular-nums text-slate-900">{fmtKES(row.askingPrice)}</span>
      {row.approvedPrice != null && row.approvedPrice < row.askingPrice && (
        <p className="text-[9px] font-bold tabular-nums text-amber-600">Approved: {fmtKES(row.approvedPrice)}</p>
      )}
    </td>
    <td className="px-3 py-1.5"><StatusBadge status={row.status} map={LISTING_STATUS_MAP} /></td>
  </>
);

export default function SaleAvailabilitySearch() {
  const T = useTerms("saleListing", "saleListings", "saleProject", "saleProjects", "saleAgent", "saleAgents");
  const currentCompany = useSelector((s) => s.company?.currentCompany);
  const biz = currentCompany?._id;

  const [search, setSearch] = useTabState("/sale/availability:search", "");
  const [projectFilt, setProjectFilt] = useTabState("/sale/availability:projectFilt", "");
  const [blockFilt, setBlockFilt] = useTabState("/sale/availability:blockFilt", "");
  const [floorFilt, setFloorFilt] = useTabState("/sale/availability:floorFilt", "");
  const [typeFilt, setTypeFilt] = useTabState("/sale/availability:typeFilt", "");
  const [agentFilt, setAgentFilt] = useTabState("/sale/availability:agentFilt", "");
  const [statusFilt, setStatusFilt] = useTabState("/sale/availability:statusFilt", ["available", "reserved"]);
  const [minPrice, setMinPrice] = useTabState("/sale/availability:minPrice", "");
  const [maxPrice, setMaxPrice] = useTabState("/sale/availability:maxPrice", "");
  const [minArea, setMinArea] = useTabState("/sale/availability:minArea", "");
  const [maxArea, setMaxArea] = useTabState("/sale/availability:maxArea", "");
  const [viewMode, setViewMode] = useTabState("/sale/availability:viewMode", "table");
  const [page, setPage] = useTabState("/sale/availability:page", 1);
  const [pageSize, setPageSize] = useTabState("/sale/availability:pageSize", PAGE_SIZE);

  // Compare holds full unit objects (not just ids) so a selection survives pagination/filter changes.
  const [compareUnits, setCompareUnits] = useTabState("/sale/availability:compareUnits", []);
  const [compareOpen, setCompareOpen] = useState(false);

  const debouncedSearch = useDebounce(search, 400);
  const debouncedBlock = useDebounce(blockFilt, 400);
  const debouncedFloor = useDebounce(floorFilt, 400);
  const debouncedMinPrice = useDebounce(minPrice, 400);
  const debouncedMaxPrice = useDebounce(maxPrice, 400);
  const debouncedMinArea = useDebounce(minArea, 400);
  const debouncedMaxArea = useDebounce(maxArea, 400);

  const { propertyTypeOptions, agentFilterOptions } = useSaleFormOptions(biz);
  const { data: projectsData } = useQuery({
    queryKey: ["sale-projects-ref", biz, "availability"],
    queryFn: () => saleApi.listProjects({ limit: 200 }),
    enabled: !!biz,
    staleTime: 5 * 60_000,
  });
  const projectOptions = useMemo(() => (projectsData?.data ?? []).map((p) => ({ value: p._id, label: p.name })), [projectsData]);

  const buildFilters = useCallback(() => ({
    business: biz,
    search: debouncedSearch || undefined,
    statuses: statusFilt.length ? statusFilt.join(",") : undefined,
    propertyType: typeFilt || undefined,
    agentId: agentFilt || undefined,
    projectId: projectFilt || undefined,
    block: debouncedBlock || undefined,
    floor: debouncedFloor || undefined,
    minPrice: debouncedMinPrice || undefined,
    maxPrice: debouncedMaxPrice || undefined,
    minArea: debouncedMinArea || undefined,
    maxArea: debouncedMaxArea || undefined,
  }), [biz, debouncedSearch, statusFilt, typeFilt, agentFilt, projectFilt, debouncedBlock, debouncedFloor, debouncedMinPrice, debouncedMaxPrice, debouncedMinArea, debouncedMaxArea]);

  const { data, isLoading: loading, isFetching, isPlaceholderData } = useQuery({
    queryKey: ["sale-listings", "availability", biz, debouncedSearch, statusFilt, typeFilt, agentFilt, projectFilt, debouncedBlock, debouncedFloor, debouncedMinPrice, debouncedMaxPrice, debouncedMinArea, debouncedMaxArea, page, pageSize],
    queryFn: () => saleApi.listListings({ ...buildFilters(), page, limit: pageSize }),
    enabled: !!biz,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey?.[2] === biz ? prev : undefined),
    staleTime: 30_000,
  });
  const units = useMemo(() => data?.data ?? [], [data]);
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const toggleStatus = (s) => {
    setStatusFilt((prev) => (prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]));
    setPage(1);
  };

  const toggleCompare = useCallback((id) => {
    setCompareUnits((prev) => {
      if (prev.some((u) => u._id === id)) return prev.filter((u) => u._id !== id);
      if (prev.length >= MAX_COMPARE) return prev; // silently capped — the bar below shows the limit
      const unit = units.find((u) => u._id === id);
      return unit ? [...prev, unit] : prev;
    });
  }, [units, setCompareUnits]);
  const compareIdSet = useMemo(() => new Set(compareUnits.map((u) => u._id)), [compareUnits]);

  const resetFilters = () => {
    setSearch(""); setProjectFilt(""); setBlockFilt(""); setFloorFilt(""); setTypeFilt(""); setAgentFilt("");
    setStatusFilt(["available", "reserved"]); setMinPrice(""); setMaxPrice(""); setMinArea(""); setMaxArea(""); setPage(1);
  };
  const activeCount = [
    search, projectFilt, blockFilt, floorFilt, typeFilt, agentFilt, minPrice, maxPrice, minArea, maxArea,
    statusFilt.length !== 2 || statusFilt[0] !== "available" || statusFilt[1] !== "reserved" ? "status" : "",
  ].filter(Boolean).length;

  const reportColumns = [
    { label: `${T.saleListing} No.`, value: (r) => r.listingNumber },
    { label: T.saleProject, value: (r) => r.project?.name || "Standalone" },
    { label: "Block", value: (r) => r.block || "—" },
    { label: "Floor", value: (r) => r.floor || "—" },
    { label: "Type", value: (r) => (r.propertyType || "—").replace(/_/g, " ") },
    { label: "Area", value: (r) => (r.grossArea != null ? `${r.grossArea} ${r.sizeUnit || ""}`.trim() : r.size ? `${r.size} ${r.sizeUnit || ""}`.trim() : "—") },
    { label: "Price (KES)", align: "right", value: (r) => money(r.askingPrice) },
    { label: "Status", value: (r) => r.status },
  ];

  const [printing, setPrinting] = useState(false);
  const printReport = async () => {
    setPrinting(true);
    await printAfterFetch(() => fetchAllPages(saleApi.listListings, buildFilters()), ({ rows }) => ({
      title: "Availability Search",
      subtitle: `${rows.length} unit${rows.length !== 1 ? "s" : ""} matching current filters`,
      company: currentCompany,
      columns: reportColumns,
      rows,
    }));
    setPrinting(false);
  };
  const [exporting, setExporting] = useState(false);
  const exportReport = async () => {
    setExporting(true);
    await exportAfterFetch(() => fetchAllPages(saleApi.listListings, buildFilters()), ({ rows }) => ({ filename: "availability", columns: reportColumns, rows }));
    setExporting(false);
  };

  return (
    <PropertySaleShell>
      <SaleFilterBar
        onReset={resetFilters}
        activeCount={activeCount}
        trailing={
          <>
            <SalePrintButton onClick={printReport} busy={printing} disabled={loading || total === 0} />
            <SaleExportButton onClick={exportReport} busy={exporting} disabled={loading || total === 0} />
            <ListToolbar.Button icon={FaTable} variant={viewMode === "table" ? "primary" : "outline"} onClick={() => setViewMode("table")}>Table</ListToolbar.Button>
            <ListToolbar.Button icon={FaThLarge} variant={viewMode === "grid" ? "primary" : "outline"} onClick={() => setViewMode("grid")}>Grid</ListToolbar.Button>
          </>
        }
      >
        <FilterSearch value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="Search..." />
        <AppSelect value={projectFilt} onChange={(v) => { setProjectFilt(v ?? ""); setPage(1); }} options={projectOptions} placeholder={`All ${T.saleProjects}`} clearable compact searchable />
        <ListToolbar.Input width="w-[80px]" value={blockFilt} onChange={(e) => { setBlockFilt(e.target.value); setPage(1); }} placeholder="Block" />
        <ListToolbar.Input width="w-[80px]" value={floorFilt} onChange={(e) => { setFloorFilt(e.target.value); setPage(1); }} placeholder="Floor" />
        <AppSelect value={typeFilt} onChange={(v) => { setTypeFilt(v ?? ""); setPage(1); }} options={propertyTypeOptions} placeholder="All Types" clearable compact />
        <AppSelect value={agentFilt} onChange={(v) => { setAgentFilt(v ?? ""); setPage(1); }} options={agentFilterOptions} placeholder={`All ${T.saleAgents}`} clearable compact searchable />
        <FilterAmountRange from={minPrice} to={maxPrice} onFromChange={(e) => { setMinPrice(e.target.value); setPage(1); }} onToChange={(e) => { setMaxPrice(e.target.value); setPage(1); }} minPlaceholder="Min Ksh" maxPlaceholder="Max Ksh" />
        <FilterNumberRange from={minArea} to={maxArea} onFromChange={(e) => { setMinArea(e.target.value); setPage(1); }} onToChange={(e) => { setMaxArea(e.target.value); setPage(1); }} minPlaceholder="Min m²" maxPlaceholder="Max m²" width="w-[70px]" />
        <div className="flex shrink-0 items-center gap-1">
          {STATUS_OPTIONS.map((o) => (
            <button
              key={o.value}
              type="button"
              onClick={() => toggleStatus(o.value)}
              className={`h-[22px] shrink-0 border px-2 text-[10px] font-bold transition ${
                statusFilt.includes(o.value) ? "border-[#0B3B2E] bg-[#0B3B2E] text-white" : "border-slate-200 bg-white text-slate-500 hover:border-slate-300"
              }`}
            >
              {o.label}
            </button>
          ))}
        </div>
      </SaleFilterBar>

      <div className="relative flex flex-1 flex-col min-h-0 overflow-hidden border border-slate-200 bg-white shadow-sm">
        {viewMode === "table" ? (
          <>
            <MilikTable
              columns={tableCols(T)}
              rows={units}
              loading={loading}
              refreshing={isPlaceholderData}
              empty="No units match these filters."
              minWidth={760}
              renderRow={renderRow}
              onRowClick={(row) => toggleCompare(row._id)}
              isSelected={(row) => compareIdSet.has(row._id)}
            />
            <PaginationBar page={page} pages={totalPages} total={total} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(s) => { setPageSize(s); setPage(1); }} loading={isFetching} label="units" />
          </>
        ) : (
          <div className="flex-1 overflow-y-auto">
            <SaleProjectUnitGrid
              units={units}
              unitsLabel="units"
              groupByProject={!projectFilt}
              selectedIds={compareIdSet}
              onToggle={toggleCompare}
            />
            <PaginationBar page={page} pages={totalPages} total={total} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(s) => { setPageSize(s); setPage(1); }} loading={isFetching} label="units" />
          </div>
        )}

        {compareUnits.length > 0 && (
          <div className="absolute inset-x-0 bottom-0 z-10 flex items-center justify-between border-t border-slate-200 bg-[#0B3B2E] px-4 py-2 text-white">
            <span className="text-xs font-bold">
              <FaSearchLocation className="mr-1.5 inline" size={11} />
              {compareUnits.length} of {MAX_COMPARE} selected to compare
            </span>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setCompareUnits([])} className="text-[10px] font-bold text-white/70 hover:text-white">Clear</button>
              <button type="button" onClick={() => setCompareOpen(true)} disabled={compareUnits.length < 2} className="bg-white px-3 py-1 text-[10px] font-black uppercase text-[#0B3B2E] disabled:opacity-50">
                Compare
              </button>
            </div>
          </div>
        )}
      </div>

      {compareOpen && (
        <SaleUnitCompareModal units={compareUnits} onClose={() => setCompareOpen(false)} onRemove={(id) => setCompareUnits((prev) => prev.filter((u) => u._id !== id))} />
      )}
    </PropertySaleShell>
  );
}
