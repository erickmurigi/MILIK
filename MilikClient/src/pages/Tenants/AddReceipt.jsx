import React, { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { useEntityCache } from "../../hooks/useEntityCache";
import { FaArrowLeft, FaSave } from "react-icons/fa";
import Spinner from "../../components/common/Spinner";
const inputClass = "h-7 w-full border border-slate-300 bg-white px-2.5 text-xs text-slate-900 outline-none transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20";
const labelClass = "mb-1 block text-xs font-bold text-slate-900";
import { useDispatch, useSelector } from "react-redux";
import {
  selectCurrentUser,
  selectCurrentCompany,
  selectAllProperties,
} from "../../redux/selectors";
import { selectCompanySettings, fetchCompanySettings } from "../../redux/companySettingsRedux";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "react-toastify";
import DashboardLayout from "../../components/Layout/DashboardLayout";
import AppSelect from "../../components/common/AppSelect";
import CurrencyInput from "../../components/common/CurrencyInput";
import { buildTenantOption, getTenantName } from "../../utils/tenantUtils";
import { createRentPayment, getTenantInvoices, getChartOfAccounts, downloadReceiptPdf } from "../../redux/apiCalls";
import { getProperties } from "../../redux/propertyRedux";
import { adminRequests } from "../../utils/requestMethods";
import { hasCompanyPermission } from "../../utils/permissions";
import { isSelfManagingLandlordCompany } from "../../utils/companyModules";
import { isCashbookAccount } from "../../utils/cashbookUtils";
import useScopedSessionDraft, { buildScopedDraftKey } from "../../hooks/useScopedSessionDraft";
import { useTerms } from "../../hooks/useTerm";
import { fmtDate } from "../../utils/dates";

const MILIK_GREEN = "bg-[#0B3B2E]";
const MILIK_GREEN_HOVER = "hover:bg-[#0A3127]";
const PREPAYMENT_OPTION_KEY = "__prepayment__";

const todayInput = () => new Date().toISOString().split("T")[0];

const ensureArray = (value) => {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.data)) return value.data;
  if (Array.isArray(value?.items)) return value.items;
  if (Array.isArray(value?.rows)) return value.rows;
  if (Array.isArray(value?.properties)) return value.properties;
  if (Array.isArray(value?.tenants)) return value.tenants;
  if (Array.isArray(value?.rentPayments)) return value.rentPayments;
  if (Array.isArray(value?.invoices)) return value.invoices;
  if (Array.isArray(value?.accounts)) return value.accounts;
  return [];
};


const getTenantPropertyId = (tenant) => {
  const propertyFromUnit = tenant?.unit?.property?._id || tenant?.unit?.property;
  const propertyDirect = tenant?.property?._id || tenant?.property;
  return propertyFromUnit || propertyDirect || "";
};

const normalizeLifecycleStatus = (value = "") =>
  String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");

const isArchivedRecord = (record) =>
  normalizeLifecycleStatus(record?.status || record?.lifecycleStatus) === "archived";

const isTerminatedTenant = (tenant) => {
  const status = normalizeLifecycleStatus(tenant?.status || tenant?.tenantStatus || tenant?.lifecycleStatus);
  return ["terminated", "inactive", "moved_out", "movedout", "closed"].includes(status) || Boolean(tenant?.terminatedAt);
};

const getChargeTypeFromInvoice = (invoice) => {
  const noteType = String(invoice?.noteType || invoice?.metadata?.noteType || "").toUpperCase();
  if (noteType === "DEBIT_NOTE") return "debit_note";
  const category = String(invoice?.category || "").toUpperCase();
  if (category === "DEBIT_NOTE") return "debit_note";
  const metadata = invoice?.metadata && typeof invoice.metadata === "object" ? invoice.metadata : {};
  if (category === "RENT_CHARGE" && String(metadata?.billItemKey || "").trim().toLowerCase() === "rent_utility:combined") {
    return "combined";
  }
  if (category === "UTILITY_CHARGE") return "utility";
  if (category === "DEPOSIT_CHARGE") return "deposit";
  if (category === "LATE_PENALTY_CHARGE") return "late_fee";
  return "rent";
};

const getChargeTypeLabel = (chargeType = "rent") => {
  const normalized = String(chargeType || "rent").toLowerCase();
  if (normalized === "combined") return "Combined Rent + Utility";
  if (normalized === "utility") return "Utility";
  if (normalized === "deposit") return "Deposit";
  if (normalized === "late_fee") return "Late Penalty";
  if (normalized === "debit_note") return "Debit Note";
  return "Rent";
};

// Builds a human, type-aware narration for an invoice/note so both the
// Invoice Preview table and the Receipt Allocation Preview read like real
// billing narration instead of a bare invoice number — e.g. "Water Bill —
// Sep 2026" rather than "INV00023". A genuinely custom description (an
// ad-hoc charge, a manually-worded debit note, etc.) always wins over the
// generic type+period fallback since it carries more real information.
const buildInvoiceNarration = ({ chargeType, period, specificUtilityName, rawDescription }) => {
  const description = String(rawDescription || "").trim();
  const isGeneric = !description || /^(invoice|charge)\b/i.test(description);

  if (!isGeneric) return description;

  switch (chargeType) {
    case "utility":
      return `${specificUtilityName || "Utility"} Bill — ${period}`;
    case "deposit":
      return `Security Deposit — ${period}`;
    case "late_fee":
      return `Late Payment Penalty — ${period}`;
    case "debit_note":
      return `Debit Note — ${period}`;
    case "combined":
      return `Rent + Utility — ${period}`;
    default:
      return `Rent — ${period}`;
  }
};

const mapOutstandingInvoiceStatus = ({ rawStatus = "", outstanding = 0, paid = 0 }) => {
  const normalizedStatus = String(rawStatus || "").toLowerCase();

  if (normalizedStatus === "paid") return "Settled";
  if (normalizedStatus === "partially_paid") return "Partially Paid";
  if (normalizedStatus === "cancelled") return "Cancelled";
  if (normalizedStatus === "reversed") return "Reversed";
  if (normalizedStatus === "pending") {
    if (outstanding <= 0) return "Settled";
    return paid > 0 ? "Partially Paid" : "Open";
  }

  if (outstanding <= 0) return "Settled";
  return paid > 0 ? "Partially Paid" : "Open";
};


// "number · description" on one line; debit notes already start their description with the number
const billText = (number, text) =>
  !number || String(text || "").startsWith(number) ? text || number : [number, text].filter(Boolean).join(" · ");

