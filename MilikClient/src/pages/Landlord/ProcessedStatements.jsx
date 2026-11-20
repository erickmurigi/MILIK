import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTabState } from "../../hooks/useTabState";
import { useDispatch, useSelector } from "react-redux";
import { useLocation, useNavigate } from "react-router-dom";
import {
  FaArrowLeft,
  FaBook,
  FaCheckCircle,
  FaDownload,
  FaEnvelope,
  FaHourglass,
  FaMinusCircle,
  FaMoneyBillWave,
  FaPrint,
  FaUndo,
} from "react-icons/fa";
import { toast } from "react-toastify";
import { hasCompanyPermission } from "../../utils/permissions";
import DashboardLayout from "../../components/Layout/DashboardLayout";
import JournalEntriesDrawer from "../../components/Accounting/JournalEntriesDrawer";
import {
  reverseStatement,
  updateStatement,
} from "../../redux/processedStatementsRedux";
import PayLandlordModal from "../../components/Modals/PayLandlordModal";
import { fmtDate } from "../../utils/dates";
import { printDocument, printPdfBlob } from "../../utils/printKit";
import RecordLandlordRecoveryModal from "../../components/Modals/RecordLandlordRecoveryModal";
import PostCommissionModal from "../../components/Modals/PostCommissionModal";
import CommunicationComposerModal from "../../components/Communications/CommunicationComposerModal";
import { adminRequests } from "../../utils/requestMethods";
import { getChartOfAccounts } from "../../redux/apiCalls";
import { selectCurrentCompany, selectCurrentUser } from "../../redux/selectors";
import AppSelect from "../../components/common/AppSelect";
import PaginationBar from '../../components/PaginationBar';
import MilikTable from '../../components/common/MilikTable';
import ListToolbar from '../../components/common/ListToolbar';

const money = (value) => Number(value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const displayMoney = (value) => `KSh ${money(value)}`;
const formatPaymentMethod = (method) => method ? method.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()) : '—';
const formatPeriodRange = (statement) =>
  `${fmtDate(statement?.periodStart)} - ${fmtDate(statement?.periodEnd)}`;
const getCommissionBasisLabel = (basis) =>
  basis === "invoiced"
    ? "Rent Expected (Accrual)"
    : basis === "received_manager_only"
    ? "Rent Collected by Manager Only"
    : "Rent Collected (Cash)";
const isNegativeProcessedStatement = (statement) =>
  Boolean(statement?.isNegativeStatement) || Number(statement?.amountPayableByLandlordToManager || 0) > 0;
const getOutstandingRecoveryBalance = (statement) => {
  const total = Number(statement?.amountPayableByLandlordToManager || 0);
  const recovered = Number(statement?.amountRecovered || 0);
  return Math.max(total - recovered, 0);
};
const getStatementDisplayAmount = (statement) =>
  isNegativeProcessedStatement(statement)
    ? Number(statement?.recoveryBalance ?? getOutstandingRecoveryBalance(statement))
    : Number(statement?.balanceDue ?? statement?.netAmountDue ?? 0);
const getStatementAmountHeading = (statement) =>
  isNegativeProcessedStatement(statement) ? "Landlord Owes Manager" : "Net Due";

const MONTH_OPTIONS = [
  { value: "", label: "All Months" },
  { value: "01", label: "January" }, { value: "02", label: "February" }, { value: "03", label: "March" },
  { value: "04", label: "April" },   { value: "05", label: "May" },       { value: "06", label: "June" },
  { value: "07", label: "July" },    { value: "08", label: "August" },    { value: "09", label: "September" },
  { value: "10", label: "October" }, { value: "11", label: "November" },  { value: "12", label: "December" },
];
const thisYear = new Date().getFullYear();
const YEAR_OPTIONS = Array.from({ length: 5 }, (_, i) => ({ value: String(thisYear - i), label: String(thisYear - i) }));

