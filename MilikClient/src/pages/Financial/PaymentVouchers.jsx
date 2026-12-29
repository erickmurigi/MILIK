import React, { useCallback, useEffect, useMemo, useState } from "react";
import BankDetailsFields from "../../components/common/BankDetailsFields";
import { printDocument, printTabularList } from "../../utils/printKit";
import { useEntityCache } from "../../hooks/useEntityCache";
import AppSelect from "../../components/common/AppSelect";
import CurrencyInput from "../../components/common/CurrencyInput";
import Modal from "../../components/common/Modal";
import { adminRequests } from "../../utils/requestMethods";
import useDebounce from "../../hooks/useDebounce";
import {
  FaBook,
  FaCheck,
  FaDownload,
  FaEdit,
  FaFileInvoiceDollar,
  FaFilePdf,
  FaFilter,
  FaPlus,
  FaPrint,
  FaSave,
  FaSearch,
  FaTrash,
  FaUndo,
} from "react-icons/fa";
import { useDispatch, useSelector } from "react-redux";
import { toast } from "react-toastify";
import { useLocation, useNavigate } from "react-router-dom";
import DashboardLayout from "../../components/Layout/DashboardLayout";
import JournalEntriesDrawer from "../../components/Accounting/JournalEntriesDrawer";
import { isSelfManagingLandlordCompany } from "../../utils/companyModules";
import { selectCurrentCompany, selectCurrentUser, selectAllProperties } from "../../redux/selectors";
import { hasCompanyPermission } from "../../utils/permissions";
import useScopedSessionDraft, { buildScopedDraftKey } from "../../hooks/useScopedSessionDraft";
import { useConfirm } from "../../context/ConfirmContext";
import { fmtDate } from "../../utils/dates";
import {
  createPaymentVoucher,
  deletePaymentVoucher,
  getPaymentVouchers,
  updatePaymentVoucher,
  updatePaymentVoucherStatus,
} from "../../redux/apiCalls";
import { getCachedChartOfAccounts } from "../../utils/chartOfAccountsCache";
import { getCachedActiveServiceProviders } from "../../utils/serviceProvidersCache";
import { getProperties } from "../../redux/propertyRedux";
import { saleApi } from "../../services/propertySaleApi";
import { fetchCompanySettings, selectCompanySettings } from "../../redux/companySettingsRedux";
import useApprovalGuard from "../../hooks/useApprovalGuard";
import { useTabState } from "../../hooks/useTabState";
import { usePagedList } from "../../hooks/usePagedList";
import { fetchAllPages } from "../../utils/fetchAllPages";
import PaginationBar from '../../components/PaginationBar';
import MilikTable from '../../components/common/MilikTable';
import ListToolbar from '../../components/common/ListToolbar';
import { useChangeEffect } from "../../hooks/useChangeEffect";
import { isSelectablePayable } from "../../utils/payableAccounts";

const DEFAULT_PAGE_SIZE = 50;
const isRawObjectId = (s) => /^[a-f\d]{24}$/i.test(String(s || ""));

