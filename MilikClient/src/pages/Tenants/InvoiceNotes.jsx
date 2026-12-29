import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchCompanySettings, selectCompanySettings } from "../../redux/companySettingsRedux";
import { printTabularList } from "../../utils/printList";
import { fmtDate } from "../../utils/dates";
import { useDispatch, useSelector } from "react-redux";
import {
  selectCurrentUser,
  selectCurrentCompany,
  selectAllTenants,
} from "../../redux/selectors";
import { useSearchParams, useNavigate, useLocation } from "react-router-dom";
import { useTabState } from "../../hooks/useTabState";
import { useEntityCache } from "../../hooks/useEntityCache";
import { buildTenantOption } from "../../utils/tenantUtils";
import {
  FaFileInvoice,
  FaPlus,
  FaRedoAlt,
  FaSave,
  FaSearch,
  FaTimes,
  FaPrint,
  FaUndo,
  FaUpload,
} from "react-icons/fa";
import { toast } from "react-toastify";
import DashboardLayout from "../../components/Layout/DashboardLayout";
import ListToolbar from "../../components/common/ListToolbar";
import CommunicationComposerModal from "../../components/Communications/CommunicationComposerModal";
import ImportModal from "../../components/Modals/ImportModal";
import { parseInvoiceNotesExcel, downloadInvoiceNotesTemplate } from "../../utils/excelTemplates";
import { getTenants } from "../../redux/tenantsRedux";
import { getChartOfAccounts, getTenantInvoices } from "../../redux/apiCalls";
import { downloadNotePdf } from "../../redux/apiCalls/tenantInvoices";
import { getUtilities } from "../../redux/apiCalls/utilities";
import {
  createTenantInvoiceNote,
  deleteTenantInvoiceNote,
  getCreditableTenantInvoices,
  getTenantInvoiceNoteChargeTypes,
  getTenantInvoiceNotes,
  bulkImportInvoiceNotes,
} from "../../redux/invoiceApi";
import { adminRequests } from "../../utils/requestMethods";
import { INV_STATUS_BADGE, INV_STATUS_BADGE_DEFAULT, fmtAmountKE } from "../../utils/invoiceStatus";
import useScopedSessionDraft, { buildScopedDraftKey } from "../../hooks/useScopedSessionDraft";
import AppSelect from "../../components/common/AppSelect";
import MilikTable from "../../components/common/MilikTable";
import PaginationBar from "../../components/PaginationBar";
import { useTerms } from "../../hooks/useTerm";
import { useChangeEffect } from "../../hooks/useChangeEffect";
import MilikLoader from "../../components/common/MilikLoader";

const MILIK_GREEN = "bg-[#0B3B2E]";
const MILIK_ORANGE = "bg-[#F85A00]";

const todayInput = () => new Date().toISOString().split("T")[0];

// Properties (local state, not Redux here) and the five-request workspace bundle
// (open invoices, anchor invoices, notes, charge types, posting accounts) were both
// being refetched from scratch on every visit to this tab. These two module-level
// caches (outside React, so they survive the tab remount) give the same "instant on
// revisit" behavior the other list pages get from Redux, keyed by business.
const STALE_MS = 30_000;
const propertiesCache = new Map();
const notesCache = new Map();
const formDataCache = new Map();


const normalizeList = (payload) => {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.properties)) return payload.properties;
  if (Array.isArray(payload?.tenants)) return payload.tenants;
  if (Array.isArray(payload?.invoices)) return payload.invoices;
  return [];
};

const formatCurrency = (value) =>
  new Intl.NumberFormat("en-KE", {
    style: "currency",
    currency: "KES",
    minimumFractionDigits: 2,
  }).format(Number(value || 0));


const isPostingAccount = (account) => account?.isHeader !== true && account?.isPosting !== false;
const isActiveInvoice = (invoice) => !["cancelled", "reversed"].includes(String(invoice?.status || "").toLowerCase());
const isPostedInvoice = (invoice) => String(invoice?.postingStatus || "").toLowerCase() === "posted";
const isActiveNote = (note) => !["cancelled", "reversed"].includes(String(note?.status || "").toLowerCase());
const ACTIVE_TENANT_STATUSES = new Set(["active", "overdue"]);
const TERMINATED_TENANT_STATUSES = new Set(["terminated", "moved_out", "evicted", "inactive"]);

const normalizeTenantStatus = (tenant) => String(tenant?.status || "active").trim().toLowerCase();
const tenantMatchesScope = (tenant, scope = "active") => {
  const normalized = normalizeTenantStatus(tenant);
  if (scope === "all") return true;
  if (scope === "terminated") return TERMINATED_TENANT_STATUSES.has(normalized);
  return ACTIVE_TENANT_STATUSES.has(normalized);
};

const resolvePropertyId = (record) =>
  String(
    record?.property?._id ||
      record?.property ||
      record?.unit?.property?._id ||
      record?.unit?.property ||
      ""
  );

const resolvePropertyName = (record, propertyMap) => {
  const direct = record?.property?.propertyName || record?.propertyName || record?.unit?.property?.propertyName;
  if (direct) return direct;
  return propertyMap.get(resolvePropertyId(record))?.propertyName || "-";
};

const resolveTenantId = (record) => String(record?.tenant?._id || record?.tenant || "");

const resolveUnitName = (record, tenantMap) => {
  const direct =
    record?.unit?.unitNumber ||
    record?.unit?.unitName ||
    record?.unit?.name ||
    record?.unitName;
  if (direct) return direct;
  const tenant = tenantMap.get(resolveTenantId(record));
  return tenant?.unit?.unitNumber || tenant?.unit?.unitName || tenant?.unit?.name || tenant?.unitName || "-";
};

// Sort helper: converts a date-ish value into a timestamp for comparison, treating
// missing/unparsable dates as "sorts last" (not 1970-epoch, which would incorrectly
// push them to the front of an ascending sort).
const SORT_DATE_MISSING = Number.MAX_SAFE_INTEGER;
const dateSortValue = (value) => {
  if (!value) return SORT_DATE_MISSING;
  const t = new Date(value).getTime();
  return Number.isNaN(t) ? SORT_DATE_MISSING : t;
};

const getStatusChip = (status) => {
  const normalized = String(status || "draft").toLowerCase();
  if (normalized === "posted") return "border-slate-300 bg-slate-50 text-slate-600";
  if (normalized === "reversed") return "border-amber-200 bg-amber-50 text-amber-700";
  if (normalized === "cancelled") return "border-rose-200 bg-rose-50 text-rose-700";
  return "border-slate-200 bg-slate-50 text-slate-700";
};

const getNotePaymentLabel = (note = {}) => {
  const noteType = String(note?.noteType || note?.documentType || "").toUpperCase();
  const status = String(note?.status || "").toLowerCase();
  const paymentStatus = String(note?.paymentStatus || note?.metadata?.paymentStatus || "").toLowerCase();
  const amount = Number(note?.amount || 0);
  const paidAmount = Number(note?.amountPaid ?? note?.paidAmount ?? note?.metadata?.amountPaid ?? 0);
  const balance = Number(note?.balance ?? note?.balanceDue ?? note?.remainingBalance ?? note?.outstanding ?? note?.metadata?.balance ?? NaN);

  if (status === "reversed") return "Reversed";
  if (status === "cancelled") return "Cancelled";
  if (noteType === "CREDIT_NOTE") return "Credit Applied";
  if (paymentStatus === "paid" || status === "paid" || (Number.isFinite(balance) && balance <= 0)) return "Paid";
  if (["part_paid", "partially_paid", "partial"].includes(paymentStatus) || (paidAmount > 0 && paidAmount < amount)) return "Partially Paid";
  return "Unpaid";
};

const humanizeCategory = (value = "") =>
  String(value || "")
    .toLowerCase()
    .replace(/_/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());