const ProcessedStatements = () => {
  const dispatch  = useDispatch();
  const navigate  = useNavigate();
  const location  = useLocation();
  const fromLedger = location.state?.fromPropertyLedger;

  const currentUser = useSelector(selectCurrentUser);
  const currentCompany = useSelector(selectCurrentCompany);
  const { canProcessLandlordPayments, canReverseProcessedStatement, canExportProcessedStatement, canSendCommunications } = useMemo(() => ({
    canProcessLandlordPayments: hasCompanyPermission(currentUser || {}, currentCompany, "landlordPayments", "process", "accounts"),
    canReverseProcessedStatement: hasCompanyPermission(currentUser || {}, currentCompany, "processedStatements", "reverse", "accounts"),
    canExportProcessedStatement: hasCompanyPermission(currentUser || {}, currentCompany, "processedStatements", "export", "accounts"),
    canSendCommunications: hasCompanyPermission(currentUser || {}, currentCompany, "processedStatements", "send", "accounts"),
  }), [currentUser, currentCompany]);
  const [pageSize, setPageSize] = useTabState("/landlord/processed-statements:pageSize", 50);
  const pageSizeRef = useRef(pageSize);
  const [statements, setStatements] = useState([]);
  const [pagination, setPagination] = useState({ total: 0, page: 1, pages: 1, limit: 50 });
  const [loading, setLoading] = useState(false);
  const [glStatement, setGlStatement] = useState(null);

  const [activeTab, setActiveTab] = useTabState("/landlord/processed-statements:activeTab", "outstanding");
  const [searchText, setSearchText] = useTabState("/landlord/processed-statements:searchText", fromLedger ? (location.state?.propertyName || "") : "");
  const [sortBy, setSortBy] = useTabState("/landlord/processed-statements:sortBy", "date-desc");
  const [periodMonth, setPeriodMonth] = useTabState("/landlord/processed-statements:periodMonth", "");
  const [periodYear, setPeriodYear] = useTabState("/landlord/processed-statements:periodYear", String(thisYear));
  const [currentPage, setCurrentPage] = useTabState("/landlord/processed-statements:currentPage", 1);

  // Refs so loadStatements always reads current values without stale closure. Seeded from
  // the useTabState values above (not hardcoded defaults) — this page's tab remounts on
  // every switch away and back, so without this the ref would reset to "outstanding" while
  // the UI still showed whatever tab was restored, loading the wrong tab's data silently.
  const tabRef = useRef(activeTab);
  const sortByRef = useRef(sortBy);
  const searchRef = useRef(searchText);
  const periodMonthRef = useRef(periodMonth);
  const periodYearRef = useRef(periodYear);
  const [showPayModal, setShowPayModal] = useState(null);
  const [showRecoveryModal, setShowRecoveryModal] = useState(null);
  const [showCommissionModal, setShowCommissionModal] = useState(null);
  const [commModalStatement, setCommModalStatement] = useState(null);
  const [cashbookOptions, setCashbookOptions] = useState([]);
  const [reversalModal, setReversalModal] = useState({ open: false, statement: null, reason: "", loading: false });

  const businessId = useMemo(
    () => currentCompany?._id || currentUser?.company?._id || currentUser?.company || currentUser?.businessId || "",
    [currentCompany?._id, currentUser?.company, currentUser?.businessId]
  );

  const loadStatementsReqRef = useRef(0);
  const loadStatements = useCallback(async (page = 1) => {
    if (!businessId) return;
    const requestId = ++loadStatementsReqRef.current;
    setLoading(true);
    try {
      const params = { tab: tabRef.current, page, limit: pageSizeRef.current, sortBy: sortByRef.current };
      if (searchRef.current) params.search = searchRef.current;
      if (periodYearRef.current && periodMonthRef.current) params.month = `${periodYearRef.current}-${periodMonthRef.current}`;
      const res = await adminRequests.get(`/processed-statements/business/${businessId}`, { params });
      if (requestId !== loadStatementsReqRef.current) return; // superseded by a newer request
      setStatements(res.data.statements || []);
      setPagination({
        total: res.data.total ?? 0,
        page: res.data.page ?? page,
        pages: res.data.pages ?? 1,
        limit: pageSizeRef.current,
      });
      setCurrentPage(res.data.page ?? page);
    } catch {
      toast.error("Failed to load processed statements");
    } finally {
      if (requestId === loadStatementsReqRef.current) setLoading(false);
    }
  }, [businessId]);

  useEffect(() => {
    if (!businessId) return;
    // Run both in parallel — previously two sequential useEffect waterfalls. Opens on the
    // remembered page (it used to reload page 1 under a restored tab/search/period).
    loadStatements(currentPage);
    getChartOfAccounts({ business: businessId, type: "asset" }).then((chartAccounts) => {
      const options = (Array.isArray(chartAccounts) ? chartAccounts : []).filter((account) => {
        const name = String(account?.name || "").toLowerCase();
        const code = String(account?.code || "");
        return (
          String(account?.type || "").toLowerCase() === "asset" &&
          account?.isPosting !== false &&
          !account?.isHeader &&
          (/^11/.test(code) || /(cash|bank|mpesa|m-pesa|mobile money|wallet|collection)/i.test(name))
        );
      });
      setCashbookOptions(options);
    }).catch(() => {});
  }, [businessId]);  // eslint-disable-line react-hooks/exhaustive-deps

  // Server handles all filtering/sorting — statements is the current page
  const paginatedStatements = statements;
  const totalPages = Math.max(1, pagination.pages);
  const safeCurrentPage = Math.min(currentPage, totalPages);

  const handleTabChange = (tab) => {
    tabRef.current = tab;
    setActiveTab(tab);
    setCurrentPage(1);
    loadStatements(1);
  };

  const handleSearchChange = (val) => {
    searchRef.current = val;
    setSearchText(val);
  };

  const applySearch = () => {
    setCurrentPage(1);
    loadStatements(1);
  };

  const handleSortChange = (val) => {
    sortByRef.current = val;
    setSortBy(val);
    setCurrentPage(1);
    loadStatements(1);
  };

  const handlePeriodMonthChange = (val) => {
    periodMonthRef.current = val || "";
    setPeriodMonth(val || "");
    setCurrentPage(1);
    loadStatements(1);
  };

  const handlePeriodYearChange = (val) => {
    periodYearRef.current = val || "";
    setPeriodYear(val || "");
    setCurrentPage(1);
    loadStatements(1);
  };

  const handlePageChange = (page) => {
    const target = Math.max(1, Math.min(totalPages, page));
    setCurrentPage(target);
    loadStatements(target);
  };

  const stats = useMemo(() => {
    let totalPaid = 0, totalUnpaid = 0, totalRecoveries = 0, totalReversed = 0;
    let totalAmountPaid = 0, totalAmountUnpaid = 0, totalRecoveryAmount = 0;

    statements.forEach((s) => {
      if (s?.status === "reversed") {
        totalReversed++;
        return;
      }
      if (isNegativeProcessedStatement(s)) {
        totalRecoveries++;
        totalRecoveryAmount += getOutstandingRecoveryBalance(s);
        return;
      }
      if (s.status === "paid") {
        totalPaid++;
        totalAmountPaid += Number(s.amountPaid || s.netAmountDue || 0);
      } else if (["unpaid", "part_paid"].includes(s.status)) {
        totalUnpaid++;
        totalAmountUnpaid += Number(s.balanceDue ?? s.netAmountDue ?? 0);
      }
    });

    return { totalPaid, totalUnpaid, totalRecoveries, totalReversed, totalAmountPaid, totalAmountUnpaid, totalRecoveryAmount };
  }, [statements]);

  const reloadStatements = () => loadStatements(safeCurrentPage);

  const handleMarkAsPaid = async (statementId) => {
    if (!canProcessLandlordPayments) {
      toast.warning("You do not have permission to process landlord payments");
      return;
    }
    try {
      await dispatch(
        updateStatement({
          statementId,
          updates: {
            status: "paid",
            paidDate: new Date().toISOString(),
          },
        })
      ).unwrap();
      toast.success("Statement marked as paid");
    } catch (error) {
      toast.error(error || "Failed to update statement");
    }
  };

  const handleMarkAsUnpaid = async (statementId) => {
    if (!canProcessLandlordPayments) {
      toast.warning("You do not have permission to update landlord payment status");
      return;
    }
    try {
      await dispatch(
        updateStatement({
          statementId,
          updates: {
            status: "unpaid",
            paidDate: null,
          },
        })
      ).unwrap();
      toast.success("Statement marked as unpaid");
    } catch (error) {
      toast.error(error || "Failed to update statement");
    }
  };

  const handlePayLandlord = async (statementId, paymentData) => {
    try {
      const response = await adminRequests.post(`/landlord-payments/pay`, {
        statementId,
        business: businessId,
        ...paymentData,
      });
      toast.success(response?.data?.message || "Payment recorded successfully");
      setShowPayModal(null);
      reloadStatements();
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || "Failed to record payment");
    }
  };

  const handleRecordRecovery = async (statementId, recoveryData) => {
    try {
      const response = await adminRequests.post(`/landlord-payments/record-recovery`, {
        statementId,
        business: businessId,
        ...recoveryData,
      });
      toast.success(response?.data?.message || "Recovery recorded successfully");
      setShowRecoveryModal(null);
      reloadStatements();
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || "Failed to record recovery");
    }
  };

  const handlePostCommission = async (statementId, commissionData) => {
    try {
      const response = await adminRequests.post(`/landlord-payments/post-commission`, {
        statementId,
        business: businessId,
        ...commissionData,
      });
      toast.success(response?.data?.message || "Commission posted successfully");
      setShowCommissionModal(null);
      reloadStatements();
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || "Failed to post commission");
    }
  };

  const handleReverseStatement = (statement) => {
    if (!canReverseProcessedStatement) {
      toast.warning("You do not have permission to reverse processed statements");
      return;
    }
    setReversalModal({ open: true, statement, reason: statement?.reversalReason || "Processed statement reversed", loading: false });
  };

  const handleReversalConfirm = async () => {
    const { statement, reason } = reversalModal;
    const finalReason = reason.trim() || "Processed statement reversed";
    const reopenDraftContext = {
      propertyId: statement?.property?._id || statement?.property || "",
      landlordId: statement?.landlord?._id || statement?.landlord || "",
      statementType: statement?.statementType || "provisional",
      periodStart: statement?.periodStart || "",
      periodEnd: statement?.periodEnd || statement?.cutoffAt || statement?.closedAt || "",
      sourceStatementId:
        statement?.sourceStatement?._id ||
        statement?.sourceStatement ||
        statement?.reversedSourceStatement?._id ||
        statement?.reversedSourceStatement ||
        "",
    };
    setReversalModal((prev) => ({ ...prev, loading: true }));
    try {
      await dispatch(reverseStatement({ statementId: statement._id, reason: finalReason })).unwrap();
      toast.success("Processed statement reversed successfully. Reopening the statement workspace with the same period so you can regenerate a fresh draft.");
      setReversalModal({ open: false, statement: null, reason: "", loading: false });
      navigate("/landlord/statements", { state: { reopenDraftContext } });
    } catch (error) {
      toast.error(error || "Failed to reverse statement");
      setReversalModal((prev) => ({ ...prev, loading: false }));
    }
  };

  const handlePrintFeeInvoice = async (statement) => {
    if (!canExportProcessedStatement) {
      toast.warning("You do not have permission to print fee invoices");
      return;
    }
    try {
      const response = await adminRequests.get(`/processed-statements/${statement._id}/management-fee-invoice-pdf`, {
        responseType: "blob",
      });
      await printPdfBlob(new Blob([response.data], { type: "application/pdf" }));
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to generate fee invoice PDF");
    }
  };

  const handlePrintStatement = async (statement) => {
    if (!canExportProcessedStatement) {
      toast.warning("You do not have permission to print processed statements");
      return;
    }
    const sourceStatementId =
      statement?.sourceStatement?._id || (typeof statement?.sourceStatement === "string" ? statement.sourceStatement : "") || "";

    if (sourceStatementId) {
      try {
        // A cold Puppeteer render can exceed the client's default 30s timeout, especially
        // under load — give this specific request more room.
        const response = await adminRequests.get(`/statements/${sourceStatementId}/pdf`, {
          responseType: "blob",
          timeout: 90000,
        });
        await printPdfBlob(new Blob([response.data], { type: "application/pdf" }));
        return;
      } catch (error) {
        toast.error(error?.response?.data?.message || "Failed to print statement PDF");
        return;
      }
    }

    const negative = isNegativeProcessedStatement(statement);
    const stStatus = String(statement.status || "processed").toLowerCase();
    const printed = printDocument({
      company: currentCompany || statement.business || {},
      docType: "Processed Landlord Statement",
      docNumber: statement.statementNumber || statement.property?.propertyCode || "",
      status: { label: stStatus.replace(/_/g, " "), tone: stStatus === "paid" ? "success" : stStatus === "reversed" ? "danger" : stStatus === "part_paid" ? "info" : "neutral" },
      watermark: stStatus === "reversed" ? "VOID" : "",
      meta: [
        ["Period", formatPeriodRange(statement)],
        ["Processed", fmtDate(statement.closedAt)],
        ...(statement.reversedAt ? [["Reversed", fmtDate(statement.reversedAt)]] : []),
        ...(statement.paidDate ? [["Paid date", fmtDate(statement.paidDate)]] : []),
        ...(statement.recoveryDate ? [["Recovery date", fmtDate(statement.recoveryDate)]] : []),
      ],
      parties: [
        { heading: "Landlord", name: statement.landlord?.landlordName || "N/A" },
        { heading: "Property", name: statement.property?.propertyName || "N/A", lines: [statement.property?.propertyCode ? `Code: ${statement.property.propertyCode}` : ""] },
      ],
      table: {
        columns: [
          { label: "Unit", value: (row) => row.unit || "" },
          { label: "Tenant", value: (row) => row.tenantName || "" },
          { label: "Per Month", align: "right", value: (row) => money(row.rentPerMonth) },
          { label: "Balance B/F", align: "right", value: (row) => money(row.openingBalance) },
          { label: "Rent Expected", align: "right", value: (row) => money(row.totalInvoiced) },
          { label: "Rent Collected", align: "right", value: (row) => money(row.totalReceived) },
          { label: "Balance C/F", align: "right", value: (row) => money(row.closingBalance) },
        ],
        rows: statement.tenantRows || [],
      },
      totals: [
        { label: "Rent expected", value: money(statement.totalRentInvoiced) },
        { label: "Rent collected", value: money(statement.totalRentReceived) },
        { label: "Arrears", value: money((statement.totalRentInvoiced || 0) - (statement.totalRentReceived || 0)) },
        { label: "Commission basis", value: String(getCommissionBasisLabel(statement.commissionBasis) ?? "") },
        { label: "Commission", value: `(${money(statement.commissionAmount)})` },
        ...(negative ? [{ label: "Amount recovered", value: money(statement.amountRecovered || 0) }] : []),
        { label: negative ? "Outstanding recovery" : "Net amount due", value: money(getStatementDisplayAmount(statement)), hero: true },
      ],
    });
    if (!printed) toast.error("Pop-up blocked — allow pop-ups for this site to print");
  };

  const getStatusBadge = (statement) => {
    if (statement?.status === "reversed") {
      return (
        <span className="inline-flex items-center gap-1 border border-slate-300 bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-slate-700">
          <FaUndo size={9} /> Reversed
        </span>
      );
    }

    if (isNegativeProcessedStatement(statement)) {
      const outstandingRecovery = getOutstandingRecoveryBalance(statement);
      if (outstandingRecovery <= 0 && Number(statement?.amountRecovered || 0) > 0) {
        return (
          <span className="inline-flex items-center gap-1 border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-700">
            <FaCheckCircle size={9} /> Recovered
          </span>
        );
      }
      return (
        <span className="inline-flex items-center gap-1 border border-red-200 bg-red-50 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-red-700">
          <FaHourglass size={9} /> Landlord Owes Manager
        </span>
      );
    }

    if (statement?.status === "paid") {
      return (
        <span className="inline-flex items-center gap-1 border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-700">
          <FaCheckCircle size={9} /> Paid
        </span>
      );
    }

    if (statement?.status === "part_paid") {
      return (
        <span className="inline-flex items-center gap-1 border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-blue-700">
          <FaHourglass size={9} /> Part Paid
        </span>
      );
    }

    if (statement?.status === "processed") {
      return (
        <span className="inline-flex items-center gap-1 border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-slate-600">
          <FaHourglass size={9} /> Processed
        </span>
      );
    }

    return (
      <span className="inline-flex items-center gap-1 border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-700">
        <FaHourglass size={9} /> Unpaid
      </span>
    );
  };

  return (
    <>
      <DashboardLayout lockContentScroll>
        <div className="flex h-full min-h-0 flex-col overflow-hidden bg-slate-50 p-2">
          <div className="mx-auto flex h-full w-full max-w-full min-h-0 flex-1 flex-col overflow-hidden gap-2">
            <ListToolbar>
              {fromLedger && (
                <ListToolbar.Button icon={FaArrowLeft} variant="outline" onClick={() => navigate(`/properties/${location.state.propertyId}/ledger`)}>
                  {location.state.propertyName} Ledger
                </ListToolbar.Button>
              )}
              <ListToolbar.Button icon={FaHourglass} variant={activeTab === "outstanding" ? "primary" : "outline"} onClick={() => handleTabChange("outstanding")}>
                Outstanding {activeTab === "outstanding" ? `(${pagination.total})` : ""}
              </ListToolbar.Button>
              <ListToolbar.Button icon={FaHourglass} variant={activeTab === "recoveries" ? "primary" : "outline"} onClick={() => handleTabChange("recoveries")}>
                Recoveries {activeTab === "recoveries" ? `(${pagination.total})` : ""}
              </ListToolbar.Button>
              <ListToolbar.Button icon={FaCheckCircle} variant={activeTab === "paid" ? "primary" : "outline"} onClick={() => handleTabChange("paid")}>
                Paid {activeTab === "paid" ? `(${pagination.total})` : ""}
              </ListToolbar.Button>
              <ListToolbar.Button
                icon={FaMinusCircle}
                variant={activeTab === "processed" ? "primary" : "outline"}
                onClick={() => handleTabChange("processed")}
                title="Statements with zero net payable — nothing was ever owed to the landlord"
              >
                Processed {activeTab === "processed" ? `(${pagination.total})` : ""}
              </ListToolbar.Button>
              <ListToolbar.Button icon={FaDownload} variant={activeTab === "management_fees" ? "primary" : "outline"} onClick={() => handleTabChange("management_fees")}>
                Mgmt Fees {activeTab === "management_fees" ? `(${pagination.total})` : ""}
              </ListToolbar.Button>
              <ListToolbar.Input type="text" placeholder="Search landlord, property…" value={searchText} onChange={(e) => handleSearchChange(e.target.value)} onBlur={applySearch} onKeyDown={(e) => e.key === "Enter" && applySearch()} width="w-36" />
              <AppSelect
                value={sortBy || null}
                onChange={(v) => handleSortChange(v ?? "date-desc")}
                options={[
                  { value: "date-desc", label: "Newest First" },
                  { value: "date-asc", label: "Oldest First" },
                ]}
                compact
              />
              <AppSelect
                value={periodMonth || null}
                onChange={(v) => handlePeriodMonthChange(v ?? "")}
                options={MONTH_OPTIONS}
                placeholder="All Months"
                clearable
                compact
              />
              <AppSelect
                value={periodYear || null}
                onChange={(v) => handlePeriodYearChange(v ?? "")}
                options={YEAR_OPTIONS}
                placeholder="All Years"
                clearable
                compact
              />
              <ListToolbar.Divider />
              <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Outstanding: {activeTab === "outstanding" ? pagination.total : "—"} • {activeTab === "outstanding" ? money(stats.totalAmountUnpaid) : "—"}</span>
              <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Recoveries: {activeTab === "recoveries" ? pagination.total : "—"} • {activeTab === "recoveries" ? money(stats.totalRecoveryAmount) : "—"}</span>
              <span className="shrink-0 border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-700">Paid: {activeTab === "paid" ? pagination.total : "—"} • {activeTab === "paid" ? money(stats.totalAmountPaid) : "—"}</span>
              <ListToolbar.Divider />
              <ListToolbar.Button icon={FaArrowLeft} variant="dark" onClick={() => navigate(-1)}>Back</ListToolbar.Button>
            </ListToolbar>

            <div className="flex min-h-0 flex-1 flex-col overflow-hidden  border border-slate-200 bg-white shadow-sm">
              <MilikTable
                columns={[
                  { label: "Stmt #" },
                  { label: "Fee Inv #" },
                  { label: "Landlord" },
                  { label: "Property" },
                  { label: "Period" },
                  { label: "Net Position", align: "right" },
                  { label: "Settled", align: "right" },
                  { label: "Status", align: "center" },
                ]}
                rows={paginatedStatements}
                rowKey="_id"
                loading={loading}
                empty={`No ${activeTab} statements found`}
                minWidth="1260px"
                renderRow={(statement) => {
                  const isNegative = isNegativeProcessedStatement(statement);
                  return (
                    <>
                      <td className="px-3 py-1.5 border-r border-gray-100 font-mono text-slate-500 whitespace-nowrap">
                        {statement.sourceStatementNumber || '—'}
                        {statement.lastSmsAt && <span className="ml-1.5 border border-slate-300 px-1 text-[9px] font-bold uppercase text-slate-500" title={`SMS sent ${fmtDate(statement.lastSmsAt)}`}>SMS</span>}
                        {statement.lastEmailAt && <span className="ml-1.5 border border-slate-300 px-1 text-[9px] font-bold uppercase text-slate-500" title={`Emailed ${fmtDate(statement.lastEmailAt)}`}>EMAIL</span>}
                      </td>
                      <td className="px-3 py-1.5 border-r border-gray-100 font-mono text-[11px] font-semibold text-orange-600 whitespace-nowrap">{statement.managementFeeInvoiceNumber || <span className="font-sans text-slate-300">—</span>}</td>
                      <td className="px-3 py-1.5 border-r border-gray-100 font-semibold text-slate-900">{statement.landlord?.landlordName || "N/A"}</td>
                      <td className="px-3 py-1.5 border-r border-gray-100 overflow-hidden">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="shrink-0 font-semibold text-slate-900">{statement.property?.propertyCode}</span>
                          <span className="min-w-0 truncate text-[10px] text-slate-500">{statement.property?.propertyName || statement.property?.name}</span>
                        </div>
                      </td>
                      <td className="px-3 py-1.5 border-r border-gray-100 text-slate-700 whitespace-nowrap">{formatPeriodRange(statement)}</td>
                      <td className="px-3 py-1.5 border-r border-gray-100 text-right font-bold text-slate-900 whitespace-nowrap">{displayMoney(getStatementDisplayAmount(statement))}</td>
                      <td className="px-3 py-1.5 border-r border-gray-100 text-right text-slate-700 whitespace-nowrap">
                        {displayMoney(isNegative ? statement.amountRecovered || 0 : statement.amountPaid || 0)}
                      </td>
                      <td className="px-3 py-1.5 text-center">{getStatusBadge(statement)}</td>
                    </>
                  );
                }}
                renderExpanded={(statement) => {
                  const isNegative = isNegativeProcessedStatement(statement);
                  const outstandingRecovery = getOutstandingRecoveryBalance(statement);
                  return (
                                  <div className="space-y-2">
                                    <div className="border border-slate-200 bg-white">
                                      <div className="border-b border-slate-200 bg-slate-50 px-3 py-1.5">
                                        <p className="text-[11px] font-black uppercase tracking-wide text-slate-700">Statement Summary</p>
                                      </div>
                                      <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 p-2.5 text-[11px] md:grid-cols-4 lg:grid-cols-6">
                                        <div><span className="font-bold text-slate-900">Occupied:</span> <span className="text-slate-600">{statement.occupiedUnits}</span></div>
                                        <div><span className="font-bold text-slate-900">Vacant:</span> <span className="text-slate-600">{statement.vacantUnits}</span></div>
                                        <div><span className="font-bold text-slate-900">Processed:</span> <span className="text-slate-600">{fmtDate(statement.closedAt)}</span></div>
                                        <div><span className="font-bold text-slate-900">Period:</span> <span className="text-slate-600">{formatPeriodRange(statement)}</span></div>
                                        {statement.managementFeeInvoiceNumber && (
                                          <div><span className="font-bold text-slate-900">Fee Inv #:</span> <span className="font-mono text-orange-600">{statement.managementFeeInvoiceNumber}</span></div>
                                        )}
                                        <div><span className="font-bold text-slate-900">Rent Expected:</span> <span className="text-slate-600">{money(statement.totalRentInvoiced)}</span></div>
                                        <div><span className="font-bold text-slate-900">Rent Collected:</span> <span className="text-slate-600">{money(statement.totalRentReceived)}</span></div>
                                        <div><span className="font-bold text-slate-900">Arrears:</span> <span className="text-slate-600">{money((statement.totalRentInvoiced || 0) - (statement.totalRentReceived || 0))}</span></div>
                                        <div><span className="font-bold text-slate-900">Commission:</span> <span className="text-slate-600">({money(statement.commissionAmount)})</span></div>
                                        <div><span className="font-bold text-slate-900">VAT on Commission:</span> <span className="text-slate-600">({money(statement.commissionTaxAmount || 0)})</span></div>
                                        <div><span className="font-bold text-slate-900">Commission %:</span> <span className="text-slate-600">{statement.commissionPercentage}%</span></div>
                                        <div><span className="font-bold text-slate-900">Basis:</span> <span className="text-slate-600">{getCommissionBasisLabel(statement.commissionBasis)}</span></div>
                                        {isNegative && (
                                          <>
                                            <div><span className="font-bold text-slate-900">Total Recovery:</span> <span className="text-slate-600">{money(statement.amountPayableByLandlordToManager || 0)}</span></div>
                                            <div><span className="font-bold text-slate-900">Recovered So Far:</span> <span className="text-slate-600">{money(statement.amountRecovered || 0)}</span></div>
                                          </>
                                        )}
                                      </div>
                                    </div>

                                    {Array.isArray(statement.paymentHistory) && statement.paymentHistory.length > 0 && (
                                      <div>
                                        <p className="mb-2 text-sm font-semibold text-slate-700">Payment History</p>
                                        <div className="overflow-hidden  border border-slate-200">
                                          <table className="w-full text-[11px] border-collapse">
                                            <thead className="bg-[#0B3B2E] text-white">
                                              <tr>
                                                <th className="px-3 py-1.5 text-left font-bold border-r border-white/10">Date</th>
                                                <th className="px-3 py-1.5 text-left font-bold border-r border-white/10">Method</th>
                                                <th className="px-3 py-1.5 text-left font-bold border-r border-white/10">Reference</th>
                                                <th className="px-3 py-1.5 text-right font-bold border-r border-white/10">Amount</th>
                                                <th className="px-3 py-1.5 text-left font-bold">Notes</th>
                                              </tr>
                                            </thead>
                                            <tbody>
                                              {statement.paymentHistory.map((ph, i) => (
                                                <tr key={ph._id || ph.entryId || i} className={`border-b border-gray-100 ${i % 2 === 0 ? 'bg-white hover:bg-blue-50/40' : 'bg-slate-50/60 hover:bg-blue-50/40'}`}>
                                                  <td className="px-3 py-1.5 border-r border-gray-100">{fmtDate(ph.paymentDate)}</td>
                                                  <td className="px-3 py-1.5 border-r border-gray-100">{formatPaymentMethod(ph.paymentMethod)}</td>
                                                  <td className="px-3 py-1.5 border-r border-gray-100 font-mono text-slate-500">{ph.paymentReference || '—'}</td>
                                                  <td className="px-3 py-1.5 border-r border-gray-100 text-right font-semibold text-emerald-700">{displayMoney(ph.amount)}</td>
                                                  <td className="px-3 py-1.5 text-slate-500">{ph.notes || '—'}</td>
                                                </tr>
                                              ))}
                                            </tbody>
                                          </table>
                                        </div>
                                      </div>
                                    )}

                                    {Array.isArray(statement.recoveryHistory) && statement.recoveryHistory.length > 0 && (
                                      <div>
                                        <p className="mb-2 text-sm font-semibold text-slate-700">Recovery History</p>
                                        <div className="overflow-hidden  border border-red-200">
                                          <table className="w-full text-[11px] border-collapse">
                                            <thead className="bg-red-700 text-white">
                                              <tr>
                                                <th className="px-3 py-1.5 text-left font-bold border-r border-white/10">Date</th>
                                                <th className="px-3 py-1.5 text-left font-bold border-r border-white/10">Method</th>
                                                <th className="px-3 py-1.5 text-left font-bold border-r border-white/10">Reference</th>
                                                <th className="px-3 py-1.5 text-right font-bold border-r border-white/10">Amount Recovered</th>
                                                <th className="px-3 py-1.5 text-left font-bold">Notes</th>
                                              </tr>
                                            </thead>
                                            <tbody>
                                              {statement.recoveryHistory.map((rh, i) => (
                                                <tr key={rh._id || rh.entryId || i} className={`border-b border-red-100 ${i % 2 === 0 ? 'bg-white' : 'bg-red-50/40'}`}>
                                                  <td className="px-3 py-1.5 border-r border-red-100">{fmtDate(rh.paymentDate)}</td>
                                                  <td className="px-3 py-1.5 border-r border-red-100">{formatPaymentMethod(rh.paymentMethod)}</td>
                                                  <td className="px-3 py-1.5 border-r border-red-100 font-mono text-slate-500">{rh.paymentReference || '—'}</td>
                                                  <td className="px-3 py-1.5 border-r border-red-100 text-right font-semibold text-red-700">{displayMoney(rh.amount)}</td>
                                                  <td className="px-3 py-1.5 text-slate-500">{rh.notes || '—'}</td>
                                                </tr>
                                              ))}
                                            </tbody>
                                          </table>
                                        </div>
                                      </div>
                                    )}

                                    {statement.status === "reversed" && (
                                      <div className=" border border-gray-300 bg-gray-100 p-3 text-sm text-gray-700">
                                        <p className="font-semibold">Reversed Processed Statement</p>
                                        <p>Reversed on {fmtDate(statement.reversedAt)}.</p>
                                        {statement.reversalReason ? <p>Reason: {statement.reversalReason}</p> : null}
                                        <p>Any ledger entries linked directly to this processed statement were reversed by the backend reversal flow.</p>
                                      </div>
                                    )}

                                    {isNegative && statement.status !== "reversed" && (
                                      <div className=" border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                                        <p className="font-semibold">{getStatementAmountHeading(statement)}</p>
                                        <p>
                                          The landlord owes the manager {money(statement.amountPayableByLandlordToManager || 0)} for this processed statement.
                                          Recovered so far: {money(statement.amountRecovered || 0)}. Outstanding recovery: {money(outstandingRecovery)}.
                                        </p>
                                      </div>
                                    )}

                                    <div className="flex flex-wrap gap-1.5">
                                      <button
                                        onClick={() => setGlStatement(statement)}
                                        className="inline-flex h-7 items-center gap-1.5 border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                                        title="View GL Journal Entries"
                                      >
                                        <FaBook size={11} /> GL Entries
                                      </button>

                                      <button
                                        onClick={() => handlePrintStatement(statement)}
                                        disabled={!canExportProcessedStatement}
                                        title={canExportProcessedStatement ? "Print" : "You do not have permission to print processed statements"}
                                        className="inline-flex h-7 items-center gap-1.5 border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                                      >
                                        <FaPrint size={11} /> Print
                                      </button>

                                      {Number(statement.commissionAmount || 0) > 0 && (
                                        <button
                                          onClick={() => handlePrintFeeInvoice(statement)}
                                          disabled={!canExportProcessedStatement}
                                          title={statement.managementFeeInvoiceNumber ? `Print Fee Invoice ${statement.managementFeeInvoiceNumber}` : "Print Management Fee Invoice"}
                                          className="inline-flex h-7 items-center gap-1.5 border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                                        >
                                          <FaDownload size={11} /> Fee Invoice
                                        </button>
                                      )}

                                      <button
                                        onClick={() => setCommModalStatement(statement)}
                                        disabled={!canSendCommunications}
                                        title={canSendCommunications ? "Email statement to landlord" : "You do not have permission to send communications"}
                                        className="inline-flex h-7 items-center gap-1.5 border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                                      >
                                        <FaEnvelope size={11} /> Email Statement
                                      </button>

                                      {!isNegative && statement.status !== "reversed" && ["unpaid", "part_paid"].includes(statement.status) && canProcessLandlordPayments && (
                                        <button
                                          onClick={() => setShowPayModal(statement._id)}
                                          className="inline-flex h-7 items-center gap-1.5 border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                                        >
                                          <FaCheckCircle size={11} /> Pay Landlord
                                        </button>
                                      )}

                                      {isNegative && statement.status !== "reversed" && outstandingRecovery > 0 && canProcessLandlordPayments && (
                                        <button
                                          onClick={() => setShowRecoveryModal(statement._id)}
                                          className="inline-flex h-7 items-center gap-1.5 border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                                        >
                                          <FaMoneyBillWave size={11} /> Record Recovery
                                        </button>
                                      )}

                                      {!isNegative && statement.status !== "reversed" && ["unpaid", "part_paid"].includes(statement.status) && statement.commissionAmount > 0 && canProcessLandlordPayments && (
                                        <button
                                          onClick={() => setShowCommissionModal(statement._id)}
                                          className="inline-flex h-7 items-center gap-1.5 border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                                        >
                                          <FaDownload size={11} /> Post Commission
                                        </button>
                                      )}

                                      {!isNegative && statement.status !== "reversed" && ["unpaid", "part_paid"].includes(statement.status) && canProcessLandlordPayments && (
                                        <button
                                          onClick={() => handleMarkAsPaid(statement._id)}
                                          className="inline-flex h-7 items-center gap-1.5 border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                                        >
                                          <FaCheckCircle size={11} /> Mark as Paid
                                        </button>
                                      )}

                                      {!isNegative && statement.status === "paid" && canProcessLandlordPayments && (
                                        <button
                                          onClick={() => handleMarkAsUnpaid(statement._id)}
                                          className="inline-flex h-7 items-center gap-1.5 border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                                        >
                                          <FaHourglass size={11} /> Mark as Unpaid
                                        </button>
                                      )}

                                      {statement.status !== "reversed" && canReverseProcessedStatement && (
                                        <button
                                          onClick={() => handleReverseStatement(statement)}
                                          className="ml-auto inline-flex h-7 items-center gap-1.5 border border-red-300 bg-white px-2.5 text-xs font-bold text-red-600 hover:bg-red-50"
                                        >
                                          <FaUndo size={11} /> Reverse
                                        </button>
                                      )}

                                    </div>
                                  </div>
                  );
                }}
              />
              <PaginationBar
                page={safeCurrentPage}
                pages={totalPages}
                total={pagination.total}
                pageSize={pageSize}
                onPageChange={handlePageChange}
                onPageSizeChange={(n) => { pageSizeRef.current = n; setPageSize(n); setCurrentPage(1); }}
                loading={loading}
                label="statements"
              />
            </div>
          </div>
        </div>
      </DashboardLayout>

      <JournalEntriesDrawer
        open={!!glStatement}
        onClose={() => setGlStatement(null)}
        title="Processed Statement"
        transactionRef={glStatement?.sourceStatementNumber}
        date={glStatement ? new Date(glStatement.closedAt || glStatement.createdAt).toLocaleDateString("en-GB") : ""}
        amount={glStatement ? Math.abs(getStatementDisplayAmount(glStatement)) : undefined}
        status={glStatement?.status}
        statusColors={
          glStatement?.status === "paid" ? "bg-emerald-100 text-emerald-700 border-emerald-200"
          : glStatement?.status === "reversed" ? "bg-amber-100 text-amber-700 border-amber-200"
          : "bg-slate-100 text-slate-700 border-slate-200"
        }
        contextFields={glStatement ? [
          { label: "Landlord", value: glStatement.landlord?.landlordName },
          { label: "Property", value: glStatement.property?.propertyCode ? `${glStatement.property.propertyCode} — ${glStatement.property.propertyName || ""}` : glStatement.property?.propertyName },
          { label: "Period",   value: formatPeriodRange(glStatement) },
          { label: "Commission", value: glStatement.commissionAmount ? `KES ${Number(glStatement.commissionAmount).toLocaleString()}` : undefined },
        ].filter((f) => f.value) : []}
        businessId={businessId}
        sourceType="processed_statement"
        sourceId={glStatement?._id}
      />

      {showPayModal && (
        <PayLandlordModal
          statement={statements.find((s) => s._id === showPayModal)}
          cashbookOptions={cashbookOptions}
          onClose={() => setShowPayModal(null)}
          onSubmit={(paymentData) => handlePayLandlord(showPayModal, paymentData)}
        />
      )}

      {showRecoveryModal && (
        <RecordLandlordRecoveryModal
          statement={statements.find((s) => s._id === showRecoveryModal)}
          cashbookOptions={cashbookOptions}
          onClose={() => setShowRecoveryModal(null)}
          onSubmit={(recoveryData) => handleRecordRecovery(showRecoveryModal, recoveryData)}
        />
      )}

      {showCommissionModal && (
        <PostCommissionModal
          statement={statements.find((s) => s._id === showCommissionModal)}
          onClose={() => setShowCommissionModal(null)}
          onSubmit={(commissionData) => handlePostCommission(showCommissionModal, commissionData)}
        />
      )}

      {commModalStatement && (
        <CommunicationComposerModal
          open={Boolean(commModalStatement)}
          onClose={() => setCommModalStatement(null)}
          businessId={businessId}
          contextType="processed_statement"
          recordIds={[commModalStatement._id]}
          defaultChannel="email"
          allowedChannels={["sms", "email"]}
          title={`Email Statement — ${commModalStatement.landlord?.landlordName || "Landlord"}`}
          subtitle={`${commModalStatement.property?.propertyCode || ""} · ${formatPeriodRange(commModalStatement)}`}
          onSent={() => setCommModalStatement(null)}
        />
      )}

      {reversalModal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm px-4">
          <div className="bg-white  shadow-2xl w-full max-w-md overflow-hidden">
            <div className="bg-[#0B3B2E] px-6 py-4 flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center  bg-white/15">
                <FaUndo className="text-white text-sm" />
              </div>
              <div>
                <h2 className="text-white font-semibold text-base leading-tight">Reverse Processed Statement</h2>
                <p className="text-white/60 text-xs mt-0.5">{reversalModal.statement?.property?.propertyCode || ""} {reversalModal.statement ? `· ${formatPeriodRange(reversalModal.statement)}` : ""}</p>
              </div>
            </div>
            <div className="px-6 py-5 space-y-4">
              <div className="flex items-start gap-3  bg-amber-50 border border-amber-200 px-4 py-3">
                <FaUndo className="text-amber-500 mt-0.5 shrink-0" />
                <p className="text-sm text-amber-800">This will reverse the processed statement and reopen the draft workspace for the same period. This action cannot be undone.</p>
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-600 uppercase tracking-wide">Reversal Reason</label>
                <textarea
                  rows={3}
                  autoFocus
                  className="w-full resize-none  border border-slate-300 bg-slate-50 px-3 py-2.5 text-sm text-slate-800 placeholder-slate-400 focus:border-[#0B3B2E] focus:outline-none focus:ring-2 focus:ring-[#0B3B2E]/20"
                  value={reversalModal.reason}
                  onChange={(e) => setReversalModal((prev) => ({ ...prev, reason: e.target.value }))}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleReversalConfirm(); } }}
                  disabled={reversalModal.loading}
                />
              </div>
            </div>
            <div className="px-6 pb-5 flex justify-end gap-3">
              <button onClick={() => setReversalModal({ open: false, statement: null, reason: "", loading: false })} disabled={reversalModal.loading} className=" border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-50">Cancel</button>
              <button onClick={handleReversalConfirm} disabled={reversalModal.loading} className=" bg-red-600 hover:bg-red-700 px-5 py-2 text-sm font-semibold text-white transition-colors disabled:opacity-60 flex items-center gap-2">
                {reversalModal.loading ? <><svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" /></svg>Reversing…</> : <><FaUndo className="text-xs" />Confirm Reversal</>}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default ProcessedStatements;