const AddReceipt = () => {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { tenant: termTenant, property: termProperty, landlord: termLandlord } = useTerms("tenant", "property", "landlord");

  const receiptMode = searchParams.get("mode") || "tenant";
  const isLandlordMode = receiptMode === "landlord";
  const isInstantMode = receiptMode === "instant";
  const preselectedTenantId = searchParams.get("tenant") || "";
  const prefilledTenantCode = searchParams.get("tnt") || searchParams.get("tenantCode") || "";
  const prefilledAmount = searchParams.get("amount") || "";
  const prefilledReference = searchParams.get("reference") || "";
  const prefilledMethod = searchParams.get("paymentMethod") || searchParams.get("method") || "";
  const prefilledDescription = searchParams.get("description") || "";
  const prefilledCollectionId = searchParams.get("collectionId") || "";
  const prefilledAccountReference = searchParams.get("accountReference") || "";
  const prefilledMsisdn = searchParams.get("msisdn") || "";
  const prefilledPayerName = searchParams.get("payerName") || "";
  const prefilledCashbookAccountId = searchParams.get("cashbookAccountId") || "";
  const currentCompany = useSelector(selectCurrentCompany);
  const isCompanyLandlordMode = isSelfManagingLandlordCompany(currentCompany);
  const companySettings = useSelector(selectCompanySettings);
  // Whether THIS manual receipt posts to the ledger immediately on save, or stays a
  // draft pending a separate confirm step — company-wide policy (Company Settings ›
  // Income Rules), not a per-receipt choice. Self-managing landlord mode always
  // auto-confirms regardless of this setting (no manager in the loop to reconcile).
  const manualReceiptConfirmation = companySettings?.incomeRules?.manualReceiptConfirmation === "on_save" ? "on_save" : "on_review";
  const willAutoConfirmReceipt = isCompanyLandlordMode || manualReceiptConfirmation === "on_save";
  useEffect(() => {
    // fetchCompanySettings short-circuits if already loaded for this company — cheap
    // to call defensively rather than assume App.jsx's own load has landed yet.
    if (currentCompany?._id) dispatch(fetchCompanySettings(currentCompany._id));
  }, [currentCompany?._id, dispatch]);
  const entityCache = useEntityCache(currentCompany?._id);
  const entityCacheRef = useRef(entityCache);
  entityCacheRef.current = entityCache;
  const currentUser = useSelector(selectCurrentUser);
  const canSaveReceipt = hasCompanyPermission(currentUser || {}, currentCompany, "receipts", "create", "propertyManagement");
  const rawProperties = useSelector(selectAllProperties);

  const properties = ensureArray(rawProperties);
  const activeProperties = useMemo(
    () => properties.filter((property) => !isArchivedRecord(property)),
    [properties]
  );

  const receiptDraftKey = buildScopedDraftKey({
    page: "add-receipt",
    companyId: currentCompany?._id,
    userId: currentUser?._id || currentUser?.id || currentUser?.email,
    extra: preselectedTenantId || prefilledCollectionId || "new",
  });
  const [receiptDraft, setReceiptDraft, clearReceiptDraft] = useScopedSessionDraft(receiptDraftKey, {
    formData: {
      propertyId: "",
      tenantId: preselectedTenantId,
      amount: prefilledAmount,
      paymentMethod: ["bank_transfer", "mobile_money", "cash", "check", "credit_card", "pesalink", "rtgs", "standing_order", "direct_debit", "deposit_applied"].includes(prefilledMethod) ? prefilledMethod : "mobile_money",
      cashbook: "Main Cashbook",
      paidDirectToLandlord: isLandlordMode,
      paymentDate: todayInput(),
      bookingDate: todayInput(),
      referenceNumber: prefilledReference,
      bankingDate: todayInput(),
      description: prefilledDescription,
    },
    priorityInvoiceKeys: [],
    manualSelectionMode: false,
    creditOnAccountMode: false,
    includeTerminatedTenants: Boolean(preselectedTenantId || prefilledTenantCode),
  });
  const formData = receiptDraft.formData || {};
  const setFormData = (updater) => {
    setReceiptDraft((prev) => ({
      ...prev,
      formData: typeof updater === "function" ? updater(prev.formData || {}) : updater,
    }));
  };
  const priorityInvoiceKeys = receiptDraft.priorityInvoiceKeys || [];
  const setPriorityInvoiceKeys = (updater) => {
    setReceiptDraft((prev) => ({
      ...prev,
      priorityInvoiceKeys: typeof updater === "function" ? updater(prev.priorityInvoiceKeys || []) : updater,
    }));
  };
  // Property-scoped tenant list for the Tenant dropdown, fetched directly from the
  // backend (server-side filtered by property) instead of client-filtering the giant,
  // page-1-capped Redux `tenants` list — see AddReceipt tenant-dropdown fix notes.
  const [propertyTenants, setPropertyTenants] = useState([]);
  // read once per visit: the Invoice Preview marks invoices past their due date as overdue
  const [nowMs] = useState(() => Date.now());
  const [propertyTenantsLoading, setPropertyTenantsLoading] = useState(false);
  const propertyTenantsRequestIdRef = useRef(0);

  const [tenantInvoices, setTenantInvoices] = useState([]);
  const [cashbookOptions, setCashbookOptions] = useState([]);
  const [isSaving, setIsSaving] = useState(false);
  const [prepaymentLines, setPrepaymentLines] = useState([]);
  const prepaymentInitializedRef = useRef(false);
  const creditOnAccountMode = Boolean(receiptDraft.creditOnAccountMode);
  const setCreditOnAccountMode = (value) => {
    setReceiptDraft((prev) => ({
      ...prev,
      creditOnAccountMode: Boolean(value),
      // turning on credit-on-account clears manual invoice selection
      ...(value ? { manualSelectionMode: true, priorityInvoiceKeys: [] } : {}),
    }));
  };

  const manualSelectionMode = Boolean(receiptDraft.manualSelectionMode);
  const setManualSelectionMode = (updater) => {
    setReceiptDraft((prev) => ({
      ...prev,
      manualSelectionMode: typeof updater === "function" ? updater(Boolean(prev.manualSelectionMode)) : Boolean(updater),
    }));
  };
  const includeTerminatedTenants = Boolean(receiptDraft.includeTerminatedTenants);
  const setIncludeTerminatedTenants = (updater) => {
    setReceiptDraft((prev) => ({
      ...prev,
      includeTerminatedTenants: typeof updater === "function" ? updater(Boolean(prev.includeTerminatedTenants)) : Boolean(updater),
    }));
  };

  // ── Dynamic reference label based on payment method ──
  const refRequired = ["mobile_money", "bank_transfer", "pesalink", "rtgs", "standing_order"].includes(formData.paymentMethod);
  const refLabel = {
    mobile_money:   "M-Pesa / Airtel Ref Number",
    bank_transfer:  "Bank Transfer Ref",
    pesalink:       "PesaLink Ref",
    rtgs:           "RTGS / Wire Ref",
    standing_order: "Standing Order Ref",
    direct_debit:   "Direct Debit Ref",
    cash:           "Reference No.",
    check:          "Cheque No.",
    credit_card:    "Card Auth. Ref",
    deposit_applied: "Reference No.",
  }[formData.paymentMethod] || "Reference No.";

  useEffect(() => {
    if (!currentCompany?._id) return;

    const load = async () => {
      const { propertiesLoaded } = entityCacheRef.current;
      try {
        const [chartRows] = await Promise.all([
          getChartOfAccounts({ business: currentCompany._id, type: "asset" }),
          ...(propertiesLoaded ? [] : [dispatch(getProperties({ business: currentCompany._id }))]),
        ]);

        const normalizedChartRows = ensureArray(chartRows);
        const liveCashbooks = normalizedChartRows.filter(isCashbookAccount);
        setCashbookOptions(liveCashbooks);

        if (liveCashbooks.length > 0) {
          // If a cashbook was pre-specified via URL (e.g. from M-Pesa paybill config), honour it
          const fromUrl = prefilledCashbookAccountId
            ? liveCashbooks.find((item) => String(item._id || "") === prefilledCashbookAccountId)
            : null;
          const preferred = fromUrl?.name
            || (liveCashbooks.some((item) => item.name === "Main Cashbook") ? "Main Cashbook" : liveCashbooks[0].name);

          setFormData((prev) => ({
            ...prev,
            cashbook: liveCashbooks.some((item) => item.name === prev.cashbook) ? prev.cashbook : preferred,
          }));
        }
      } catch {
        setCashbookOptions([]);
        toast.error("Failed to load receipt setup data");
      }
    };

    load();
  }, [currentCompany?._id, dispatch]);

  // Load open invoices for the selected tenant only, scoped server-side, instead of the
  // whole company's invoice history (previously fetched unbounded on every page load —
  // capped at 5000 rows server-side and included every tenant's full snapshot data even
  // though only the selected tenant's invoices are ever used below). Mirrors the same
  // scoped-fetch fix applied to the tenant dropdown above.
  useEffect(() => {
    if (!currentCompany?._id || !formData.tenantId) {
      setTenantInvoices([]);
      return;
    }

    let cancelled = false;
    getTenantInvoices({ business: currentCompany._id, tenantId: formData.tenantId, includeSnapshots: true })
      .then((invoiceRows) => {
        if (cancelled) return;
        setTenantInvoices(ensureArray(invoiceRows));
      })
      .catch(() => {
        if (cancelled) return;
        setTenantInvoices([]);
        toast.error(`Failed to load ${termTenant.toLowerCase()} invoices`);
      });

    return () => { cancelled = true; };
  }, [currentCompany?._id, formData.tenantId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Resolve a tenant preselected via the URL — either `?tenant=<id>` (the common case,
  // e.g. arriving from a tenant's own profile) or `?tnt=<code>`/`?tenantCode=<code>` (e.g.
  // an external reference link) — with one targeted fetch instead of scanning the shared,
  // page-1-capped company-wide tenant list. That old approach silently failed to resolve
  // (and therefore never auto-filled the property below) for any company with more
  // tenants than the default fetch page size, if the preselected tenant wasn't on that
  // first page — the same bug class the property-scoped dropdown fetch above fixes.
  const [preselectedTenant, setPreselectedTenant] = useState(null);

  useEffect(() => {
    if (!currentCompany?._id) return;
    let cancelled = false;

    if (preselectedTenantId) {
      adminRequests
        .get(`/tenants/${preselectedTenantId}`, { params: { business: currentCompany._id } })
        .then((response) => {
          if (cancelled) return;
          const tenant = response?.data?.data || response?.data;
          if (tenant?._id) setPreselectedTenant(tenant);
        })
        .catch(() => {
          if (!cancelled) toast.error(`Failed to load the selected ${termTenant.toLowerCase()}`);
        });
    } else if (prefilledTenantCode) {
      // tenantCode is a substring match server-side, so fetch a small bounded batch of
      // candidates and pick the exact (case-insensitive) match client-side — preserves
      // the original exact-match semantics without scanning the whole company roster.
      adminRequests
        .get("/tenants", { params: { business: currentCompany._id, tenantCode: prefilledTenantCode, limit: 50 } })
        .then((response) => {
          if (cancelled) return;
          const candidates = ensureArray(response?.data);
          const exactMatch = candidates.find(
            (t) => String(t?.tenantCode || "").trim().toLowerCase() === String(prefilledTenantCode || "").trim().toLowerCase()
          );
          if (exactMatch) setPreselectedTenant(exactMatch);
        })
        .catch(() => {});
    }

    return () => { cancelled = true; };
  }, [currentCompany?._id, preselectedTenantId, prefilledTenantCode]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (preselectedTenantId || formData.tenantId || !prefilledTenantCode || !preselectedTenant) return;
    setFormData((prev) => (prev.tenantId ? prev : { ...prev, tenantId: String(preselectedTenant._id) }));
  }, [formData.tenantId, prefilledTenantCode, preselectedTenantId, preselectedTenant]);

  useEffect(() => {
    if (!formData.tenantId || formData.propertyId) return;
    if (!preselectedTenant || String(preselectedTenant._id) !== String(formData.tenantId)) return;
    const tenantPropertyId = getTenantPropertyId(preselectedTenant);
    if (tenantPropertyId) {
      setFormData((prev) => ({ ...prev, propertyId: String(tenantPropertyId) }));
    }
  }, [formData.tenantId, formData.propertyId, preselectedTenant]);

  // Fetch tenants for the selected property directly from the backend (server-side
  // `property` filter), rather than relying on the shared, page-1-capped Redux
  // `tenants` list. This is what makes the dropdown correct for companies with
  // more tenants than the default fetch page size — see fix notes at top of file.
  useEffect(() => {
    if (!currentCompany?._id || !formData.propertyId) {
      setPropertyTenants([]);
      setPropertyTenantsLoading(false);
      return;
    }

    const requestId = ++propertyTenantsRequestIdRef.current;
    setPropertyTenantsLoading(true);

    adminRequests
      .get("/tenants", {
        params: {
          business: currentCompany._id,
          property: formData.propertyId,
          limit: 500,
        },
      })
      .then((response) => {
        if (propertyTenantsRequestIdRef.current !== requestId) return; // stale response, a newer property was selected
        setPropertyTenants(ensureArray(response?.data));
      })
      .catch(() => {
        if (propertyTenantsRequestIdRef.current !== requestId) return;
        setPropertyTenants([]);
        toast.error(`Failed to load ${termTenant.toLowerCase()}s for the selected ${termProperty.toLowerCase()}`);
      })
      .finally(() => {
        if (propertyTenantsRequestIdRef.current !== requestId) return;
        setPropertyTenantsLoading(false);
      });
  }, [currentCompany?._id, formData.propertyId]); // eslint-disable-line react-hooks/exhaustive-deps

  const tenantOptions = useMemo(() => {
    if (!formData.propertyId) return [];
    return propertyTenants.filter((tenant) => {
      const belongsToSelectedProperty = String(getTenantPropertyId(tenant) || "") === String(formData.propertyId);
      if (!belongsToSelectedProperty) return false;
      if (includeTerminatedTenants) return true;
      return !isTerminatedTenant(tenant);
    });
  }, [propertyTenants, formData.propertyId, includeTerminatedTenants]);

  // Prefer the property-scoped list (always complete for the selected property);
  // fall back to the single-tenant preselection fetch above for the moment before
  // that property-scoped list has resolved (e.g. a fresh deep link).
  const selectedTenant = useMemo(() => {
    const fromPropertyScoped = propertyTenants.find((tenant) => String(tenant._id) === String(formData.tenantId));
    if (fromPropertyScoped) return fromPropertyScoped;
    if (preselectedTenant && String(preselectedTenant._id) === String(formData.tenantId)) return preselectedTenant;
    return null;
  }, [formData.tenantId, propertyTenants, preselectedTenant]);

  // Who holds this tenant's deposit, and how much of it is still available to apply —
  // fetched fresh whenever the tenant changes, since it's a live balance, not a static field.
  const [depositInfo, setDepositInfo] = useState(null);
  useEffect(() => {
    if (!formData.tenantId) {
      setDepositInfo(null);
      return;
    }
    let cancelled = false;
    adminRequests
      .get(`/tenants/balance/${formData.tenantId}`)
      .then((response) => {
        if (cancelled) return;
        setDepositInfo(response?.data?.data || null);
      })
      .catch(() => {
        if (cancelled) return;
        setDepositInfo(null);
      });
    return () => { cancelled = true; };
  }, [formData.tenantId]);

  useEffect(() => {
    if (selectedTenant && isTerminatedTenant(selectedTenant) && !includeTerminatedTenants) {
      setIncludeTerminatedTenants(true);
    }
  }, [includeTerminatedTenants, selectedTenant]);

  const isDepositApplied = formData.paymentMethod === "deposit_applied";
  // For deposit_applied the server ignores whatever paidDirectToLandlord is sent and derives
  // it from the tenant's own depositHeldBy instead — this mirrors that for display purposes.
  const isDirectToLandlord = isDepositApplied
    ? depositInfo?.depositHeldBy === "Landlord"
    : Boolean(formData.paidDirectToLandlord);
  const backToPath = isLandlordMode
    ? "/receipts/landlord"
    : isInstantMode
    ? "/receipts/instant"
    : preselectedTenantId
    ? `/receipts/${preselectedTenantId}`
    : "/receipts";
  const getCreatedInvoicesForTenant = (targetTenantId) => {
    if (!targetTenantId) return [];

    return tenantInvoices.filter((invoice) => {
      const invoiceTenantId =
        typeof invoice?.tenant === "object"
          ? String(invoice.tenant?._id || "")
          : String(invoice?.tenant || "");

      return (
        invoiceTenantId === String(targetTenantId) &&
        !["cancelled", "reversed"].includes(String(invoice?.status || "").toLowerCase())
      );
    });
  };

  const calculateTenantBalance = (tenantId) => {
    if (!tenantId) return { totalOwed: 0, totalPaid: 0, balance: 0 };

    const invoices = getCreatedInvoicesForTenant(tenantId);

    return invoices.reduce(
      (summary, inv) => {
        const billedAmount = Number((inv.netAmount ?? inv.adjustedAmount ?? inv.amount) || 0);
        const paidAmount = Math.max(0, Number(inv?.appliedAmount || 0));
        const outstandingAmount = Math.max(
          0,
          Number(inv?.outstanding ?? Math.max(0, billedAmount - paidAmount))
        );

        summary.totalOwed += billedAmount;
        summary.totalPaid += Math.min(billedAmount, paidAmount);
        summary.balance += outstandingAmount;
        return summary;
      },
      { totalOwed: 0, totalPaid: 0, balance: 0 }
    );
  };

  const getOutstandingInvoices = (tenantId) => {
    if (!tenantId) return [];

    const invoices = getCreatedInvoicesForTenant(tenantId)
      .filter((inv) => Number(inv.amount) > 0)
      .sort((a, b) => {
        const aTime = a.invoiceDate ? new Date(a.invoiceDate).getTime() : new Date(a.createdAt || 0).getTime();
        const bTime = b.invoiceDate ? new Date(b.invoiceDate).getTime() : new Date(b.createdAt || 0).getTime();
        return aTime - bTime;
      });

    return invoices
      .map((inv) => {
        const billedAmount = Number((inv.netAmount ?? inv.adjustedAmount ?? inv.amount) || 0);
        const paid = Math.min(billedAmount, Math.max(0, Number(inv?.appliedAmount || 0)));
        const outstanding = Math.max(0, Number(inv?.outstanding ?? Math.max(0, billedAmount - paid)));
        const invoiceDate = inv.invoiceDate ? new Date(inv.invoiceDate) : null;
        const periodLabel =
          invoiceDate && !Number.isNaN(invoiceDate.getTime())
            ? invoiceDate.toLocaleDateString(undefined, { month: "short", year: "numeric" })
            : inv.invoiceNumber || "Invoice";

        const chargeType = getChargeTypeFromInvoice(inv);
        const invoiceLabel = String(inv?.description || inv?.invoiceNumber || periodLabel).trim() || periodLabel;
        const status = mapOutstandingInvoiceStatus({
          rawStatus: inv?.computedStatus || inv?.status || "",
          outstanding,
          paid,
        });
        const metadata = inv?.metadata && typeof inv.metadata === "object" ? inv.metadata : {};
        const specificUtilityName = chargeType === "utility"
          ? (metadata.utilityName || metadata.utilityType || metadata.takeOnBillItemLabel || "").trim()
          : "";
        const chargeTypeLabel = specificUtilityName || getChargeTypeLabel(chargeType);
        const narration = buildInvoiceNarration({
          chargeType,
          period: periodLabel,
          specificUtilityName,
          rawDescription: inv?.description,
        });

        return {
          invoiceId: String(inv._id || ""),
          invoiceKey: String(inv._id || inv.invoiceNumber || periodLabel),
          period: periodLabel,
          invoiceNumber: String(inv?.invoiceNumber || "").trim(),
          invoiceLabel,
          narration,
          chargeType,
          chargeTypeLabel,
          specificUtilityName,
          dueDate: inv?.dueDate || null,
          unitLabel: inv?.unit && typeof inv.unit === "object"
            ? String(inv.unit.unitNumber || inv.unit.unitName || inv.unit.name || "").trim()
            : "",
          billedAmount,
          paid,
          outstanding,
          status,
        };
      })
      .filter((inv) => inv.billedAmount > 0 && inv.outstanding > 0.009);
  };

  const balanceSummary = useMemo(
    () => calculateTenantBalance(formData.tenantId),
    [formData.tenantId, tenantInvoices]
  );

  const outstandingInvoices = useMemo(
    () => getOutstandingInvoices(formData.tenantId),
    [formData.tenantId, tenantInvoices]
  );

  useEffect(() => {
    setPriorityInvoiceKeys([]);
    setManualSelectionMode(false);
    setPrepaymentLines([]);
    prepaymentInitializedRef.current = false;
  }, [formData.tenantId]);

  useEffect(() => {
    const activeKeys = new Set(outstandingInvoices.map((invoice) => invoice.invoiceKey));
    setPriorityInvoiceKeys((prev) => prev.filter((key) => activeKeys.has(key)));
  }, [outstandingInvoices]);

  const orderedOutstandingInvoices = useMemo(() => {
    if (priorityInvoiceKeys.length === 0) return outstandingInvoices;

    const priorityMap = new Map(priorityInvoiceKeys.map((key, index) => [key, index]));
    return [...outstandingInvoices].sort((a, b) => {
      const aIndex = priorityMap.has(a.invoiceKey) ? priorityMap.get(a.invoiceKey) : Number.MAX_SAFE_INTEGER;
      const bIndex = priorityMap.has(b.invoiceKey) ? priorityMap.get(b.invoiceKey) : Number.MAX_SAFE_INTEGER;
      if (aIndex !== bIndex) return aIndex - bIndex;
      return 0;
    });
  }, [outstandingInvoices, priorityInvoiceKeys]);

  const togglePriorityInvoice = (invoiceKey) => {
    if (!invoiceKey) return;
    setPriorityInvoiceKeys((prev) => {
      if (prev.includes(invoiceKey)) {
        return prev.filter((key) => key !== invoiceKey);
      }
      return [...prev, invoiceKey];
    });
  };

  const getPriorityIndex = (invoiceKey) => {
    const index = priorityInvoiceKeys.findIndex((key) => key === invoiceKey);
    return index >= 0 ? index + 1 : null;
  };

  const allocationPreview = useMemo(() => {
    const receiptAmount = Number(formData.amount) || 0;
    const sourceInvoices = manualSelectionMode
      ? orderedOutstandingInvoices.filter((invoice) => priorityInvoiceKeys.includes(invoice.invoiceKey))
      : orderedOutstandingInvoices;

    // Accumulate into the reduce's own accumulator rather than mutating a closed-over `let` —
    // same running-balance result, but nothing outside this single computation is touched.
    const allocation = sourceInvoices.reduce((acc, invoice) => {
      const apply = Math.min(invoice.outstanding, Math.max(0, acc.remaining));
      acc.remaining -= apply;
      acc.lines.push({
        invoiceId: String(invoice.invoiceId || invoice.invoiceKey || ""),
        invoiceKey: invoice.invoiceKey,
        period: invoice.period,
        invoiceNumber: invoice.invoiceNumber,
        narration: invoice.narration,
        chargeType: invoice.chargeType,
        chargeTypeLabel: invoice.chargeTypeLabel || getChargeTypeLabel(invoice.chargeType),
        beforeOutstanding: invoice.outstanding,
        apply,
        afterOutstanding: Math.max(0, invoice.outstanding - apply),
      });
      return acc;
    }, { lines: [], remaining: receiptAmount });

    const lines = allocation.lines;
    const unappliedAmount = Math.max(0, allocation.remaining);

    if (unappliedAmount > 0) {
      lines.push({
        invoiceId: PREPAYMENT_OPTION_KEY,
        invoiceKey: PREPAYMENT_OPTION_KEY,
        period: "Prepayment",
        chargeType: "unapplied",
        chargeTypeLabel: "Prepayment / Unapplied Credit",
        beforeOutstanding: unappliedAmount,
        apply: unappliedAmount,
        afterOutstanding: 0,
      });
    }

    return {
      lines,
      invoiceLines: lines.filter((line) => line.invoiceId && line.invoiceId !== PREPAYMENT_OPTION_KEY),
      unappliedAmount,
      projectedBalance: balanceSummary.balance - receiptAmount,
    };
  }, [formData.amount, orderedOutstandingInvoices, balanceSummary.balance, manualSelectionMode, priorityInvoiceKeys]);

  // ── Derive paymentType from allocations so the field can be hidden ──
  const derivedPaymentType = useMemo(() => {
    if (creditOnAccountMode) return "rent";
    const lines = allocationPreview?.invoiceLines || [];
    const totals = {};
    for (const line of lines) {
      if (line.apply > 0) totals[line.chargeType] = (totals[line.chargeType] || 0) + line.apply;
    }
    const entries = Object.entries(totals);
    if (!entries.length) return "rent";
    const primary = entries.sort((a, b) => b[1] - a[1])[0][0];
    return { rent: "rent", deposit: "deposit", utility: "utility", late_fee: "late_fee", combined: "rent", debit_note: "other" }[primary] || "rent";
  }, [creditOnAccountMode, allocationPreview]);

  const prepaymentTypeOptions = useMemo(() => {
    const options = [{ billItemKey: "rent", label: "Rent Prepayment" }];
    if (!formData.tenantId) return options;
    const allTenantInvoices = getCreatedInvoicesForTenant(formData.tenantId);
    const seenKeys = new Set(["rent"]);
    let hasDepositInvoice = false;
    for (const inv of allTenantInvoices) {
      const category = String(inv?.category || "").toUpperCase();
      if (category === "DEPOSIT_CHARGE") {
        hasDepositInvoice = true;
        continue;
      }
      if (category !== "UTILITY_CHARGE") continue;
      const meta = inv?.metadata && typeof inv.metadata === "object" ? inv.metadata : {};
      const utilName = (meta.utilityName || meta.utilityType || meta.takeOnBillItemLabel || "").trim();
      if (!utilName) continue;
      const normalized = utilName.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
      const key = `utility:${normalized}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      options.push({ billItemKey: key, label: `${utilName} Prepayment` });
    }
    if (hasDepositInvoice) {
      options.push({ billItemKey: "deposit", label: "Deposit Prepayment" });
    }
    return options;
  }, [formData.tenantId, tenantInvoices]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const excess = allocationPreview.unappliedAmount;
    if (excess <= 0.005) {
      setPrepaymentLines([]);
      prepaymentInitializedRef.current = false;
      return;
    }
    if (!prepaymentInitializedRef.current) {
      setPrepaymentLines([{ billItemKey: "rent", label: "Rent Prepayment", amount: parseFloat(excess.toFixed(2)) }]);
      prepaymentInitializedRef.current = true;
      return;
    }
    setPrepaymentLines((prev) => {
      if (!prev.length) return [{ billItemKey: "rent", label: "Rent Prepayment", amount: parseFloat(excess.toFixed(2)) }];
      const otherTotal = prev.slice(0, -1).reduce((s, l) => s + (Number(l.amount) || 0), 0);
      const lastAmount = parseFloat(Math.max(0, excess - otherTotal).toFixed(2));
      if (lastAmount <= 0 && prev.length > 1) return [{ billItemKey: "rent", label: "Rent Prepayment", amount: parseFloat(excess.toFixed(2)) }];
      return [...prev.slice(0, -1), { ...prev[prev.length - 1], amount: lastAmount }];
    });
  }, [allocationPreview.unappliedAmount]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Auto-populate description from allocated invoices (falls back to tenant+date) ──
  // Initialize with the current description so a restored draft value is treated as auto-generated
  // and gets refreshed when the underlying data (utility names, allocations) changes.
  const lastAutoDescRef = useRef(formData.description || "");
  useEffect(() => {
    let autoDesc = "";

    // Primary: build narration from what is actually being applied
    const activeLines = (allocationPreview?.lines || []).filter(
      (l) => l.apply > 0 && l.invoiceId !== PREPAYMENT_OPTION_KEY
    );
    if (activeLines.length > 0) {
      const byPeriod = new Map();
      for (const line of activeLines) {
        if (!line.period) continue;
        if (!byPeriod.has(line.period)) byPeriod.set(line.period, new Set());
        byPeriod.get(line.period).add(line.chargeTypeLabel || line.chargeType || "");
      }
      if (byPeriod.size > 0) {
        autoDesc = Array.from(byPeriod.entries())
          .map(([period, types]) => {
            const typeList = Array.from(types).filter(Boolean);
            const joined = typeList.length > 1
              ? typeList.slice(0, -1).join(", ") + " and " + typeList[typeList.length - 1]
              : typeList[0] || "";
            return `${period} — ${joined}`;
          })
          .join("; ");
      }
    }

    // Fallback: use tenant + payment month when no invoices are applied yet
    if (!autoDesc && selectedTenant && formData.paymentDate) {
      const tenantName = getTenantName(selectedTenant);
      const primaryUnit = selectedTenant?.unit?.unitNumber || selectedTenant?.unit?.unitName || selectedTenant?.unit?.name || "";
      const extraUnits = Array.isArray(selectedTenant?.additionalUnits)
        ? selectedTenant.additionalUnits.map((u) => u?.unitNumber || u?.unitName || u?.name || "").filter(Boolean)
        : [];
      const unitLabel = [primaryUnit, ...extraUnits].filter(Boolean).join(", ");
      const d = new Date(`${formData.paymentDate}T00:00:00`);
      const monthYear = Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-KE", { month: "short", year: "numeric" });
      if (monthYear) {
        autoDesc = unitLabel ? `${monthYear} — ${tenantName} (Unit ${unitLabel})` : `${monthYear} — ${tenantName}`;
      }
    }

    if (!autoDesc) return;
    if (!formData.description || formData.description === lastAutoDescRef.current) {
      lastAutoDescRef.current = autoDesc;
      setFormData((prev) => ({ ...prev, description: autoDesc }));
    }
  }, [allocationPreview, selectedTenant, formData.paymentDate]); // eslint-disable-line react-hooks/exhaustive-deps

  const onPropertyChange = (propertyId) => {
    setFormData((prev) => ({
      ...prev,
      propertyId,
      tenantId: "",
    }));
  };


  const handleSubmit = useCallback(async (print = true) => {
    if (isSaving) return;
    if (!canSaveReceipt) {
      toast.error("You do not have permission to record receipts");
      return;
    }
    if (!currentCompany?._id) {
      toast.error("No active company selected");
      return;
    }

    if (!formData.propertyId) {
      toast.error("Property is required");
      return;
    }

    if (!formData.tenantId) {
      toast.error("Tenant is required");
      return;
    }

    if (!formData.amount || Number(formData.amount) <= 0) {
      toast.error("Amount must be greater than zero");
      return;
    }

    if (!isDirectToLandlord && !isDepositApplied && !formData.cashbook) {
      toast.error("Cashbook is required unless this receipt was paid directly to the landlord");
      return;
    }

    if (isDepositApplied) {
      const requestedAmount = Math.abs(Number(formData.amount || 0));
      const depositAvailable = Number(depositInfo?.depositAvailable || 0);
      if (requestedAmount > depositAvailable + 0.009) {
        toast.error(`Only KES ${depositAvailable.toLocaleString()} of deposit is currently held for this tenant.`);
        return;
      }
    }

    if (refRequired && !String(formData.referenceNumber || "").trim()) {
      toast.error(`${refLabel} is required for this payment method`);
      return;
    }

    const unitId = selectedTenant?.unit?._id || selectedTenant?.unit;
    if (!unitId) {
      toast.error("Selected tenant has no linked unit");
      return;
    }

    const paymentDateObj = new Date(formData.paymentDate);

    const manualAllocationRows = allocationPreview.invoiceLines
      .filter((line) => Number(line?.apply || 0) > 0 && String(line?.invoiceId || "").trim())
      .map((line) => ({
        invoiceId: String(line.invoiceId),
        appliedAmount: Number(line.apply || 0),
      }));

    if (!creditOnAccountMode && allocationPreview.unappliedAmount > 0.005) {
      if (prepaymentLines.length === 0) {
        toast.error("Please allocate the prepayment excess before saving");
        return;
      }
      const linesTotal = prepaymentLines.reduce((s, l) => s + (Number(l.amount) || 0), 0);
      if (Math.abs(linesTotal - allocationPreview.unappliedAmount) > 0.01) {
        toast.error(`Prepayment lines must total KES ${allocationPreview.unappliedAmount.toLocaleString()}. Current: KES ${linesTotal.toLocaleString()}`);
        return;
      }
      for (const line of prepaymentLines) {
        if (!line.billItemKey) { toast.error("Each prepayment line must have a type selected"); return; }
        if (!(Number(line.amount) > 0)) { toast.error("Each prepayment line amount must be greater than zero"); return; }
      }
    }

    // Credit on account → send empty allocations so entire amount goes to 2130
    const shouldUseManualAllocations = creditOnAccountMode || manualSelectionMode || priorityInvoiceKeys.length > 0;
    const creditAllocations = creditOnAccountMode ? [] : undefined;
    const payload = {
      tenant: formData.tenantId,
      unit: unitId,
      amount: Number(formData.amount),
      paymentType: derivedPaymentType,
      paymentMethod: formData.paymentMethod,
      cashbook: isDirectToLandlord || isDepositApplied ? "" : formData.cashbook,
      paidDirectToLandlord: isDirectToLandlord,
      paymentDate: formData.paymentDate,
      bookingDate: formData.bookingDate && formData.bookingDate !== formData.paymentDate ? formData.bookingDate : undefined,
      dueDate: new Date(paymentDateObj.getFullYear(), paymentDateObj.getMonth(), 1).toISOString().slice(0, 10),
      referenceNumber: String(formData.referenceNumber || "").trim(),
      bankingDate: formData.bankingDate || formData.paymentDate || undefined,
      description: formData.description,
      // Deliberately omitted: whether this receipt confirms immediately or stays a
      // draft pending review is the company's manualReceiptConfirmation policy, decided
      // server-side (createPayment) — not a per-receipt frontend choice.
      ledgerType: "receipts",
      month: paymentDateObj.getMonth() + 1,
      year: paymentDateObj.getFullYear(),
      business: currentCompany._id,
      allocations: creditOnAccountMode ? creditAllocations : (shouldUseManualAllocations ? manualAllocationRows : undefined),
      allocationMode: creditOnAccountMode ? "credit_on_account" : (shouldUseManualAllocations ? "manual" : undefined),
      prepaymentLines: !creditOnAccountMode && allocationPreview.unappliedAmount > 0.005 && prepaymentLines.length > 0
        ? prepaymentLines.map((l) => ({ billItemKey: l.billItemKey, label: l.label || l.billItemKey, amount: Number(l.amount) || 0 }))
        : undefined,
      metadata: prefilledCollectionId
        ? {
            mpesa: {
              collectionId: prefilledCollectionId,
              transactionCode: String(formData.referenceNumber || "").trim(),
              accountReference: prefilledAccountReference || "",
              msisdn: prefilledMsisdn || "",
              payerName: prefilledPayerName || "",
              source: isInstantMode ? "instant_receipts" : "prefilled",
            },
          }
        : undefined,
    };

    setIsSaving(true);
    try {
      const created = await createRentPayment(dispatch, payload);
      toast.success("Receipt created successfully");
      clearReceiptDraft();
      navigate(backToPath, { replace: true });
      if (print && created?._id) {
        downloadReceiptPdf(created._id, { preview: true }).catch(() => toast.error("Failed to print receipt"));
      }
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to create receipt");
      setIsSaving(false);
    }
  }, [isSaving, canSaveReceipt, currentCompany, formData, isDirectToLandlord, isDepositApplied, depositInfo, isCompanyLandlordMode, selectedTenant, allocationPreview, derivedPaymentType, refRequired, refLabel, manualSelectionMode, priorityInvoiceKeys, prepaymentLines, creditOnAccountMode, prefilledCollectionId, prefilledAccountReference, prefilledMsisdn, prefilledPayerName, isInstantMode, dispatch, clearReceiptDraft, navigate, backToPath]);

  // The tenant's true NET position — same authoritative field the Customers list shows (computed
  // server-side from scratch every time: outstanding invoices minus any unapplied/floating credit).
  // balanceSummary.balance, by contrast, is only ever a sum of this tenant's open invoices' own
  // outstanding amounts (each floored at 0, so the total can never go negative) — correct for driving
  // the Receipt Allocation Preview below (which invoice gets how much of THIS payment), but wrong to
  // show as "what this tenant owes," since it's blind to an existing credit sitting unapplied on
  // their account. Without this, a tenant whose invoice shows "partially paid, 170 outstanding" but
  // who already has an unapplied 170 credit elsewhere would show "Amount Due: Ksh 170" here while the
  // Customers list correctly shows them as fully settled — exactly the mismatch that must never happen.
  // Falls back to balanceSummary.balance only if the tenant record hasn't loaded yet.
  const netAmountDue = Number(selectedTenant?.balance ?? balanceSummary.balance);

  const amountDueColor =
    !formData.tenantId
      ? "border-slate-200 bg-slate-50 text-slate-400"
      : netAmountDue > 0.009
      ? "border-red-200 bg-red-50 text-red-700"
      : netAmountDue < -0.009
      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
      : "border-slate-200 bg-slate-50 text-slate-500";

  const totalInvoiced = outstandingInvoices.reduce((s, i) => s + i.billedAmount, 0);
  const totalPaid = outstandingInvoices.reduce((s, i) => s + i.paid, 0);
  const totalOutstanding = outstandingInvoices.reduce((s, i) => s + i.outstanding, 0);

  const prepayTotal = prepaymentLines.reduce((s, l) => s + (Number(l.amount) || 0), 0);
  const prepayDiff = parseFloat((allocationPreview.unappliedAmount - prepayTotal).toFixed(2));

  // the description takes whatever is left of the booking date's row
  const hasBankingDate = ["bank_transfer", "check", "standing_order", "rtgs", "pesalink"].includes(formData.paymentMethod);

  return (
    <DashboardLayout lockContentScroll>
      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-slate-50">

        {/* Scrollable content */}
        <div className="min-h-0 flex-1 overflow-y-auto p-2">

              {/* ── COLLECTION FORM ── */}
              <div className="mb-2 border border-slate-200 bg-white">
                <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-2.5 py-1.5">
                  <h2 className="text-[11px] font-black uppercase tracking-wide text-slate-800">Collection Details</h2>
                  {isCompanyLandlordMode && (
                    <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">{termLandlord} Mode — Auto-Confirmed</span>
                  )}
                </div>
                <div className="p-2.5">

                <div className="grid grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-4">
                  {/* Property */}
                  <div>
                    <label className={labelClass}>{termProperty} <span className="text-red-500">*</span></label>
                    <AppSelect
                      value={formData.propertyId}
                      onChange={(v) => onPropertyChange(v ?? "")}
                      options={activeProperties.map((p) => ({ value: p._id, label: p.propertyName || p.name || "Unnamed Property" }))}
                      placeholder="Select property…"
                      searchable
                      size="sm"
                    />
                  </div>

                  {/* Tenant */}
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <label className={labelClass}>{termTenant} <span className="text-red-500">*</span></label>
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-[10px] font-semibold text-slate-500">
                        <input
                          type="checkbox"
                          checked={includeTerminatedTenants}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setIncludeTerminatedTenants(checked);
                            if (!checked && selectedTenant && isTerminatedTenant(selectedTenant)) {
                              setFormData((prev) => ({ ...prev, tenantId: "" }));
                            }
                          }}
                          className="h-3 w-3 rounded border-slate-300 text-[#0B3B2E] focus:ring-[#0B3B2E]"
                          disabled={!formData.propertyId}
                        />
                        Include terminated
                      </label>
                    </div>
                    <AppSelect
                      value={formData.tenantId}
                      onChange={(v) => setFormData((prev) => ({ ...prev, tenantId: v ?? "" }))}
                      options={tenantOptions.map((t) => buildTenantOption(t))}
                      placeholder={
                        !formData.propertyId
                          ? "Select property first"
                          : propertyTenantsLoading
                          ? "Loading tenants…"
                          : "Select tenant…"
                      }
                      searchable
                      clearable
                      disabled={!formData.propertyId || propertyTenantsLoading}
                      size="sm"
                    />
                    {selectedTenant?.unit?.unitNumber && (
                      <p className="mt-1 text-[10px] font-bold text-slate-400 uppercase tracking-wide">
                        Unit {selectedTenant.unit.unitNumber}
                      </p>
                    )}
                    {selectedTenant && isTerminatedTenant(selectedTenant) && (
                      <p className="mt-1 text-[10px] font-semibold text-amber-600">
                        Arrears / recovery receipt only — occupancy is not restored.
                      </p>
                    )}
                  </div>

                  {/* Amount */}
                  <div>
                    <label className={labelClass}>Amount <span className="text-red-500">*</span></label>
                    <CurrencyInput
                      value={formData.amount}
                      onChange={(e) => setFormData((prev) => ({ ...prev, amount: e.target.value }))}
                      inputClassName={inputClass.replace("px-2.5", "pl-10 pr-2.5")}
                    />
                    {isDepositApplied && (
                      <p className="mt-1 text-[10px] font-bold text-slate-400 uppercase tracking-wide">
                        Deposit available: KES {Number(depositInfo?.depositAvailable || 0).toLocaleString()}
                      </p>
                    )}
                  </div>

                  {/* Amount Due — read-only */}
                  <div>
                    <label className={labelClass}>Amount Due</label>
                    <div className={`flex h-7 items-center border px-2.5 text-xs font-bold ${amountDueColor}`}>
                      {formData.tenantId
                        ? netAmountDue < -0.009
                          ? `Ksh ${Math.abs(netAmountDue).toLocaleString()} CR`
                          : `Ksh ${netAmountDue.toLocaleString()}`
                        : <span className="text-[12px] font-normal">Select tenant</span>}
                    </div>
                  </div>

                  {/* Payment Method */}
                  <div>
                    <AppSelect
                      label="Payment Method *"
                      value={formData.paymentMethod}
                      onChange={(v) => setFormData((prev) => ({ ...prev, paymentMethod: v ?? "mobile_money" }))}
                      options={[
                        { value: "mobile_money", label: "Mobile Money (M-Pesa / Airtel)" },
                        { value: "bank_transfer", label: "Bank Transfer (EFT)" },
                        { value: "pesalink", label: "PesaLink" },
                        { value: "rtgs", label: "RTGS / Wire Transfer" },
                        { value: "standing_order", label: "Standing Order" },
                        { value: "direct_debit", label: "Direct Debit" },
                        { value: "cash", label: "Cash" },
                        { value: "check", label: "Cheque" },
                        { value: "credit_card", label: "Card (Debit / Credit)" },
                        { value: "deposit_applied", label: "Deposit Applied" },
                      ]}
                      size="sm"
                    />
                  </div>

                  {/* Reference Number — label changes with payment method */}
                  <div>
                    <label className={labelClass}>
                      {refLabel}{refRequired ? " *" : ""}
                    </label>
                    {isDepositApplied ? (
                      <div className="flex h-7 items-center border border-slate-300 bg-slate-50 px-2.5 text-xs text-slate-900">
                        Auto-generated on save (e.g. DEP-REC00412)
                      </div>
                    ) : (
                      <input
                        type="text"
                        value={formData.referenceNumber}
                        onChange={(e) => setFormData((prev) => ({ ...prev, referenceNumber: e.target.value }))}
                        className={inputClass}
                        placeholder={
                          formData.paymentMethod === "mobile_money" ? "e.g. QJZ7HK3P2T"
                          : formData.paymentMethod === "bank_transfer" ? "EFT reference / slip no."
                          : formData.paymentMethod === "pesalink" ? "PesaLink transaction ref"
                          : formData.paymentMethod === "rtgs"    ? "Wire transfer ref"
                          : formData.paymentMethod === "check"   ? "Cheque number"
                          : "Optional"
                        }
                      />
                    )}
                  </div>

                  {/* Cashbook */}
                  <div>
                    <label className={labelClass}>{isDirectToLandlord || isDepositApplied ? "Cashbook" : "Cashbook *"}</label>
                    {isDepositApplied ? (
                      <div className="flex h-7 items-center border border-slate-300 bg-slate-50 px-2.5 text-xs text-slate-900">
                        Deposit applied — no cash movement, not posted to a cashbook.
                      </div>
                    ) : isDirectToLandlord ? (
                      <div className="flex h-7 items-center border border-slate-300 bg-slate-50 px-2.5 text-xs text-slate-900">
                        Direct-to-landlord — not posted to cashbooks.
                      </div>
                    ) : cashbookOptions.length === 1 ? (
                      <div className="flex h-8 items-center border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700">
                        {cashbookOptions[0].code ? `${cashbookOptions[0].code} · ${cashbookOptions[0].name}` : cashbookOptions[0].name}
                      </div>
                    ) : (
                      <AppSelect
                        value={formData.cashbook}
                        onChange={(v) => setFormData((prev) => ({ ...prev, cashbook: v ?? "" }))}
                        options={cashbookOptions.map((option) => ({
                          value: option.name,
                          label: option.code ? `${option.code} · ${option.name}` : option.name,
                        }))}
                        size="sm"
                      />
                    )}
                  </div>

                  {/* Payment Date */}
                  <div>
                    <label className={labelClass}>Payment Date *</label>
                    <input
                      type="date"
                      value={formData.paymentDate}
                      onChange={(e) => setFormData((prev) => ({
                        ...prev,
                        paymentDate: e.target.value,
                        bankingDate: prev.bankingDate === prev.paymentDate ? e.target.value : prev.bankingDate,
                        bookingDate: prev.bookingDate === prev.paymentDate ? e.target.value : prev.bookingDate,
                      }))}
                      className={inputClass}
                    />
                  </div>

                  {/* Booking Date — controls which landlord statement period owns this receipt */}
                  <div>
                    <label className={labelClass}>
                      Booking Date{" "}
                      <span className="font-normal text-slate-400">(statement period)</span>
                    </label>
                    <input
                      type="date"
                      value={formData.bookingDate}
                      onChange={(e) => setFormData((prev) => ({ ...prev, bookingDate: e.target.value }))}
                      className={inputClass}
                    />
                    {formData.bookingDate && formData.bookingDate !== formData.paymentDate && (
                      <p className="mt-1 text-[10px] text-amber-700 font-semibold">
                        ⚠ Statement date overridden — receipt will appear in the period containing {formData.bookingDate}, not {formData.paymentDate}.
                      </p>
                    )}
                  </div>

                  {/* Banking Date — only relevant for bank transfer / cheque */}
                  {hasBankingDate && (
                    <div>
                      <label className={labelClass}>Banking / Clearance Date</label>
                      <input
                        type="date"
                        value={formData.bankingDate}
                        onChange={(e) => setFormData((prev) => ({ ...prev, bankingDate: e.target.value }))}
                        className={inputClass}
                      />
                    </div>
                  )}

                  {/* Description — feeds the GL ledger narration */}
                  <div className={hasBankingDate ? "col-span-2" : "md:col-span-3"}>
                    <label className={labelClass}>
                      Description <span className="font-normal text-slate-400">(appears in ledger narration)</span>
                    </label>
                    <input
                      type="text"
                      value={formData.description}
                      onChange={(e) => {
                        const val = e.target.value;
                        lastAutoDescRef.current = "";
                        setFormData((prev) => ({ ...prev, description: val }));
                      }}
                      className={inputClass}
                      placeholder="Auto-filled from allocated invoices — edit freely"
                    />
                  </div>

                  {/* Checkboxes */}
                  <div className="col-span-2 md:col-span-4 flex flex-wrap items-center gap-6 border-t border-slate-100 pt-3">
                    {isDepositApplied ? (
                      <span className="rounded-full border border-[#0B3B2E]/20 bg-[#0B3B2E]/8 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.16em] text-[#0B3B2E]">
                        Deposit held by {depositInfo?.depositHeldBy || "…"} — routed automatically
                      </span>
                    ) : isCompanyLandlordMode ? (
                      <span className="rounded-full border border-[#0B3B2E]/20 bg-[#0B3B2E]/8 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.16em] text-[#0B3B2E]">
                        Landlord Mode — select the cashbook where payment was received
                      </span>
                    ) : (
                      <label htmlFor="paidDirectToLandlord" className="inline-flex cursor-pointer items-center gap-2 text-[11px] font-bold uppercase tracking-[0.12em] text-slate-600">
                        <input
                          type="checkbox"
                          id="paidDirectToLandlord"
                          checked={formData.paidDirectToLandlord}
                          onChange={(e) =>
                            setFormData((prev) => ({
                              ...prev,
                              paidDirectToLandlord: e.target.checked,
                              cashbook: e.target.checked ? "" : prev.cashbook,
                            }))
                          }
                          className="h-3.5 w-3.5 rounded border-slate-300 text-[#0B3B2E] focus:ring-[#0B3B2E]"
                        />
                        Direct to Landlord Receipt (do not post to cashbook)
                      </label>
                    )}
                    {willAutoConfirmReceipt ? (
                      <span
                        title="This receipt posts to the ledger immediately on save (Company Settings › Income Rules)"
                        className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.16em] text-emerald-700"
                      >
                        Auto-Confirmed
                      </span>
                    ) : (
                      <span
                        title="This receipt saves as a draft — someone will need to confirm it once the money is verified (Company Settings › Income Rules)"
                        className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.16em] text-amber-700"
                      >
                        Pending Confirmation
                      </span>
                    )}
                  </div>
                </div>
                </div>
              </div>

              {/* ── EXISTING CREDIT BANNER ──
                  Was keyed off balanceSummary.balance, which is a sum of per-invoice outstanding
                  amounts (each floored at 0) — structurally incapable of ever going negative, so this
                  banner could never actually render regardless of whether the tenant genuinely had an
                  unapplied credit sitting on their account. netAmountDue (the server-computed net
                  balance, same field the Customers list uses) is the real signal for that. */}
              {formData.tenantId && netAmountDue < -0.009 && !creditOnAccountMode && (
                <div className="mb-3 flex items-start gap-3 border border-emerald-200 bg-emerald-50 px-4 py-3">
                  <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center bg-emerald-200 text-emerald-800 font-bold text-xs">CR</div>
                  <div className="flex-1">
                    <p className="text-sm font-bold text-emerald-800">
                      This tenant has KES {Math.abs(netAmountDue).toLocaleString("en-KE", { minimumFractionDigits: 2 })} credit on account
                    </p>
                    <p className="mt-0.5 text-xs text-emerald-700">
                      The credit is held in 2130 Unallocated Receipts and will be applied to open invoices. New receipt will be allocated after the credit is consumed.
                    </p>
                  </div>
                </div>
              )}

              {/* ── INVOICE PREVIEW (bottom) ── */}
              {formData.tenantId && (
                <div className="mb-3 space-y-3">

                  {/* Flat invoice ledger */}
                  <div className="overflow-hidden border border-slate-200 shadow-sm">
                    {/* Table header bar */}
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-2.5 py-1.5">
                      <div>
                        <p className="text-[11px] font-black uppercase tracking-wide text-slate-800">Invoice Preview</p>
                        <p className="mt-0.5 text-[11px] text-slate-500">
                          {creditOnAccountMode
                            ? "Credit on account — full amount held in 2130 (Unallocated Receipts). Apply to a future invoice manually."
                            : manualSelectionMode
                            ? "Manual mode — only checked invoices will be allocated; remainder held as prepayment."
                            : "Only open invoices shown. Fully paid invoices are hidden."}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        {/* Credit on Account primary toggle */}
                        <button
                          type="button"
                          onClick={() => setCreditOnAccountMode(!creditOnAccountMode)}
                          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[10px] font-bold transition-colors ${
                            creditOnAccountMode
                              ? "border-slate-700 bg-slate-700 text-white"
                              : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                          }`}
                        >
                          {creditOnAccountMode ? "✓ Credit on Account" : "Credit on Account"}
                        </button>

                        <label className="inline-flex cursor-pointer items-center gap-2 text-[11px] font-semibold text-slate-600">
                          <input
                            type="checkbox"
                            checked={manualSelectionMode && !creditOnAccountMode}
                            onChange={(e) => { setCreditOnAccountMode(false); setManualSelectionMode(e.target.checked); }}
                            className="h-3.5 w-3.5 rounded border-white/40 text-[#0B3B2E] focus:ring-white/30"
                          />
                          Manual
                        </label>
                        {priorityInvoiceKeys.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setPriorityInvoiceKeys([])}
                            className="text-[11px] font-semibold text-slate-600 underline hover:text-slate-900"
                          >
                            Clear Priority
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Credit on Account — bypass invoice table entirely */}
                    {creditOnAccountMode ? (
                      <div className="flex flex-col items-center gap-3 px-6 py-8 text-center">
                        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100">
                          <span className="text-xl">💳</span>
                        </div>
                        <div>
                          <p className="text-sm font-bold text-emerald-800">Holding as Credit on Account</p>
                          <p className="mt-1 text-xs text-slate-500 max-w-sm">
                            KES {Number(formData.amount || 0).toLocaleString()} will be held in{" "}
                            <span className="font-semibold">2130 Unallocated Receipts</span> (liability). The PM can apply this credit to any future invoice for this tenant — no invoice allocation is needed now.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setCreditOnAccountMode(false)}
                          className="text-xs text-[#0B3B2E] underline"
                        >
                          Apply to invoices instead
                        </button>
                      </div>
                    ) : outstandingInvoices.length > 0 ? (
                      <div className="overflow-auto">
                        <table className="w-full border-collapse text-[11px]">
                          <thead className="sticky top-0 z-10 bg-[#0B3B2E] text-white">
                            <tr>
                              <th className="w-8 px-2 py-1.5" />
                              <th className="px-2 py-1.5 text-left text-[9px] font-black uppercase tracking-widest">Invoice / Bill</th>
                              <th className="w-40 px-2 py-1.5 text-left text-[9px] font-black uppercase tracking-widest">Class</th>
                              <th className="w-20 px-2 py-1.5 text-left text-[9px] font-black uppercase tracking-widest">Period</th>
                              <th className="w-36 px-2 py-1.5 text-left text-[9px] font-black uppercase tracking-widest">Due</th>
                              <th className="w-24 px-2 py-1.5 text-left text-[9px] font-black uppercase tracking-widest">Status</th>
                              <th className="w-24 px-2 py-1.5 text-right text-[9px] font-black uppercase tracking-widest">Invoiced</th>
                              <th className="w-24 px-2 py-1.5 text-right text-[9px] font-black uppercase tracking-widest">Paid</th>
                              <th className="w-28 px-2 py-1.5 text-right text-[9px] font-black uppercase tracking-widest">Outstanding</th>
                              <th className="w-16 px-2 py-1.5 text-center text-[9px] font-black uppercase tracking-widest">Priority</th>
                            </tr>
                          </thead>
                          <tbody>
                            {orderedOutstandingInvoices.map((invoice, index) => {
                              const priorityIndex = getPriorityIndex(invoice.invoiceKey);
                              const isSelected = Boolean(priorityIndex);
                              // same one-line identifier as the allocation workspace: number · description · unit
                              const invoiceLine = [billText(invoice.invoiceNumber, invoice.narration || invoice.invoiceLabel || invoice.period), invoice.unitLabel ? `Unit ${invoice.unitLabel}` : ""]
                                .filter(Boolean)
                                .join(" · ");
                              const isOverdue = Boolean(invoice.dueDate) && new Date(invoice.dueDate).getTime() < nowMs;
                              return (
                                <tr
                                  key={`${invoice.invoiceKey}-${index}`}
                                  onClick={() => togglePriorityInvoice(invoice.invoiceKey)}
                                  className={`cursor-pointer border-b border-gray-100 transition-colors hover:bg-slate-50 ${
                                    isSelected ? "bg-[#0B3B2E]/5" : index % 2 === 0 ? "bg-white" : "bg-slate-50/40"
                                  }`}
                                >
                                  <td className="px-2 py-1 align-middle">
                                    <input
                                      type="checkbox"
                                      checked={isSelected}
                                      onChange={() => togglePriorityInvoice(invoice.invoiceKey)}
                                      onClick={(e) => e.stopPropagation()}
                                      className="block h-3.5 w-3.5 rounded border-slate-300 text-[#0B3B2E] focus:ring-[#0B3B2E]"
                                    />
                                  </td>
                                  <td className="max-w-0 px-2 py-1 align-middle" title={invoiceLine}>
                                    <p className="truncate font-semibold text-slate-800">{invoiceLine}</p>
                                  </td>
                                  <td className="px-2 py-1 align-middle">
                                    <span className="block max-w-[10rem] truncate font-semibold text-slate-600">
                                      {[getChargeTypeLabel(invoice.chargeType), invoice.specificUtilityName].filter(Boolean).join(" · ")}
                                    </span>
                                  </td>
                                  <td className="whitespace-nowrap px-2 py-1 align-middle text-slate-700">{invoice.period || "-"}</td>
                                  <td className={`whitespace-nowrap px-2 py-1 align-middle ${isOverdue ? "font-bold text-red-600" : "text-slate-500"}`}>
                                    {invoice.dueDate ? `${isOverdue ? "Overdue " : ""}${fmtDate(invoice.dueDate)}` : "-"}
                                  </td>
                                  <td className={`whitespace-nowrap px-2 py-1 align-middle font-semibold ${invoice.status === "Partially Paid" ? "text-blue-700" : "text-slate-600"}`}>
                                    {invoice.status}
                                  </td>
                                  <td className="whitespace-nowrap px-2 py-1 text-right align-middle tabular-nums text-slate-500">
                                    Ksh {invoice.billedAmount.toLocaleString()}
                                  </td>
                                  <td className="whitespace-nowrap px-2 py-1 text-right align-middle tabular-nums text-slate-500">
                                    Ksh {invoice.paid.toLocaleString()}
                                  </td>
                                  <td className="whitespace-nowrap px-2 py-1 text-right align-middle font-black tabular-nums text-slate-900">
                                    Ksh {invoice.outstanding.toLocaleString()}
                                  </td>
                                  <td className="whitespace-nowrap px-2 py-1 text-center align-middle">
                                    {priorityIndex ? (
                                      <span className="border border-slate-300 bg-white px-2 py-0.5 text-[10px] font-black text-slate-700">
                                        #{priorityIndex}
                                      </span>
                                    ) : (
                                      <span className="text-[10px] text-slate-400">Auto</span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                          <tfoot>
                            <tr className="border-t-2 border-slate-200 bg-slate-50">
                              <td colSpan={6} className="px-2 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-slate-500">
                                {outstandingInvoices.length} open invoice{outstandingInvoices.length !== 1 ? "s" : ""}
                              </td>
                              <td className="whitespace-nowrap px-2 py-1 text-right text-[11px] tabular-nums font-bold text-slate-600">
                                Ksh {totalInvoiced.toLocaleString()}
                              </td>
                              <td className="whitespace-nowrap px-2 py-1 text-right text-[11px] tabular-nums font-bold text-slate-600">
                                Ksh {totalPaid.toLocaleString()}
                              </td>
                              <td className="whitespace-nowrap px-2 py-1 text-right text-[11px] tabular-nums font-black text-[#0B3B2E]">
                                Ksh {totalOutstanding.toLocaleString()}
                              </td>
                              <td />
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    ) : (
                      <div className="px-4 py-8 text-center text-xs text-slate-400">
                        No open invoices found for this tenant.
                      </div>
                    )}
                  </div>

                  {/* Receipt allocation preview */}
                  <div className="border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                    <p className="mb-1 text-[11px] font-black uppercase tracking-wide text-slate-800">Receipt Allocation Preview</p>
                    {Number(formData.amount) > 0 ? (
                      <div>
                        {allocationPreview.lines.some((line) => line.apply > 0) && (
                          <div className="overflow-x-auto">
                            <table className="w-full border-collapse border-t border-slate-200 bg-white text-[11px]">
                              <tbody>
                                {allocationPreview.lines.map((line, idx) => {
                                  if (!(line.apply > 0)) return null;
                                  const isHeld = line.invoiceId === PREPAYMENT_OPTION_KEY;
                                  const text = isHeld
                                    ? line.chargeTypeLabel || "Prepayment"
                                    : billText(line.invoiceNumber, line.narration || `${line.period} — ${line.chargeTypeLabel || line.chargeType}`);
                                  return (
                                    <tr key={`${line.period}-${line.chargeType}-${idx}`} className="border-b border-gray-100">
                                      <td className="max-w-0 px-2 py-1" title={text}><p className="truncate font-semibold text-slate-800">{text}</p></td>
                                      <td className="w-48 whitespace-nowrap px-2 py-1 text-right tabular-nums text-slate-500">
                                        {isHeld ? "Held as prepayment" : line.afterOutstanding > 0 ? `Ksh ${line.afterOutstanding.toLocaleString()} still owed` : "Clears the bill"}
                                      </td>
                                      <td className="w-32 whitespace-nowrap px-2 py-1 text-right font-black tabular-nums text-slate-900">Ksh {line.apply.toLocaleString()}</td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        )}
                        {allocationPreview.lines.every((l) => l.apply === 0) && (
                          <p className="text-xs text-slate-700">
                            {manualSelectionMode
                              ? "No selected invoice will receive this receipt yet. Save to hold as prepayment."
                              : "Entered amount does not apply to any open invoice yet."}
                          </p>
                        )}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500">Enter an amount to preview how this receipt clears open invoices.</p>
                    )}
                  </div>

                  {/* ── PREPAYMENT ALLOCATION ── */}
                  {!creditOnAccountMode && allocationPreview.unappliedAmount > 0.005 && (
                    <div className="border border-slate-200 bg-white">
                      <div className="flex items-center gap-3 border-b border-slate-200 bg-slate-50 px-2.5 py-1.5">
                        <div>
                          <p className="text-[11px] font-black uppercase tracking-wide text-slate-800">Prepayment Allocation</p>
                          <p className="text-[11px] font-semibold text-slate-600">
                            KES {allocationPreview.unappliedAmount.toLocaleString("en-KE", { minimumFractionDigits: 2 })} excess — tag how this should apply to future invoices
                          </p>
                        </div>
                      </div>
                      <div className="space-y-2 bg-[#0B3B2E]/5 p-4">
                        <p className="text-[10px] text-slate-500">
                          Receipt exceeds outstanding invoices. Tag the surplus so it auto-allocates when the matching invoice is raised.
                        </p>
                        {(() => {
                          const allUsedKeys = new Set(prepaymentLines.map((l) => l.billItemKey));
                          return prepaymentLines.map((line, idx) => {
                            const availableOptions = prepaymentTypeOptions.filter((opt) => opt.billItemKey === line.billItemKey || !allUsedKeys.has(opt.billItemKey));
                            return (
                              <div key={idx} className="flex items-center gap-2">
                                <div className="flex-1">
                                  <AppSelect
                                    value={line.billItemKey}
                                    onChange={(v) => {
                                      const opt = prepaymentTypeOptions.find((o) => o.billItemKey === v);
                                      setPrepaymentLines((prev) => {
                                        const updated = [...prev];
                                        updated[idx] = { ...updated[idx], billItemKey: v ?? "", label: opt?.label || (v ?? "") };
                                        return updated;
                                      });
                                    }}
                                    options={availableOptions.map((opt) => ({ value: opt.billItemKey, label: opt.label }))}
                                    size="sm"
                                  />
                                </div>
                                <div className="w-36">
                                  <CurrencyInput
                                    value={line.amount}
                                    onChange={(e) => {
                                      const val = parseFloat(e.target.value) || 0;
                                      setPrepaymentLines((prev) => {
                                        const updated = [...prev];
                                        updated[idx] = { ...updated[idx], amount: val };
                                        return updated;
                                      });
                                    }}
                                    inputClassName={inputClass.replace("px-2.5", "pl-10 pr-2.5")}
                                  />
                                </div>
                                {prepaymentLines.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => setPrepaymentLines((prev) => prev.filter((_, i) => i !== idx))}
                                    className="shrink-0 px-2 text-sm font-bold text-red-400 hover:text-red-600"
                                    title="Remove line"
                                  >
                                    ✕
                                  </button>
                                )}
                              </div>
                            );
                          });
                        })()}
                        <div className="flex items-center justify-between border-t border-[#0B3B2E]/10 pt-2">
                          {prepaymentLines.length < prepaymentTypeOptions.length ? (
                            <button
                              type="button"
                              onClick={() => {
                                const usedKeys = new Set(prepaymentLines.map((l) => l.billItemKey));
                                const nextOpt = prepaymentTypeOptions.find((opt) => !usedKeys.has(opt.billItemKey));
                                if (!nextOpt) return;
                                const remaining = parseFloat(Math.max(0, allocationPreview.unappliedAmount - prepaymentLines.reduce((s, l) => s + (Number(l.amount) || 0), 0)).toFixed(2));
                                setPrepaymentLines((prev) => [...prev, { billItemKey: nextOpt.billItemKey, label: nextOpt.label, amount: remaining }]);
                              }}
                              className="text-[11px] font-bold text-[#0B3B2E] hover:underline"
                            >
                              + Add line
                            </button>
                          ) : <span />}
                          <div className="text-right text-[11px]">
                            {Math.abs(prepayDiff) < 0.01 ? (
                              <span className="font-bold text-emerald-700">✓ Balanced</span>
                            ) : (
                              <span className="font-bold text-red-600">
                                {prepayDiff > 0 ? `KES ${prepayDiff.toLocaleString()} unallocated` : `KES ${Math.abs(prepayDiff).toLocaleString()} over-allocated`}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

        </div>

        {/* Sticky footer */}
        <div className="flex-shrink-0 border-t border-slate-200 bg-white px-3 py-2">
          <div className="flex items-center justify-end gap-2">
            <button
              onClick={() => navigate(backToPath, { replace: true })}
              className="h-7 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              onClick={() => handleSubmit(false)}
              disabled={!canSaveReceipt || isSaving}
              title={canSaveReceipt ? "Save receipt" : "You do not have permission to record receipts"}
              className={`inline-flex h-7 items-center gap-1.5 border px-3 text-xs font-black transition ${
                canSaveReceipt && !isSaving ? "border-[#0B3B2E] bg-white text-[#0B3B2E] hover:bg-[#F1F6F3]" : "cursor-not-allowed border-gray-300 bg-gray-100 text-gray-400"
              }`}
            >
              {isSaving ? <Spinner size="sm" /> : <FaSave />}
              {isSaving ? "Saving…" : "Save Only"}
            </button>
            <button
              onClick={() => handleSubmit(true)}
              disabled={!canSaveReceipt || isSaving}
              title={canSaveReceipt ? "Save and print receipt" : "You do not have permission to record receipts"}
              className={`inline-flex h-7 items-center gap-1.5 px-3 text-xs font-black text-white transition ${
                canSaveReceipt && !isSaving ? `${MILIK_GREEN} ${MILIK_GREEN_HOVER}` : "cursor-not-allowed bg-gray-400"
              }`}
            >
              {isSaving ? <Spinner size="sm" /> : <FaSave />}
              {isSaving ? "Saving…" : "Save & Print Receipt"}
            </button>
          </div>
        </div>

      </div>
    </DashboardLayout>
  );
};

export default AddReceipt;
