import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSelector } from "react-redux";
import { useNavigate } from "react-router-dom";
import { FaEdit, FaPlus, FaPrint, FaRedoAlt, FaTrash } from "react-icons/fa";
import { toast } from "react-toastify";
import { printDocument } from "../../utils/printKit";
import PropertySaleShell from "./PropertySaleShell";
import SaleFilterBar, { FilterSearch } from "./SaleFilterBar";
import PaginationBar from "../../components/PaginationBar";
import { saleApi } from "../../services/propertySaleApi";
import SaleImportButton from "./SaleImportButton";
import { useConfirm } from "../../context/ConfirmContext";
import useDebounce from "../../hooks/useDebounce";
import { useTabState } from "../../hooks/useTabState";
import AppSelect from "../../components/common/AppSelect";
import MilikTable from "../../components/common/MilikTable";
import { useTerms } from "../../hooks/useTerm";
import SalePrintButton from "./SalePrintButton";
import SaleExportButton from "./SaleExportButton";
import { exportAfterFetch, fetchAllPages, printAfterFetch } from "./salePrint";

// Import preview: the first rows of the file, before anything is saved
const OWNER_IMPORT_PREVIEW = [
  { header: "Full Name", render: (r) => <span className="font-semibold">{r.fullName}</span> },
  { header: "Phone", render: (r) => r.phone || "—" },
  { header: "ID / Passport", render: (r) => r.idNumber || "—" },
  { header: "Bank", render: (r) => [r.bankName, r.accountNumber].filter(Boolean).join(" · ") || "—" },
  { header: "Status", render: (r) => r.status || "active" },
];

const PAGE_SIZE = 50;

const STATUS_OPTIONS = [{ value: "active", label: "Active" }, { value: "inactive", label: "Inactive" }];
const ownerColumns = (T) => [{ label: `${T.saleOwner} No.` }, { label: "Name" }, { label: "Phone" }, { label: "Email" }, { label: T.saleProjects, align: "right" }, { label: "Status" }];

// Module scope so MilikTable's React.memo isn't defeated by a fresh function identity each parent render.
const renderOwnerRow = (row) => (
  <>
    <td className="px-3 py-1.5 border-r border-gray-100 font-mono font-black text-[#0B3B2E]">{row.ownerNumber}</td>
    <td className="px-3 py-1.5 border-r border-gray-100 font-bold text-slate-900">{row.fullName}</td>
    <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">{row.phone || "—"}</td>
    <td className="px-3 py-1.5 border-r border-gray-100 text-slate-600">{row.email || "—"}</td>
    <td className="px-3 py-1.5 border-r border-gray-100 text-right font-black text-slate-700 tabular-nums">{row.projectCount ?? 0}</td>
    <td className="px-3 py-1.5">
      <span className={`border px-1.5 py-0.5 text-[9px] font-bold uppercase ${row.status === "active" ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-slate-50 text-slate-600"}`}>
        {row.status}
      </span>
    </td>
  </>
);