const monthKey = (date) => {
  const dt = new Date(date);
  if (Number.isNaN(dt.getTime())) return "";
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`;
};

const formatMonthLabel = (date) =>
  new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric" }).format(date);

const startOfMonth = (date) => new Date(date.getFullYear(), date.getMonth(), 1);

const addMonths = (date, months) => new Date(date.getFullYear(), date.getMonth() + months, 1);

const resolveTenantLeaseStartDate = (tenant) =>
  tenant?.leaseStartDate ||
  tenant?.lease?.startDate ||
  tenant?.agreementStartDate ||
  tenant?.moveInDate ||
  tenant?.occupationDate ||
  tenant?.createdAt ||
  null;

const LEASE_FEE_CHARGE_ITEM = {
  key: "standalone-lease-fee",
  label: "Lease Fee",
  category: "OTHER_CHARGE",
  metadata: { billItemKey: "lease_fee", billItemLabel: "Lease Fee", includeInLandlordStatement: false },
};

const STANDALONE_CHARGE_ITEMS = [
  {
    key: "standalone-water",
    label: "Water",
    category: "UTILITY_CHARGE",
    metadata: { billItemKey: "utility:water", billItemLabel: "Water", utilityType: "Water", statementUtilityType: "Water" },
  },
  {
    key: "standalone-electricity",
    label: "Electricity",
    category: "UTILITY_CHARGE",
    metadata: { billItemKey: "utility:electricity", billItemLabel: "Electricity", utilityType: "Electricity", statementUtilityType: "Electricity" },
  },
  {
    key: "standalone-garbage",
    label: "Garbage",
    category: "UTILITY_CHARGE",
    metadata: { billItemKey: "utility:garbage", billItemLabel: "Garbage", utilityType: "Garbage", statementUtilityType: "Garbage" },
  },
  {
    key: "standalone-late-payment",
    label: "Late Payment",
    category: "LATE_PENALTY_CHARGE",
    // includeInLandlordStatement is omitted here — the backend gates it via incomeRules.latePenaltyBeneficiary
    metadata: { billItemKey: "late_payment", billItemLabel: "Late Payment", standaloneDebitNote: true },
  },
  {
    key: "standalone-deposit",
    label: "Deposit",
    category: "DEPOSIT_CHARGE",
    metadata: { billItemKey: "deposit", billItemLabel: "Deposit" },
  },
  {
    key: "standalone-other-charge",
    label: "Other Charge",
    category: "OTHER_CHARGE",
    metadata: { billItemKey: "other_charge", billItemLabel: "Other Charge", includeInLandlordStatement: false },
  },
];

const InvoiceNotes = ({ lockedBillItemKey = "", newNotePage = false } = {}) => {
  const dispatch = useDispatch();
  const [searchParams, setSearchParams] = useSearchParams();
  const currentCompany = useSelector(selectCurrentCompany);
  const currentUser = useSelector(selectCurrentUser);
  const tenants = useSelector(selectAllTenants);
  const companyChargeTypes = useSelector(selectCompanySettings)?.chargeTypes;
  const companyUtilities = useSelector((state) => state.utility?.utilities);
  useEffect(() => {
    if (!currentCompany?._id) return;
    dispatch(fetchCompanySettings(currentCompany._id));
    getUtilities(dispatch, currentCompany._id); // cached: no request when already loaded
  }, [currentCompany?._id, dispatch]);
  const { tenantsLoaded } = useEntityCache(currentCompany?._id);
  // Read through a ref: as a useCallback dep, tenantsLoaded flipping true (when the getTenants
  // dispatched inside loadFormData resolves — before the slow full-invoice pull finishes and
  // fills formDataCache) re-created loadFormData and re-ran the whole form-data fetch a second time.
  const tenantsLoadedRef = useRef(tenantsLoaded);
  tenantsLoadedRef.current = tenantsLoaded;
  const { tenant: termTenant, tenants: termTenants, property: termProperty, unit: termUnit, invoice: termInvoice } = useTerms("tenant", "tenants", "property", "unit", "invoice");

  const navigate = useNavigate();
  const requestedType = String(searchParams.get("type") || "").trim().toLowerCase();
  const initialNoteType = Boolean(lockedBillItemKey) || requestedType === "debit" ? "DEBIT_NOTE" : "CREDIT_NOTE";
  const isLocked = Boolean(lockedBillItemKey);

  const invoiceNotesDraftKey = buildScopedDraftKey({
    page: "invoice-notes",
    companyId: currentCompany?._id,
    userId: currentUser?._id || currentUser?.id || currentUser?.email,
    extra: initialNoteType,
  });
  const [invoiceNotesDraft, setInvoiceNotesDraft, clearInvoiceNotesDraft] = useScopedSessionDraft(invoiceNotesDraftKey, {
    noteType: initialNoteType,
    filters: {
      propertyId: "",
      tenantId: "",
      tenantScope: "active",
      noteType: initialNoteType,
      search: "",
      status: "active",
    },
    showAddModal: false,
    propertyId: "",
    tenantId: "",
    sourceInvoiceId: "",
    invoiceItemSelection: "",
    chargeItemSearch: "",
    amount: "",
    category: "",
    description: "",
    noteDate: todayInput(),
    chartAccountId: "",
  });
  const [properties, setProperties] = useState([]);
  const noteType = invoiceNotesDraft.noteType || initialNoteType;
  const setNoteType = (value) => setInvoiceNotesDraft((prev) => ({ ...prev, noteType: typeof value === "function" ? value(prev.noteType || initialNoteType) : value }));
  // Rendered under more than one route; keying tab state by the actual route keeps each tab separate
  // and lets closing a tab clear its own state.
  const { pathname: tabRoute } = useLocation();
  const [currentPage, setCurrentPage] = useTabState(`${tabRoute}:currentPage`, 1);
  const [pageSize, setPageSize] = useTabState(`${tabRoute}:pageSize`, 50);
  const filters = invoiceNotesDraft.filters || { propertyId: "", tenantId: "", tenantScope: "active", noteType: initialNoteType, search: "", status: "active" };
  const effectiveFilters = isLocked ? { ...filters, noteType: "DEBIT_NOTE" } : filters;
  const setFilters = (value) => setInvoiceNotesDraft((prev) => ({ ...prev, filters: typeof value === "function" ? value(prev.filters || filters) : value }));
  const setFilter = (key) => (e) => setFilters((prev) => ({ ...prev, [key]: e.target.value }));
  const showAddModal = Boolean(invoiceNotesDraft.showAddModal);
  const propertyId = invoiceNotesDraft.propertyId || "";
  const setPropertyId = (value) => setInvoiceNotesDraft((prev) => ({ ...prev, propertyId: typeof value === "function" ? value(prev.propertyId || "") : value }));
  const tenantId = invoiceNotesDraft.tenantId || "";
  const setTenantId = (value) => setInvoiceNotesDraft((prev) => ({ ...prev, tenantId: typeof value === "function" ? value(prev.tenantId || "") : value }));
  const tenantScope = invoiceNotesDraft.tenantScope || "active";
  const setTenantScope = (value) => setInvoiceNotesDraft((prev) => ({ ...prev, tenantScope: typeof value === "function" ? value(prev.tenantScope || "active") : value, tenantId: "", sourceInvoiceId: "", invoiceItemSelection: "" }));
  const sourceInvoiceId = invoiceNotesDraft.sourceInvoiceId || "";
  const setSourceInvoiceId = (value) => setInvoiceNotesDraft((prev) => ({ ...prev, sourceInvoiceId: typeof value === "function" ? value(prev.sourceInvoiceId || "") : value }));
  const invoiceItemSelection = invoiceNotesDraft.invoiceItemSelection || "";
  const setInvoiceItemSelection = (value) => setInvoiceNotesDraft((prev) => ({ ...prev, invoiceItemSelection: typeof value === "function" ? value(prev.invoiceItemSelection || "") : value }));
  const chargeItemSearch = invoiceNotesDraft.chargeItemSearch || "";
  const setChargeItemSearch = (value) => setInvoiceNotesDraft((prev) => ({ ...prev, chargeItemSearch: typeof value === "function" ? value(prev.chargeItemSearch || "") : value }));
  const amount = invoiceNotesDraft.amount || "";
  const setAmount = (value) => setInvoiceNotesDraft((prev) => ({ ...prev, amount: typeof value === "function" ? value(prev.amount || "") : value }));
  const category = invoiceNotesDraft.category || "";
  const setCategory = (value) => setInvoiceNotesDraft((prev) => ({ ...prev, category: typeof value === "function" ? value(prev.category || "") : value }));
  const description = invoiceNotesDraft.description || "";
  const setDescription = (value) => setInvoiceNotesDraft((prev) => ({ ...prev, description: typeof value === "function" ? value(prev.description || "") : value }));
  const noteDate = invoiceNotesDraft.noteDate || todayInput();
  const setNoteDate = (value) => setInvoiceNotesDraft((prev) => ({ ...prev, noteDate: typeof value === "function" ? value(prev.noteDate || todayInput()) : value }));
  const chartAccountId = invoiceNotesDraft.chartAccountId || "";
  const setChartAccountId = (value) => setInvoiceNotesDraft((prev) => ({ ...prev, chartAccountId: typeof value === "function" ? value(prev.chartAccountId || "") : value }));
  const [openInvoices, setOpenInvoices] = useState([]);
  const [anchorInvoices, setAnchorInvoices] = useState([]);
  const [notes, setNotes] = useState([]);
  const [chargeTypes, setChargeTypes] = useState([]);
  const [postingAccounts, setPostingAccounts] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyNoteId, setBusyNoteId] = useState("");
  const [selectedNotes, setSelectedNotes] = useState([]);
  const selectedNotesSet = useMemo(() => new Set(selectedNotes), [selectedNotes]);
  const [communicationModal, setCommunicationModal] = useState(null);
  const [reverseNoteModal, setReverseNoteModal] = useState({ open: false, note: null, reason: "", loading: false });
  const [showImportModal, setShowImportModal] = useState(false);

  const selectedNoteTenantIds = useMemo(() => {
    const objs = notes.filter((n) => selectedNotesSet.has(String(n._id)));
    return [...new Set(objs.map((n) => String(n.tenant?._id || n.tenant || '')).filter(Boolean))];
  }, [notes, selectedNotesSet]);

  const propertyMap = useMemo(
    () => new Map((properties || []).map((item) => [String(item?._id || ""), item])),
    [properties]
  );

  const loadProperties = useCallback(async ({ force = false } = {}) => {
    if (!currentCompany?._id) return;
    const businessId = currentCompany._id;
    const cached = propertiesCache.get(businessId);
    if (!force && cached && Date.now() - cached.loadedAt < STALE_MS) {
      setProperties(cached.properties);
      return;
    }
    try {
      const propertiesRes = await adminRequests.get(`/properties?business=${businessId}&limit=1000`);
      const list = normalizeList(propertiesRes.data);
      setProperties(list);
      propertiesCache.set(businessId, { properties: list, loadedAt: Date.now() });
    } catch (error) {
      console.error("Failed to load properties:", error);
    }
  }, [currentCompany?._id]);

  // Split from the form-reference fetch below so the notes table can paint as soon as
  // its own (cheap) request resolves, instead of waiting on the two full-business
  // invoice pulls that only the add/edit note form actually needs. `force: true`
  // (Refresh button, or after a create/reverse/import) always hits the server; a plain
  // call reuses the cache when fresh.
  const loadNotes = useCallback(async ({ force = false } = {}) => {
    if (!currentCompany?._id) return;
    const businessId = currentCompany._id;
    const cached = notesCache.get(businessId);
    if (!force && cached && Date.now() - cached.loadedAt < STALE_MS) {
      setNotes(cached.notes);
      return;
    }
    setLoading(true);
    try {
      const noteRows = await getTenantInvoiceNotes({ business: businessId });
      const nextNotes = Array.isArray(noteRows) ? noteRows : [];
      setNotes(nextNotes);
      notesCache.set(businessId, { notes: nextNotes, loadedAt: Date.now() });
    } catch (error) {
      console.error("Failed to load invoice notes:", error);
      toast.error(error?.response?.data?.message || "Failed to load invoice notes");
    } finally {
      setLoading(false);
    }
  }, [currentCompany?._id]);

  // The add/edit note form's reference data (open invoices to apply credit against,
  // the full invoice list, charge types, posting accounts). Runs independently of
  // loadNotes — in the background on mount, so it never blocks the notes table's own
  // display, and is only actually waited on once the form needs it.
  const loadFormData = useCallback(async ({ force = false } = {}) => {
    if (!currentCompany?._id) return;
    const businessId = currentCompany._id;
    const cached = formDataCache.get(businessId);
    if (!force && cached && Date.now() - cached.loadedAt < STALE_MS) {
      setOpenInvoices(cached.openInvoices);
      setAnchorInvoices(cached.anchorInvoices);
      setChargeTypes(cached.chargeTypes);
      setPostingAccounts(cached.postingAccounts);
      return;
    }
    try {
      const [creditable, invoices, types, accounts] = await Promise.all([
        getCreditableTenantInvoices({ business: businessId }),
        getTenantInvoices({ business: businessId }),
        getTenantInvoiceNoteChargeTypes(),
        getChartOfAccounts({ business: businessId }),
        tenantsLoadedRef.current ? null : dispatch(getTenants({ business: businessId })),
      ]);

      const nextOpenInvoices = (Array.isArray(creditable) ? creditable : []).filter(isActiveInvoice);
      const nextAnchorInvoices = (Array.isArray(invoices) ? invoices : []).filter(isActiveInvoice);
      const nextChargeTypes = Array.isArray(types) ? types : [];
      const nextPostingAccounts = (Array.isArray(accounts) ? accounts : []).filter(isPostingAccount);

      setOpenInvoices(nextOpenInvoices);
      setAnchorInvoices(nextAnchorInvoices);
      setChargeTypes(nextChargeTypes);
      setPostingAccounts(nextPostingAccounts);
      formDataCache.set(businessId, {
        openInvoices: nextOpenInvoices,
        anchorInvoices: nextAnchorInvoices,
        chargeTypes: nextChargeTypes,
        postingAccounts: nextPostingAccounts,
        loadedAt: Date.now(),
      });
    } catch (error) {
      console.error("Failed to load invoice notes form data:", error);
      toast.error(error?.response?.data?.message || "Failed to load invoice notes workspace");
    }
  }, [currentCompany?._id, dispatch]);

  // Kept for the call sites below (after a save/reverse/import, or the Refresh button)
  // that need everything current at once — both run in parallel, neither blocks the
  // other's render.
  const loadData = useCallback(async ({ force = false } = {}) => {
    await Promise.all([loadNotes({ force }), loadFormData({ force })]);
  }, [loadNotes, loadFormData]);

  useEffect(() => { loadProperties(); }, [loadProperties]);
  useEffect(() => { loadData(); }, [loadData]);

  useEffect(() => {
    const nextType = String(searchParams.get("type") || "").trim().toLowerCase() === "debit"
      ? "DEBIT_NOTE"
      : "CREDIT_NOTE";
    setNoteType(nextType);
    setFilters((prev) => ({ ...prev, noteType: nextType }));
  }, [searchParams]);

  useEffect(() => {
    if (!isLocked || !tenantId) return;
    setInvoiceItemSelection("standalone-lease-fee");
  }, [isLocked, tenantId]);

  // The global tenant list is one server page (100, newest first), so tenants of older
  // properties never appear here. The selected property's tenants are loaded directly;
  // null means "still loading for the current property".
  const [propertyTenantsState, setPropertyTenantsState] = useState({ propertyId: "", list: [] });
  useEffect(() => {
    if (!currentCompany?._id || !propertyId) return;
    let cancelled = false;
    adminRequests
      .get(`/tenants?business=${currentCompany._id}&property=${propertyId}&limit=500`)
      .then((res) => {
        if (!cancelled) setPropertyTenantsState({ propertyId, list: Array.isArray(res?.data?.data) ? res.data.data : [] });
      })
      .catch(() => {
        if (!cancelled) setPropertyTenantsState({ propertyId, list: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [currentCompany?._id, propertyId]);
  const propertyTenants = propertyId && propertyTenantsState.propertyId === propertyId ? propertyTenantsState.list : null;

  const propertyScopedTenants = useMemo(() => {
    if (!propertyTenants) return [];
    return propertyTenants.filter((tenant) => tenantMatchesScope(tenant, tenantScope));
  }, [propertyTenants, tenantScope]);

  const filterScopedTenants = useMemo(() => {
    const scoped = !filters.propertyId ? tenants : tenants.filter((tenant) => resolvePropertyId(tenant) === String(filters.propertyId));
    return scoped.filter((tenant) => tenantMatchesScope(tenant, filters.tenantScope || "active"));
  }, [tenants, filters.propertyId, filters.tenantScope]);

  const sourceInvoiceOptions = useMemo(() => {
    const sourceInvoicePool = noteType === "CREDIT_NOTE" ? openInvoices : anchorInvoices.filter(isPostedInvoice);
    return sourceInvoicePool
      .filter((invoice) => {
        if (!tenantId) return false;
        if (resolveTenantId(invoice) !== String(tenantId)) return false;
        if (propertyId && resolvePropertyId(invoice) !== String(propertyId)) return false;
        return true;
      })
      .sort((a, b) => {
        const bTime = new Date(b?.invoiceDate || b?.createdAt || 0).getTime();
        const aTime = new Date(a?.invoiceDate || a?.createdAt || 0).getTime();
        return bTime - aTime;
      });
  }, [noteType, openInvoices, anchorInvoices, tenantId, propertyId]);

  const selectedTenant = useMemo(
    () => (tenants || []).find((tenant) => String(tenant?._id || "") === String(tenantId)) || null,
    [tenants, tenantId]
  );

  const tenantMap = useMemo(
    () => new Map((tenants || []).map((tenant) => [String(tenant?._id || ""), tenant])),
    [tenants]
  );

  useEffect(() => {
    if (!tenantId || propertyTenants === null) return;
    const stillSelectable = propertyScopedTenants.some((tenant) => String(tenant?._id || "") === String(tenantId));
    if (!stillSelectable) {
      setTenantId("");
      setSourceInvoiceId("");
      setInvoiceItemSelection("");
    }
  }, [propertyScopedTenants, propertyTenants, tenantId]);

  const debitInvoiceItemOptions = useMemo(() => {
    if (!tenantId) return [];

    const rentInvoicesByMonth = new Map();
    sourceInvoiceOptions
      .filter((invoice) => String(invoice?.category || "").toUpperCase() === "RENT_CHARGE")
      .forEach((invoice) => {
        const key = monthKey(invoice?.bookingDate || invoice?.invoiceDate || invoice?.createdAt);
        if (!key || rentInvoicesByMonth.has(key)) return;
        rentInvoicesByMonth.set(key, invoice);
      });

    const today = new Date();
    const currentMonth = startOfMonth(today);
    const twelveMonthsBack = addMonths(currentMonth, -12);
    const leaseStartRaw = resolveTenantLeaseStartDate(selectedTenant);
    const leaseStartDate = leaseStartRaw ? startOfMonth(new Date(leaseStartRaw)) : null;
    const safeLeaseStartDate =
      leaseStartDate && !Number.isNaN(leaseStartDate.getTime()) ? leaseStartDate : twelveMonthsBack;
    const firstMonth = safeLeaseStartDate > twelveMonthsBack ? safeLeaseStartDate : twelveMonthsBack;

    const rentOptions = [];
    for (let cursor = new Date(firstMonth); cursor <= currentMonth; cursor = addMonths(cursor, 1)) {
      const key = monthKey(cursor);
      const existingInvoice = rentInvoicesByMonth.get(key);
      rentOptions.push({
        key: `rent-${key}`,
        label: `Rent - ${formatMonthLabel(cursor)} (${existingInvoice ? "Existing Invoice" : "No Invoice"})`,
        category: "RENT_CHARGE",
        anchorInvoiceId: existingInvoice?._id ? String(existingInvoice._id) : "",
        anchorInvoice: existingInvoice || null,
        metadata: {
          billItemKey: `rent:${key}`,
          billItemLabel: `Rent - ${formatMonthLabel(cursor)}`,
          rentPeriod: key,
          rentMonth: key,
          noteSourceMode: existingInvoice ? "invoice" : "standalone",
          standaloneDebitNote: !existingInvoice,
          includeInLandlordStatement: true,
          includeInCategoryTotals: true,
        },
      });
    }

    // Lease Fee is offered here too, tagged exactly as on the Lease Fee page, so nobody has to file
    // a lease fee as "Other Charge" or against a rent/deposit invoice.
    // Company charge types (Settings → Charge Types): the server applies each type's owner, statement,
    // penalty and tax settings, so only the tag is sent
    const chargeTypeItems = (Array.isArray(companyChargeTypes) ? companyChargeTypes : [])
      .filter((t) => t?.isActive !== false && t?.code)
      .map((t) => ({
        key: `charge-type-${t.code}`,
        label: t.name,
        category: "OTHER_CHARGE",
        defaultAmount: Number(t.defaultAmount || 0),
        metadata: { billItemKey: `charge:${t.code}`, billItemLabel: t.name, includeInLandlordStatement: false },
      }));
    // Utilities the company has added (Settings → Utilities) sit beside Water/Electricity/Garbage, tagged
    // the same way (utility:<name>) so the landlord statement files them under their own column
    const builtInUtilityKeys = new Set(STANDALONE_CHARGE_ITEMS.map((item) => item.metadata.billItemKey));
    const utilityItems = [];
    for (const utility of Array.isArray(companyUtilities) ? companyUtilities : []) {
      const name = String(utility?.name || "").trim();
      if (!name || utility?.isActive === false) continue;
      const billItemKey = `utility:${name.toLowerCase().replace(/\s+/g, "_")}`;
      if (builtInUtilityKeys.has(billItemKey)) continue;
      builtInUtilityKeys.add(billItemKey);
      utilityItems.push({
        key: `utility-${billItemKey}`,
        label: name,
        category: "UTILITY_CHARGE",
        metadata: { billItemKey, billItemLabel: name, utilityType: name, statementUtilityType: name },
      });
    }
    const builtInUtilities = STANDALONE_CHARGE_ITEMS.filter((item) => item.category === "UTILITY_CHARGE");
    const otherStandalone = STANDALONE_CHARGE_ITEMS.filter((item) => item.category !== "UTILITY_CHARGE");
    const chargePool = isLocked
      ? [LEASE_FEE_CHARGE_ITEM]
      : [...builtInUtilities, ...utilityItems, ...otherStandalone, LEASE_FEE_CHARGE_ITEM, ...chargeTypeItems];
    const otherOptions = chargePool.map((item) => ({
      ...item,
      anchorInvoiceId: "",
      anchorInvoice: null,
      metadata: {
        ...(item.metadata || {}),
        noteSourceMode: "standalone",
        standaloneDebitNote: true,
        // Respect per-item includeInLandlordStatement; only default to true when not explicitly set
        ...(typeof item.metadata?.includeInLandlordStatement !== "boolean" && { includeInLandlordStatement: true }),
        includeInCategoryTotals: true,
      },
    }));

    return [...rentOptions, ...otherOptions];
  }, [sourceInvoiceOptions, tenantId, selectedTenant, companyChargeTypes, companyUtilities]);

  const filteredDebitInvoiceItemOptions = useMemo(() => {
    const query = String(chargeItemSearch || "").trim().toLowerCase();
    if (!query) return debitInvoiceItemOptions;
    return debitInvoiceItemOptions.filter((item) =>
      [item.label, item.category, item.metadata?.billItemLabel, item.metadata?.utilityType]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(query)
    );
  }, [debitInvoiceItemOptions, chargeItemSearch]);

  const selectedInvoiceItem = useMemo(
    () => debitInvoiceItemOptions.find((item) => item.key === invoiceItemSelection) || null,
    [debitInvoiceItemOptions, invoiceItemSelection]
  );

  const selectedSourceInvoice = useMemo(() => {
    if (noteType === "DEBIT_NOTE") return selectedInvoiceItem?.anchorInvoice || null;
    return sourceInvoiceOptions.find((invoice) => String(invoice?._id || invoice?.sourceInvoiceId || "") === String(sourceInvoiceId)) || null;
  }, [noteType, selectedInvoiceItem, sourceInvoiceId, sourceInvoiceOptions]);

  useEffect(() => {
    if (noteType === "DEBIT_NOTE") {
      if (!selectedInvoiceItem) return;
      setSourceInvoiceId(String(selectedInvoiceItem.anchorInvoiceId || ""));
      setCategory(String(selectedInvoiceItem.category || ""));
      const sourceAccountId =
        selectedInvoiceItem?.anchorInvoice?.chartAccount?._id ||
        selectedInvoiceItem?.anchorInvoice?.chartAccount ||
        "";
      setChartAccountId(sourceAccountId ? String(sourceAccountId) : "");
      return;
    }

    if (!sourceInvoiceId) return;
    const exists = sourceInvoiceOptions.some(
      (invoice) => String(invoice?._id || invoice?.sourceInvoiceId || "") === String(sourceInvoiceId)
    );
    if (!exists) setSourceInvoiceId("");
  }, [noteType, selectedInvoiceItem, sourceInvoiceId, sourceInvoiceOptions]);

  useEffect(() => {
    if (!selectedSourceInvoice) return;
    setCategory(String(selectedSourceInvoice.category || ""));
    const sourceAccountId = selectedSourceInvoice?.chartAccount?._id || selectedSourceInvoice?.chartAccount || "";
    if (sourceAccountId) setChartAccountId(String(sourceAccountId));
  }, [selectedSourceInvoice]);

  useEffect(() => {
    setTenantId("");
    setSourceInvoiceId("");
    setInvoiceItemSelection("");
    setChargeItemSearch("");
    setAmount("");
    setDescription("");
  }, [propertyId, noteType]);

  useEffect(() => {
    setSourceInvoiceId("");
    setInvoiceItemSelection("");
    setChargeItemSearch("");
    setAmount("");
    setDescription("");
  }, [tenantId]);

  const filteredNotes = useMemo(() => {
    const query = String(effectiveFilters.search || "").trim().toLowerCase();
    return notes.filter((note) => {
      if (isLocked && String(note.noteType || "").toUpperCase() !== "DEBIT_NOTE") return false;
      if (isLocked && String(note.metadata?.billItemKey || "").trim() !== lockedBillItemKey) return false;
      if (effectiveFilters.noteType && String(note.noteType || "").toUpperCase() !== String(effectiveFilters.noteType)) return false;
      if (effectiveFilters.propertyId && resolvePropertyId(note) !== String(effectiveFilters.propertyId)) return false;
      if (effectiveFilters.tenantId && resolveTenantId(note) !== String(effectiveFilters.tenantId)) return false;
      if ((effectiveFilters.tenantScope || "active") !== "all") {
        const noteTenant = note?.tenant && typeof note.tenant === "object" ? note.tenant : tenantMap.get(resolveTenantId(note));
        if (!tenantMatchesScope(noteTenant, effectiveFilters.tenantScope || "active")) return false;
      }
      if (effectiveFilters.status === "active" && !isActiveNote(note)) return false;
      if (effectiveFilters.status === "reversed" && String(note?.status || "").toLowerCase() !== "reversed") return false;
      if (effectiveFilters.status === "all") {
        // keep all
      }
      if (!query) return true;
      const haystack = [
        note?.noteNumber,
        note?.sourceInvoiceNumber,
        note?.category,
        note?.description,
        note?.tenant?.name,
        note?.tenantName,
        resolvePropertyName(note, propertyMap),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    }).sort((a, b) =>
      // Unit ascending (natural/numeric), then note date ascending (missing dates sort
      // last; uses the same noteDate → invoiceDate → createdAt fallback chain the row
      // itself displays), then note/invoice number, then the row's own unique _id — so
      // genuine ties (same unit + same date + same number) still resolve to a fully
      // deterministic, stable order rather than falling back to incoming array order.
      String(resolveUnitName(a, tenantMap) || "").localeCompare(
        String(resolveUnitName(b, tenantMap) || ""),
        undefined,
        { numeric: true, sensitivity: "base" }
      )
      || (dateSortValue(a?.noteDate || a?.invoiceDate || a?.createdAt) - dateSortValue(b?.noteDate || b?.invoiceDate || b?.createdAt))
      || String(a?.noteNumber || a?.invoiceNumber || "").localeCompare(String(b?.noteNumber || b?.invoiceNumber || ""), undefined, { numeric: true, sensitivity: "base" })
      || String(a?._id || "").localeCompare(String(b?._id || ""))
    );
  }, [notes, effectiveFilters, isLocked, lockedBillItemKey, propertyMap, tenantMap]);

  const totalPages = Math.max(1, Math.ceil(filteredNotes.length / pageSize));
  const safeCurrentPage = Math.min(currentPage, totalPages);
  const startIndex = filteredNotes.length === 0 ? 0 : (safeCurrentPage - 1) * pageSize;
  const endIndex = startIndex + pageSize;
  const paginatedNotes = filteredNotes.slice(startIndex, endIndex);

  useChangeEffect(() => {
    setCurrentPage(1);
  }, [filters.search, filters.propertyId, filters.tenantId, filters.tenantScope, filters.noteType, filters.status]);

  useEffect(() => {
    if (filteredNotes.length > 0 && currentPage !== safeCurrentPage) setCurrentPage(safeCurrentPage); // not while (re)loading: an empty list would reset the remembered page
  }, [currentPage, safeCurrentPage, filteredNotes.length, setCurrentPage]);

  const toggleNoteSelect = (id) => {
    setSelectedNotes((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };
  const toggleSelectAllNotes = () => {
    const allIds = paginatedNotes.map((n) => String(n._id));
    const allSelected = allIds.length > 0 && allIds.every((id) => selectedNotesSet.has(id));
    setSelectedNotes(allSelected ? [] : allIds);
  };
  const summaryCards = useMemo(() => {
    const activeNotes = filteredNotes.filter(isActiveNote);
    const reversedNotes = filteredNotes.filter(
      (item) => String(item?.status || "").toLowerCase() === "reversed"
    );
    const activeValue = activeNotes.reduce((sum, item) => sum + Number(item?.amount || 0), 0);
    const totalValue = filteredNotes.reduce((sum, item) => sum + Number(item?.amount || 0), 0);

    return {
      totalCount: filteredNotes.length,
      activeCount: activeNotes.length,
      reversedCount: reversedNotes.length,
      activeValue,
      totalValue,
    };
  }, [filteredNotes]);

  // ── Memoised option arrays (prevent re-allocation on every render) ──────────
  const propertySelectOptions = useMemo(
    () => properties.map((p) => ({ value: p._id, label: p.propertyName || p.propertyCode || "Unnamed Property" })),
    [properties]
  );

  const filterTenantOptions = useMemo(
    () => filterScopedTenants.map((t) => buildTenantOption(t)),
    [filterScopedTenants]
  );

  const modalTenantOptions = useMemo(
    () => propertyScopedTenants.map((tenant) => buildTenantOption(tenant)),
    [propertyScopedTenants]
  );


  const debitItemSelectOptions = useMemo(
    () => filteredDebitInvoiceItemOptions.map((item) => ({
      value: item.key,
      label: `${item.label} | ${humanizeCategory(item.category)} | ${item.anchorInvoice?.invoiceNumber || "Standalone"}`,
    })),
    [filteredDebitInvoiceItemOptions]
  );

  const chargeTypeOptions = useMemo(
    () => chargeTypes.map((item) => ({ value: item.value, label: item.label })),
    [chargeTypes]
  );

  const postingAccountOptions = useMemo(
    () => postingAccounts.map((account) => ({ value: account._id, label: `${account.code} - ${account.name}` })),
    [postingAccounts]
  );

  const [creditApplied, setCreditApplied] = useState({});
  const creditTotal = sourceInvoiceOptions.reduce((sum, invoice) => sum + Number(creditApplied[String(invoice._id)] || 0), 0);
  const [debitLines, setDebitLines] = useState([{ id: 1, itemKey: "", amount: "", description: "" }]);
  const addDebitLine = () => setDebitLines((prev) => [...prev, { id: Date.now() + Math.random(), itemKey: "", amount: "", description: "" }]);
  const updateDebitLine = (id, patch) => setDebitLines((prev) => prev.map((line) => (line.id === id ? { ...line, ...patch } : line)));
  const removeDebitLine = (id) => setDebitLines((prev) => (prev.length > 1 ? prev.filter((line) => line.id !== id) : prev));

  const resetModalForm = () => {
    setCreditApplied({});
    setDebitLines([{ id: Date.now(), itemKey: "", amount: "", description: "" }]);
    setPropertyId("");
    setTenantScope("active");
    setTenantId("");
    setSourceInvoiceId("");
    setInvoiceItemSelection("");
    setChargeItemSearch("");
    setAmount("");
    setCategory("");
    setDescription("");
    setNoteDate(todayInput());
    setChartAccountId("");
  };

  const handlePrintNotes = () => {
    printTabularList({
      title: lockedBillItemKey === "lease_fee" ? "Lease Fees" : "Debit & Credit Notes",
      company: currentCompany || {},
      summaryItems: [
        ["Notes", filteredNotes.length.toLocaleString()],
        ["Total amount", fmtAmountKE(filteredNotes.reduce((s, n) => s + Number(n.amount || 0), 0))],
        ["Outstanding", fmtAmountKE(filteredNotes.reduce((s, n) => s + Number(n?.balance ?? n?.outstanding ?? 0), 0))],
      ],
      columns: [
        { label: "Note #", value: (n) => n.noteNumber || n.invoiceNumber || "" },
        { label: termTenant, value: (n) => n?.tenant?.name || n?.tenantName || "-" },
        { label: "Property / Unit", value: (n) => `${resolvePropertyName(n, propertyMap)} · ${resolveUnitName(n, tenantMap)}` },
        { label: "Description", value: (n) => n.description || n.metadata?.billItemLabel || "" },
        { label: "Note Date", value: (n) => fmtDate(n.noteDate || n.invoiceDate || n.createdAt) },
        { label: "Source Invoice", value: (n) => n.sourceInvoiceNumber || n?.sourceInvoice?.invoiceNumber || "-" },
        { label: "Amount", align: "right", value: (n) => fmtAmountKE(n.amount) },
        { label: "Balance", align: "right", value: (n) => fmtAmountKE(Number(n?.balance ?? n?.outstanding ?? 0)) },
        { label: "Status", value: (n) => getNotePaymentLabel(n) },
      ],
      rows: filteredNotes,
      totalsRow: [
        `Total (${filteredNotes.length.toLocaleString()} records)`, "", "", "", "", "",
        fmtAmountKE(filteredNotes.reduce((s, n) => s + Number(n.amount || 0), 0)),
        fmtAmountKE(filteredNotes.reduce((s, n) => s + Number(n?.balance ?? n?.outstanding ?? 0), 0)),
        "",
      ],
    });
  };

  const addFormHome = lockedBillItemKey === "lease_fee" ? "/invoices/lease-fee" : "/invoices/notes";
  const closeAddForm = () => {
    if (newNotePage) navigate(addFormHome);
    else closeAddForm();
  };
  useEffect(() => {
    if (newNotePage) {
      resetModalForm();
      if (lockedBillItemKey) setNoteType("DEBIT_NOTE");
    }
    // the page mounts fresh for each new note
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openAddModal = () => {
    if (lockedBillItemKey === "lease_fee") {
      navigate("/invoices/lease-fee/new");
      return;
    }
    navigate(`/invoices/notes/new?type=${noteType === "CREDIT_NOTE" ? "credit" : "debit"}`);
  };

  const handleSave = async () => {
    if (!currentCompany?._id) return;

    const isCreditNote = noteType === "CREDIT_NOTE";

    if (!isCreditNote) {
      const lines = debitLines.map((line) => {
        const item = isLocked ? LEASE_FEE_CHARGE_ITEM : debitInvoiceItemOptions.find((option) => option.key === line.itemKey);
        // metadata carries the charge type's own tags (lease fee / other charge are the manager's,
        // late payment follows the penalty rule, which utility, which rent month) — without them the
        // server can't tell whose money the line is
        return item
          ? { category: item.category, description: [item.label, line.description.trim()].filter(Boolean).join(" — "), amount: Number(line.amount), metadata: item.metadata || {} }
          : null;
      });
      if (!propertyId || !tenantId) {
        toast.error("Property and tenant are required.");
        return;
      }
      if (!noteDate || new Date(noteDate) > new Date()) {
        toast.error("Enter a note date that is not in the future.");
        return;
      }
      if (lines.some((line) => !line || !(line.amount > 0))) {
        toast.error("Every debit line needs a charge item and a positive amount.");
        return;
      }
      try {
        setSaving(true);
        const created = await createTenantInvoiceNote(isLocked
          ? {
              business: currentCompany._id,
              noteType: "DEBIT_NOTE",
              tenantId,
              propertyId,
              noteDate,
              amount: lines[0].amount,
              category: LEASE_FEE_CHARGE_ITEM.category,
              description: lines[0].description,
              metadata: LEASE_FEE_CHARGE_ITEM.metadata,
            }
          : { business: currentCompany._id, noteType: "DEBIT_NOTE", tenantId, propertyId, noteDate, lines });
        toast.success(created?.message || created?.data?.message || "Debit note created successfully.");
        closeAddForm();
        resetModalForm();
        clearInvoiceNotesDraft();
        await loadData({ force: true });
        window.dispatchEvent(new Event("invoicesUpdated"));
      } catch (error) {
        toast.error(error?.response?.data?.error || error?.response?.data?.message || error.message || "Failed to create note");
      } finally {
        setSaving(false);
      }
      return;
    }

    const creditLines = sourceInvoiceOptions
      .map((invoice) => ({ sourceInvoice: String(invoice._id), amount: Number(creditApplied[String(invoice._id)] || 0) }))
      .filter((line) => line.amount > 0);

    if (!propertyId || !tenantId) {
      toast.error("Property and tenant are required.");
      return;
    }
    if (!noteDate || new Date(noteDate) > new Date()) {
      toast.error("Enter a note date that is not in the future.");
      return;
    }
    if (!creditLines.length) {
      toast.error("Apply an amount to at least one open invoice.");
      return;
    }
    const overApplied = sourceInvoiceOptions.find(
      (invoice) => Number(creditApplied[String(invoice._id)] || 0) > Number(invoice.remainingCreditableAmount || 0) + 0.005
    );
    if (overApplied) {
      toast.error(`Credit for ${overApplied.invoiceNumber} exceeds its remaining creditable amount.`);
      return;
    }

    try {
      setSaving(true);
      await createTenantInvoiceNote({
        business: currentCompany._id,
        noteType: "CREDIT_NOTE",
        tenantId,
        propertyId,
        noteDate,
        lines: creditLines,
        description: description.trim() || undefined,
      });
      toast.success("Credit note created successfully.");
      closeAddForm();
      resetModalForm();
      clearInvoiceNotesDraft();
      await loadData({ force: true });
      window.dispatchEvent(new Event("invoicesUpdated"));
    } catch (error) {
      toast.error(error?.response?.data?.error || error?.response?.data?.message || error.message || "Failed to create note");
    } finally {
      setSaving(false);
    }

  };

  const handleReverseNote = useCallback((note) => {
    const noteId = String(note?._id || "");
    if (!noteId) return;
    setReverseNoteModal({ open: true, note, reason: "", loading: false });
  }, []);

  const handleReverseNoteConfirm = async () => {
    const { note, reason } = reverseNoteModal;
    const noteId = String(note?._id || "");
    setReverseNoteModal((prev) => ({ ...prev, loading: true }));
    try {
      setBusyNoteId(noteId);
      await deleteTenantInvoiceNote(noteId, { business: currentCompany?._id, reason });
      toast.success(`${String(note?.noteType || "").toUpperCase() === "CREDIT_NOTE" ? "Credit" : "Debit"} note reversed successfully.`);
      setReverseNoteModal({ open: false, note: null, reason: "", loading: false });
      await loadData({ force: true });
      window.dispatchEvent(new Event("invoicesUpdated"));
    } catch (error) {
      toast.error(error?.response?.data?.error || error?.response?.data?.message || "Failed to reverse invoice note");
      setReverseNoteModal((prev) => ({ ...prev, loading: false }));
    } finally {
      setBusyNoteId("");
    }
  };

  const canReverseNote = useCallback((note) => isActiveNote(note), []);

  const resetWorkspaceFilters = () => {
    setFilters({
      propertyId: "",
      tenantId: "",
      tenantScope: "active",
      noteType,
      search: "",
      status: "active",
    });
  };

  const handleSearchFilters = () => {
    setCurrentPage(1);
  };

  // useCallback-stabilized so they don't defeat MilikTable's own React.memo — every closed-over
  // value here is module-level/stable, a useMemo'd Map, a useState setter, or already a
  // useCallback above.
  const renderNoteRow = useCallback((note) => {
    const statusLabel = getNotePaymentLabel(note);
    const notePaid = Number(note?.amountPaid ?? note?.paidAmount ?? note?.metadata?.amountPaid ?? 0);
    const noteBalance = Number(note?.balance ?? note?.outstanding ?? note?.metadata?.balance ?? 0);
    return (
      <>
        <td className="px-3 py-1.5 border-r border-gray-100">
          <p className="font-semibold text-blue-700">{note.noteNumber || note.invoiceNumber}</p>
        </td>
        <td className="px-3 py-1.5 border-r border-gray-100 font-semibold text-slate-900">{note?.tenant?.name || note?.tenantName || "-"}</td>
        <td className="px-3 py-1.5 border-r border-gray-100 font-semibold text-slate-900">
          {resolvePropertyName(note, propertyMap)}
          <span className="ml-1.5 font-normal text-slate-500">· {resolveUnitName(note, tenantMap)}</span>
        </td>
        <td className="px-3 py-1.5 border-r border-gray-100 text-orange-700">{note.description || note.metadata?.billItemLabel || `${humanizeCategory(note.noteType || note.documentType)} - ${humanizeCategory(note.category || "Charge")}`}</td>
        <td className="px-3 py-1.5 border-r border-gray-100 text-center text-slate-700">{fmtDate(note.noteDate || note.invoiceDate || note.createdAt)}</td>
        <td className="px-3 py-1.5 border-r border-gray-100 text-center text-slate-700">{note.sourceInvoiceNumber || note?.sourceInvoice?.invoiceNumber || "-"}</td>
        <td className="px-3 py-1.5 border-r border-gray-100 text-right font-semibold text-slate-900 tabular-nums">{fmtAmountKE(note.amount)}</td>
        <td className="px-3 py-1.5 border-r border-gray-100 text-right font-semibold tabular-nums">
          {notePaid > 0.005 ? <span className="text-emerald-700">{fmtAmountKE(notePaid)}</span> : <span className="text-slate-400">—</span>}
        </td>
        <td className="px-3 py-1.5 border-r border-gray-100 text-right font-bold tabular-nums">
          {noteBalance > 0.005 ? <span className="text-red-600">{fmtAmountKE(noteBalance)}</span> : <span className="text-slate-400">—</span>}
        </td>
        <td className="px-3 py-1.5 border-r border-gray-100 text-center">
          <span className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ${INV_STATUS_BADGE[statusLabel] || INV_STATUS_BADGE_DEFAULT}`}>{statusLabel}</span>
        </td>
      </>
    );
  }, [propertyMap, tenantMap]);

  const renderNoteExpanded = useCallback((note) => {
    const paymentState = { label: getNotePaymentLabel(note), className: INV_STATUS_BADGE[getNotePaymentLabel(note)] || INV_STATUS_BADGE_DEFAULT };
    return (
      <div className="grid grid-cols-1 gap-3 text-xs md:grid-cols-4">
        <div>
          <span className="font-black uppercase tracking-[0.12em] text-emerald-700">Note Details</span>
          <p className="mt-1 font-semibold text-slate-900">{note.noteNumber || note.invoiceNumber}</p>
          <p className="text-slate-600">{fmtDate(note.noteDate || note.invoiceDate || note.createdAt)}</p>
          <p className="text-slate-600">{humanizeCategory(note.noteType || note.documentType)}</p>
        </div>
        <div>
          <span className="font-black uppercase tracking-[0.12em] text-blue-700">Source Invoice</span>
          <p className="mt-1 font-semibold text-slate-900">{note.sourceInvoiceNumber || note?.sourceInvoice?.invoiceNumber || "-"}</p>
          <p className="text-slate-600">{humanizeCategory(note.category || "-")}</p>
          <p className="font-semibold text-[#0B3B2E]">{formatCurrency(note.amount)}</p>
        </div>
        <div>
          <span className="font-black uppercase tracking-[0.12em] text-amber-700">{`${termTenant} & ${termProperty}`}</span>
          <p className="mt-1 font-semibold text-slate-900">{note?.tenant?.name || note?.tenantName || "-"}</p>
          <p className="text-slate-600">{resolvePropertyName(note, propertyMap)}</p>
          <p className="text-slate-600">{resolveUnitName(note, tenantMap)}</p>
        </div>
        <div>
          <span className="font-black uppercase tracking-[0.12em] text-violet-700">Description & Status</span>
          <p className="mt-1 text-slate-700">{note.description || note.metadata?.billItemLabel || `${humanizeCategory(note.noteType || note.documentType)} - ${humanizeCategory(note.category || "Charge")}`}</p>
          <p className="mt-1 flex flex-wrap gap-1">
            <span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold uppercase ${getStatusChip(note?.status)}`}>{note?.status || "posted"}</span>
            <span className={`inline-flex rounded px-2 py-0.5 text-[10px] font-semibold ${paymentState.className}`}>{paymentState.label}</span>
          </p>
        </div>
      </div>
    );
  }, [termTenant, termProperty, propertyMap, tenantMap]);

  const renderNoteActions = useCallback((note) => {
    const noteId = String(note._id);
    return (
      <div className="inline-flex items-center gap-1">
        <button type="button" onClick={() => downloadNotePdf(noteId, { preview: true })} className="rounded p-1 text-[#0B3B2E] hover:bg-slate-100" title="Print note">
          <FaPrint size={12} />
        </button>
        {canReverseNote(note) ? (
          <button type="button" onClick={() => handleReverseNote(note)} disabled={busyNoteId === noteId} className="rounded p-1 text-amber-600 hover:bg-amber-50 hover:text-amber-800 disabled:cursor-not-allowed disabled:opacity-40" title={String(note?.noteType || "").toUpperCase() === "DEBIT_NOTE" ? "Reverse this debit note only if it is still unpaid" : "Reverse this credit note and restore the source invoice amount"}>
            <FaUndo size={12} />
          </button>
        ) : (
          <span className="inline-flex cursor-not-allowed rounded p-1 text-slate-300" title={String(note?.status || "").toLowerCase() === "reversed" ? "Already reversed" : "Cannot reverse a cancelled note"}>
            <FaUndo size={12} />
          </span>
        )}
      </div>
    );
  }, [busyNoteId, canReverseNote, handleReverseNote]);

  return (
    <DashboardLayout lockContentScroll>
      {!newNotePage && (
      <div className="h-[calc(100dvh-152px)] max-h-[calc(100dvh-152px)] overflow-hidden bg-gradient-to-br from-slate-50 via-white to-slate-100 p-1 sm:p-2">
        <div className="mx-auto flex h-full w-full max-w-none flex-col overflow-hidden">
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">

            <ListToolbar>
              <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Notes: {filteredNotes.length}</span>
              <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Active: {formatCurrency(summaryCards.activeValue)}</span>
              <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Total: {formatCurrency(summaryCards.totalValue)}</span>
              {selectedNotes.length > 0 && <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">{selectedNotes.length} selected</span>}
              {!isLocked && <ListToolbar.Divider />}
              {!isLocked && (
                <ListToolbar.Button
                  variant={filters.noteType === "CREDIT_NOTE" ? "primary" : "outline"}
                  onClick={() => { setNoteType("CREDIT_NOTE"); setFilters((prev) => ({ ...prev, noteType: "CREDIT_NOTE" })); const p = new URLSearchParams(searchParams); p.set("type", "credit"); setSearchParams(p, { replace: true }); }}
                >Credit Notes</ListToolbar.Button>
              )}
              {!isLocked && (
                <ListToolbar.Button
                  variant={filters.noteType === "DEBIT_NOTE" ? "primary" : "outline"}
                  onClick={() => { setNoteType("DEBIT_NOTE"); setFilters((prev) => ({ ...prev, noteType: "DEBIT_NOTE" })); const p = new URLSearchParams(searchParams); p.set("type", "debit"); setSearchParams(p, { replace: true }); }}
                >Debit Notes</ListToolbar.Button>
              )}
              <ListToolbar.Divider />
              <ListToolbar.Input width="w-36" type="text" value={filters.search} onChange={setFilter("search")} placeholder="Search…" />
              <AppSelect
                value={filters.propertyId}
                onChange={(v) => setFilters((prev) => ({ ...prev, propertyId: v ?? "", tenantId: "" }))}
                options={propertySelectOptions}
                placeholder="Property"
                searchable
                clearable
                compact
              />
              <AppSelect
                value={filters.tenantScope || "active"}
                onChange={(v) => setFilters((prev) => ({ ...prev, tenantScope: v ?? "active", tenantId: "" }))}
                options={[
                  { value: "active", label: "Active" },
                  { value: "terminated", label: "Terminated" },
                  { value: "all", label: `All ${termTenants}` },
                ]}
                compact
              />
              <AppSelect
                value={filters.tenantId}
                onChange={(v) => setFilters((prev) => ({ ...prev, tenantId: v ?? "" }))}
                options={filterTenantOptions}
                placeholder={termTenant}
                searchable
                clearable
                compact
              />
              <AppSelect
                value={filters.status}
                onChange={(v) => setFilters((prev) => ({ ...prev, status: v ?? "" }))}
                options={[
                  { value: "active", label: "Active" },
                  { value: "reversed", label: "Reversed" },
                  { value: "all", label: "All" },
                ]}
                compact
              />
              <ListToolbar.Button icon={FaSearch} onClick={handleSearchFilters}>Search</ListToolbar.Button>
              <ListToolbar.Button icon={FaRedoAlt} variant="outline" onClick={resetWorkspaceFilters}>Reset</ListToolbar.Button>
              <ListToolbar.Button variant="outline" onClick={() => loadData({ force: true })}>Refresh</ListToolbar.Button>
              <ListToolbar.Button icon={FaPlus} onClick={openAddModal}>{lockedBillItemKey === "lease_fee" ? "Add Lease Fee" : "Add Note"}</ListToolbar.Button>
              <ListToolbar.Button icon={FaUpload} onClick={() => setShowImportModal(true)}>Import</ListToolbar.Button>
              <ListToolbar.Button icon={FaPrint} variant="outline" onClick={handlePrintNotes} disabled={filteredNotes.length === 0}>Print</ListToolbar.Button>
              <ListToolbar.Button
                onClick={() => setCommunicationModal({ contextType: "tenant_bulk", recordIds: selectedNoteTenantIds, title: `Notify ${selectedNoteTenantIds.length} ${termTenant}${selectedNoteTenantIds.length !== 1 ? "s" : ""}`, subtitle: "Send credit/debit note notification via SMS.", allowedChannels: ["sms", "email"], defaultChannel: "sms" })}
                disabled={selectedNoteTenantIds.length === 0}
                title={selectedNotes.length === 0 ? `Select notes to SMS ${termTenants}` : `SMS ${selectedNoteTenantIds.length} ${termTenant}${selectedNoteTenantIds.length !== 1 ? "s" : ""}`}
              >SMS</ListToolbar.Button>
              <ListToolbar.Button
                onClick={() => setCommunicationModal({ contextType: "tenant_bulk", recordIds: selectedNoteTenantIds, title: `Email ${selectedNoteTenantIds.length} ${termTenant}${selectedNoteTenantIds.length !== 1 ? "s" : ""}`, subtitle: "Send credit/debit note notification via email.", allowedChannels: ["email"], defaultChannel: "email" })}
                disabled={selectedNoteTenantIds.length === 0}
                title={selectedNotes.length === 0 ? `Select notes to email ${termTenants}` : `Email ${selectedNoteTenantIds.length} ${termTenant}${selectedNoteTenantIds.length !== 1 ? "s" : ""}`}
              >Email</ListToolbar.Button>
            </ListToolbar>

            {/* ── TABLE ── */}
            <MilikTable
              columns={[
                { label: "Note #", width: "9%" },
                { label: termTenant, width: "13%" },
                { label: `${termProperty} / ${termUnit}`, width: "14%" },
                { label: "Description", width: "17%" },
                { label: "Note Date", align: "center", width: "7%" },
                { label: "Source Invoice", align: "center", width: "9%" },
                { label: "Amount", align: "right", width: "8%" },
                { label: "Paid", align: "right", width: "7%" },
                { label: "Balance", align: "right", width: "8%" },
                { label: "Status", align: "center", width: "7%" },
              ]}
              rows={paginatedNotes}
              rowKey="_id"
              loading={loading && notes.length === 0}
              empty="No invoice notes found. Adjust filters or add a new note."
              checkboxes
              allChecked={paginatedNotes.length > 0 && paginatedNotes.every((n) => selectedNotesSet.has(String(n._id)))}
              someChecked={paginatedNotes.some((n) => selectedNotesSet.has(String(n._id)))}
              onCheckAll={toggleSelectAllNotes}
              isChecked={(note) => selectedNotesSet.has(String(note._id))}
              onCheckRow={(note) => toggleNoteSelect(String(note._id))}
              onRowClick={(note) => toggleNoteSelect(String(note._id))}
              isSelected={(note) => selectedNotesSet.has(String(note._id))}
              renderRow={renderNoteRow}
              renderExpanded={renderNoteExpanded}
              renderActions={renderNoteActions}
            />

            {/* ── FOOTER PAGINATION ── */}
            <PaginationBar
              page={safeCurrentPage}
              pages={totalPages}
              total={filteredNotes.length}
              pageSize={pageSize}
              onPageChange={setCurrentPage}
              onPageSizeChange={(n) => { setPageSize(n); setCurrentPage(1); }}
              loading={false}
              label="notes"
            />
          </div>
        </div>
      </div>
      )}

      {(newNotePage || showAddModal) ? (
          <div className={newNotePage ? "min-h-full" : "fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4"}>
            <div className={`${newNotePage ? "w-full" : "max-h-[92vh] w-full max-w-4xl"} overflow-hidden border border-slate-300 bg-white shadow-xl`}>
              <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-2.5 py-1.5">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Add invoice note</p>
                  <h3 className="text-[11px] font-black uppercase tracking-wide text-slate-800">{lockedBillItemKey === "lease_fee" ? "Lease Fee" : noteType === "CREDIT_NOTE" ? "Credit Note" : "Debit Note"}</h3>
                </div>
                <button onClick={() => !saving && closeAddForm()} className="text-slate-500 transition-colors hover:text-slate-900">
                  <FaTimes />
                </button>
              </div>

              <div className={`${newNotePage ? "" : "max-h-[calc(92vh-78px)] "}overflow-y-auto p-2.5`}>
                <div className="grid gap-x-3 gap-y-2 md:grid-cols-2 xl:grid-cols-3">
                  <label className="block space-y-1 text-xs font-bold text-slate-900">
                    <span>{termProperty}</span>
                    <AppSelect
                      value={propertyId}
                      onChange={(v) => setPropertyId(v ?? "")}
                      options={propertySelectOptions}
                      placeholder="Select property"
                      searchable
                      size="sm"
                    />
                  </label>

                  <label className="block space-y-1 text-xs font-bold text-slate-900">
                    <span className="flex items-center justify-between">
                      <span>{termTenant}</span>
                      <span className="inline-flex cursor-pointer items-center gap-1.5 text-[10px] font-semibold text-slate-500">
                        <input
                          type="checkbox"
                          checked={tenantScope === "all"}
                          onChange={(e) => setTenantScope(e.target.checked ? "all" : "active")}
                          disabled={!propertyId}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-[#0B3B2E] focus:ring-[#0B3B2E]/30"
                        />
                        Include terminated
                      </span>
                    </span>
                    <AppSelect
                      value={tenantId}
                      onChange={(v) => setTenantId(v ?? "")}
                      options={modalTenantOptions}
                      placeholder={propertyId ? `Select ${termTenant}` : `Select ${termProperty} first`}
                      searchable
                      disabled={!propertyId}
                      size="sm"
                    />
                  </label>

                  <label className="block space-y-1 text-xs font-bold text-slate-900">
                    <span>Date</span>
                    <input type="date" value={noteDate} onChange={(e) => setNoteDate(e.target.value)} className="h-7 w-full border border-slate-300 bg-white px-2.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20" />
                  </label>

                  <label className="block space-y-1 text-xs font-bold text-slate-900">
                    <span>Description</span>
                    <input type="text" value={description} onChange={(e) => setDescription(e.target.value)} className="h-7 w-full border border-slate-300 bg-white px-2.5 text-xs normal-case text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20" />
                  </label>

                  {noteType === "CREDIT_NOTE" ? (
                    <div className="md:col-span-3 border border-slate-200">
                      <div className="grid grid-cols-[2fr_1.5fr_1fr_1fr_1fr_1fr] gap-x-3 border-b border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] font-bold text-slate-600">
                        <span>Invoice</span>
                        <span>Charge type</span>
                        <span>Invoice date</span>
                        <span className="text-right">Invoice amount</span>
                        <span className="text-right">Remaining credit</span>
                        <span className="text-right">Apply credit</span>
                      </div>
                      {!tenantId ? (
                        <p className="text-xs text-slate-500">Select a tenant to see open invoices.</p>
                      ) : sourceInvoiceOptions.length === 0 ? (
                        <p className="text-xs text-slate-500">No open invoices for this tenant.</p>
                      ) : (
                        sourceInvoiceOptions.map((invoice) => {
                          const id = String(invoice._id);
                          const remaining = Number(invoice.remainingCreditableAmount ?? 0);
                          const applied = Number(creditApplied[id] || 0);
                          const over = applied > remaining + 0.005;
                          return (
                            <div key={id} className="grid grid-cols-[2fr_1.5fr_1fr_1fr_1fr_1fr] items-center gap-x-3 border-b border-slate-200 px-2 py-1.5 text-xs">
                              <span className="font-semibold text-slate-900">{invoice.invoiceNumber || "-"}</span>
                              <span className="text-slate-700">{humanizeCategory(invoice.category)}</span>
                              <span className="text-slate-700">{fmtDate(invoice.invoiceDate)}</span>
                              <span className="text-right tabular-nums text-slate-700">{formatCurrency(invoice.amount)}</span>
                              <span className="text-right tabular-nums text-slate-900">{formatCurrency(remaining)}</span>
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={creditApplied[id] ?? ""}
                                onChange={(e) => setCreditApplied((prev) => ({ ...prev, [id]: e.target.value }))}
                                className={`h-7 w-full border bg-white px-2.5 text-right text-xs text-slate-900 outline-none transition focus:ring-1 focus:ring-[#0B3B2E]/20 ${over ? "border-red-400" : "border-slate-300 focus:border-[#0B3B2E]"}`}
                              />
                            </div>
                          );
                        })
                      )}
                      <div className="flex items-center justify-end bg-slate-50 px-2 py-1.5">
                        <span className="text-xs font-bold text-slate-900">Total credit: {formatCurrency(creditTotal)}</span>
                      </div>
                    </div>
                  ) : (
                    <div className="md:col-span-3 space-y-2">
                      <div className="grid grid-cols-[2fr_1fr_2fr_auto] gap-x-3 text-[11px] font-bold text-slate-500">
                        <span>Charge Item</span>
                        <span>Amount</span>
                        <span>Description</span>
                        <span />
                      </div>
                      {debitLines.map((line) => (
                        <div key={line.id} className="grid grid-cols-[2fr_1fr_2fr_auto] items-center gap-x-3">
                          {isLocked ? (
                            <span className="text-xs font-bold text-slate-900">Lease fee</span>
                          ) : (
                          <AppSelect
                            value={line.itemKey}
                            onChange={(v) => updateDebitLine(line.id, { itemKey: v ?? "" })}
                            options={debitItemSelectOptions}
                            placeholder={tenantId ? "Select charge item" : "Select tenant first"}
                            disabled={!tenantId}
                            searchable
                            size="sm"
                          />
                          )}
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={line.amount}
                            onChange={(e) => updateDebitLine(line.id, { amount: e.target.value })}
                            className="h-7 w-full border border-slate-300 bg-white px-2.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                          />
                          <input
                            type="text"
                            value={line.description}
                            onChange={(e) => updateDebitLine(line.id, { description: e.target.value })}
                            placeholder="Optional"
                            className="h-7 w-full border border-slate-300 bg-white px-2.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20"
                          />
                          <button
                            type="button"
                            onClick={() => removeDebitLine(line.id)}
                            disabled={debitLines.length === 1}
                            className="h-7 px-2 text-xs font-bold text-red-600 hover:underline disabled:opacity-40"
                          >
                            Remove
                          </button>
                        </div>
                      ))}
                      <div className="flex items-center justify-between">
                        {!isLocked && (
                        <button
                          type="button"
                          onClick={addDebitLine}
                          disabled={!tenantId}
                          className="h-7 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        >
                          Add line
                        </button>
                        )}
                        <span className="text-xs font-bold text-slate-900">
                          Total: {formatCurrency(debitLines.reduce((sum, line) => sum + Number(line.amount || 0), 0))}
                        </span>
                      </div>
                    </div>
                  )}


                </div>

                {selectedSourceInvoice ? (() => {
                  const remainingCreditable = Number(selectedSourceInvoice.remainingCreditableAmount ?? 0);
                  const enteredAmount = Number(amount || 0);
                  const remainingAfterNote = remainingCreditable - enteredAmount;
                  const overCrediting = noteType === "CREDIT_NOTE" && enteredAmount > 0 && remainingAfterNote < -0.009;
                  return (
                    <div className={`mt-2 border px-2.5 py-2 text-xs ${overCrediting ? "border-red-300 bg-red-50 text-red-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
                      <p><span className="font-semibold">{noteType === "CREDIT_NOTE" ? "Source Invoice" : "Linked Invoice"}:</span> {selectedSourceInvoice.invoiceNumber}</p>
                      <p><span className="font-semibold">{termProperty}:</span> {resolvePropertyName(selectedSourceInvoice, propertyMap)}</p>
                      <p><span className="font-semibold">Original Amount:</span> {formatCurrency(selectedSourceInvoice.amount)}</p>
                      {noteType === "CREDIT_NOTE" ? (
                        <>
                          <p><span className="font-semibold">Remaining Creditable (before this note):</span> {formatCurrency(remainingCreditable)}</p>
                          {enteredAmount > 0 && (
                            <p>
                              <span className="font-semibold">Remaining After This Note:</span>{" "}
                              {formatCurrency(Math.max(remainingAfterNote, 0))}
                              {overCrediting && (
                                <span className="ml-2 font-bold">
                                  — exceeds remaining creditable by {formatCurrency(Math.abs(remainingAfterNote))}
                                </span>
                              )}
                            </p>
                          )}
                        </>
                      ) : null}
                    </div>
                  );
                })() : null}
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-white px-3 py-2">
                <button type="button" onClick={() => closeAddForm()} className="h-7 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50">
                  Cancel
                </button>
                <button type="button" onClick={handleSave} disabled={saving} className="flex h-7 items-center gap-1.5 bg-[#0B3B2E] px-3 text-xs font-black text-white hover:bg-[#0A3127] disabled:cursor-not-allowed disabled:opacity-60">
                  <FaSave /> {saving ? "Saving..." : `Save ${noteType === "CREDIT_NOTE" ? "Credit" : "Debit"} Note`}
                </button>
              </div>
            </div>
          </div>
        ) : null}

      <CommunicationComposerModal
        open={Boolean(communicationModal)}
        onClose={() => setCommunicationModal(null)}
        businessId={currentCompany?._id || ""}
        contextType={communicationModal?.contextType || "tenant_bulk"}
        recordIds={communicationModal?.recordIds || []}
        title={communicationModal?.title || "Send Notification"}
        subtitle={communicationModal?.subtitle || "Preview and send credit/debit note notification."}
        allowedChannels={communicationModal?.allowedChannels || ["sms", "email"]}
        defaultChannel={communicationModal?.defaultChannel || "sms"}
      />

      {reverseNoteModal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 backdrop-blur-[2px] px-4">
          <div className="bg-white shadow-2xl w-full max-w-md overflow-hidden border border-slate-200">
            <div className="bg-[#0B3B2E] px-6 py-4 flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center bg-white/15">
                <FaUndo className="text-white text-sm" />
              </div>
              <div>
                <h2 className="text-sm font-black uppercase tracking-wide text-white">
                  Reverse {String(reverseNoteModal.note?.noteType || "").toUpperCase() === "CREDIT_NOTE" ? "Credit" : "Debit"} Note
                </h2>
                <p className="text-white/60 text-xs mt-0.5">{reverseNoteModal.note?.noteNumber || ""}</p>
              </div>
            </div>
            <div className="px-6 py-5 space-y-4">
              <div className="flex items-start gap-3 rounded-lg bg-amber-50 border border-amber-200 px-4 py-3">
                <FaRedoAlt className="text-amber-500 mt-0.5 shrink-0" />
                <p className="text-sm text-amber-800">This will reverse the note and post offsetting ledger entries. This action cannot be undone.</p>
              </div>
              <div className="space-y-1.5">
                <label className="block text-[10px] font-black uppercase tracking-wide text-slate-500">Reason (optional)</label>
                <textarea
                  rows={3}
                  autoFocus
                  className="w-full resize-none border border-slate-300 bg-slate-50 px-3 py-2.5 text-sm normal-case text-slate-800 placeholder-slate-400 focus:border-[#0B3B2E] focus:outline-none focus:ring-2 focus:ring-[#0B3B2E]/20"
                  placeholder="Add an optional reason for the audit trail…"
                  value={reverseNoteModal.reason}
                  onChange={(e) => setReverseNoteModal((prev) => ({ ...prev, reason: e.target.value }))}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleReverseNoteConfirm(); } }}
                  disabled={reverseNoteModal.loading}
                />
              </div>
            </div>
            <div className="px-6 pb-5 flex justify-end gap-3">
              <button onClick={() => setReverseNoteModal({ open: false, note: null, reason: "", loading: false })} disabled={reverseNoteModal.loading} className="border border-slate-300 bg-white px-4 py-2 text-sm font-medium uppercase tracking-wide text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-50">Cancel</button>
              <button onClick={handleReverseNoteConfirm} disabled={reverseNoteModal.loading} className="bg-red-600 hover:bg-red-700 px-5 py-2 text-sm font-semibold uppercase tracking-wide text-white transition-colors disabled:opacity-60 flex items-center gap-2">
                {reverseNoteModal.loading ? <><MilikLoader size="xs" />Reversing…</> : <><FaUndo className="text-xs" />Confirm Reversal</>}
              </button>
            </div>
          </div>
        </div>
      )}

      <ImportModal
        isOpen={showImportModal}
        onClose={() => setShowImportModal(false)}
        title="Import Credit & Debit Notes from Excel"
        entityName="note"
        parseFile={parseInvoiceNotesExcel}
        downloadTemplate={downloadInvoiceNotesTemplate}
        submitColorClass="bg-[#F85A00] hover:bg-[#D94E00]"
        onImport={async (notes) => {
          const res = await bulkImportInvoiceNotes({ notes });
          const successful = Array.isArray(res?.data?.successful) ? res.data.successful : [];
          const failed = Array.isArray(res?.data?.failed) ? res.data.failed : [];
          if (successful.length > 0) {
            await loadData({ force: true });
          }
          return { successful, failed };
        }}
        getErrorRowLabel={(e) => e.data?.tenantName || e.data?.tenantCode}
        getFailureRowLabel={(f) => f.data?.tenantName || f.data?.tenantCode}
        previewCols={[
          { header: "Type", render: (r) => (
            <span className={`rounded px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wide ${r.noteType === "CREDIT_NOTE" ? "bg-blue-100 text-blue-700" : "bg-orange-100 text-orange-700"}`}>
              {r.noteType === "CREDIT_NOTE" ? "Credit" : "Debit"}
            </span>
          ) },
          { header: termTenant, render: (r) => (
            <div>
              <div className="font-semibold">{r.tenantName || r.tenantCode || "—"}</div>
              {r.tenantCode && r.tenantName && <div className="text-[10px] text-slate-400">{r.tenantCode}</div>}
            </div>
          ) },
          { header: "Category", render: (r) => <span className="capitalize">{String(r.category || "").toLowerCase().replace(/_/g, " ")}</span> },
          { header: "Amount (KES)", render: (r) => {
            const n = Number(r.amount || 0);
            return Number.isFinite(n) ? n.toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "-";
          } },
          { header: "Date", render: (r) => r.noteDate || "—" },
          { header: `Source ${termInvoice}`, render: (r) => r.sourceInvoiceNo || "—" },
          { header: "Narration", render: (r) => <span className="block max-w-[160px] truncate">{r.narration || "—"}</span> },
        ]}
      />
    </DashboardLayout>
  );
};

export default InvoiceNotes;