// Same field standard as the landlord form: bold labels, compact square inputs, readable text.
const VOUCHER_LABEL = "mb-1 block text-xs font-black text-slate-900";
const VOUCHER_INPUT = "h-7 w-full border border-slate-300 bg-white px-2.5 text-sm text-slate-900 outline-none placeholder:text-slate-500 transition focus:border-[#0B3B2E] focus:ring-1 focus:ring-[#0B3B2E]/20";
// Same grey-header-bar Section used by AddLandlord.jsx — the house standard for a form card.
const Section = ({ title, action, children }) => (
  <div className="border border-slate-200 bg-white">
    <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-1.5">
      <h3 className="text-[11px] font-black uppercase tracking-wide text-slate-800">{title}</h3>
      {action}
    </div>
    <div className="p-2.5">{children}</div>
  </div>
);
const whtFor = (gross, rate) => Math.round(Number(gross || 0) * Number(rate || 0)) / 100;
// Landlord-side vouchers (and sale_owner_expense) post to a control account, so their lines have no payable or expense account of their own
const LANDLORD_CONTROL_CATEGORY_VALUES = new Set(["landlord_maintenance", "landlord_other", "landlord_remittance", "deposit_refund", "sale_owner_expense"]);
const formatKes = (value) => `KES ${Number(value || 0).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
const wordsBelowThousand = (n) => {
  const parts = [];
  if (n >= 100) { parts.push(`${ONES[Math.floor(n / 100)]} Hundred`); n %= 100; if (n) parts.push("and"); }
  if (n >= 20) { parts.push(TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : "")); }
  else if (n > 0) parts.push(ONES[n]);
  return parts.join(" ");
};
/** 1250.5 -> "Kenya Shillings One Thousand Two Hundred and Fifty and Fifty Cents Only" (printed on a voucher so the figure can't be altered unnoticed) */
const amountInWords = (value) => {
  const total = Math.round(Number(value) * 100);
  if (!Number.isFinite(total) || total <= 0) return "";
  let shillings = Math.floor(total / 100);
  const cents = total % 100;
  const scales = ["", "Thousand", "Million", "Billion", "Trillion"];
  const groups = [];
  for (let i = 0; shillings > 0 && i < scales.length; i += 1, shillings = Math.floor(shillings / 1000)) {
    const chunk = shillings % 1000;
    if (chunk) groups.unshift(`${wordsBelowThousand(chunk)}${scales[i] ? ` ${scales[i]}` : ""}`);
  }
  const shillingWords = groups.join(" ") || "Zero";
  return `Kenya Shillings ${shillingWords}${cents ? ` and ${wordsBelowThousand(cents)} Cents` : ""} Only`;
};

const PMS_CATEGORIES = [
  { value: "landlord_maintenance", label: "Accounts Payable – Maintenance", landlordLabel: "Accounts Payable – Maintenance", propertyRequired: true,  explicitDebitAccount: false, pmsOnly: true },
  // Made only by Settle Deposit on a terminated tenant (it needs the tenant to post correctly) — listed for the list/filter
  { value: "deposit_refund",       label: "Deposit Refund",                 landlordLabel: "Deposit Refund",                 propertyRequired: true,  explicitDebitAccount: false, pmsOnly: true, systemOnly: true },
  { value: "landlord_other",       label: "Accounts Payable – Other",       landlordLabel: "Accounts Payable – Other",       propertyRequired: true,  explicitDebitAccount: false, pmsOnly: true },
  // System-generated only, by "Pay Landlord" on a processed statement — not offered in the New
  // Voucher form (see creatableCategoryOptions below), just here so the list/filter can show and
  // search by a clear label instead of falling back to the raw "landlord_remittance" enum value.
  { value: "landlord_remittance",  label: "Landlord Statement Payment",     landlordLabel: "Landlord Statement Payment",     propertyRequired: true,  explicitDebitAccount: false, pmsOnly: true, systemOnly: true },
  { value: "manager_property",     label: "Operating Expense (Property)",   landlordLabel: "Operating Expense (Property)",   propertyRequired: true,  explicitDebitAccount: true,  pmsOnly: true },
];
const BASE_CATEGORIES = [
  ...PMS_CATEGORIES,
  { value: "company_operational", label: "Operating Expense (Company)", landlordLabel: "Operating Expense (Company)", propertyRequired: false, explicitDebitAccount: true },
  // Recorded in Petty Cash Management, which also updates the petty cash box — kept here for older vouchers
  { value: "petty_cash_float",    label: "Petty Cash Float Top-up",    landlordLabel: "Petty Cash Float Top-up",    propertyRequired: false, explicitDebitAccount: true, systemOnly: true },
  { value: "petty_cash_expense",  label: "Petty Cash Expense",         landlordLabel: "Petty Cash Expense",         propertyRequired: false, explicitDebitAccount: true, systemOnly: true },
  // Owner Expense Recoverable (1313): costs the company pays on a property-sale owner's behalf — same
  // "control account" shape as the landlord categories above, but billed to a SaleOwner, not a Property.
  { value: "sale_owner_expense",  label: "Owner Expense Recoverable",  landlordLabel: "Owner Expense Recoverable",  propertyRequired: false, explicitDebitAccount: false, saleOwnerRequired: true, propertySaleOnly: true },
];

const CASHBOOK_PATTERN = /cash|bank|m-?pesa|mobile money|wallet|petty|till|collection/i;
const isCashbookLikeAccount = (account = {}) =>
  String(account?.type || "").toLowerCase() === "asset" &&
  CASHBOOK_PATTERN.test(`${account?.name || ""} ${account?.group || ""} ${account?.subGroup || ""}`);

const statusColors = {
  draft: "bg-slate-100 text-slate-700 border-slate-200",
  approved: "bg-blue-100 text-blue-700 border-blue-200",
  paid: "bg-green-100 text-green-700 border-green-200",
  reversed: "bg-amber-100 text-amber-700 border-amber-200",
};

const newVoucherLine = (seed = {}) => ({
  key: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  expenseItemId: "",
  description: "",
  propertyId: "",
  expenseAccountId: "",
  payableAccountId: "",
  amount: "",
  whtRate: "",
  ...seed,
});
// A single-amount voucher (from a statement or requisition) becomes one line
const rateFromAmounts = (amount, wht) =>
  Number(amount) > 0 && Number(wht) > 0 ? String(Math.round((Number(wht) / Number(amount)) * 10000) / 100) : "";
const withVoucherLines = (form) => (form.lines?.length
  ? form
  : { ...form, lines: [newVoucherLine({ amount: String(form.amount || ""), whtRate: rateFromAmounts(form.amount, form.whtAmount) })] });

const blankForm = {
  category: "company_operational",
  propertyId: "",
  saleOwnerId: "",
  saleProjectId: "",
  debitAccountId: "",
  settlementAccountId: "",
  lines: [newVoucherLine()],
  whtAccountId: "",
  serviceProviderId: "",
  payeeName: "",
  payeeBank: { bankName: "", branchName: "", accountName: "", accountNumber: "", mobileNumber: "" },
  paymentMethod: "bank_transfer",
  dueDate: new Date().toISOString().split("T")[0],
  narration: "",
  status: "draft",
  reference: "",
  sourceRequisitionId: "",
  sourceRequisitionNo: "",
};

const PaymentVouchers = () => {
  const confirm = useConfirm();
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const currentCompany = useSelector(selectCurrentCompany);
  const currentUser = useSelector(selectCurrentUser);
  const properties = useSelector(selectAllProperties);
  const { propertiesLoaded } = useEntityCache(currentCompany?._id);
  const hasPMS = Boolean(currentCompany?.modules?.propertyManagement);
  const hasPropertySale = Boolean(currentCompany?.modules?.propertySale);
  const isLandlordWorkspace = useMemo(
    () => isSelfManagingLandlordCompany(currentCompany || currentUser?.company || null),
    [currentCompany, currentUser?.company]
  );
  const categories = useMemo(
    () => BASE_CATEGORIES
      .filter((c) => (hasPMS || !c.pmsOnly) && (hasPropertySale || !c.propertySaleOnly))
      .map((c) => ({ ...c, label: isLandlordWorkspace ? c.landlordLabel : c.label })),
    [hasPMS, hasPropertySale, isLandlordWorkspace]
  );
  // Vouchers have one right for create / edit / delete: "process" ("Create / post payment vouchers"),
  // exactly what the server checks (routes/propertyRoutes/paymentVouchers.js). Asking for create/update/
  // delete — which don't exist for vouchers — hid these buttons from everyone but Full-access users.
  const canProcessVoucher = hasCompanyPermission(currentUser || {}, currentCompany, "paymentVouchers", "process", "accounts");
  const canCreateVoucher = canProcessVoucher;
  const canUpdateVoucher = canProcessVoucher;
  const canApproveVoucher = hasCompanyPermission(currentUser || {}, currentCompany, "paymentVouchers", "approve", "accounts");
  const canReverseVoucher = hasCompanyPermission(currentUser || {}, currentCompany, "paymentVouchers", "reverse", "accounts");
  const canDeleteVoucher = canProcessVoucher;
  const approvalBlock = useApprovalGuard();

  const voucherDraftKey = buildScopedDraftKey({
    page: "payment-vouchers",
    companyId: currentCompany?._id,
    userId: currentUser?._id || currentUser?.id || currentUser?.email,
  });
  const [voucherDraft, setVoucherDraft] = useScopedSessionDraft(voucherDraftKey, {
    filters: { search: "", category: "all", status: "all", propertyId: "all", startDate: "", endDate: "" },
  });
  const filters = voucherDraft.filters || { search: "", category: "all", status: "all", propertyId: "all", startDate: "", endDate: "" };
  const debouncedSearch = useDebounce(filters.search, 400);
  const setFilters = useCallback((value) => setVoucherDraft((prev) => ({ ...prev, filters: typeof value === "function" ? value(prev.filters || filters) : value })), []);
  const setFilter = useCallback((key) => (e) => setFilters((prev) => ({ ...prev, [key]: e.target.value })), [setFilters]);
  const [saving, setSaving] = useState(false);
  const [rowActionKey, setRowActionKey] = useState("");
  const [liabilityAccounts, setLiabilityAccounts] = useState([]);
  const [debitAccounts, setDebitAccounts] = useState([]);
  const [settlementAccounts, setSettlementAccounts] = useState([]);
  const [serviceProvidersList, setServiceProvidersList] = useState([]);
  const [saleOwnersList, setSaleOwnersList] = useState([]);
  const [saleProjectsList, setSaleProjectsList] = useState([]);
  const [selectedIds, setSelectedIds] = useState([]);
  const [chargeProperty, setChargeProperty] = useState(null); // null = closed, "" = keep each voucher's own property
  const [charging, setCharging] = useState(false);
  // Rendered under more than one route; keying tab state by the actual route keeps each tab separate
  // and lets closing a tab clear its own state.
  const tabRoute = location.pathname;
  const [pageSize, setPageSize] = useTabState(`${tabRoute}:pageSize`, DEFAULT_PAGE_SIZE);
  const [currentPage, setCurrentPage] = useTabState(`${tabRoute}:currentPage`, 1);
  const [pendingPayVoucher, setPendingPayVoucher] = useState(null);
  const [pendingPaySettlementId, setPendingPaySettlementId] = useState("");
  // Lazy initializer avoids a flash of the list on a direct/refreshed load of the
  // "/new" URL — the sync effect below (which reruns on every subsequent route
  // change, not just mount) is what actually fixes the stale-modal bug.
  const [showModal, setShowModal] = useState(() => location.pathname === "/accounts/payment-vouchers/new");
  const [editingVoucherId, setEditingVoucherId] = useState("");
  const [glVoucher, setGlVoucher] = useState(null);
  const [form, setForm] = useState(blankForm);
  // saving a new voucher straight as approved/paid would be the preparer approving it (unless raised from an approved requisition)
  const createApprovalBlock = form.sourceRequisitionId ? "" : approvalBlock(currentUser?._id || currentUser?.id, "payment voucher");
  // Collapsed by default — most vouchers don't need payee bank details up front (cash/already-on-file
  // vendors). Clicking to open it, loading a vendor with details on file, or editing a voucher that
  // already has some saved all reveal it; it never auto-hides once shown or once data exists.
  const [payeeBankOpen, setPayeeBankOpen] = useState(false);
  const hasPayeeBankValues = Object.values(form.payeeBank || {}).some((v) => String(v || "").trim());
  const selectedCategoryMeta = useMemo(
    () => categories.find((category) => category.value === form.category) || categories[0] || BASE_CATEGORIES[0],
    [categories, form.category]
  );
  const selectedSettlementAcc = useMemo(() => settlementAccounts.find((a) => String(a._id) === form.settlementAccountId), [settlementAccounts, form.settlementAccountId]);
  const selectedServiceProvider = useMemo(() => serviceProvidersList.find((sp) => String(sp._id) === form.serviceProviderId), [serviceProvidersList, form.serviceProviderId]);
  // The vendor list is active-only; a voucher already tied to a since-deactivated vendor still
  // needs to show its name in the picker and payee field instead of going blank.
  const providerOptions = useMemo(() => {
    const options = serviceProvidersList.map((sp) => ({ value: sp._id, label: `${sp.name}${sp.subjectToWht ? ` (WHT ${sp.whtRate}%)` : ""}` }));
    if (form.serviceProviderId && !serviceProvidersList.some((sp) => String(sp._id) === String(form.serviceProviderId))) {
      options.push({ value: form.serviceProviderId, label: `${form.serviceProviderName || "Unknown vendor"} (Inactive)` });
    }
    return options;
  }, [serviceProvidersList, form.serviceProviderId, form.serviceProviderName]);
  const companySettings = useSelector(selectCompanySettings);
  const expenseItems = useMemo(() => companySettings?.expenseItems || [], [companySettings]);
  const expenseCategoryNameById = useMemo(
    () => new Map((companySettings?.expenseCategories || []).map((c) => [String(c._id), c.name])),
    [companySettings]
  );
  // AppSelect has no native option-grouping, so items are sorted by category and the category name
  // is prefixed onto the label instead — gives the same "grouped" navigation benefit without touching
  // the shared component. Uncategorized items sort last.
  const expenseItemOptions = useMemo(() => {
    const active = expenseItems.filter((item) => item?.isActive !== false);
    const categoryOf = (item) => expenseCategoryNameById.get(String(item?.category)) || "";
    const sorted = [...active].sort((a, b) => {
      const ca = categoryOf(a), cb = categoryOf(b);
      if (!ca && cb) return 1;
      if (ca && !cb) return -1;
      if (ca !== cb) return ca.localeCompare(cb);
      return String(a.name).localeCompare(String(b.name));
    });
    return sorted.map((item) => {
      const category = categoryOf(item);
      return { value: String(item._id), label: category ? `[${category}] ${item.name}` : item.name };
    });
  }, [expenseItems, expenseCategoryNameById]);
  const lineTotals = useMemo(() => {
    const amount = form.lines.reduce((sum, line) => sum + (Number(line.amount) || 0), 0);
    const wht = form.lines.reduce((sum, line) => sum + whtFor(line.amount, line.whtRate), 0);
    return { amount: Math.round(amount * 100) / 100, wht: Math.round(wht * 100) / 100 };
  }, [form.lines]);

  const showExpenseAccountColumn = Boolean(selectedCategoryMeta?.explicitDebitAccount) && form.category !== "petty_cash_float";

  const defaultWhtAccount = useMemo(() => liabilityAccounts.find((a) => String(a.code) === "2141"), [liabilityAccounts]);
  const defaultPayable = companySettings?.accountingDefaultsResolved?.accountsPayableAccount || null;
  const defaultPayableLabel = defaultPayable ? `${defaultPayable.code ? `${defaultPayable.code} – ` : ""}${defaultPayable.name}` : "";
  const isPaidNow = form.status === "paid";
  const showPayableColumn = !LANDLORD_CONTROL_CATEGORY_VALUES.has(form.category);

  // Journal preview: one debit per expense account, and one credit per payable (or cash when paid now), summed from the lines
  const journalPreview = useMemo(() => {
    const accountLabel = (id) => {
      const account = [...debitAccounts, ...liabilityAccounts].find((a) => String(a._id) === String(id));
      return account ? `${account.code} – ${account.name}` : null;
    };
    const sumBy = (keyOf) => {
      const rows = new Map();
      for (const line of form.lines) {
        const amount = Number(line.amount) || 0;
        if (!amount) continue;
        const key = keyOf(line);
        rows.set(key, (rows.get(key) || 0) + amount);
      }
      return Array.from(rows, ([key, amount]) => ({ key, amount }));
    };
    const explicit = selectedCategoryMeta?.explicitDebitAccount && form.category !== "petty_cash_float";
    const debits = sumBy((line) => line.expenseAccountId || "").map((row) => ({
      ...row,
      label: accountLabel(row.key) || (explicit ? null : "Auto from category"),
    }));
    const payables = sumBy((line) => line.payableAccountId || defaultPayable?._id || "").map((row) => ({
      ...row,
      label: accountLabel(row.key) || defaultPayableLabel || "No default payable set",
    }));
    return { debits, payables };
  }, [form.lines, form.category, selectedCategoryMeta, debitAccounts, liabilityAccounts, defaultPayable, defaultPayableLabel]);

  const whtAccountLabel = form.whtAccountId
    ? (() => { const w = liabilityAccounts.find((a) => String(a._id) === form.whtAccountId); return w ? `${w.code} – ${w.name}` : "WHT Payable"; })()
    : `${defaultWhtAccount?.code || "2141"} – ${defaultWhtAccount?.name || "WHT Payable"}`;
  const journalRows = [
    ...journalPreview.debits.map((row) => ({ key: `dr-${row.key}`, side: "Dr", label: row.label || "Select expense account", amount: row.amount })),
    ...(isPaidNow
      ? [
        { key: "cash", side: "Cr", label: selectedSettlementAcc ? `${selectedSettlementAcc.code} – ${selectedSettlementAcc.name}` : "Select cashbook", amount: lineTotals.amount - lineTotals.wht },
        ...(lineTotals.wht > 0 ? [{ key: "wht", side: "Cr", label: whtAccountLabel, amount: lineTotals.wht }] : []),
      ]
      : journalPreview.payables.map((row) => ({ key: `cr-${row.key}`, side: "Cr", label: row.label, amount: row.amount }))),
  ];
  const journalTotals = journalRows.reduce((acc, row) => {
    if (row.side === "Dr") acc.dr += row.amount; else acc.cr += row.amount;
    return acc;
  }, { dr: 0, cr: 0 });

  const updateLine = (key, patch) => setForm((prev) => ({
    ...prev,
    lines: prev.lines.map((line) => (line.key === key ? { ...line, ...patch } : line)),
  }));
  const addLine = () => setForm((prev) => ({
    ...prev,
    lines: [...prev.lines, newVoucherLine({ whtRate: prev.lines[prev.lines.length - 1]?.whtRate || "" })],
  }));
  const removeLine = (key) => setForm((prev) => (prev.lines.length > 1
    ? { ...prev, lines: prev.lines.filter((line) => line.key !== key) }
    : prev));
  // Picking an expense item brings its ledger account, and fills the description and amount when they are still empty
  const pickExpenseItem = (key, itemId) => {
    const item = expenseItems.find((i) => String(i._id) === String(itemId));
    setForm((prev) => ({
      ...prev,
      lines: prev.lines.map((line) => (line.key !== key ? line : {
        ...line,
        expenseItemId: itemId ? String(itemId) : "",
        expenseAccountId: item?.expenseAccount ? String(item.expenseAccount) : "",
        payableAccountId: item?.payableAccount ? String(item.payableAccount) : "",
        description: line.description || item?.name || "",
        amount: line.amount || (item?.defaultAmount ? String(item.defaultAmount) : ""),
      })),
    }));
  };

  // Fills the payee bank from the chosen service provider, or from the landlord of the chosen property.
  // The server resolves the record, so the form and a saved voucher always agree.
  const fillPayeeBank = async ({ serviceProvider = "", property = "", saleOwner = "" }) => {
    if (!currentCompany?._id) return;
    try {
      const res = await adminRequests.get("/payment-vouchers/payee-bank", {
        params: { business: currentCompany._id, serviceProvider, property, saleOwner, category: form.category },
      });
      const bank = res?.data?.payeeBank;
      if (bank) setForm((prev) => ({ ...prev, payeeBank: { ...blankForm.payeeBank, ...bank } }));
    } catch (error) {
      // Filling is a convenience; the bank can still be typed by hand. Logged so a failure can be traced.
      console.warn("Payee bank lookup failed", error?.response?.status, error?.message);
    }
  };


  const normalizeVoucher = (voucher) => ({
    ...voucher,
    propertyId: voucher?.property?._id || voucher?.property || voucher?.propertyId || "",
    propertyName: voucher?.property?.propertyName || voucher?.property?.name || voucher?.propertyName
      || (voucher?.saleProject?.name || voucher?.saleProjectName || "")
      || (["company_operational", "petty_cash_float", "petty_cash_expense"].includes(String(voucher?.category || "")) ? "Company / Internal" : "N/A"),
    landlordName: voucher?.landlord?.landlordName || voucher?.landlord?.name || voucher?.landlordName || "N/A",
    saleOwnerId: voucher?.saleOwner?._id || voucher?.saleOwner || voucher?.saleOwnerId || "",
    saleOwnerName: voucher?.saleOwner?.fullName || voucher?.saleOwnerName || "",
    saleProjectId: voucher?.saleProject?._id || voucher?.saleProject || voucher?.saleProjectId || "",
    saleProjectName: voucher?.saleProject?.name || voucher?.saleProjectName || "",
    liabilityAccountId: voucher?.liabilityAccount?._id || voucher?.liabilityAccount || voucher?.liabilityAccountId || "",
    liabilityAccountName: voucher?.liabilityAccount?.name || voucher?.liabilityAccountName || "N/A",
    debitAccountId: voucher?.debitAccount?._id || voucher?.debitAccount || voucher?.debitAccountId || "",
    debitAccountName: voucher?.debitAccount?.name || voucher?.debitAccountName || "N/A",
    settlementAccountId: voucher?.settlementAccount?._id || voucher?.settlementAccount || voucher?.settlementAccountId || "",
    settlementAccountName: voucher?.settlementAccount?.name || voucher?.settlementAccountName || "N/A",
    sourceRequisitionId: voucher?.sourceRequisition?._id || voucher?.sourceRequisition || voucher?.sourceRequisitionId || "",
    sourceRequisitionNo: voucher?.sourceRequisition?.requisitionNo || voucher?.sourceRequisition?.referenceNo || voucher?.sourceRequisitionNo || "",
    serviceProviderId: voucher?.serviceProvider?._id || voucher?.serviceProvider || voucher?.serviceProviderId || "",
    serviceProviderName: voucher?.serviceProvider?.name || voucher?.serviceProviderName || "",
    payeeName: voucher?.payeeName || "",
    payeeBank: { ...blankForm.payeeBank, ...(voucher?.payeeBank || {}) },
    paymentMethod: voucher?.paymentMethod || "bank_transfer",
    // Who this voucher is actually payable to, across every category — a registered
    // landlord, a registered sale owner, a registered Service Provider, or a free-text
    // payee name, in that order. Drives the "Payee" list column and GL detail panel
    // (see below); the print template's own "Landlord / Owner" field intentionally
    // keeps using landlordName directly since it's landlord-specific, not a general payee.
    payeeDisplay:
      voucher?.landlord?.landlordName || voucher?.landlord?.name || voucher?.landlordName ||
      voucher?.saleOwner?.fullName || voucher?.saleOwnerName ||
      voucher?.serviceProvider?.name  || voucher?.serviceProviderName ||
      voucher?.payeeName || "",
    whtAmount: voucher?.whtAmount != null ? String(voucher.whtAmount) : "",
    whtAccountId: voucher?.whtAccountId?._id || voucher?.whtAccountId || "",
  });

  useEffect(() => {
    if (!currentCompany?._id || !hasPMS) return;
    if (!propertiesLoaded) dispatch(getProperties({ business: currentCompany._id }));
  }, [currentCompany?._id, hasPMS]);  // eslint-disable-line react-hooks/exhaustive-deps

  // Sale owners/projects for the sale_owner_expense category's pickers — same lists the
  // Property Sale module itself uses (saleApi.listOwners/listProjects).
  useEffect(() => {
    if (!currentCompany?._id || !hasPropertySale) return;
    (async () => {
      try {
        const [owners, projects] = await Promise.all([
          saleApi.listOwners({ business: currentCompany._id, status: "active", limit: 500 }),
          saleApi.listProjects({ business: currentCompany._id, limit: 500 }),
        ]);
        setSaleOwnersList(Array.isArray(owners?.data) ? owners.data : []);
        setSaleProjectsList(Array.isArray(projects?.data) ? projects.data : []);
      } catch (error) {
        console.warn("Failed to load sale owners/projects", error?.message);
      }
    })();
  }, [currentCompany?._id, hasPropertySale]);

  useEffect(() => {
    if (currentCompany?._id) dispatch(fetchCompanySettings(currentCompany._id));
  }, [currentCompany?._id, dispatch]);

  // "/accounts/payment-vouchers" and "/accounts/payment-vouchers/new" both render
  // this same component, and React re-renders the SAME mounted instance across
  // that route change instead of remounting it (same component, same position).
  // Navigating between them via the tab bar (or back/forward, or a direct URL
  // load) only ever changes location.pathname — it never runs openCreate()'s or
  // closeForm()'s own setShowModal() calls. Without this, the "new voucher" form
  // stayed on screen after switching to a different tab because nothing told
  // showModal to close. This only fires when the route itself actually changes,
  // so it never fights openEdit() (which opens the modal without navigating).
  useEffect(() => {
    setShowModal(location.pathname === "/accounts/payment-vouchers/new");
  }, [location.pathname]);

  useEffect(() => {
    if (!location.state) return;

    const { openCreate, prefill, search, listFilters } = location.state || {};

    // Reached from a dashboard count: show exactly those vouchers
    if (listFilters) {
      setFilters({ search: "", category: "all", status: "all", propertyId: "all", startDate: "", endDate: "", ...listFilters });
      setCurrentPage(1);
    }

    if (search) {
      setFilters((prev) => ({ ...prev, search: String(search || "") }));
    }

    if (openCreate && prefill) {
      setEditingVoucherId("");
      setForm(withVoucherLines({
        ...blankForm,
        ...prefill,
      }));
      setShowModal(true);
    }

    navigate(location.pathname, { replace: true, state: null });
  }, [location.pathname, location.state, navigate]);

  useEffect(() => {
    const loadAccounts = async () => {
      if (!currentCompany?._id) return;
      try {
        const [rows, spRows] = await Promise.all([
          getCachedChartOfAccounts(currentCompany._id),
          getCachedActiveServiceProviders(currentCompany._id),
        ]);
        const postingAccounts = Array.isArray(rows) ? rows.filter((row) => row?.isPosting !== false && row?.isActive !== false) : [];
        setLiabilityAccounts(postingAccounts.filter((row) => String(row?.type || "").toLowerCase() === "liability"));
        setDebitAccounts(
          postingAccounts.filter(
            (row) =>
              String(row?.type || "").toLowerCase() === "expense" ||
              isCashbookLikeAccount(row)
          )
        );
        setSettlementAccounts(postingAccounts.filter((row) => isCashbookLikeAccount(row)));
        setServiceProvidersList(spRows);
      } catch (error) {
        toast.error(error?.response?.data?.message || "Failed to load chart of accounts");
      }
    };
    loadAccounts();
  }, [currentCompany?._id]);

  const toAccountOptions = (list) =>
    list.map((a) => ({
      value: a._id,
      label: `${a.code} – ${a.name}`,
      description: [
        a.type ? a.type.charAt(0).toUpperCase() + a.type.slice(1) : "",
        a.subGroup || a.group || "",
      ].filter(Boolean).join(" · "),
    }));

  const liabilityAccountOptions = useMemo(() => toAccountOptions(liabilityAccounts), [liabilityAccounts]);
  const payableAccountOptions = useMemo(() => toAccountOptions(liabilityAccounts.filter(isSelectablePayable)), [liabilityAccounts]);
  const debitAccountOptions     = useMemo(() => toAccountOptions(debitAccounts),     [debitAccounts]);
  const settlementAccountOptions = useMemo(() => toAccountOptions(settlementAccounts), [settlementAccounts]);

  const propertyOptions = useMemo(
    () => properties.map((p) => ({ value: p._id, label: p.propertyName || p.name || "Property" })),
    [properties]
  );

  const saleOwnerOptions = useMemo(
    () => saleOwnersList.map((o) => ({ value: o._id, label: `${o.fullName}${o.ownerNumber ? ` (${o.ownerNumber})` : ""}` })),
    [saleOwnersList]
  );
  const saleProjectOptions = useMemo(
    () => saleProjectsList.map((p) => ({ value: p._id, label: `${p.name}${p.projectNumber ? ` (${p.projectNumber})` : ""}` })),
    [saleProjectsList]
  );

  const categoryOptions = useMemo(
    () => categories.map((c) => ({ value: c.value, label: c.label })),
    [categories]
  );
  // The New Voucher form's own category picker — excludes systemOnly categories, which are made elsewhere
  // (Pay Landlord, Settle Deposit, Petty Cash Management). Editing
  // an existing voucher that already carries one of those categories still needs to show it
  // correctly (as a non-reselectable, display-only entry) rather than render blank.
  const creatableCategoryOptions = useMemo(() => {
    const base = categories.filter((c) => !c.systemOnly).map((c) => ({ value: c.value, label: c.label }));
    if (form.category && !base.some((o) => o.value === form.category)) {
      const current = categories.find((c) => c.value === form.category);
      if (current) return [...base, { value: current.value, label: current.label }];
    }
    return base;
  }, [categories, form.category]);

  // The page's own rows for exactly these filters + page, cached per tab: revisits and paging back
  // paint at once, and hovering the pager loads the next page ahead of the click.
  const voucherParams = useMemo(() => {
    if (!currentCompany?._id) return null;
    // "All statuses" means the working list (reversed vouchers hidden); "Everything" adds them back
    const showEverything = filters.status === "everything";
    return {
      business: currentCompany._id,
      company: currentCompany._id,
      category: filters.category,
      status: showEverything ? "all" : filters.status,
      includeReversed: showEverything,
      propertyId: filters.propertyId,
      startDate: filters.startDate,
      endDate: filters.endDate,
      search: debouncedSearch,
      page: currentPage,
      limit: pageSize,
    };
  }, [currentCompany?._id, debouncedSearch, filters.category, filters.status, filters.propertyId, filters.startDate, filters.endDate, currentPage, pageSize]);
  const fetchVoucherPage = useCallback(
    (params, opts) => getPaymentVouchers(params, opts).then((res) => ({ ...res, data: (res.data || []).map(normalizeVoucher) })),
    []
  );
  const onVoucherListError = useCallback(
    (error) => toast.error(error?.response?.data?.message || "Failed to load payment vouchers"),
    []
  );
  const {
    rows: vouchers, pages: serverPages, total: serverTotal, loading, reload: loadVouchers, prefetchPage,
  } = usePagedList(tabRoute, voucherParams, fetchVoucherPage, { onError: onVoucherListError });
  // after the list is loaded: it reads `vouchers`, which only exists from here on
  const editingVoucher = useMemo(() => (editingVoucherId ? vouchers.find((row) => row._id === editingVoucherId) : null), [editingVoucherId, vouchers]);

  const filtered = vouchers;

  const stats = useMemo(() => {
    const total = filtered.reduce((sum, voucher) => sum + Number(voucher.amount || 0), 0);
    const paid = filtered.filter((voucher) => voucher.status === "paid").reduce((sum, voucher) => sum + Number(voucher.amount || 0), 0);
    const draft = filtered.filter((voucher) => voucher.status === "draft").length;
    return { count: filtered.length, total, paid, draft };
  }, [filtered]);

  const selectedRows = useMemo(() => filtered.filter((voucher) => selectedIds.includes(voucher._id)), [filtered, selectedIds]);

  // The on-screen table is server-paginated (one page at a time) — printing or
  // exporting the whole filtered register needs its own fetch with every matching
  // row, not just whatever page happens to be visible.
  const fetchAllFilteredVouchers = async () => {
    // the server sends at most 200 rows per request, so ask for every page
    const bodies = await fetchAllPages((page, limit) => getPaymentVouchers({ ...voucherParams, page, limit }), 200);
    return bodies.flatMap((body) => (Array.isArray(body?.data) ? body.data : [])).map(normalizeVoucher);
  };

  const categoryLabel = (voucher) => categories.find((c) => c.value === voucher.category)?.label || voucher.category || "-";

  const handlePrintList = async () => {
    if (!currentCompany?._id) return;
    try {
      const printRows = await fetchAllFilteredVouchers();
      if (printRows.length === 0) {
        toast.info("There are no vouchers to print.");
        return;
      }
      const totalAmount = printRows.reduce((sum, v) => sum + Number(v.amount || 0), 0);
      const paidAmount = printRows.filter((v) => v.status === "paid").reduce((sum, v) => sum + Number(v.amount || 0), 0);
      const printed = printTabularList({
        title: "Payment Vouchers Register",
        subtitle: `${printRows.length.toLocaleString()} voucher${printRows.length !== 1 ? "s" : ""}`,
        company: currentCompany,
        summaryItems: [
          ["Total Records", printRows.length.toLocaleString()],
          ["Total Amount", `KES ${totalAmount.toLocaleString()}`],
          ["Paid", `KES ${paidAmount.toLocaleString()}`],
        ],
        columns: [
          { label: "Voucher #", value: (v) => v.voucherNo || "-" },
          { label: "Ref #", value: (v) => (isRawObjectId(v.reference) ? "-" : v.reference || "-") },
          { label: "Category", value: categoryLabel },
          { label: "Payee", value: (v) => v.payeeDisplay || v.payeeName || "-" },
          { label: "Property", value: (v) => v.propertyName || "-" },
          { label: "Amount", align: "right", bold: true, value: (v) => `KES ${Number(v.amount || 0).toLocaleString()}` },
          { label: "Due Date", value: (v) => fmtDate(v.dueDate) },
          { label: "Paid Date", value: (v) => (v.paidDate ? fmtDate(v.paidDate) : "-") },
          { label: "Status", value: (v) => String(v.status || "").toUpperCase() },
        ],
        rows: printRows,
        totalsRow: [`Total (${printRows.length.toLocaleString()} records)`, "", "", "", "", `KES ${totalAmount.toLocaleString()}`, "", "", ""],
      });
      if (!printed) toast.error("Pop-up blocked — allow pop-ups for this site to print");
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to load vouchers for printing");
    }
  };

  const handleExportCsv = async () => {
    if (!currentCompany?._id) return;
    try {
      const exportRows = await fetchAllFilteredVouchers();
      if (exportRows.length === 0) {
        toast.info("There are no vouchers to export.");
        return;
      }
      const header = ["Voucher #", "Ref #", "Category", "Payee", "Property", "Amount", "Due Date", "Paid Date", "Status"];
      const rows = exportRows.map((v) => [
        v.voucherNo || "",
        isRawObjectId(v.reference) ? "" : v.reference || "",
        categoryLabel(v),
        v.payeeDisplay || v.payeeName || "",
        v.propertyName || "",
        Number(v.amount || 0).toFixed(2),
        v.dueDate ? fmtDate(v.dueDate) : "",
        v.paidDate ? fmtDate(v.paidDate) : "",
        (v.status || "").toUpperCase(),
      ]);
      const csv = [header, ...rows].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
      const blob = new Blob([csv], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `payment-vouchers-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to load vouchers for export");
    }
  };

  const totalPages = Math.max(1, serverPages);

  useChangeEffect(() => {
    setCurrentPage(1);
  }, [debouncedSearch, filters.category, filters.status, filters.propertyId, filters.startDate, filters.endDate, pageSize]);


  const closeForm = () => {
    setShowModal(false);
    if (location.pathname === "/accounts/payment-vouchers/new") {
      navigate("/accounts/payment-vouchers");
    }
  };

  const handleReset = () => setForm(blankForm);

  const openCreate = (prefill = null) => {
    setEditingVoucherId("");
    setForm(prefill ? withVoucherLines({ ...blankForm, ...prefill }) : blankForm);
    setShowModal(true);
    navigate("/accounts/payment-vouchers/new");
  };

  const openEdit = useCallback((voucher) => {
    setEditingVoucherId(voucher._id);
    setForm({
      category: voucher.category || "landlord_maintenance",
      propertyId: voucher.propertyId || "",
      saleOwnerId: voucher.saleOwnerId || "",
      saleProjectId: voucher.saleProjectId || "",
      debitAccountId: voucher.debitAccountId || "",
      settlementAccountId: voucher.settlementAccountId || "",
      lines: voucher.lines?.length
        ? voucher.lines.map((line) => newVoucherLine({
          expenseItemId: line.expenseItem ? String(line.expenseItem) : "",
          description: line.description || "",
          propertyId: line.property?._id || line.property || "",
          expenseAccountId: line.expenseAccount?._id || line.expenseAccount || "",
          payableAccountId: line.payableAccount?._id || line.payableAccount || "",
          amount: String(line.amount ?? ""),
          whtRate: String(line.whtRate ?? ""),
        }))
        : [newVoucherLine({ amount: String(voucher.amount || ""), whtRate: rateFromAmounts(voucher.amount, voucher.whtAmount) })],
      whtAccountId: voucher.whtAccountId?._id || voucher.whtAccountId || "",
      serviceProviderId: voucher.serviceProviderId || "",
      payeeName: voucher.payeeName || "",
      payeeBank: { ...blankForm.payeeBank, ...(voucher.payeeBank || {}) },
      paymentMethod: voucher.paymentMethod || "bank_transfer",
      dueDate: voucher.dueDate ? new Date(voucher.dueDate).toISOString().split("T")[0] : new Date().toISOString().split("T")[0],
      narration: voucher.narration || "",
      status: voucher.status || "draft",
      reference: voucher.reference || "",
      sourceRequisitionId: voucher.sourceRequisitionId || "",
      sourceRequisitionNo: voucher.sourceRequisitionNo || "",
    });
    setShowModal(true);
  }, []);

  const validateForm = () => {
    if (selectedCategoryMeta?.propertyRequired && !form.propertyId) return "Property is required for this voucher category";
    if (selectedCategoryMeta?.saleOwnerRequired && !form.saleOwnerId) return "Sale owner is required for this voucher category";
    if (form.lines.some((line) => !(Number(line.amount) > 0))) return "Every line needs an amount greater than zero";
    if (form.category === "petty_cash_float" && !form.debitAccountId) return "Choose the petty cash account that receives the float";
    if (selectedCategoryMeta?.explicitDebitAccount && form.category !== "petty_cash_float" && form.lines.some((line) => !line.expenseAccountId)) {
      return "Each line needs an expense item or an expense account";
    }
    if (form.status === "paid" && !form.settlementAccountId) return "Settlement cashbook / petty cash account is required when saving a paid voucher";
    if (lineTotals.amount <= 0) return "Valid amount is required";
    return "";
  };

  const handleSave = async () => {
    const errorMessage = validateForm();
    if (errorMessage) {
      toast.warning(errorMessage);
      return;
    }

    const payload = {
      business: currentCompany?._id,
      company: currentCompany?._id,
      category: form.category,
      property: form.propertyId || undefined,
      saleOwner: form.saleOwnerId || undefined,
      saleProject: form.saleProjectId || undefined,
      debitAccount: form.debitAccountId || undefined,
      settlementAccount: form.settlementAccountId || undefined,
      lines: form.lines.map((line) => ({
        description: line.description || "",
        property: line.propertyId || undefined,
        expenseItem: line.expenseItemId || undefined,
        expenseAccount: line.expenseAccountId || undefined,
        payableAccount: line.payableAccountId || undefined,
        amount: Number(line.amount || 0),
        whtRate: Number(line.whtRate || 0),
      })),
      amount: lineTotals.amount,
      whtAmount: lineTotals.wht,
      whtAccountId: lineTotals.wht > 0 ? (form.whtAccountId || "") : "",
      serviceProvider: form.serviceProviderId || undefined,
      payeeName: form.serviceProviderId ? undefined : (form.payeeName || undefined),
      payeeBank: form.payeeBank,
      paymentMethod: form.paymentMethod || "bank_transfer",
      dueDate: form.dueDate,
      narration: form.narration,
      status: form.status,
      reference: String(form.reference || "").trim(), // '' clears it on an edit; the server refuses one already used by another voucher
      sourceRequisition: form.sourceRequisitionId || undefined,
    };

    setSaving(true);
    try {
      if (editingVoucherId) await updatePaymentVoucher(editingVoucherId, payload, { business: currentCompany?._id, company: currentCompany?._id });
      else await createPaymentVoucher(payload);
      loadVouchers();
      closeForm();
      setEditingVoucherId("");
      setForm(blankForm);
      toast.success(`Voucher ${editingVoucherId ? "updated" : "saved"} successfully`);
    } catch (error) {
      toast.error(error?.response?.data?.message || `Failed to ${editingVoucherId ? "update" : "save"} payment voucher`);
    } finally {
      setSaving(false);
    }
  };

  const updateStatus = useCallback(async (voucher, status, overrideSettlementId = null) => {
    const id = voucher?._id;
    if (!id) return;

    if (status === "paid" && !voucher?.settlementAccountId && !overrideSettlementId) {
      setPendingPayVoucher(voucher);
      setPendingPaySettlementId("");
      return;
    }

    setRowActionKey(`${id}:${status}`);
    try {
      const statusPayload = { status };
      if (status === "paid" && (overrideSettlementId || voucher?.settlementAccountId)) {
        statusPayload.settlementAccount = overrideSettlementId || voucher.settlementAccountId;
      }
      await updatePaymentVoucherStatus(id, statusPayload, { business: currentCompany?._id, company: currentCompany?._id });
      loadVouchers();
      toast.success(`Voucher marked ${status}`);
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to update voucher status");
    } finally {
      setRowActionKey("");
    }
  }, [currentCompany?._id, loadVouchers]);

  const confirmPendingPay = async () => {
    if (!pendingPaySettlementId) return toast.warning("Please select a settlement account");
    const voucher = pendingPayVoucher;
    setPendingPayVoucher(null);
    await updateStatus(voucher, "paid", pendingPaySettlementId);
  };

  const removeVoucher = useCallback(async (voucher) => {
    if (!await confirm({ title: "Delete Voucher", message: `Delete voucher ${voucher?.voucherNo || ""}?`, confirmText: "Delete", isDangerous: true })) return;
    setRowActionKey(`${voucher._id}:delete`);
    try {
      await deletePaymentVoucher(voucher._id, { business: currentCompany?._id, company: currentCompany?._id });
      loadVouchers();
      setSelectedIds((prev) => prev.filter((id) => id !== voucher._id));
      toast.success("Voucher deleted");
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to delete voucher");
    } finally {
      setRowActionKey("");
    }
  }, [confirm, currentCompany?._id, loadVouchers]);

  const handlePrintVoucher = useCallback((voucher) => {
    const catLabel = categories.find((c) => c.value === voucher.category)?.label || voucher.category || "—";
    const preparedByName = [currentUser?.otherNames, currentUser?.surname].filter(Boolean).join(" ") || currentUser?.email || "Milik Admin";
    const STATUS_TONE = { draft: "warning", approved: "info", paid: "success", reversed: "danger" };
    const paid = voucher.status === "paid";
    const printed = printDocument({
      company: currentCompany,
      docType: "Payment Voucher",
      docNumber: voucher.voucherNo || "",
      status: { label: voucher.status || "draft", tone: STATUS_TONE[voucher.status] || "neutral" },
      watermark: paid ? "PAID" : voucher.status === "reversed" ? "VOID" : "",
      meta: [["Due date", fmtDate(voucher.dueDate)]],
      parties: [
        { heading: "Pay to", name: voucher.payeeDisplay || voucher.landlordName || voucher.payeeName || "—", lines: [voucher.propertyName ? `Property: ${voucher.propertyName}` : ""] },
        { heading: "Purpose", name: catLabel, lines: [isRawObjectId(voucher.reference) ? "" : (voucher.reference ? `Reference: ${voucher.reference}` : ""), voucher.narration || ""] },
      ],
      table: {
        columns: [{ label: "Account", value: (r) => r.label }, { label: "Name", value: (r) => r.name }],
        rows: [
          { label: "Liability account", name: voucher.liabilityAccountName },
          { label: "Debit account", name: voucher.debitAccountName },
          { label: "Settlement account", name: voucher.settlementAccountName },
        ].filter((r) => r.name),
      },
      totals: [{ label: "Amount", value: `KES ${Number(voucher.amount || 0).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, hero: true }],
      amountWords: { amount: Number(voucher.amount || 0), currency: currentCompany?.baseCurrency || "KES" },
      signatures: [{ label: "Prepared by", name: preparedByName }, { label: "Approved by" }, { label: "Received / paid by" }],
      stamp: true,
      preparedBy: preparedByName,
    });
    if (!printed) toast.error("Pop-up blocked — allow pop-ups for this site to print");
  }, [categories, currentUser, currentCompany]);

  const downloadVoucherPdf = useCallback(async (voucher) => {
    try {
      const response = await adminRequests.get(`/payment-vouchers/${voucher._id}/pdf`, {
        params: { business: currentCompany?._id, company: currentCompany?._id },
        responseType: "arraybuffer",
      });
      const url = window.URL.createObjectURL(new Blob([response.data], { type: "application/pdf" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `voucher-${voucher.voucherNo || voucher._id}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);
    } catch {
      toast.error("Failed to download PDF");
    }
  }, [currentCompany?._id]);

  const toggleSelect = (id) => setSelectedIds((prev) => prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]);
  const toggleSelectAll = () => setSelectedIds((prev) => prev.length === filtered.length ? [] : filtered.map((voucher) => voucher._id));

  const bulkDeleteSelected = async () => {
    if (selectedRows.length === 0) return toast.info("Select vouchers first");
    if (!await confirm({ title: "Delete Vouchers", message: `Delete ${selectedRows.length} selected vouchers?`, confirmText: "Delete", isDangerous: true })) return;
    // one at a time: reversing posted vouchers touches the same accounts, and two reversals at once would fight over them
    const failed = [];
    for (const voucher of selectedRows) {
      try {
        await deletePaymentVoucher(voucher._id, { business: currentCompany?._id, company: currentCompany?._id });
      } catch (error) {
        failed.push(`${voucher.voucherNo || "voucher"}: ${error?.response?.data?.message || "failed"}`);
      }
    }
    await loadVouchers();
    setSelectedIds([]);
    if (failed.length) toast.error(`${selectedRows.length - failed.length} removed, ${failed.length} failed — ${failed[0]}`);
    else toast.success("Selected vouchers removed");
  };

  const canChargeLandlord = selectedRows.length > 0 && selectedRows.every((v) => v.category === "company_operational" && v.status !== "reversed");
  const needsProperty = selectedRows.some((v) => !(v.property?._id || v.property));
  const chargeLandlord = async () => {
    setCharging(true);
    const failed = [];
    for (const voucher of selectedRows) {
      try {
        await adminRequests.post(`/payment-vouchers/${voucher._id}/charge-landlord`, { property: chargeProperty || undefined, business: currentCompany?._id });
      } catch (error) {
        failed.push(`${voucher.voucherNo || "voucher"}: ${error?.response?.data?.message || "failed"}`);
      }
    }
    await loadVouchers();
    setCharging(false);
    setChargeProperty(null);
    setSelectedIds([]);
    if (failed.length) toast.error(`${selectedRows.length - failed.length} moved, ${failed.length} failed — ${failed[0]}`);
    else toast.success("Moved to the landlord. Deducted on their next statement.");
  };

  const renderVoucherRow = useCallback((voucher) => {
    const isOverdue = voucher.dueDate && voucher.status !== "paid" && voucher.status !== "reversed" && new Date(voucher.dueDate) < new Date();
    return (
      <>
        <td className="px-3 py-1 border-r border-gray-100 font-bold text-slate-900 whitespace-nowrap" title={voucher.narration || ""}>{voucher.voucherNo}</td>
        <td className="px-3 py-1 border-r border-gray-100 text-slate-600 max-w-[110px] truncate">{isRawObjectId(voucher.reference) ? "—" : voucher.reference || "—"}</td>
        <td className="px-3 py-1 border-r border-gray-100 text-slate-700 max-w-[160px] truncate">{categories.find((c) => c.value === voucher.category)?.label || voucher.category}</td>
        <td className="px-3 py-1 border-r border-gray-100 font-semibold text-slate-900 max-w-[160px] truncate">{voucher.payeeDisplay || "—"}</td>
        <td className="px-3 py-1 border-r border-gray-100 text-slate-700 max-w-[140px] truncate">{voucher.propertyName || "—"}</td>
        <td className="px-3 py-1 border-r border-gray-100 text-right font-bold text-slate-900">{Number(voucher.amount || 0).toLocaleString()}</td>
        <td className={`px-3 py-1 border-r border-gray-100 whitespace-nowrap ${isOverdue ? "text-red-600 font-semibold" : "text-slate-700"}`}>{voucher.dueDate ? new Date(voucher.dueDate).toLocaleDateString("en-GB") : "—"}{isOverdue && <span className="ml-1 text-[9px] font-bold">OVERDUE</span>}</td>
        <td className="px-3 py-1 border-r border-gray-100 text-slate-700 whitespace-nowrap">{voucher.paidDate ? new Date(voucher.paidDate).toLocaleDateString("en-GB") : "—"}</td>
        <td className="px-3 py-1 border-r border-gray-100 text-center">
          <span className={`inline-flex border px-2 py-0.5 text-[10px] font-bold ${statusColors[voucher.status] || statusColors.draft}`}>{voucher.status}</span>
        </td>
      </>
    );
  }, [categories]);

  const renderVoucherActions = useCallback((voucher) => {
    const isBusy = (action) => rowActionKey === `${voucher._id}:${action}`;
    const btn = "p-1 text-[#0B3B2E] hover:bg-[#F1F6F3] disabled:opacity-40";
    // maker-checker: the preparer can't approve (or pay a draft, which approves it); vouchers raised from an approved requisition are exempt
    const selfBlock = voucher.status === "draft" && !voucher.sourceRequisition ? approvalBlock(voucher.createdBy, "payment voucher") : "";
    return (
      <div className="flex justify-end gap-0.5">
        <button onClick={() => setGlVoucher(voucher)} className={btn} title="View GL Entries"><FaBook size={11} /></button>
        <button onClick={() => handlePrintVoucher(voucher)} className={btn} title="Print"><FaPrint size={11} /></button>
        <button onClick={() => downloadVoucherPdf(voucher)} className={btn} title="Download PDF"><FaFilePdf size={11} /></button>
        {voucher.status === "draft" && canUpdateVoucher && <button onClick={() => openEdit(voucher)} className={btn} title="Edit"><FaEdit size={11} /></button>}
        {voucher.status === "draft" && canApproveVoucher && <button onClick={() => updateStatus(voucher, "approved")} disabled={!!rowActionKey || !!selfBlock} className={btn} title={selfBlock || (isBusy("approved") ? "Working…" : "Approve")}><FaCheck size={11} /></button>}
        {(voucher.status === "draft" || voucher.status === "approved") && canUpdateVoucher && <button onClick={() => updateStatus(voucher, "paid")} disabled={!!rowActionKey || !!selfBlock} className={btn} title={selfBlock || (isBusy("paid") ? "Working…" : "Mark Paid")}><FaSave size={11} /></button>}
        {voucher.status !== "reversed" && canReverseVoucher && <button onClick={() => updateStatus(voucher, "reversed")} disabled={!!rowActionKey} className={btn} title={isBusy("reversed") ? "Working…" : "Reverse"}><FaUndo size={11} /></button>}
        {canDeleteVoucher && <button onClick={() => removeVoucher(voucher)} disabled={!!rowActionKey} className="p-1 text-rose-600 hover:bg-rose-50 disabled:opacity-40" title={isBusy("delete") ? "Working…" : "Delete"}><FaTrash size={11} /></button>}
      </div>
    );
  }, [rowActionKey, handlePrintVoucher, downloadVoucherPdf, canUpdateVoucher, openEdit, canApproveVoucher, updateStatus, canReverseVoucher, canDeleteVoucher, removeVoucher, approvalBlock]);

  return (
    <DashboardLayout lockContentScroll>
      {showModal ? (
        <div className="flex h-full min-h-0 flex-col overflow-hidden bg-white">

          {/* ── Body ── */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-slate-50">
            {/* Scrollable content */}
            <div className="min-h-0 flex-1 overflow-y-auto p-3 space-y-2.5">

              {form.sourceRequisitionNo && (
                <div className="flex items-center gap-3 border border-violet-200 bg-violet-50 px-4 py-2">
                  <FaFileInvoiceDollar size={13} className="shrink-0 text-violet-400" />
                  <p className="text-[10px] font-black uppercase tracking-wider text-violet-500">Linked from requisition</p>
                  <p className="text-sm font-bold text-violet-800">{form.sourceRequisitionNo}</p>
                </div>
              )}

              {/* ── Voucher header ── */}
              <Section title="Voucher Details">
                <div className="grid grid-cols-2 gap-x-3 gap-y-2 lg:grid-cols-6">
                  {editingVoucherId && (
                    <label className="block">
                      <span className={VOUCHER_LABEL}>Voucher No.</span>
                      <input
                        readOnly
                        value={editingVoucher?.voucherNo || ""}
                        className={`${VOUCHER_INPUT} bg-slate-50 font-mono text-slate-500`}
                      />
                    </label>
                  )}
                  <div className="lg:col-span-2">
                    <AppSelect
                      label="Category *"
                      value={form.category}
                      onChange={(val) => setForm((prev) => ({ ...prev, category: val ?? prev.category }))}
                      options={creatableCategoryOptions}
                      size="sm"
                    />
                  </div>
                  <label className="block">
                    <span className={VOUCHER_LABEL}>Reference / Cheque No.</span>
                    <input
                      value={form.reference}
                      maxLength={100}
                      onChange={(e) => setForm((prev) => ({ ...prev, reference: e.target.value }))}
                      placeholder="e.g. CHQ-001"
                      title="Each payment voucher needs its own reference"
                      className={VOUCHER_INPUT}
                    />
                  </label>
                  <label className="block">
                    <span className={VOUCHER_LABEL}>Due date <span className="text-red-500">*</span></span>
                    <input
                      type="date"
                      value={form.dueDate}
                      onChange={(e) => setForm((prev) => ({ ...prev, dueDate: e.target.value }))}
                      className={VOUCHER_INPUT}
                    />
                  </label>
                  <div>
                    <AppSelect
                      label="Payment method"
                      value={form.paymentMethod}
                      onChange={(val) => setForm((prev) => ({ ...prev, paymentMethod: val ?? "bank_transfer" }))}
                      options={[
                        { value: "bank_transfer", label: "Bank transfer" },
                        { value: "mobile_money",  label: "M-Pesa" },
                        { value: "cash",          label: "Cash" },
                        { value: "cheque",        label: "Cheque" },
                        { value: "other",         label: "Other" },
                      ]}
                      size="sm"
                    />
                  </div>
                  {!editingVoucherId ? (
                    <div>
                      <AppSelect
                        label="Save as"
                        value={form.status}
                        onChange={(val) => setForm((prev) => ({ ...prev, status: val ?? "draft" }))}
                        options={[
                          { value: "draft",    label: "Draft" },
                          { value: "approved", label: "Approved", disabled: Boolean(createApprovalBlock) },
                          { value: "paid",     label: "Paid now", disabled: Boolean(createApprovalBlock) },
                        ]}
                        hint={createApprovalBlock ? "A different person must approve this voucher, so save it as a draft." : ""}
                        size="sm"
                      />
                    </div>
                  ) : (
                    <label className="block">
                      <span className={VOUCHER_LABEL}>Status</span>
                      <input readOnly value={editingVoucher?.status || "draft"} className={`${VOUCHER_INPUT} bg-slate-50 capitalize text-slate-500`} />
                    </label>
                  )}
                </div>
                {form.status === "paid" && !editingVoucherId && (
                  <p className="mt-1.5 text-[10px] font-semibold text-amber-600">Paid posts both the accrual and the settlement entries straight away, so a settlement account is required.</p>
                )}
              </Section>

              {/* ── Payee & amount ── */}
              <Section title="Payee & Amount">
                  <div className="grid grid-cols-1 gap-x-3 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
                    <div>
                      <AppSelect
                        label="Service provider"
                        value={form.serviceProviderId}
                        onChange={(v) => {
                          const spId = v ?? "";
                          if (spId) {
                            // Fill at once from the provider already loaded in this form, then confirm with the server
                            const picked = serviceProvidersList.find((s) => String(s._id) === spId);
                            if (picked) {
                              setForm((prev) => ({
                                ...prev,
                                payeeBank: {
                                  bankName: picked.bankName || "",
                                  branchName: picked.branchName || "",
                                  accountName: picked.accountName || "",
                                  accountNumber: picked.accountNumber || "",
                                  mobileNumber: picked.mobileNumber || "",
                                },
                              }));
                            }
                            fillPayeeBank({ serviceProvider: spId });
                          }
                          const sp = serviceProvidersList.find((s) => String(s._id) === spId);
                          // a new voucher falls due after the provider's credit days (0 = today)
                          if (sp && !editingVoucherId) {
                            const due = new Date();
                            due.setDate(due.getDate() + (Number(sp.paymentTermsDays) || 0));
                            const dueDate = `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, "0")}-${String(due.getDate()).padStart(2, "0")}`;
                            setForm((prev) => ({ ...prev, dueDate }));
                          }
                          const defaultAccountId = sp?.defaultExpenseAccount?._id || sp?.defaultExpenseAccount || "";
                          // Pre-fill only lines whose expense account is still blank — never overwrite one the user already picked.
                          const withDefaultAccount = (line) =>
                            !line.expenseAccountId && defaultAccountId ? { ...line, expenseAccountId: defaultAccountId } : line;
                          setForm((prev) => {
                            if (sp?.subjectToWht && Number(sp?.whtRate) > 0) {
                              const rate = String(sp.whtRate);
                              return { ...prev, serviceProviderId: spId, lines: prev.lines.map((line) => withDefaultAccount({ ...line, whtRate: rate })) };
                            }
                            // moving off a vendor that carried tax takes its tax with it
                            return selectedServiceProvider?.subjectToWht
                              ? { ...prev, serviceProviderId: spId, lines: prev.lines.map((line) => withDefaultAccount({ ...line, whtRate: "" })), whtAccountId: "" }
                              : { ...prev, serviceProviderId: spId, lines: prev.lines.map(withDefaultAccount) };
                          });
                        }}
                        options={providerOptions}
                        placeholder={serviceProvidersList.length > 0 ? "— None —" : "No registered vendors yet"}
                        size="sm"
                        searchable
                        clearable
                        disabled={serviceProvidersList.length === 0}
                      />
                    </div>
                    <label className="block">
                      <span className={VOUCHER_LABEL}>Payee name {form.serviceProviderId ? "" : "(one-off payee)"}</span>
                      <input
                        value={form.serviceProviderId ? (selectedServiceProvider?.name || form.serviceProviderName || "") : form.payeeName}
                        disabled={Boolean(form.serviceProviderId)}
                        maxLength={150}
                        onChange={(e) => setForm((prev) => ({ ...prev, payeeName: e.target.value }))}
                        placeholder="Who is being paid?"
                        className={`${VOUCHER_INPUT} disabled:bg-slate-50 disabled:text-slate-500`}
                      />
                    </label>
                    {hasPMS && selectedCategoryMeta?.propertyRequired && (
                      <div className="sm:col-span-2">
                        <AppSelect
                          label="Property *"
                          value={form.propertyId}
                          onChange={(val) => {
                            setForm((prev) => ({ ...prev, propertyId: val ?? "" }));
                            if (val && !form.serviceProviderId) fillPayeeBank({ property: val });
                          }}
                          options={propertyOptions}
                          placeholder={selectedCategoryMeta?.propertyRequired ? "Select property…" : "No property — company level"}
                          size="sm"
                          searchable
                          clearable
                        />
                      </div>
                    )}
                    {hasPropertySale && selectedCategoryMeta?.saleOwnerRequired && (
                      <>
                        <div>
                          <AppSelect
                            label="Sale owner *"
                            value={form.saleOwnerId}
                            onChange={(val) => {
                              setForm((prev) => ({ ...prev, saleOwnerId: val ?? "" }));
                              if (val && !form.serviceProviderId) fillPayeeBank({ saleOwner: val });
                            }}
                            options={saleOwnerOptions}
                            placeholder={saleOwnerOptions.length ? "Select owner…" : "No sale owners yet"}
                            size="sm"
                            searchable
                            clearable
                            disabled={saleOwnerOptions.length === 0}
                          />
                        </div>
                        <div>
                          <AppSelect
                            label="Sale project (optional)"
                            value={form.saleProjectId}
                            onChange={(val) => setForm((prev) => ({ ...prev, saleProjectId: val ?? "" }))}
                            options={saleProjectOptions}
                            placeholder="No specific project"
                            size="sm"
                            searchable
                            clearable
                          />
                        </div>
                      </>
                    )}
                  </div>
              </Section>

              {/* ── Payee bank: prefilled from the linked provider or landlord; optional, collapsed by default ── */}
              {payeeBankOpen || hasPayeeBankValues ? (
                <BankDetailsFields
                  values={form.payeeBank}
                  onChange={(field, value) => setForm((prev) => ({ ...prev, payeeBank: { ...prev.payeeBank, [field]: value } }))}
                  title="Payee bank & payment details"
                  hideBranch
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setPayeeBankOpen(true)}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0B3B2E] hover:underline"
                >
                  <FaPlus size={8} /> Add payee bank & payment details
                </button>
              )}

              {/* ── Lines: each charge has its own expense item, property and WHT rate ── */}
              <Section title="Lines" action={
                <button type="button" onClick={addLine} className="flex items-center gap-1 text-[11px] font-bold text-[#0B3B2E] hover:underline">
                  <FaPlus size={9} /> Add line
                </button>
              }>
                    <div className="overflow-x-auto border border-slate-200">
                      <table className="w-full min-w-[860px] table-auto text-[11px]">
                        <thead className="bg-slate-50 text-left text-[10px] font-bold uppercase tracking-wide text-slate-600">
                          <tr>
                            <th className="px-2 py-1">Expense item</th>
                            {showExpenseAccountColumn && <th className="px-2 py-1">Expense account</th>}
                            {showPayableColumn && <th className="px-2 py-1">Payable</th>}
                            <th className="px-2 py-1">Description</th>
                            {!selectedCategoryMeta?.propertyRequired && <th className="px-2 py-1">Property</th>}
                            <th className="px-2 py-1 text-right">Amount</th>
                            <th className="px-2 py-1 text-right">WHT %</th>
                            <th className="px-2 py-1 text-right">WHT</th>
                            <th className="px-1 py-1" />
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {form.lines.map((line) => (
                            <tr key={line.key} className="align-middle">
                              <td className="px-1 py-1">
                                <AppSelect
                                  value={line.expenseItemId}
                                  onChange={(v) => pickExpenseItem(line.key, v)}
                                  options={expenseItemOptions}
                                  placeholder={expenseItemOptions.length ? "Select item" : "No expense items"}
                                  size="sm"
                                  searchable
                                  clearable
                                  disabled={expenseItemOptions.length === 0}
                                />
                              </td>
                              {showExpenseAccountColumn && (
                                <td className="px-1 py-1">
                                  <AppSelect
                                    value={line.expenseAccountId}
                                    onChange={(v) => updateLine(line.key, { expenseAccountId: v ?? "" })}
                                    options={debitAccountOptions}
                                    placeholder="Expense account"
                                    size="sm"
                                    searchable
                                    clearable
                                  />
                                </td>
                              )}
                              {showPayableColumn && (
                                <td className="px-1 py-1">
                                  <AppSelect
                                    value={line.payableAccountId}
                                    onChange={(v) => updateLine(line.key, { payableAccountId: v ?? "" })}
                                    options={payableAccountOptions}
                                    placeholder={isPaidNow ? "Not needed when paid now" : defaultPayableLabel ? `${defaultPayableLabel} (default)` : "Set a default payable"}
                                    size="sm"
                                    searchable
                                    clearable
                                    disabled={isPaidNow}
                                  />
                                </td>
                              )}
                              <td className="min-w-[160px] px-1 py-1">
                                <input
                                  value={line.description}
                                  maxLength={200}
                                  onChange={(e) => updateLine(line.key, { description: e.target.value })}
                                  placeholder="What for?"
                                  className={`${VOUCHER_INPUT} h-7`}
                                />
                              </td>
                              {!selectedCategoryMeta?.propertyRequired && (
                                <td className="px-1 py-1">
                                  <AppSelect
                                    value={line.propertyId}
                                    onChange={(v) => updateLine(line.key, { propertyId: v ?? "" })}
                                    options={propertyOptions}
                                    placeholder={form.propertyId ? "Voucher property" : "Company"}
                                    size="sm"
                                    searchable
                                    clearable
                                  />
                                </td>
                              )}
                              <td className="px-1 py-1">
                                <CurrencyInput
                                  prefix={null}
                                  value={line.amount}
                                  onChange={(e) => updateLine(line.key, { amount: e.target.value })}
                                  placeholder="0.00"
                                  inputClassName={`${VOUCHER_INPUT} h-7 text-right font-bold tabular-nums`}
                                />
                              </td>
                              <td className="px-1 py-1">
                                <input
                                  type="number"
                                  min="0"
                                  max="100"
                                  step="0.01"
                                  value={line.whtRate}
                                  onChange={(e) => updateLine(line.key, { whtRate: e.target.value })}
                                  placeholder="0"
                                  className={`${VOUCHER_INPUT} h-7 text-right tabular-nums`}
                                />
                              </td>
                              <td className="px-2 py-1 text-right font-semibold tabular-nums text-amber-800">
                                {whtFor(line.amount, line.whtRate) > 0 ? formatKes(whtFor(line.amount, line.whtRate)).replace("KES ", "") : "—"}
                              </td>
                              <td className="px-1 py-1 text-center">
                                <button
                                  type="button"
                                  onClick={() => removeLine(line.key)}
                                  disabled={form.lines.length === 1}
                                  title="Remove line"
                                  className="p-1 text-slate-400 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-30"
                                >
                                  <FaTrash size={10} />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot className="border-t border-slate-200 bg-slate-50 text-[11px] font-bold tabular-nums text-slate-900">
                          <tr>
                            <td colSpan={2 + (showExpenseAccountColumn ? 1 : 0) + (showPayableColumn ? 1 : 0) + (selectedCategoryMeta?.propertyRequired ? 0 : 1)} className="px-2 py-1 text-right text-[10px] uppercase tracking-wide text-slate-500">Total</td>
                            <td className="px-2 py-1 text-right">{lineTotals.amount.toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td />
                            <td className="px-2 py-1 text-right text-amber-800">{lineTotals.wht > 0 ? lineTotals.wht.toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—"}</td>
                            <td />
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                    {selectedServiceProvider?.subjectToWht && Number(selectedServiceProvider?.whtRate) > 0 && (
                      <p className="mt-1 text-[10px] text-slate-400">{selectedServiceProvider.name} is subject to {selectedServiceProvider.whtRate}% WHT on each line.</p>
                    )}

                  {lineTotals.amount > 0 && (
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px]">
                      <span className="italic text-slate-500">{amountInWords(lineTotals.amount)}</span>
                      <span className="font-semibold tabular-nums text-slate-700">
                        Gross {formatKes(lineTotals.amount)}
                        {lineTotals.wht > 0 && <> · WHT {formatKes(lineTotals.wht)} · <span className="font-black text-slate-900">Net {formatKes(lineTotals.amount - lineTotals.wht)}</span></>}
                      </span>
                    </div>
                  )}

                  {lineTotals.wht > 0 && (
                    <div className="mt-2 grid grid-cols-1 gap-x-3 sm:grid-cols-2">
                      <AppSelect
                        label="WHT payable account"
                        value={form.whtAccountId}
                        onChange={(val) => setForm((prev) => ({ ...prev, whtAccountId: val ?? "" }))}
                        options={liabilityAccountOptions}
                        placeholder={defaultWhtAccount ? `Default — ${defaultWhtAccount.code} ${defaultWhtAccount.name}` : "Default — 2141 Withholding Tax Payable"}
                        size="sm"
                        searchable
                        clearable
                      />
                    </div>
                  )}
              </Section>

              {(form.category === "petty_cash_float" || form.status === "paid") && (
                <Section title="Settlement">
                  <div className="grid grid-cols-1 gap-x-3 gap-y-2 sm:grid-cols-2">
                    {form.category === "petty_cash_float" && (
                      <AppSelect
                        label="Petty cash account *"
                        value={form.debitAccountId}
                        onChange={(val) => setForm((prev) => ({ ...prev, debitAccountId: val ?? "" }))}
                        options={debitAccountOptions}
                        placeholder="Search expense / asset account…"
                        size="sm"
                        searchable
                        clearable
                      />
                    )}
                    {form.status === "paid" && (
                      <AppSelect
                        label="Paid from (cashbook) *"
                        value={form.settlementAccountId}
                        onChange={(val) => setForm((prev) => ({ ...prev, settlementAccountId: val ?? "" }))}
                        options={settlementAccountOptions}
                        placeholder="Search cashbook / petty cash…"
                        size="sm"
                        searchable
                        clearable
                      />
                    )}
                  </div>
                </Section>
              )}

              <Section title="Narration">
                  <textarea
                    rows={2}
                    maxLength={1000}
                    value={form.narration}
                    onChange={(e) => setForm((prev) => ({ ...prev, narration: e.target.value }))}
                    placeholder="What is this payment for?"
                    className={`${VOUCHER_INPUT} h-auto resize-none`}
                  />
              </Section>

              <Section title={`Journal Entries ${isPaidNow ? "(paid now)" : "(on approval)"}`}>
                    <div className="overflow-hidden border border-slate-200">
                      <table className="w-full text-[11px]">
                        <thead className="bg-slate-50 text-left text-[10px] font-bold uppercase tracking-wide text-slate-600">
                          <tr>
                            <th className="w-12 px-2 py-1">Side</th>
                            <th className="px-2 py-1">Account</th>
                            <th className="w-36 px-2 py-1 text-right">Amount</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {journalRows.length === 0 && (
                            <tr>
                              <td colSpan={3} className="px-2 py-2 text-center italic text-slate-400">Add a line with an amount to see the entries.</td>
                            </tr>
                          )}
                          {journalRows.map((row) => (
                            <tr key={row.key}>
                              <td className={`px-2 py-1 font-black ${row.side === "Dr" ? "text-blue-700" : "text-emerald-700"}`}>{row.side}</td>
                              <td className={`px-2 py-1 font-semibold ${row.label.startsWith("Select") || row.label.startsWith("No default") ? "italic text-slate-400" : "text-slate-800"}`}>{row.label}</td>
                              <td className="px-2 py-1 text-right tabular-nums">{row.amount.toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            </tr>
                          ))}
                        </tbody>
                        {journalRows.length > 0 && (
                          <tfoot className="border-t border-slate-200 bg-slate-50 font-bold tabular-nums text-slate-900">
                            <tr>
                              <td />
                              <td className="px-2 py-1 text-right text-[10px] uppercase tracking-wide text-slate-500">Totals (debit · credit)</td>
                              <td className="px-2 py-1 text-right">
                                {journalTotals.dr.toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} · {journalTotals.cr.toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </td>
                            </tr>
                          </tfoot>
                        )}
                      </table>
                    </div>
              </Section>
            </div>

            {/* Footer */}
            <div className="flex-shrink-0 border-t border-slate-200 bg-white px-3 py-2">
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={closeForm}
                  className="h-8 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                {!editingVoucherId && (
                  <button
                    type="button"
                    onClick={handleReset}
                    className="h-8 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
                  >
                    Reset
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={saving || (editingVoucherId ? !canUpdateVoucher : !canCreateVoucher)}
                  className="inline-flex h-8 items-center gap-1.5 bg-[#0B3B2E] px-4 text-xs font-black text-white transition hover:bg-[#0A3127] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <FaSave size={11} />
                  {saving ? "Saving…" : editingVoucherId ? "Update Voucher" : "Save Voucher"}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-gradient-to-br from-slate-50 via-white to-slate-100 p-1 sm:p-2">
        <div className="mx-auto flex h-full w-full max-w-none flex-col overflow-hidden">

          <div className="flex min-h-0 flex-1 flex-col overflow-hidden border border-slate-200 bg-white">
            <ListToolbar>
              <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Vouchers: {serverTotal}</span>
              <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Total: KES {stats.total.toLocaleString()}</span>
              <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Paid: KES {stats.paid.toLocaleString()}</span>
              <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Draft: {stats.draft}</span>
              <ListToolbar.Divider />
              <div className="relative shrink-0">
                <FaSearch className="pointer-events-none absolute left-1.5 top-1/2 -translate-y-1/2 text-[8px] text-slate-400" />
                <ListToolbar.Input
                  value={filters.search}
                  onChange={setFilter("search")}
                  placeholder={isLandlordWorkspace ? "Voucher, narration, owner, property" : "Voucher, narration, landlord, property"}
                  width="w-48"
                  className="pl-5"
                />
              </div>
              <AppSelect
                value={filters.category !== "all" ? filters.category : ""}
                onChange={(v) => setFilters((prev) => ({ ...prev, category: v ?? "all" }))}
                options={categoryOptions}
                placeholder="All categories"
                compact
                clearable
              />
              <AppSelect
                value={filters.status !== "all" ? filters.status : ""}
                onChange={(v) => setFilters((prev) => ({ ...prev, status: v ?? "all" }))}
                options={[
                  { value: "draft", label: "Draft" },
                  { value: "approved", label: "Approved" },
                  { value: "paid", label: "Paid" },
                  { value: "reversed", label: "Reversed" },
                  { value: "everything", label: "All (incl. reversed)" },
                ]}
                placeholder="Active"
                compact
                clearable
              />
              {hasPMS && (
                <AppSelect
                  value={filters.propertyId !== "all" ? filters.propertyId : ""}
                  onChange={(v) => setFilters((prev) => ({ ...prev, propertyId: v ?? "all" }))}
                  options={propertyOptions}
                  placeholder="All properties"
                  compact
                  clearable
                  searchable
                />
              )}
              <span className="shrink-0 text-[9px] text-slate-400">Due</span>
              <ListToolbar.Input type="date" value={filters.startDate} onChange={setFilter("startDate")} />
              <span className="shrink-0 text-[9px] text-slate-400">—</span>
              <ListToolbar.Input type="date" value={filters.endDate} onChange={setFilter("endDate")} />
              <ListToolbar.Divider />
              <ListToolbar.Button icon={FaFilter} variant="outline" onClick={() => setFilters({ search: "", category: "all", status: "all", propertyId: "all", startDate: "", endDate: "" })}>
                Reset
              </ListToolbar.Button>
              <ListToolbar.Divider />
              <ListToolbar.Button icon={FaPrint} variant="outline" onClick={handlePrintList}>Print</ListToolbar.Button>
              <ListToolbar.Button icon={FaDownload} variant="outline" onClick={handleExportCsv}>Export</ListToolbar.Button>
              {hasPMS && !isLandlordWorkspace && canApproveVoucher && (
                <ListToolbar.Button variant="outline" disabled={!canChargeLandlord} onClick={() => setChargeProperty("")} title="Select company expenses that were really for a landlord's property">Charge to Landlord</ListToolbar.Button>
              )}
              <ListToolbar.Button variant="danger" disabled={selectedIds.length === 0} onClick={bulkDeleteSelected}>Delete Selected</ListToolbar.Button>
              <ListToolbar.Divider />
              <ListToolbar.Button icon={FaPlus} disabled={!canCreateVoucher} onClick={openCreate}>New Voucher</ListToolbar.Button>
            </ListToolbar>
            <MilikTable
              columns={[
                { label: "Voucher #" },
                { label: "Ref #" },
                { label: "Category" },
                { label: isLandlordWorkspace ? "Owner" : "Payee" },
                { label: "Property / Project" },
                { label: "Amount (KES)", align: "right" },
                { label: "Due Date" },
                { label: "Paid Date" },
                { label: "Status", align: "center" },
              ]}
              rows={filtered}
              rowKey="_id"
              loading={loading}
              empty="No payment vouchers found."
              minWidth="1200px"
              checkboxes
              allChecked={selectedIds.length === filtered.length && filtered.length > 0}
              someChecked={selectedIds.length > 0 && selectedIds.length < filtered.length}
              onCheckAll={toggleSelectAll}
              isChecked={(voucher) => selectedIds.includes(voucher._id)}
              isSelected={(voucher) => selectedIds.includes(voucher._id)}
              onCheckRow={(voucher) => toggleSelect(voucher._id)}
              renderRow={renderVoucherRow}
              renderActions={renderVoucherActions}
            />
            <PaginationBar
              page={currentPage}
              pages={totalPages}
              total={serverTotal}
              pageSize={pageSize}
              onPageChange={setCurrentPage}
              onPageSizeChange={(n) => { setPageSize(n); setCurrentPage(1); }}
              loading={loading}
              onPrefetch={prefetchPage}
              label="vouchers"
            />
          </div>
        </div>
      </div>
      )}

      {pendingPayVoucher && (
        <div className="fixed inset-0 z-[130] flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md border border-slate-200 bg-white shadow-2xl">
            <div className="bg-[#0B3B2E] px-5 py-4">
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-emerald-400">Mark as Paid</p>
              <h3 className="mt-0.5 text-lg font-black text-white">{pendingPayVoucher.voucherNo}</h3>
              <p className="mt-1 text-[11px] text-emerald-100/70">Select a settlement account to complete payment.</p>
            </div>
            <div className="p-5">
              <AppSelect
                label="Settlement Cashbook / Petty Cash"
                value={pendingPaySettlementId}
                onChange={(val) => setPendingPaySettlementId(val ?? "")}
                options={settlementAccountOptions}
                placeholder="Search cashbook..."
                searchable
              />
            </div>
            <div className="flex gap-3 border-t border-slate-200 px-5 py-4">
              <button
                onClick={() => setPendingPayVoucher(null)}
                className="flex-1 border border-slate-300 py-2 text-sm font-black text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                onClick={confirmPendingPay}
                className="flex-1 bg-[#0B3B2E] py-2 text-sm font-black text-white hover:bg-[#0A3127]"
              >
                Confirm &amp; Mark Paid
              </button>
            </div>
          </div>
        </div>
      )}

      <JournalEntriesDrawer
        open={!!glVoucher}
        onClose={() => setGlVoucher(null)}
        title="Payment Voucher"
        transactionRef={glVoucher?.voucherNo}
        date={glVoucher?.dueDate ? new Date(glVoucher.dueDate).toLocaleDateString("en-GB") : undefined}
        amount={glVoucher?.amount}
        status={glVoucher?.status}
        statusColors={statusColors[glVoucher?.status] || statusColors.draft}
        contextFields={glVoucher ? [
          { label: "Category",   value: categories.find((c) => c.value === glVoucher.category)?.label || glVoucher.category },
          { label: "Reference",  value: isRawObjectId(glVoucher.reference) ? undefined : (glVoucher.reference || undefined) },
          { label: isLandlordWorkspace ? "Owner" : "Payee", value: isLandlordWorkspace ? glVoucher.landlordName : glVoucher.payeeDisplay },
          { label: "Property",   value: glVoucher.propertyName },
          { label: "Narration",  value: glVoucher.narration },
          { label: "Paid Date",  value: glVoucher.paidDate ? new Date(glVoucher.paidDate).toLocaleDateString("en-GB") : "—" },
        ] : []}
        businessId={currentCompany?._id}
        sourceType="payment_voucher"
        sourceId={glVoucher?._id}
      />

      {chargeProperty !== null && (
        <Modal
          title="Charge to Landlord"
          onClose={() => setChargeProperty(null)}
          size="md"
          footer={
            <>
              <button type="button" onClick={() => setChargeProperty(null)} className="h-7 border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700">Cancel</button>
              <button type="button" onClick={chargeLandlord} disabled={charging || (needsProperty && !chargeProperty)} className="h-7 bg-[#0B3B2E] px-3 text-xs font-bold text-white disabled:opacity-40">
                {charging ? "Moving…" : `Charge Ksh ${selectedRows.reduce((sum, v) => sum + Number(v.amount || 0), 0).toLocaleString()}`}
              </button>
            </>
          }
        >
          <div className="space-y-3">
            <p className="text-xs text-slate-700">
              {selectedRows.length === 1 ? "This voucher" : `These ${selectedRows.length} vouchers`} will stop counting as the company's expense and will be deducted on the landlord's next statement.
            </p>
            <AppSelect
              label={needsProperty ? "Property it was spent on *" : "Property it was spent on"}
              value={chargeProperty}
              onChange={(val) => setChargeProperty(val ?? "")}
              options={propertyOptions}
              placeholder={needsProperty ? "Choose a property" : "Keep the property on each voucher"}
              size="sm"
              searchable
              clearable
            />
          </div>
        </Modal>
      )}
    </DashboardLayout>
  );
};

export default PaymentVouchers;
