import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import useDebounce from "../../hooks/useDebounce";
import { useTabState } from "../../hooks/useTabState";
import { usePagedList } from "../../hooks/usePagedList";
import { fetchAllPages } from "../../utils/fetchAllPages";
import { useDispatch, useSelector } from "react-redux";
import {
  selectCurrentCompany,
  selectCurrentUser,
  selectAllProperties,
  selectAllUnits,
  selectAllTenants,
} from "../../redux/selectors";
import { getProperties } from "../../redux/propertyRedux";
import { getUnits } from "../../redux/unitRedux";
import { getTenants } from "../../redux/tenantsRedux";
import { useEntityCache } from "../../hooks/useEntityCache";
import {
  FaCheckCircle,
  FaClipboardCheck,
  FaDownload,
  FaEdit,
  FaFilter,
  FaPlus,
  FaPrint,
  FaRedoAlt,
  FaTimes,
  FaTrash,
} from "react-icons/fa";
import { toast } from "react-toastify";
import DashboardLayout from "../../components/Layout/DashboardLayout";
import AppSelect from "../../components/common/AppSelect";
import { adminRequests } from "../../utils/requestMethods";
import { hasCompanyPermission } from "../../utils/permissions";
import { buildTenantOptions } from "../../utils/tenantUtils";
import { useConfirm } from "../../context/ConfirmContext";
import { fmtDate } from "../../utils/dates";
import PaginationBar from '../../components/PaginationBar';
import MilikTable from '../../components/common/MilikTable';
import ListToolbar from '../../components/common/ListToolbar';
import printTabularList from '../../utils/printList';
import { useChangeEffect } from "../../hooks/useChangeEffect";
import TextArea from "../../components/common/TextArea";

const DEFAULT_PAGE_SIZE = 50;

const STATUS_OPTIONS = [
  { value: "scheduled", label: "Scheduled" },
  { value: "in_progress", label: "In Progress" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
];

const TYPE_OPTIONS = [
  { value: "routine", label: "Routine" },
  { value: "move_in", label: "Move In" },
  { value: "move_out", label: "Move Out" },
  { value: "safety", label: "Safety" },
  { value: "emergency", label: "Emergency" },
  { value: "custom", label: "Custom" },
];

const EMPTY_FORM = {
  property: "",
  unit: "",
  tenant: "",
  type: "routine",
  status: "scheduled",
  inspectorName: "",
  scheduledDate: "",
  completedDate: "",
  nextInspectionDate: "",
  score: "",
  issuesFound: "0",
  photosCount: "0",
  tenantPresent: false,
  recommendations: "",
  notes: "",
};

const toList = (payload) => {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.items)) return payload.items;
  if (Array.isArray(payload?.units)) return payload.units;
  if (Array.isArray(payload?.tenants)) return payload.tenants;
  if (Array.isArray(payload?.properties)) return payload.properties;
  return [];
};


const toInputDate = (value) => {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 10);
};

const getPropertyName = (property) =>
  property?.propertyName || property?.name || property?.title || "Unnamed";

const getUnitPropertyId = (unit) => String(unit?.property?._id || unit?.property || "");
const getInspectionPropertyName = (item) => getPropertyName(item?.property || item?.unit?.property);

const formatTypeLabel = (type) =>
  String(type || "routine").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

const STATUS_BADGE = {
  completed: "bg-emerald-50 text-emerald-700 border-emerald-200",
  in_progress: "bg-blue-50 text-blue-700 border-blue-200",
  cancelled: "bg-rose-50 text-rose-700 border-rose-200",
  scheduled: "bg-amber-50 text-amber-700 border-amber-200",
};

const TYPE_BADGE = {
  move_in: "bg-sky-50 text-sky-700 border-sky-200",
  move_out: "bg-violet-50 text-violet-700 border-violet-200",
  safety: "bg-amber-50 text-amber-700 border-amber-200",
  emergency: "bg-rose-100 text-rose-700 border-rose-300",
  custom: "bg-slate-100 text-slate-600 border-slate-200",
  routine: "bg-emerald-50 text-emerald-700 border-emerald-200",
};

