import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import useDebounce from "../../hooks/useDebounce";
import { useLocation } from "react-router-dom";
import { useTabState, useArrivalFilters } from "../../hooks/useTabState";
import { usePagedList } from "../../hooks/usePagedList";
import { useDispatch, useSelector } from "react-redux";
import {
  selectCurrentCompany, selectCurrentUser,
  selectAllProperties, selectAllUnits, selectAllTenants,
} from "../../redux/selectors";
import { getProperties } from "../../redux/propertyRedux";
import { getUnits } from "../../redux/unitRedux";
import { getTenants } from "../../redux/tenantsRedux";
import { useEntityCache } from "../../hooks/useEntityCache";
import {
  FaCheckCircle,
  FaDownload,
  FaEdit,
  FaExclamationTriangle,
  FaFilter,
  FaPlus,
  FaPrint,
  FaRedoAlt,
  FaTimes,
  FaTools,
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
import { fetchAllPages } from "../../utils/fetchAllPages";
import { useChangeEffect } from "../../hooks/useChangeEffect";
import TextArea from "../../components/common/TextArea";

const DEFAULT_PAGE_SIZE = 50;

const STATUS_OPTIONS = [
  { value: "pending", label: "Pending" },
  { value: "in_progress", label: "In Progress" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
];

const PRIORITY_OPTIONS = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "emergency", label: "Emergency" },
];