const SaleOwners = () => {
  const T              = useTerms("saleOwner", "saleOwners", "saleProjects");
  const confirm        = useConfirm();
  const queryClient    = useQueryClient();
  const currentCompany = useSelector((s) => s.company?.currentCompany);
  const navigate       = useNavigate();
  const [search,       setSearch]       = useTabState("/sale/owners:search", "");
  const debouncedSearch = useDebounce(search, 400);
  const [statusFilter, setStatusFilter] = useTabState("/sale/owners:statusFilter", "");
  const [page,         setPage]         = useTabState("/sale/owners:page", 1);
  const [pageSize,     setPageSize]     = useTabState("/sale/owners:pageSize", PAGE_SIZE);

  const biz = currentCompany?._id;
  const OWNER_COLUMNS = useMemo(() => ownerColumns(T), [T]);

  const { data: ownersData, isLoading: loading, isFetching, error, isPlaceholderData } = useQuery({
    queryKey: ["sale-owners", biz, debouncedSearch, statusFilter, page, pageSize],
    queryFn:  () => saleApi.listOwners({ business: biz, search: debouncedSearch, status: statusFilter || undefined, page, limit: pageSize }),
    enabled:  !!biz,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey?.[1] === biz ? prev : undefined),
    staleTime: 30_000,
  });

  useEffect(() => { if (error) toast.error(`Failed to load ${T.saleOwners.toLowerCase()}`); }, [error, T.saleOwners]);

  const owners     = useMemo(() => ownersData?.data ?? [], [ownersData]);
  const total      = ownersData?.total  ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const invalidate = useCallback(() => Promise.all([
    queryClient.invalidateQueries({ queryKey: ["sale-owners", biz] }),
    queryClient.invalidateQueries({ queryKey: ["sale-owners-ref", biz] }),
  ]), [queryClient, biz]);

  // New / edit open as full pages (SaleOwnerForm.jsx); Save and Cancel come back here
  const openCreate = () => navigate("/sale/owners/new", { state: { returnTo: "/sale/owners" } });
  const openEdit   = useCallback((row) => navigate(`/sale/owners/${row._id}/edit`, { state: { returnTo: "/sale/owners" } }), [navigate]);

  const handleDelete = useCallback(async (row) => {
    if (!await confirm({ title: `Remove ${T.saleOwner}`, message: `Remove ${T.saleOwner.toLowerCase()} "${row.fullName}"?`, confirmText: "Remove", isDangerous: true })) return;
    try {
      await saleApi.deleteOwner(row._id);
      invalidate();
      toast.success(`${T.saleOwner} removed`);
    } catch (err) {
      toast.error(err?.response?.data?.message || `Cannot remove this ${T.saleOwner.toLowerCase()}`);
    }
  }, [confirm, invalidate, T.saleOwner]);

  const printOwner = useCallback((row) => {
    const printed = printDocument({
      company: currentCompany,
      docType: `${T.saleOwner} Profile`,
      docNumber: row.ownerNumber || "",
      status: { label: row.status || "", tone: row.status === "active" ? "success" : "neutral" },
      parties: [{ heading: `${T.saleOwner} details`, name: row.fullName, lines: [row.phone, row.email, row.address, row.idNumber ? `ID: ${row.idNumber}` : "", row.kraPin ? `KRA PIN: ${row.kraPin}` : ""] }],
      details: { heading: "Payout Details", rows: [["Bank", [row.payeeBank?.bankName, row.payeeBank?.branchName].filter(Boolean).join(" · ") || "—"], ["Account name", row.payeeBank?.accountName || "—"], ["Account", row.payeeBank?.accountNumber || "—"], ["Mobile", row.payeeBank?.mobileNumber || "—"], ["Status", row.status || "—"]] },
      notes: row.notes ? [{ heading: "Notes", text: row.notes }] : [],
    });
    if (!printed) toast.warn(`Allow pop-ups to print the ${T.saleOwner.toLowerCase()} profile`);
  }, [currentCompany, T.saleOwner]);

  const renderOwnerActions = useCallback((row) => (
    <div className="inline-flex gap-1">
      <button type="button" onClick={() => printOwner(row)} className="border border-[#B7C9C0] bg-white px-2 py-0.5 text-[11px] font-bold text-[#0B3B2E] hover:bg-[#F1F6F3]"><FaPrint className="text-[9px]" /></button>
      <button type="button" onClick={() => openEdit(row)} className="border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-bold text-blue-700 hover:bg-blue-100"><FaEdit className="text-[9px]" /></button>
      <button type="button" onClick={() => handleDelete(row)} className="border border-red-200 bg-white px-2 py-0.5 text-[11px] font-bold text-red-600 hover:bg-red-50"><FaTrash className="text-[9px]" /></button>
    </div>
  ), [printOwner, openEdit, handleDelete]);

  const reportColumns = [
    { label: `${T.saleOwner} No.`, value: (r) => r.ownerNumber },
    { label: "Name", value: (r) => r.fullName },
    { label: "Phone", value: (r) => r.phone || "—" },
    { label: "Email", value: (r) => r.email || "—" },
    { label: T.saleProjects, value: (r) => r.projectCount ?? 0 },
    { label: "Status", value: (r) => r.status },
  ];

  const [printing, setPrinting] = useState(false);
  const printReport = async () => {
    setPrinting(true);
    const described = [
      statusFilter && `Status: ${statusFilter}`,
      debouncedSearch && `Search: ${debouncedSearch}`,
    ].filter(Boolean);
    await printAfterFetch(() => fetchAllPages(saleApi.listOwners, { business: biz, search: debouncedSearch, status: statusFilter || undefined }), ({ rows }) => ({
      title: T.saleOwners,
      subtitle: described.join(" · ") || `All ${T.saleOwners.toLowerCase()}`,
      company: currentCompany,
      columns: reportColumns,
      rows,
    }));
    setPrinting(false);
  };

  const [exporting, setExporting] = useState(false);
  const exportReport = async () => {
    setExporting(true);
    await exportAfterFetch(() => fetchAllPages(saleApi.listOwners, { business: biz, search: debouncedSearch, status: statusFilter || undefined }), ({ rows }) => ({
      filename: "owners",
      columns: reportColumns,
      rows,
    }));
    setExporting(false);
  };

  return (
    <PropertySaleShell>
      <SaleFilterBar
        leading={<span className="shrink-0 font-mono text-[10px] font-black text-slate-500">{total} {(total === 1 ? T.saleOwner : T.saleOwners).toLowerCase()}</span>}
        onReset={() => { setSearch(""); setStatusFilter(""); setPage(1); }}
        activeCount={[search, statusFilter].filter(Boolean).length}
        trailing={
          <>
            <SalePrintButton onClick={printReport} busy={printing} disabled={loading || total === 0} />
            <SaleExportButton onClick={exportReport} busy={exporting} disabled={loading || total === 0} />
            <button type="button" onClick={() => queryClient.invalidateQueries({ queryKey: ["sale-owners", biz] })} className="inline-flex h-7 items-center gap-1 border border-[#B7C9C0] bg-white px-2.5 text-xs font-bold text-[#0B3B2E] hover:bg-[#F1F6F3]">
              <FaRedoAlt size={8} className={isFetching ? "animate-spin" : ""} /> Refresh
            </button>
            <SaleImportButton
              kind="owners"
              title={`Import ${T.saleOwners}`}
              entityName={T.saleOwner.toLowerCase()}
              importFn={saleApi.bulkImportOwners}
              onImported={invalidate}
              previewCols={OWNER_IMPORT_PREVIEW}
            />
            <button type="button" onClick={openCreate} className="inline-flex h-7 items-center gap-1 bg-[#0B3B2E] px-3 text-xs font-bold text-white hover:bg-[#0A3127]">
              <FaPlus size={8} /> New {T.saleOwner}
            </button>
          </>
        }
      >
        <FilterSearch value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder={`Search ${T.saleOwners.toLowerCase()}…`} />
        <AppSelect value={statusFilter} onChange={(v) => { setStatusFilter(v ?? ""); setPage(1); }} options={STATUS_OPTIONS} placeholder="All Statuses" clearable size="sm" />
      </SaleFilterBar>

      {/* Table */}
      <div className="flex flex-col flex-1 min-h-0 border border-slate-200 bg-white shadow-sm">
        <MilikTable
          columns={OWNER_COLUMNS}
          rows={owners}
          rowKey="_id"
          loading={loading}
          refreshing={isPlaceholderData}
          empty={`No ${T.saleOwners.toLowerCase()} found.`}
          minWidth={640}
          renderRow={renderOwnerRow}
          renderActions={renderOwnerActions}
        />

        <PaginationBar page={page} pages={totalPages} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(s) => { setPageSize(s); setPage(1); }} loading={isFetching} />
      </div>

    </PropertySaleShell>
  );
};

export default SaleOwners;