const scoreColor = (score) => {
  if (!Number.isFinite(Number(score))) return "bg-slate-100 text-slate-600 border-slate-200";
  if (Number(score) >= 90) return "bg-emerald-100 text-emerald-700 border-emerald-300";
  if (Number(score) >= 70) return "bg-amber-100 text-amber-700 border-amber-300";
  return "bg-rose-100 text-rose-700 border-rose-300";
};

const csvEscape = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`;

const Inspections = () => {
  const confirm = useConfirm();
  const dispatch = useDispatch();
  const currentCompany = useSelector(selectCurrentCompany);
  const currentUser = useSelector(selectCurrentUser);

  const reduxProperties = useSelector(selectAllProperties);
  const reduxUnits      = useSelector(selectAllUnits);
  const reduxTenants    = useSelector(selectAllTenants);
  const { propertiesLoaded, unitsLoaded, tenantsLoaded } = useEntityCache(currentCompany?._id);
  const canCreate = hasCompanyPermission(currentUser, currentCompany, "inspections", "create", "propertyManagement");
  const canUpdate = hasCompanyPermission(currentUser, currentCompany, "inspections", "update", "propertyManagement");
  const canDelete = hasCompanyPermission(currentUser, currentCompany, "inspections", "delete", "propertyManagement");

  const [properties, setProperties] = useState([]);
  const [units, setUnits] = useState([]);
  const [tenants, setTenants] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [searchTerm, setSearchTerm] = useTabState("/inspections:searchTerm", "");
  const [statusFilter, setStatusFilter] = useTabState("/inspections:statusFilter", "");
  const [typeFilter, setTypeFilter] = useTabState("/inspections:typeFilter", "");
  const [range, setRange] = useTabState("/inspections:range", { from: "", to: "" });
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingInspection, setEditingInspection] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [pageSize, setPageSize] = useTabState("/inspections:pageSize", DEFAULT_PAGE_SIZE);
  const [currentPage, setCurrentPage] = useTabState("/inspections:currentPage", 1);

  const debouncedSearch = useDebounce(searchTerm, 400);

  // Draft persistence — survives tab switches for new-record modal only
  const _iDraftKey = (currentCompany?._id && (currentUser?._id || currentUser?.id))
    ? `milik:draft:insp-modal:${currentCompany._id}:${currentUser?._id || currentUser?.id || "u"}`
    : null;
  const _iDraftRestored = useRef(false);

  useEffect(() => {
    if (!_iDraftKey || _iDraftRestored.current) return;
    _iDraftRestored.current = true;
    try {
      const raw = window.sessionStorage.getItem(_iDraftKey);
      if (raw) {
        const { form: saved } = JSON.parse(raw);
        if (saved) { setForm(saved); setIsModalOpen(true); }
      }
    } catch {}
  }, [_iDraftKey]);

  useEffect(() => {
    if (!_iDraftKey || !_iDraftRestored.current || !isModalOpen || editingInspection) return;
    try { window.sessionStorage.setItem(_iDraftKey, JSON.stringify({ form })); } catch {}
  }, [_iDraftKey, form, isModalOpen, editingInspection]);

  // The page's own rows for exactly the persisted filters/page; latest request wins, and a tab
  // revisit repaints the last rows for this query instead of flashing an empty list.
  const listParams = useMemo(() => {
    const params = { business: currentCompany?._id, page: currentPage, limit: pageSize };
    if (statusFilter) params.status = statusFilter;
    if (typeFilter) params.type = typeFilter;
    if (debouncedSearch.trim()) params.search = debouncedSearch.trim();
    if (range.from) params.from = range.from; // scheduled date
    if (range.to) params.to = range.to;
    return params;
  }, [currentCompany?._id, currentPage, pageSize, statusFilter, typeFilter, debouncedSearch, range.from, range.to]);
  const fetchListPage = useCallback(
    (params, { signal } = {}) => adminRequests.get(`/inspections?${new URLSearchParams(params)}`, { signal }).then((res) => ({
      data: toList(res.data?.data ?? res.data),
      total: res.data?.total ?? 0,
      pages: res.data?.pages ?? 1,
    })),
    []
  );
  const onListError = useCallback(
    (error) => toast.error(error?.response?.data?.message || "Failed to load inspections"),
    []
  );
  const {
    rows: inspections, total: serverTotal, pages: serverPages, loading, blank: listBlank, reload: loadInspections, prefetchPage,
  } = usePagedList("/inspections", listParams, fetchListPage, { onError: onListError });

  // Sync Redux data into local state so existing JSX references work unchanged
  useEffect(() => { if (reduxProperties.length) setProperties(reduxProperties); }, [reduxProperties]);
  useEffect(() => { if (reduxUnits.length) setUnits(reduxUnits); }, [reduxUnits]);
  useEffect(() => { if (reduxTenants.length) setTenants(reduxTenants); }, [reduxTenants]);

  // Trigger Redux loads for shared form-dropdown data — these used to be unconditional
  // (including two raw, uncached apiCalls fetches that always hit the network), so every
  // visit to this tab re-pulled the full properties/units/tenants collections even when
  // another page had loaded them seconds earlier.
  useEffect(() => {
    if (!currentCompany?._id) return;
    if (!propertiesLoaded) dispatch(getProperties({ business: currentCompany._id }));
    if (!unitsLoaded) dispatch(getUnits({ business: currentCompany._id }));
    if (!tenantsLoaded) dispatch(getTenants({ business: currentCompany._id }));
  }, [currentCompany?._id, dispatch]);

  useChangeEffect(() => { setCurrentPage(1); }, [statusFilter, typeFilter, debouncedSearch, range.from, range.to, pageSize]);

  const selectedPropertyId = useMemo(() => {
    const unitMatch = units.find((u) => String(u?._id) === String(form.unit));
    return String(unitMatch?.property?._id || unitMatch?.property || form.property || "");
  }, [form.property, form.unit, units]);

  const availableUnits = useMemo(() => {
    if (!selectedPropertyId) return units;
    return units.filter((u) => getUnitPropertyId(u) === selectedPropertyId);
  }, [selectedPropertyId, units]);

  const availableTenants = useMemo(() => {
    if (!form.unit) return [];
    return tenants.filter((t) => String(t?.unit?._id || t?.unit || "") === String(form.unit));
  }, [form.unit, tenants]);

  useEffect(() => {
    if (!form.unit && form.tenant) { setForm((prev) => ({ ...prev, tenant: "" })); return; }
    if (form.unit && !availableTenants.some((t) => String(t?._id) === String(form.tenant))) {
      setForm((prev) => ({ ...prev, tenant: "" }));
    }
  }, [availableTenants, form.tenant, form.unit]);

  const propertySelectOptions = useMemo(
    () => properties.map((p) => ({ value: p._id, label: getPropertyName(p) })),
    [properties]
  );

  const availableUnitOptions = useMemo(
    () => availableUnits.map((u) => ({ value: u._id, label: `${getPropertyName(u?.property)} · Unit ${u?.unitNumber || "—"}` })),
    [availableUnits]
  );

  const totalPages = Math.max(1, serverPages);
  const pageRows = inspections; // server returns the correct slice already

  const openCreateModal = () => {
    if (!canCreate) { toast.warning("You do not have permission to create inspections."); return; }
    setEditingInspection(null);
    setForm(EMPTY_FORM);
    setIsModalOpen(true);
  };

  const openEditModal = useCallback((item) => {
    if (!canUpdate) { toast.warning("You do not have permission to edit inspections."); return; }
    if (_iDraftKey) { try { window.sessionStorage.removeItem(_iDraftKey); } catch {} }
    setEditingInspection(item);
    setForm({
      property: String(item?.property?._id || item?.property || item?.unit?.property?._id || item?.unit?.property || ""),
      unit: String(item?.unit?._id || item?.unit || ""),
      tenant: String(item?.tenant?._id || item?.tenant || ""),
      type: item?.type || "routine",
      status: item?.status || "scheduled",
      inspectorName: item?.inspectorName || "",
      scheduledDate: toInputDate(item?.scheduledDate),
      completedDate: toInputDate(item?.completedDate),
      nextInspectionDate: toInputDate(item?.nextInspectionDate),
      score: Number.isFinite(Number(item?.score)) ? String(item.score) : "",
      issuesFound: String(Number(item?.issuesFound) || 0),
      photosCount: String(Number(item?.photosCount) || 0),
      tenantPresent: Boolean(item?.tenantPresent),
      recommendations: item?.recommendations || "",
      notes: item?.notes || "",
    });
    setIsModalOpen(true);
  }, [canUpdate, _iDraftKey]);

  const closeModal = () => {
    if (submitting) return;
    if (_iDraftKey) { try { window.sessionStorage.removeItem(_iDraftKey); } catch {} }
    setIsModalOpen(false);
    setEditingInspection(null);
    setForm(EMPTY_FORM);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!currentCompany?._id) { toast.error("Select a company first"); return; }
    if (!selectedPropertyId) { toast.error("Property is required"); return; }
    if (!form.inspectorName.trim()) { toast.error("Inspector name is required"); return; }
    if (!form.scheduledDate) { toast.error("Scheduled date is required"); return; }

    setSubmitting(true);
    try {
      const payload = {
        business: currentCompany._id,
        property: selectedPropertyId,
        unit: form.unit || undefined,
        tenant: form.tenant || undefined,
        type: form.type,
        status: form.status,
        inspectorName: form.inspectorName.trim(),
        scheduledDate: form.scheduledDate,
        completedDate: form.completedDate || undefined,
        nextInspectionDate: form.nextInspectionDate || undefined,
        score: form.score === "" ? undefined : Number(form.score),
        issuesFound: form.issuesFound === "" ? 0 : Number(form.issuesFound),
        photosCount: form.photosCount === "" ? 0 : Number(form.photosCount),
        tenantPresent: Boolean(form.tenantPresent),
        recommendations: form.recommendations.trim(),
        notes: form.notes.trim(),
      };
      if (editingInspection?._id) {
        await adminRequests.put(`/inspections/${editingInspection._id}`, payload);
        toast.success("Inspection updated");
      } else {
        await adminRequests.post("/inspections", payload);
        toast.success("Inspection created");
      }
      await loadInspections();
      closeModal();
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to save inspection");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = useCallback(async (item) => {
    if (!canDelete) { toast.warning("You do not have permission to delete inspections."); return; }
    if (!await confirm({ title: "Delete Inspection", message: `Delete inspection "${item?.inspectionNumber || "this inspection"}"?`, confirmText: "Delete", isDangerous: true })) return;
    try {
      await adminRequests.delete(`/inspections/${item._id}`);
      toast.success("Inspection deleted");
      await loadInspections();
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to delete");
    }
  }, [canDelete, confirm, loadInspections]);

  // exports every inspection that matches the filters (same as Print), not just the page on screen
  const exportCsv = async () => {
    let all;
    try {
      const pages = await fetchAllPages((page, limit) => fetchListPage({ ...listParams, page, limit }), 200);
      all = pages.flatMap((p) => p.data);
    } catch {
      toast.error("Could not load the inspections to export");
      return;
    }
    if (all.length === 0) { toast.info("There are no inspections to export."); return; }
    const rows = all.map((item) => [
      item?.inspectionNumber || "", formatTypeLabel(item?.type), item?.status || "",
      getInspectionPropertyName(item), item?.unit?.unitNumber || "", item?.tenant?.name || "",
      item?.inspectorName || "", item?.scheduledDate ? fmtDate(item.scheduledDate) : "",
      item?.completedDate ? fmtDate(item.completedDate) : "",
      Number.isFinite(Number(item?.score)) ? Number(item.score) : "",
      Number(item?.issuesFound || 0), item?.recommendations || "", item?.notes || "",
    ]);
    const csv = [["Inspection #", "Type", "Status", "Property", "Unit", "Tenant", "Inspector", "Scheduled", "Completed", "Score", "Issues", "Recommendations", "Notes"], ...rows]
      .map((r) => r.map(csvEscape).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `inspections_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    window.URL.revokeObjectURL(url);
  };

  // prints every inspection that matches the filters, not just the page on screen
  const handlePrint = async () => {
    let rows;
    try {
      const pages = await fetchAllPages((page, limit) => fetchListPage({ ...listParams, page, limit }), 200);
      rows = pages.flatMap((p) => p.data);
    } catch {
      toast.error("Could not load the inspections to print");
      return;
    }
    if (rows.length === 0) { toast.info("There are no inspections to print."); return; }
    const cap = (s) => (s ? String(s).charAt(0).toUpperCase() + String(s).slice(1).replace(/_/g, " ") : "");
    const printedBy = [currentUser?.otherNames, currentUser?.surname].filter(Boolean).join(" ") || currentUser?.email || "";
    const scored = rows.filter((r) => Number.isFinite(Number(r.score)) && r.score !== null && r.score !== "");
    const avg = scored.length ? Math.round(scored.reduce((s, r) => s + Number(r.score), 0) / scored.length) : null;
    const printed = printTabularList({
      title: "Inspections",
      subtitle: "Grouped by property",
      company: currentCompany,
      filters: [["Status", cap(statusFilter) || "All"], ["Type", typeFilter ? formatTypeLabel(typeFilter) : "All"], ["Search", debouncedSearch.trim()]],
      printedBy,
      summaryItems: [
        ["Inspections", rows.length.toLocaleString()],
        ["Completed", rows.filter((r) => r.status === "completed").length.toLocaleString()],
        ["Average score", avg === null ? "—" : `${avg}/100`],
        ["Issues found", rows.reduce((s, r) => s + Number(r.issuesFound || 0), 0).toLocaleString()],
      ],
      noun: ["inspection", "inspections"],
      groupNoun: ["property", "properties"],
      groupBy: (r) => getInspectionPropertyName(r) || "No property",
      columns: [
        { label: "#", value: (r, i) => i + 1 },
        { label: "Inspection no.", value: (r) => r.inspectionNumber || "—", bold: true, narrow: true },
        { label: "Type", value: (r) => formatTypeLabel(r.type) },
        { label: "Unit", value: (r) => r.unit?.unitNumber || "—", narrow: true },
        { label: "Tenant", value: (r) => r.tenant?.name || "—" },
        { label: "Inspector", value: (r) => r.inspectorName || "—" },
        { label: "Status", value: (r) => cap(r.status || "scheduled"), narrow: true },
        { label: "Scheduled", value: (r) => (r.scheduledDate ? fmtDate(r.scheduledDate) : "—"), narrow: true },
        { label: "Completed", value: (r) => (r.completedDate ? fmtDate(r.completedDate) : "—"), narrow: true },
        { label: "Score", align: "right", value: (r) => (Number.isFinite(Number(r.score)) && r.score !== null ? `${Number(r.score)}/100` : "—") },
        { label: "Issues", align: "right", value: (r) => Number(r.issuesFound || 0), sum: (r) => Number(r.issuesFound || 0), format: (n) => n.toLocaleString() },
      ],
      rows,
    });
    if (!printed) toast.error("Pop-up blocked — allow pop-ups for this site to print");
  };

  const renderInspectionRow = useCallback((item) => {
    const scoreNum = Number.isFinite(Number(item?.score)) ? Number(item.score) : null;
    return (
      <>
        <td className="px-3 py-1 border-r border-gray-100 max-w-[220px]">
          <div className="flex items-start gap-2">
            <div className={`mt-0.5 flex-shrink-0 p-2 text-xs ${item?.status === "completed" ? "bg-emerald-100 text-emerald-600" : "bg-slate-100 text-slate-500"}`}>
              {item?.status === "completed" ? <FaCheckCircle /> : <FaClipboardCheck />}
            </div>
            <div className="min-w-0">
              <p className="font-black text-slate-900 truncate">{item?.inspectionNumber || "—"}</p>
              <p className="text-[10px] text-slate-500 mt-0.5 truncate">Inspector: {item?.inspectorName || "—"}</p>
              <div className="mt-1.5 flex flex-wrap gap-1">
                <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${STATUS_BADGE[item?.status] || STATUS_BADGE.scheduled}`}>
                  {String(item?.status || "scheduled").replace(/_/g, " ")}
                </span>
                <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${TYPE_BADGE[item?.type] || TYPE_BADGE.routine}`}>
                  {formatTypeLabel(item?.type)}
                </span>
              </div>
            </div>
          </div>
        </td>
        <td className="px-3 py-1 border-r border-gray-100">
          <p className="font-semibold text-slate-900">{getInspectionPropertyName(item) || "—"}</p>
          <p className="text-[10px] text-slate-500 mt-0.5">Unit {item?.unit?.unitNumber || "Common / Property"}</p>
          <p className="text-[10px] text-slate-500 mt-0.5">{item?.tenant?.name || "No tenant"}</p>
        </td>
        <td className="px-3 py-1 border-r border-gray-100">
          <p className="font-semibold text-slate-900">{fmtDate(item?.scheduledDate)}</p>
          <p className="text-[10px] text-slate-500 mt-0.5">Completed {fmtDate(item?.completedDate)}</p>
        </td>
        <td className="px-3 py-1 border-r border-gray-100">
          <div className="flex items-center gap-2">
            <span className={`rounded-full border px-2.5 py-1 text-[10px] font-black ${scoreColor(item?.score)}`}>
              {scoreNum !== null ? `${scoreNum}/100` : "N/A"}
            </span>
          </div>
          <p className="text-[10px] text-slate-500 mt-1.5">{Number(item?.issuesFound || 0)} issue(s) · {Number(item?.photosCount || 0)} photo(s)</p>
          {item?.recommendations && (
            <p className="text-[10px] text-slate-400 mt-1 line-clamp-2 leading-4">{item.recommendations}</p>
          )}
        </td>
        <td className="px-3 py-1 border-r border-gray-100">
          <p className="font-semibold text-slate-900">{fmtDate(item?.nextInspectionDate)}</p>
          <p className="text-[10px] text-slate-500 mt-0.5">Tenant present: {item?.tenantPresent ? "Yes" : "No"}</p>
        </td>
      </>
    );
  }, []);

  const renderInspectionActions = useCallback((item) => (
    <div className="inline-flex flex-wrap justify-end gap-1.5">
      {canUpdate && (
        <button
          onClick={() => openEditModal(item)}
          className="border border-slate-300 bg-white px-2 py-1 text-[10px] font-black text-slate-700 hover:bg-slate-50"
        >
          <FaEdit />
        </button>
      )}
      {canDelete && (
        <button
          onClick={() => handleDelete(item)}
          className="border border-red-300 bg-white px-2 py-1 text-[10px] font-black text-red-600 hover:bg-red-50"
        >
          <FaTrash />
        </button>
      )}
    </div>
  ), [canUpdate, canDelete, openEditModal, handleDelete]);

  return (
    <DashboardLayout lockContentScroll>
      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-gradient-to-br from-slate-50 via-white to-slate-100 p-2">
        <div className="mx-auto flex h-full w-full max-w-none min-h-0 flex-1 flex-col gap-2">

        {/* Filter bar */}
        <ListToolbar>
          <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">{serverTotal} inspection{serverTotal !== 1 ? "s" : ""}</span>
          <ListToolbar.Divider />
          <ListToolbar.Input value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} placeholder="Search inspections…" width="w-40" />
          <AppSelect value={statusFilter} onChange={(v) => setStatusFilter(v ?? "")} options={STATUS_OPTIONS} placeholder="All statuses" clearable compact />
          <AppSelect value={typeFilter} onChange={(v) => setTypeFilter(v ?? "")} options={TYPE_OPTIONS} placeholder="All types" clearable compact />
          <ListToolbar.DateRange from={range.from} to={range.to} onChange={setRange} />
          {(searchTerm || statusFilter || typeFilter || range.from || range.to) && (
            <ListToolbar.Button icon={FaFilter} variant="outline" onClick={() => { setSearchTerm(""); setStatusFilter(""); setTypeFilter(""); setRange({ from: "", to: "" }); }}>Reset</ListToolbar.Button>
          )}
          <ListToolbar.Button icon={FaRedoAlt} variant="outline" onClick={loadInspections}>Refresh</ListToolbar.Button>
          <ListToolbar.Divider />
          <ListToolbar.Button icon={FaDownload} variant="outline" onClick={exportCsv}>Export</ListToolbar.Button>
          <ListToolbar.Button icon={FaPrint} variant="outline" onClick={handlePrint}>Print</ListToolbar.Button>
          {canCreate && (
            <ListToolbar.Button icon={FaPlus} onClick={openCreateModal}>Schedule Inspection</ListToolbar.Button>
          )}
        </ListToolbar>

        {/* Table */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden border border-slate-200 bg-white shadow-lg">
        <MilikTable
          columns={[
            { label: 'Inspection' },
            { label: 'Location' },
            { label: 'Schedule' },
            { label: 'Score & Findings' },
            { label: 'Next Inspection' },
          ]}
          rows={pageRows}
          loading={listBlank}
          empty="No inspections found."
          minWidth="960px"
          rowClassName={(item) => `align-top${item?.type === 'emergency' ? ' !bg-rose-50/60' : ''}`}
          renderRow={renderInspectionRow}
          renderActions={renderInspectionActions}
        />

        <PaginationBar
              onPrefetch={prefetchPage}
          page={currentPage}
          pages={totalPages}
          total={serverTotal}
          pageSize={pageSize}
          onPageChange={setCurrentPage}
          onPageSizeChange={(n) => { setPageSize(n); setCurrentPage(1); }}
          loading={loading}
          label="inspections"
        />
        </div>
        </div>
      </div>

      {/* Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-[120] flex items-start justify-center overflow-y-auto bg-slate-950/45 px-4 py-6 backdrop-blur-[2px] sm:items-center">
          <div className="w-full max-w-4xl flex flex-col max-h-[90vh] overflow-hidden border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between bg-[#0B3B2E] px-4 py-3 text-white">
              <h2 className="text-sm font-black uppercase tracking-wide">{editingInspection?._id ? "Edit Inspection" : "Schedule Inspection"}</h2>
              <button onClick={closeModal} className="text-white/70 transition-colors hover:text-white"><FaTimes /></button>
            </div>

            <form onSubmit={handleSave} className="flex flex-col flex-1 overflow-hidden">
              <div className="flex-1 overflow-y-auto bg-white px-5 py-4 space-y-4">
              <div className="grid gap-4 md:grid-cols-3">
                <div>
                  <span className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Property <span className="text-red-500">*</span></span>
                  <AppSelect
                    value={selectedPropertyId}
                    onChange={(v) => setForm((prev) => ({ ...prev, property: v ?? "", unit: "", tenant: "" }))}
                    options={propertySelectOptions}
                    placeholder="Select property…"
                    searchable
                    size="md"
                  />
                </div>
                <div>
                  <span className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Unit</span>
                  <AppSelect
                    value={form.unit}
                    onChange={(v) => setForm((prev) => ({ ...prev, unit: v ?? "", tenant: "" }))}
                    options={availableUnitOptions}
                    placeholder="Property-level / common area"
                    searchable
                    clearable
                    size="md"
                  />
                </div>
                <div>
                  <span className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Tenant</span>
                  <AppSelect
                    value={form.tenant}
                    onChange={(v) => setForm((prev) => ({ ...prev, tenant: v ?? "" }))}
                    options={buildTenantOptions(availableTenants)}
                    placeholder="No linked tenant"
                    searchable
                    clearable
                    disabled={!form.unit}
                    size="md"
                  />
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-4">
                <AppSelect
                  label="Type"
                  value={form.type}
                  onChange={(v) => setForm((prev) => ({ ...prev, type: v ?? "" }))}
                  options={TYPE_OPTIONS}
                  size="md"
                />
                <AppSelect
                  label="Status"
                  value={form.status}
                  onChange={(v) => setForm((prev) => ({ ...prev, status: v ?? "" }))}
                  options={STATUS_OPTIONS}
                  size="md"
                />
                <label className="block md:col-span-2">
                  <span className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Inspector name <span className="text-red-500">*</span></span>
                  <input
                    value={form.inspectorName}
                    onChange={(e) => setForm((prev) => ({ ...prev, inspectorName: e.target.value }))}
                    placeholder="Inspector, staff or service provider"
                    className="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                  />
                </label>
              </div>

              <div className="grid gap-4 md:grid-cols-4">
                <label className="block">
                  <span className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Scheduled <span className="text-red-500">*</span></span>
                  <input type="date" value={form.scheduledDate} onChange={(e) => setForm((prev) => ({ ...prev, scheduledDate: e.target.value }))} className="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20" />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Completed</span>
                  <input type="date" value={form.completedDate} onChange={(e) => setForm((prev) => ({ ...prev, completedDate: e.target.value }))} className="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20" />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Next inspection</span>
                  <input type="date" value={form.nextInspectionDate} onChange={(e) => setForm((prev) => ({ ...prev, nextInspectionDate: e.target.value }))} className="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20" />
                </label>
                <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm font-semibold text-slate-700 md:mt-6">
                  <input
                    type="checkbox"
                    checked={form.tenantPresent}
                    onChange={(e) => setForm((prev) => ({ ...prev, tenantPresent: e.target.checked }))}
                    className="h-4 w-4 rounded border-slate-300 text-[#0B3B2E] focus:ring-[#0B3B2E]"
                  />
                  Tenant present
                </label>
              </div>

              <div className="grid gap-4 md:grid-cols-3">
                <label className="block">
                  <span className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Score (0–100)</span>
                  <input type="number" min="0" max="100" value={form.score} onChange={(e) => setForm((prev) => ({ ...prev, score: e.target.value }))} placeholder="e.g. 92" className="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20" />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Issues found</span>
                  <input type="number" min="0" value={form.issuesFound} onChange={(e) => setForm((prev) => ({ ...prev, issuesFound: e.target.value }))} className="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20" />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Photos count</span>
                  <input type="number" min="0" value={form.photosCount} onChange={(e) => setForm((prev) => ({ ...prev, photosCount: e.target.value }))} className="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20" />
                </label>
              </div>

              <label className="block">
                <span className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Recommendations</span>
                <TextArea value={form.recommendations} onChange={(e) => setForm((prev) => ({ ...prev, recommendations: e.target.value }))} placeholder="Recommended repairs, deductions, compliance actions…" />
              </label>

              <label className="block">
                <span className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Notes</span>
                <TextArea value={form.notes} onChange={(e) => setForm((prev) => ({ ...prev, notes: e.target.value }))} placeholder="Observations for the property manager or next inspection cycle." />
              </label>

              </div>
              <div className="flex-shrink-0 flex flex-wrap justify-end gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3">
                <button type="button" onClick={closeModal} className="border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
                <button type="submit" disabled={submitting} className="bg-[#0B3B2E] px-4 py-2 text-xs font-black text-white hover:bg-[#0A3127] disabled:opacity-60">
                  {submitting ? "Saving…" : editingInspection?._id ? "Save Changes" : "Create Inspection"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
};

export default Inspections;