const EMPTY_FORM = {
  property: "",
  unit: "",
  tenant: "",
  title: "",
  description: "",
  priority: "medium",
  status: "pending",
  assignedTo: "",
  scheduledDate: "",
  estimatedCost: "",
  actualCost: "",
  completedDate: "",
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

const money = (value) =>
  new Intl.NumberFormat("en-KE", {
    style: "currency",
    currency: "KES",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(Number(value || 0));


const toInputDate = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
};

const getPropertyName = (property) =>
  property?.propertyName || property?.name || property?.title || "Unnamed";

const getUnitPropertyId = (unit) => String(unit?.property?._id || unit?.property || "");
const getRequestPropertyName = (item) => getPropertyName(item?.unit?.property);

const STATUS_BADGE = {
  completed: "bg-emerald-50 text-emerald-700 border-emerald-200",
  in_progress: "bg-blue-50 text-blue-700 border-blue-200",
  cancelled: "bg-rose-50 text-rose-700 border-rose-200",
  pending: "bg-amber-50 text-amber-700 border-amber-200",
};

const PRIORITY_BADGE = {
  emergency: "bg-rose-100 text-rose-700 border-rose-300",
  high: "bg-orange-50 text-orange-700 border-orange-200",
  medium: "bg-violet-50 text-violet-700 border-violet-200",
  low: "bg-slate-100 text-slate-600 border-slate-200",
};

const csvEscape = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`;

const Maintenances = () => {
  const confirm = useConfirm();
  const dispatch = useDispatch();
  const currentCompany = useSelector(selectCurrentCompany);
  const currentUser = useSelector(selectCurrentUser);
  const canCreate = hasCompanyPermission(currentUser, currentCompany, "maintenances", "create", "propertyManagement");
  const canUpdate = hasCompanyPermission(currentUser, currentCompany, "maintenances", "update", "propertyManagement");
  const canDelete = hasCompanyPermission(currentUser, currentCompany, "maintenances", "delete", "propertyManagement");
  // Recharging a repair raises a tenant invoice
  const canRecharge = canUpdate && hasCompanyPermission(currentUser, currentCompany, "tenantInvoices", "create", "propertyManagement");
  const [rechargeJob, setRechargeJob] = useState(null); // { job, amount, owner, description, saving }

  // Form-dropdown data — read from Redux so re-visiting the page hits no extra API calls
  const properties = useSelector(selectAllProperties);
  const units = useSelector(selectAllUnits);
  const tenants = useSelector(selectAllTenants);
  const { propertiesLoaded, unitsLoaded, tenantsLoaded } = useEntityCache(currentCompany?._id);

  const [submitting, setSubmitting] = useState(false);
  useArrivalFilters("/maintenances", useLocation().state?.listFilters, (f) => ({ searchTerm: "", priorityFilter: "", statusFilter: f.status || "", range: { from: "", to: "" } }));
  const [searchTerm, setSearchTerm] = useTabState("/maintenances:searchTerm", "");
  const [statusFilter, setStatusFilter] = useTabState("/maintenances:statusFilter", "");
  const [priorityFilter, setPriorityFilter] = useTabState("/maintenances:priorityFilter", "");
  const [range, setRange] = useTabState("/maintenances:range", { from: "", to: "" });
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingRequest, setEditingRequest] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [pageSize, setPageSize] = useTabState("/maintenances:pageSize", DEFAULT_PAGE_SIZE);
  const [currentPage, setCurrentPage] = useTabState("/maintenances:currentPage", 1);
  const [updatingId, setUpdatingId] = useState("");

  const debouncedSearch = useDebounce(searchTerm, 400);

  // Draft persistence — survives tab switches for new-record modal only
  const _mDraftKey = (currentCompany?._id && (currentUser?._id || currentUser?.id))
    ? `milik:draft:maint-modal:${currentCompany._id}:${currentUser?._id || currentUser?.id || "u"}`
    : null;
  const _mDraftRestored = useRef(false);

  useEffect(() => {
    if (!_mDraftKey || _mDraftRestored.current) return;
    _mDraftRestored.current = true;
    try {
      const raw = window.sessionStorage.getItem(_mDraftKey);
      if (raw) {
        const { form: saved } = JSON.parse(raw);
        if (saved) { setForm(saved); setIsModalOpen(true); }
      }
    } catch {}
  }, [_mDraftKey]);

  useEffect(() => {
    if (!_mDraftKey || !_mDraftRestored.current || !isModalOpen || editingRequest) return;
    try { window.sessionStorage.setItem(_mDraftKey, JSON.stringify({ form })); } catch {}
  }, [_mDraftKey, form, isModalOpen, editingRequest]);

  // The page's own rows for exactly the persisted filters/page; latest request wins, and a tab
  // revisit repaints the last rows for this query instead of flashing an empty list.
  const listParams = useMemo(() => {
    const params = { business: currentCompany?._id, page: currentPage, limit: pageSize };
    if (statusFilter) params.status = statusFilter;
    if (priorityFilter) params.priority = priorityFilter;
    if (debouncedSearch.trim()) params.search = debouncedSearch.trim();
    if (range.from) params.from = range.from; // date raised
    if (range.to) params.to = range.to;
    return params;
  }, [currentCompany?._id, currentPage, pageSize, statusFilter, priorityFilter, debouncedSearch, range.from, range.to]);
  const fetchListPage = useCallback(
    (params, { signal } = {}) => adminRequests.get(`/maintenances?${new URLSearchParams(params)}`, { signal }).then((res) => ({
      data: toList(res.data?.data ?? res.data),
      total: res.data?.total ?? 0,
      pages: res.data?.pages ?? 1,
    })),
    []
  );
  const onListError = useCallback(
    (error) => toast.error(error?.response?.data?.message || "Failed to load maintenance requests"),
    []
  );
  const {
    rows: requests, total: serverTotal, pages: serverPages, loading, blank: listBlank, reload: loadRequests, prefetchPage,
  } = usePagedList("/maintenances", listParams, fetchListPage, { onError: onListError });

  useEffect(() => {
    if (!currentCompany?._id) return;
    if (!propertiesLoaded) dispatch(getProperties({ business: currentCompany._id }));
    if (!unitsLoaded) dispatch(getUnits({ business: currentCompany._id }));
    if (!tenantsLoaded) dispatch(getTenants({ business: currentCompany._id }));
  }, [currentCompany?._id]);  // eslint-disable-line react-hooks/exhaustive-deps

  useChangeEffect(() => { setCurrentPage(1); }, [statusFilter, priorityFilter, debouncedSearch, range.from, range.to, pageSize]);

  const availableTenants = useMemo(() => {
    if (!form.unit) return tenants;
    return tenants.filter((t) => String(t?.unit?._id || t?.unit || "") === String(form.unit));
  }, [form.unit, tenants]);

  const selectedPropertyId = useMemo(() => {
    const unitMatch = units.find((u) => String(u?._id) === String(form.unit));
    return String(unitMatch?.property?._id || unitMatch?.property || form.property || "");
  }, [form.property, form.unit, units]);

  const availableUnits = useMemo(() => {
    if (!selectedPropertyId) return units;
    return units.filter((u) => getUnitPropertyId(u) === selectedPropertyId);
  }, [selectedPropertyId, units]);

  useEffect(() => {
    if (!form.unit) return;
    if (!availableTenants.some((t) => String(t?._id) === String(form.tenant))) {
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
  const pageRows = requests; // server already returns the correct page slice

  const openCreateModal = () => {
    if (!canCreate) { toast.warning("You do not have permission to create maintenance requests."); return; }
    setEditingRequest(null);
    setForm(EMPTY_FORM);
    setIsModalOpen(true);
  };

  const openEditModal = useCallback((item) => {
    if (!canUpdate) { toast.warning("You do not have permission to edit maintenance requests."); return; }
    if (_mDraftKey) { try { window.sessionStorage.removeItem(_mDraftKey); } catch {} }
    setEditingRequest(item);
    setForm({
      property: String(item?.unit?.property?._id || item?.unit?.property || ""),
      unit: String(item?.unit?._id || item?.unit || ""),
      tenant: String(item?.tenant?._id || item?.tenant || ""),
      title: item?.title || "",
      description: item?.description || "",
      priority: item?.priority || "medium",
      status: item?.status || "pending",
      assignedTo: item?.assignedTo || "",
      scheduledDate: toInputDate(item?.scheduledDate),
      estimatedCost: item?.estimatedCost ? String(item.estimatedCost) : "",
      actualCost: item?.actualCost ? String(item.actualCost) : "",
      completedDate: toInputDate(item?.completedDate),
    });
    setIsModalOpen(true);
  }, [canUpdate, _mDraftKey]);

  const closeModal = () => {
    if (submitting) return;
    if (_mDraftKey) { try { window.sessionStorage.removeItem(_mDraftKey); } catch {} }
    setIsModalOpen(false);
    setEditingRequest(null);
    setForm(EMPTY_FORM);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!currentCompany?._id) { toast.error("Select a company first"); return; }
    if (!form.unit) { toast.error("Unit is required"); return; }
    if (!form.title.trim()) { toast.error("Issue title is required"); return; }
    if (!form.description.trim()) { toast.error("Description is required"); return; }

    setSubmitting(true);
    try {
      const payload = {
        business: currentCompany._id,
        unit: form.unit,
        tenant: form.tenant || undefined,
        title: form.title.trim(),
        description: form.description.trim(),
        priority: form.priority,
        status: form.status,
        assignedTo: form.assignedTo.trim(),
        scheduledDate: form.scheduledDate || undefined,
        estimatedCost: form.estimatedCost === "" ? 0 : Number(form.estimatedCost),
        actualCost: form.actualCost === "" ? 0 : Number(form.actualCost),
        completedDate: form.completedDate || undefined,
      };
      if (editingRequest?._id) {
        await adminRequests.put(`/maintenances/${editingRequest._id}`, payload);
        toast.success("Maintenance request updated");
      } else {
        await adminRequests.post("/maintenances", payload);
        toast.success("Maintenance request created");
      }
      await loadRequests();
      closeModal();
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to save maintenance request");
    } finally {
      setSubmitting(false);
    }
  };

  const quickUpdateStatus = useCallback(async (item, newStatus) => {
    if (!canUpdate) { toast.warning("You do not have permission to update maintenance requests."); return; }
    setUpdatingId(`${item._id}:${newStatus}`);
    try {
      await adminRequests.put(`/maintenances/${item._id}`, {
        business: currentCompany._id,
        status: newStatus,
        ...(newStatus === "completed" ? { completedDate: new Date().toISOString().slice(0, 10) } : {}),
      });
      toast.success(`Marked as ${newStatus.replace("_", " ")}`);
      await loadRequests();
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to update status");
    } finally {
      setUpdatingId("");
    }
  }, [canUpdate, currentCompany?._id, loadRequests]);

  const openRecharge = useCallback((item) => {
    setRechargeJob({ job: item, amount: item?.actualCost ? String(item.actualCost) : "", owner: "", description: `Repair recharge — ${item?.title || ""}`, saving: false });
  }, []);

  const submitRecharge = async () => {
    if (!rechargeJob || rechargeJob.saving) return;
    if (!(Number(rechargeJob.amount) > 0)) { toast.error("Enter the amount to recharge."); return; }
    if (!rechargeJob.owner) { toast.error("Choose who paid for the repair."); return; }
    setRechargeJob((prev) => ({ ...prev, saving: true }));
    try {
      const res = await adminRequests.post(`/maintenances/${rechargeJob.job._id}/recharge`, {
        amount: Number(rechargeJob.amount),
        owner: rechargeJob.owner,
        description: rechargeJob.description,
      });
      toast.success(`Recharged to the tenant on ${res.data?.invoiceNumber}`);
      setRechargeJob(null);
      await loadRequests();
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to recharge");
      setRechargeJob((prev) => (prev ? { ...prev, saving: false } : prev));
    }
  };

  const handleDelete = useCallback(async (item) => {
    if (!canDelete) { toast.warning("You do not have permission to delete maintenance requests."); return; }
    if (!await confirm({ title: "Delete Maintenance Request", message: `Delete "${item?.title || "this request"}"?`, confirmText: "Delete", isDangerous: true })) return;
    try {
      await adminRequests.delete(`/maintenances/${item._id}`);
      toast.success("Deleted");
      await loadRequests();
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to delete");
    }
  }, [canDelete, confirm, loadRequests]);

  // exports every request that matches the filters (same as Print), not just the page on screen
  const exportCsv = async () => {
    let all;
    try {
      const pages = await fetchAllPages((page, limit) => fetchListPage({ ...listParams, page, limit }), 200);
      all = pages.flatMap((p) => p.data);
    } catch {
      toast.error("Could not load the maintenance requests to export");
      return;
    }
    if (all.length === 0) { toast.info("There are no maintenance requests to export."); return; }
    const rows = all.map((item) => [
      item?.title || "", getRequestPropertyName(item), item?.unit?.unitNumber || "",
      item?.tenant?.name || "", item?.priority || "", item?.status || "",
      item?.assignedTo || "", item?.scheduledDate ? fmtDate(item.scheduledDate) : "",
      item?.estimatedCost || 0, item?.actualCost || 0, item?.description || "",
    ]);
    const csv = [["Title", "Property", "Unit", "Tenant", "Priority", "Status", "Assigned To", "Scheduled Date", "Estimated Cost", "Actual Cost", "Description"], ...rows]
      .map((row) => row.map(csvEscape).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `maintenance_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    window.URL.revokeObjectURL(url);
  };

  // prints every request that matches the filters, not just the page on screen
  const handlePrint = async () => {
    let rows;
    try {
      const pages = await fetchAllPages((page, limit) => fetchListPage({ ...listParams, page, limit }), 200);
      rows = pages.flatMap((p) => p.data);
    } catch {
      toast.error("Could not load the maintenance requests to print");
      return;
    }
    if (rows.length === 0) { toast.info("There are no maintenance requests to print."); return; }
    const cap = (s) => (s ? String(s).charAt(0).toUpperCase() + String(s).slice(1).replace(/_/g, " ") : "");
    const printedBy = [currentUser?.otherNames, currentUser?.surname].filter(Boolean).join(" ") || currentUser?.email || "";
    const num = (v) => Number(v || 0);
    const open = rows.filter((r) => !["completed", "cancelled"].includes(r.status)).length;
    const printed = printTabularList({
      title: "Maintenance Requests",
      subtitle: "Grouped by property",
      company: currentCompany,
      filters: [["Status", cap(statusFilter) || "All"], ["Priority", cap(priorityFilter) || "All"], ["Search", debouncedSearch.trim()]],
      printedBy,
      summaryItems: [
        ["Requests", rows.length.toLocaleString()],
        ["Open", open.toLocaleString(), open ? "neg" : ""],
        ["Emergency", rows.filter((r) => r.priority === "emergency").length.toLocaleString()],
        ["Estimated cost", money(rows.reduce((s, r) => s + num(r.estimatedCost), 0))],
        ["Actual cost", money(rows.reduce((s, r) => s + num(r.actualCost), 0))],
      ],
      noun: ["request", "requests"],
      groupNoun: ["property", "properties"],
      groupBy: (r) => getRequestPropertyName(r) || "No property",
      columns: [
        { label: "#", value: (r, i) => i + 1 },
        { label: "Title", value: (r) => r.title || "—", bold: true },
        { label: "Unit", value: (r) => r.unit?.unitNumber || "—", narrow: true },
        { label: "Tenant", value: (r) => r.tenant?.name || "—" },
        { label: "Priority", value: (r) => cap(r.priority || "medium"), narrow: true },
        { label: "Status", value: (r) => cap(r.status || "pending"), narrow: true },
        { label: "Assigned to", value: (r) => r.assignedTo || "—" },
        { label: "Scheduled", value: (r) => (r.scheduledDate ? fmtDate(r.scheduledDate) : "—"), narrow: true },
        { label: "Est. cost", align: "right", value: (r) => money(r.estimatedCost), sum: (r) => num(r.estimatedCost), format: money },
        { label: "Actual cost", align: "right", value: (r) => money(r.actualCost), sum: (r) => num(r.actualCost), format: money },
      ],
      rows,
    });
    if (!printed) toast.error("Pop-up blocked — allow pop-ups for this site to print");
  };

  const renderMaintenanceRow = useCallback((item) => {
    const isEmergency = item?.priority === 'emergency';
    return (
      <>
        <td className="px-3 py-1 border-r border-gray-100 max-w-[240px]">
          <div className="flex items-start gap-2">
            <div className={`mt-0.5 flex-shrink-0 p-2 text-xs ${isEmergency ? "bg-rose-100 text-rose-600" : "bg-slate-100 text-slate-500"}`}>
              {isEmergency ? <FaExclamationTriangle /> : <FaTools />}
            </div>
            <div className="min-w-0">
              <p className="font-black text-slate-900 truncate">{item?.title || "Untitled"}</p>
              <p className="mt-0.5 text-[10px] leading-4 text-slate-500 line-clamp-2">{item?.description || "—"}</p>
              <div className="mt-1.5 flex flex-wrap gap-1">
                <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${STATUS_BADGE[item?.status] || STATUS_BADGE.pending}`}>
                  {String(item?.status || "pending").replace(/_/g, " ")}
                </span>
                <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${PRIORITY_BADGE[item?.priority] || PRIORITY_BADGE.medium}`}>
                  {item?.priority || "medium"}
                </span>
              </div>
            </div>
          </div>
        </td>
        <td className="px-3 py-1 border-r border-gray-100">
          <p className="font-semibold text-slate-900">{getRequestPropertyName(item) || "—"}</p>
          <p className="text-[10px] text-slate-500 mt-0.5">Unit {item?.unit?.unitNumber || "—"}</p>
          <p className="text-[10px] text-slate-500 mt-0.5">{item?.tenant?.name || "No tenant"}</p>
        </td>
        <td className="px-3 py-1 border-r border-gray-100">
          <p className="font-semibold text-slate-900">{item?.assignedTo || <span className="text-slate-400 italic">Unassigned</span>}</p>
          <p className="text-[10px] text-slate-500 mt-0.5">Created {fmtDate(item?.createdAt)}</p>
        </td>
        <td className="px-3 py-1 border-r border-gray-100">
          <p className="font-semibold text-slate-900">Est {money(item?.estimatedCost)}</p>
          <p className="text-[10px] text-slate-500 mt-0.5">Actual {money(item?.actualCost)}</p>
          {item?.recharge?.invoiceNumber && (
            <p className="mt-0.5 text-[10px] font-bold text-amber-700" title={`Billed to the tenant · belongs to the ${item.recharge.owner}`}>
              Recharged {money(item.recharge.amount)} · {item.recharge.invoiceNumber}
            </p>
          )}
        </td>
        <td className="px-3 py-1 border-r border-gray-100">
          <p className="font-semibold text-slate-900">Sched. {fmtDate(item?.scheduledDate)}</p>
          <p className="text-[10px] text-slate-500 mt-0.5">Done {fmtDate(item?.completedDate)}</p>
        </td>
      </>
    );
  }, []);

  const renderMaintenanceActions = useCallback((item) => {
    const busy = updatingId.startsWith(item._id);
    return (
      <div className="inline-flex flex-wrap justify-end gap-1.5">
        {canUpdate && item?.status === "pending" && (
          <button
            onClick={() => quickUpdateStatus(item, "in_progress")}
            disabled={busy}
            className="border border-blue-300 bg-blue-50 px-2 py-1 text-[10px] font-black text-blue-700 hover:bg-blue-100 disabled:opacity-50"
          >
            Start
          </button>
        )}
        {canUpdate && (item?.status === "pending" || item?.status === "in_progress") && (
          <button
            onClick={() => quickUpdateStatus(item, "completed")}
            disabled={busy}
            className="border border-emerald-300 bg-emerald-50 px-2 py-1 text-[10px] font-black text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
          >
            Complete
          </button>
        )}
        {canUpdate && (
          <button
            onClick={() => openEditModal(item)}
            className="border border-slate-300 bg-white px-2 py-1 text-[10px] font-black text-slate-700 hover:bg-slate-50"
          >
            <FaEdit />
          </button>
        )}
        {canRecharge && item?.tenant && item?.status !== "cancelled" && !item?.recharge?.invoiceNumber && (
          <button
            onClick={() => openRecharge(item)}
            className="border border-amber-300 bg-amber-50 px-2 py-1 text-[10px] font-black text-amber-800 hover:bg-amber-100"
            title="Bill this repair back to the tenant"
          >
            Recharge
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
    );
  }, [updatingId, canUpdate, canDelete, canRecharge, quickUpdateStatus, openEditModal, handleDelete, openRecharge]);

  return (
    <DashboardLayout lockContentScroll>
      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-gradient-to-br from-slate-50 via-white to-slate-100 p-2">
        <div className="mx-auto flex h-full w-full max-w-none min-h-0 flex-1 flex-col gap-2">

        {/* Filter bar */}
        <ListToolbar>
          <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">{serverTotal} request{serverTotal !== 1 ? "s" : ""}</span>
          <ListToolbar.Divider />
          <ListToolbar.Input value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} placeholder="Search requests…" width="w-40" />
          <AppSelect value={statusFilter} onChange={(v) => setStatusFilter(v ?? "")} options={STATUS_OPTIONS} placeholder="All statuses" clearable compact />
          <AppSelect value={priorityFilter} onChange={(v) => setPriorityFilter(v ?? "")} options={PRIORITY_OPTIONS} placeholder="All priorities" clearable compact />
          <ListToolbar.DateRange from={range.from} to={range.to} onChange={setRange} />
          {(searchTerm || statusFilter || priorityFilter || range.from || range.to) && (
            <ListToolbar.Button icon={FaFilter} variant="outline" onClick={() => { setSearchTerm(""); setStatusFilter(""); setPriorityFilter(""); setRange({ from: "", to: "" }); }}>Reset</ListToolbar.Button>
          )}
          <ListToolbar.Button icon={FaRedoAlt} variant="outline" onClick={loadRequests}>Refresh</ListToolbar.Button>
          <ListToolbar.Divider />
          <ListToolbar.Button icon={FaDownload} variant="outline" onClick={exportCsv}>Export</ListToolbar.Button>
          <ListToolbar.Button icon={FaPrint} variant="outline" onClick={handlePrint}>Print</ListToolbar.Button>
          {canCreate && (
            <ListToolbar.Button icon={FaPlus} onClick={openCreateModal}>New Request</ListToolbar.Button>
          )}
        </ListToolbar>

        {/* Table */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden border border-slate-200 bg-white shadow-lg">
        <MilikTable
          columns={[
            { label: 'Request' },
            { label: 'Location' },
            { label: 'Assigned To' },
            { label: 'Costs' },
            { label: 'Dates' },
          ]}
          rows={pageRows}
          loading={listBlank}
          empty="No maintenance requests found."
          minWidth="900px"
          rowClassName={(item) => `align-top${item?.priority === 'emergency' ? ' !bg-rose-50/60' : ''}`}
          renderRow={renderMaintenanceRow}
          renderActions={renderMaintenanceActions}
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
          label="maintenances"
        />
        </div>
        </div>
      </div>

      {/* Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-[120] flex items-start justify-center overflow-y-auto bg-slate-950/45 px-4 py-6 backdrop-blur-[2px] sm:items-center">
          <div className="w-full max-w-3xl flex flex-col max-h-[90vh] overflow-hidden border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between bg-[#0B3B2E] px-4 py-3 text-white">
              <h2 className="text-sm font-black uppercase tracking-wide">{editingRequest?._id ? "Edit Request" : "New Maintenance Request"}</h2>
              <button onClick={closeModal} className="text-white/70 transition-colors hover:text-white"><FaTimes /></button>
            </div>

            <form onSubmit={handleSave} className="flex flex-col flex-1 overflow-hidden">
              <div className="flex-1 overflow-y-auto bg-white px-5 py-4 space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <span className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Property</span>
                  <AppSelect
                    value={selectedPropertyId}
                    onChange={(v) => setForm((prev) => ({ ...prev, unit: "", tenant: "", property: v ?? "" }))}
                    options={propertySelectOptions}
                    placeholder="Select property…"
                    searchable
                    size="md"
                  />
                </div>
                <div>
                  <span className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Unit <span className="text-red-500">*</span></span>
                  <AppSelect
                    value={form.unit}
                    onChange={(v) => setForm((prev) => ({ ...prev, unit: v ?? "", tenant: "" }))}
                    options={availableUnitOptions}
                    placeholder="Select unit…"
                    searchable
                    size="md"
                  />
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <span className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Tenant</span>
                  <AppSelect
                    value={form.tenant}
                    onChange={(v) => setForm((prev) => ({ ...prev, tenant: v ?? "" }))}
                    options={buildTenantOptions(availableTenants)}
                    placeholder="No linked tenant"
                    searchable
                    clearable
                    size="md"
                  />
                </div>
                <label className="block">
                  <span className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Assigned to</span>
                  <input
                    value={form.assignedTo}
                    onChange={(e) => setForm((prev) => ({ ...prev, assignedTo: e.target.value }))}
                    placeholder="Technician or service provider"
                    className="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                  />
                </label>
              </div>

              <div className="grid gap-4 md:grid-cols-[1fr_auto_auto]">
                <label className="block">
                  <span className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Issue title <span className="text-red-500">*</span></span>
                  <input
                    value={form.title}
                    onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
                    placeholder="e.g. Water leak in kitchen"
                    className="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                  />
                </label>
                <AppSelect
                  label="Priority"
                  value={form.priority}
                  onChange={(v) => setForm((prev) => ({ ...prev, priority: v ?? "" }))}
                  options={PRIORITY_OPTIONS}
                  size="md"
                />
                <AppSelect
                  label="Status"
                  value={form.status}
                  onChange={(v) => setForm((prev) => ({ ...prev, status: v ?? "" }))}
                  options={STATUS_OPTIONS}
                  size="md"
                />
              </div>

              <label className="block">
                <span className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">Description <span className="text-red-500">*</span></span>
                <TextArea
                  value={form.description}
                  onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
                  placeholder="Describe the issue clearly so a technician can act on it."
                />
              </label>

              <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-4">
                {[
                  { label: "Scheduled date", key: "scheduledDate", type: "date" },
                  { label: "Completed date", key: "completedDate", type: "date" },
                  { label: "Estimated cost", key: "estimatedCost", type: "number" },
                  { label: "Actual cost", key: "actualCost", type: "number" },
                ].map(({ label, key, type }) => (
                  <label key={key} className="block">
                    <span className="mb-1.5 block text-[10px] font-black uppercase tracking-wide text-slate-500">{label}</span>
                    <input
                      type={type}
                      min={type === "number" ? "0" : undefined}
                      value={form[key]}
                      onChange={(e) => setForm((prev) => ({ ...prev, [key]: e.target.value }))}
                      className="w-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                    />
                  </label>
                ))}
              </div>

              </div>
              <div className="flex-shrink-0 flex flex-wrap justify-end gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3">
                <button type="button" onClick={closeModal} className="border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
                <button type="submit" disabled={submitting} className="bg-[#0B3B2E] px-4 py-2 text-xs font-black text-white hover:bg-[#0A3127] disabled:opacity-60">
                  {submitting ? "Saving…" : editingRequest?._id ? "Save Changes" : "Create Request"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {rechargeJob && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2">
              <span className="text-[11px] font-black uppercase tracking-wide text-slate-800">Recharge to tenant</span>
              <button type="button" onClick={() => setRechargeJob(null)} className="text-slate-500 hover:text-slate-800" aria-label="Close">×</button>
            </div>
            <div className="space-y-3 p-4">
              <p className="text-[11px] text-slate-600">
                <strong className="text-slate-900">{rechargeJob.job?.title}</strong> · {rechargeJob.job?.tenant?.name || "Tenant"} · Unit {rechargeJob.job?.unit?.unitNumber || "—"}
              </p>
              <label className="block">
                <span className="mb-1 block text-[10px] font-black uppercase tracking-wide text-slate-500">Amount to bill (KES)</span>
                <input
                  type="number"
                  min="0"
                  value={rechargeJob.amount}
                  onChange={(e) => setRechargeJob((prev) => ({ ...prev, amount: e.target.value }))}
                  className="h-7 w-full border border-slate-200 bg-white px-2 text-xs text-slate-900 outline-none focus:border-[#0B3B2E]"
                />
              </label>
              <AppSelect
                label="Who paid for the repair?"
                value={rechargeJob.owner}
                onChange={(v) => setRechargeJob((prev) => ({ ...prev, owner: v ?? "" }))}
                options={[
                  { value: "landlord", label: "Landlord — passed back to them in the statement when the tenant pays" },
                  { value: "manager", label: "Manager — the company keeps it" },
                ]}
                placeholder="Select"
                size="sm"
              />
              <label className="block">
                <span className="mb-1 block text-[10px] font-black uppercase tracking-wide text-slate-500">Invoice description</span>
                <TextArea
                  value={rechargeJob.description}
                  onChange={(e) => setRechargeJob((prev) => ({ ...prev, description: e.target.value }))}
                />
              </label>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2">
              <button type="button" onClick={() => setRechargeJob(null)} className="h-7 border border-slate-300 bg-white px-3 text-[11px] font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
              <button type="button" onClick={submitRecharge} disabled={rechargeJob.saving} className="h-7 bg-[#0B3B2E] px-3 text-[11px] font-black text-white hover:bg-[#0A3127] disabled:opacity-60">
                {rechargeJob.saving ? "Billing…" : "Bill tenant"}
              </button>
            </div>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
};

export default Maintenances;
