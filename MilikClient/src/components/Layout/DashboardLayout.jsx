import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import ErrorBoundary from "../common/ErrorBoundary";
import { ToastContainer, toast } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import { useLocation, useNavigate } from "react-router-dom";
import { useSelector } from "react-redux";
import { selectCurrentUser, selectCurrentCompany } from "../../redux/selectors";
import {
  FaFileInvoice, FaReceipt, FaCoins, FaBook, FaChartBar, FaUndoAlt,
  FaCreditCard, FaExchangeAlt, FaMoneyBillWave, FaHandHolding, FaBalanceScaleLeft, FaUserTag,
  FaCalendarAlt, FaWallet, FaUniversity, FaCog, FaBarcode,
  FaExclamationTriangle, FaCalculator, FaPhone,
  FaFile, FaSave, FaFileExport, FaPrint, FaSignOutAlt,
  FaHome, FaPlus, FaInfo, FaSquare, FaCheck, FaCheckCircle,
  FaUser, FaUsers, FaTag, FaClipboard, FaClipboardCheck,
  FaHandshake, FaChartLine, FaChartPie, FaFileAlt, FaBalanceScale,
  FaToolbox, FaDatabase, FaWrench, FaHeadset, FaInfoCircle, FaList,
  FaBuilding, FaKey, FaUserSlash, FaRedoAlt, FaCar, FaUserPlus, FaUserCheck,
  FaLayerGroup, FaThLarge, FaStar, FaCodeBranch,
  FaBoxes, FaWarehouse, FaCashRegister, FaEnvelope, FaSms, FaUserClock, FaUserFriends,
  FaArchive, FaShieldAlt, FaRulerCombined, FaPercent, FaMoneyCheckAlt,
  FaUserShield, FaGavel, FaUserTie, FaFileContract, FaSearchLocation,
  FaTruckLoading,
} from "react-icons/fa";
import "./dashboard.css";
import TabManager from "../../components/Layout/TabManager";
import ModuleTabManager from "../../components/Layout/ModuleTabManager";
import Navbar from "../../components/Dashboard/Navbar";
import StartMenu from "../../components/StartMenu/StartMenu";
import { PageBodyContext, ShellContext } from "./shellContext";
import {
  WORKSPACE_IDS,
  getWorkspaceFromRoute,
  getWorkspaceLabel,
} from "../../utils/workspaceRoutes";
import { hasCompanyModule, isSelfManagingLandlordCompany } from "../../utils/companyModules";
import { isModuleVisibleToUser } from "../../utils/moduleVisibility";
import { hasCompanyPermission } from "../../utils/permissions";
import { useTerm, useTerms } from "../../hooks/useTerm";
import { useQuery } from "@tanstack/react-query";
import { saleApi } from "../../services/propertySaleApi";
import { useScrollMemory } from "../../hooks/useScrollMemory";
import { useUnsavedChangesGuard } from "../../utils/unsavedChanges";
import { setDraftScope } from "../../utils/draftStore";
import { useLiveRefresh } from "../../utils/liveRefresh";

const MENU_PERMISSION_MAP = {
  "properties-list": { resource: "properties", action: "view", moduleKey: "propertyManagement" },
  "add-property": { resource: "properties", action: "create", moduleKey: "propertyManagement" },
  "zones": { resource: "properties", action: "view", moduleKey: "propertyManagement" },
  "property-commission-settings": { resource: "commissions", action: "view", moduleKey: "propertyManagement" },
  "commissions-list": { resource: "commissions", action: "view", moduleKey: "propertyManagement" },
  availability: { resource: "units", action: "view", moduleKey: "propertyManagement" },
  "units-list": { resource: "units", action: "view", moduleKey: "propertyManagement" },
  "add-unit": { resource: "units", action: "create", moduleKey: "propertyManagement" },
  "space-types": { resource: "units", action: "view", moduleKey: "propertyManagement" },
  "tenants-list": { resource: "tenants", action: "view", moduleKey: "propertyManagement" },
  "add-tenant": { resource: "tenants", action: "create", moduleKey: "propertyManagement" },
  "tenant-deposits": { resource: "tenants", action: "view", moduleKey: "propertyManagement" },
  "terminated-tenants": { resource: "tenants", action: "view", moduleKey: "propertyManagement" },
  "tenant-take-on-balances": { resource: "tenants", action: "view", moduleKey: "propertyManagement" },
  "rental-invoices-list": { resource: "tenantInvoices", action: "view", moduleKey: "propertyManagement" },
  "credit-debit-notes": { resource: "tenantInvoices", action: "update", moduleKey: "propertyManagement" },
  "utility-bills": { resource: "tenantInvoices", action: "view", moduleKey: "propertyManagement" },
  "late-penalties": { resource: "latePenalties", action: "view", moduleKey: "propertyManagement" },
  "rental-receipts": { resource: "receipts", action: "view", moduleKey: "propertyManagement" },
  "mpesa-collections":   { resource: "receipts", action: "view",   moduleKey: "propertyManagement" },
  "coop-collections":    { resource: "receipts", action: "view",   moduleKey: "propertyManagement" },
  "kcb-collections":     { resource: "receipts", action: "view",   moduleKey: "propertyManagement" },
  "equity-payment-links":{ resource: "receipts", action: "view",   moduleKey: "propertyManagement" },
  "tenant-prepayments": { resource: "receipts", action: "view", moduleKey: "propertyManagement" },
  "landlord-receipt": { resource: "receipts", action: "view", moduleKey: "propertyManagement" },
  "payment-vouchers": { resource: "paymentVouchers", action: "view", moduleKey: "accounts" },
  expenses: { resource: "expenses", action: "view", moduleKey: "accounts" },
  "service-providers": { resource: "expenses", action: "view", moduleKey: "accounts" },
  "landlord-payments": { resource: "landlordPayments", action: "view", moduleKey: "accounts" },
  "chart-of-accounts": { resource: "chartOfAccounts", action: "view", moduleKey: "accounts" },
  journals: { resource: "journals", action: "view", moduleKey: "accounts" },
  "landlord-statements": { resource: "statements", action: "view", moduleKey: "propertyManagement" },
  "property-performance-statement": { resource: "statements", action: "view", moduleKey: "propertyManagement" },
  "statement-allocations": { resource: "statements", action: "view", moduleKey: "propertyManagement" },
  "processed-statements": { resource: "processedStatements", action: "view", moduleKey: "accounts" },
  "management-fee-invoices": { resource: "processedStatements", action: "view", moduleKey: "accounts" },
  "rental-collection": { resource: "financialReports", action: "view", moduleKey: ["accounts", "propertyManagement"] },
  "paid-balance": { resource: "financialReports", action: "view", moduleKey: ["accounts", "propertyManagement"] },
  "aged-analysis": { resource: "financialReports", action: "view", moduleKey: ["accounts", "propertyManagement"] },
  "zone-vacancy": { resource: "financialReports", action: "view", moduleKey: "propertyManagement" },
  "commission-reports": { resource: "commissionReports", action: "view", moduleKey: "propertyManagement" },
  "commission-landlord-statement": { resource: "statements", action: "view", moduleKey: "propertyManagement" },
  "landlord-standing-orders": { resource: "standingOrders", action: "view", moduleKey: "accounts" },
  "landlord-advancement": { resource: "landlordAdvancements", action: "view", moduleKey: "accounts" },
  "property-income-summary": { resource: "financialReports", action: "view", moduleKey: ["accounts", "propertyManagement"] },
  "mri-tax-summary": { resource: "financialReports", action: "view", moduleKey: ["accounts", "propertyManagement"] },
  "property-expenses": { resource: "propertyExpenses", action: "view", moduleKey: "propertyManagement" },
  "trial-balance": { resource: "financialReports", action: "view", moduleKey: "accounts" },
  "income-statement": { resource: "financialReports", action: "view", moduleKey: "accounts" },
  "balance-sheet": { resource: "financialReports", action: "view", moduleKey: "accounts" },
  "liability-subledger": { resource: "financialReports", action: "view", moduleKey: "accounts" },
  "tax-reports": { resource: "financialReports", action: "view", moduleKey: "accounts" },
  settings: { resource: "companySettings", action: "view" },
  users: { resource: "users", action: "view" },
  "meter-readings": { resource: "meterReadings", action: "view", moduleKey: "propertyManagement" },
  maintenance: { resource: "maintenances", action: "view", moduleKey: "propertyManagement" },
  inspections: { resource: "inspections", action: "view", moduleKey: "propertyManagement" },
  "carwash-dashboard": { resource: "carwash-dashboard", action: "view", moduleKey: "carwash" },
  "carwash-jobs": { resource: "carwash-jobs", action: "view", moduleKey: "carwash" },
  "carwash-washboard": { resource: "carwash-jobs", action: "view", moduleKey: "carwash" },
  "carwash-services": { resource: "carwash-services", action: "view", moduleKey: "carwash" },
  "carwash-payments": { resource: "carwash-payments", action: "view", moduleKey: "carwash" },
  "carwash-deposits": { resource: "carwash-deposits", action: "view", moduleKey: "carwash" },
  "carwash-expenses": { resource: "carwash-expenses", action: "view", moduleKey: "carwash" },
  "carwash-staff": { resource: "carwash-staff", action: "view", moduleKey: "carwash" },
  "carwash-reports": { resource: "carwash-reports", action: "view", moduleKey: "carwash" },
  "carwash-service-report":  { resource: "carwash-reports", action: "view", moduleKey: "carwash" },
  "carwash-staff-report":    { resource: "carwash-reports", action: "view", moduleKey: "carwash" },
  "carwash-expense-report":  { resource: "carwash-reports", action: "view", moduleKey: "carwash" },
  "carwash-commissions":        { resource: "carwash-commissions", action: "view", moduleKey: "carwash" },
  "carwash-commission-payouts": { resource: "carwash-commissions", action: "view", moduleKey: "carwash" },
  "carwash-commission-rules":   { resource: "carwash-commissions", action: "view", moduleKey: "carwash" },
  "carwash-staff-savings":      { resource: "carwash-commissions", action: "view", moduleKey: "carwash" },
  "carwash-staff-damages":      { resource: "carwash-commissions", action: "view", moduleKey: "carwash" },
  "carwash-all-customers":        { resource: "carwash-loyalty",   action: "view", moduleKey: "carwash" },
  "carwash-loyalty":              { resource: "carwash-loyalty",   action: "view", moduleKey: "carwash" },
  "carwash-credit-balances":      { resource: "carwash-loyalty",   action: "view", moduleKey: "carwash" },
  "carwash-accounts":             { resource: "carwash-payments",  action: "view", moduleKey: "carwash" },
  "carwash-mpesa-notifications":  { resource: "carwash-payments",  action: "view", moduleKey: "carwash" },
  "carwash-branches":             { resource: "carwash-branches",  action: "view", moduleKey: "carwash" },
  "carwash-settings":             { resource: "carwash-settings",  action: "view", moduleKey: "carwash" },
  "carwash-cashbooks": { resource: "chartOfAccounts", action: "view", moduleKey: "carwash" },
  "carwash-chart-of-accounts": { resource: "chartOfAccounts", action: "view", moduleKey: "carwash" },
  "inv-dashboard":       { resource: "inv-dashboard",       action: "view", moduleKey: "inventory" },
  "inv-products":        { resource: "inv-products",        action: "view", moduleKey: "inventory" },
  "inv-stock-movements": { resource: "inv-stock",           action: "view", moduleKey: "inventory" },
  "inv-transfers":       { resource: "inv-transfers",       action: "view", moduleKey: "inventory" },
  "inv-purchase-orders": { resource: "inv-purchase-orders", action: "view", moduleKey: "inventory" },
  "inv-locations":       { resource: "inv-locations",       action: "view", moduleKey: "inventory" },
  "inv-categories":      { resource: "inv-categories",      action: "view", moduleKey: "inventory" },
  "inv-suppliers":       { resource: "inv-suppliers",       action: "view", moduleKey: "inventory" },
  "inv-tills":           { resource: "inv-tills",           action: "view", moduleKey: "inventory" },
  "inv-pos-pins":        { resource: "pos-pins",            action: "manage", moduleKey: "inventory" },
  "inv-etims":           { resource: "inv-tills",           action: "view",   moduleKey: "inventory" },
  "pos-terminal":        { resource: "pos-terminal",        action: "view",   moduleKey: "inventory" },
  "pos-sales":           { resource: "pos-sales",           action: "view",   moduleKey: "inventory" },
  "pos-returns":         { resource: "pos-sales",           action: "view",   moduleKey: "inventory" },
  "pos-credit":          { resource: "pos-credit",          action: "view",   moduleKey: "inventory" },
  "pos-credit-payments": { resource: "pos-credit",          action: "view",   moduleKey: "inventory" },
  "pos-cash-diffs":      { resource: "pos-shortages",       action: "view",   moduleKey: "inventory" },
  "pos-staff-shortages": { resource: "pos-shortages",       action: "view",   moduleKey: "inventory" },
  "pos-sessions":        { resource: "pos-sessions",        action: "view",   moduleKey: "inventory" },
  "inv-adjustments":       { resource: "inv-stock",      action: "adjust", moduleKey: "inventory" },
  "inv-stock-takes":       { resource: "inv-stock-takes", action: "view",  moduleKey: "inventory" },
  "inv-valuation":         { resource: "inv-reports",     action: "view",   moduleKey: "inventory" },
  "inv-expiring":          { resource: "inv-stock",       action: "view",   moduleKey: "inventory" },
  "inv-serials":           { resource: "inv-stock",       action: "view",   moduleKey: "inventory" },
  "inv-tax-groups":        { resource: "inv-locations",   action: "view",   moduleKey: "inventory" },
  "inv-units":             { resource: "inv-locations",   action: "view",   moduleKey: "inventory" },
  "inv-cost-types":        { resource: "inv-categories",  action: "view",   moduleKey: "inventory" },
  "inv-payment-methods":   { resource: "inv-locations",   action: "view",   moduleKey: "inventory" },
  "inv-pos-settings":      { resource: "inv-locations",   action: "view",   moduleKey: "inventory" },
  "acc-chart-of-accounts": { resource: "chartOfAccounts", action: "view", moduleKey: "accounts" },
  "acc-cost-centres":      { resource: "costCentres",     action: "view", moduleKey: "accounts" },
  "acc-journals":          { resource: "journals",        action: "view", moduleKey: "accounts" },
  "acc-payment-vouchers":  { resource: "paymentVouchers", action: "view", moduleKey: "accounts" },
  "acc-expenses":          { resource: "expenses",        action: "view", moduleKey: "accounts" },
  "acc-service-providers": { resource: "expenses",        action: "view", moduleKey: "accounts" },
  "acc-trial-balance":        { resource: "financialReports", action: "view", moduleKey: "accounts" },
  "acc-income-statement":     { resource: "financialReports", action: "view", moduleKey: "accounts" },
  "acc-profit-by-tag":        { resource: "financialReports", action: "view", moduleKey: "accounts" },
  "acc-balance-sheet":        { resource: "financialReports", action: "view", moduleKey: "accounts" },
  "acc-liability-subledger":  { resource: "financialReports", action: "view", moduleKey: "accounts" },
  "acc-tax-reports":          { resource: "financialReports", action: "view", moduleKey: "accounts" },
  "acc-vat-remittance":       { resource: "financialReports", action: "view", moduleKey: "accounts" },
  "acc-wht-remittance":       { resource: "financialReports", action: "view", moduleKey: "accounts" },
  "acc-cash-flow":            { resource: "financialReports", action: "view", moduleKey: "accounts" },
  "acc-arrears-analysis":     { resource: "financialReports", action: "view", moduleKey: "accounts" },
  "acc-payment-analysis":     { resource: "financialReports", action: "view", moduleKey: "accounts" },
  "acc-bank-reconciliation":       { resource: "financialReports", action: "view", moduleKey: "accounts" },
  "acc-fixed-assets":              { resource: "financialReports", action: "view", moduleKey: "accounts" },
  "acc-fixed-assets-depreciation": { resource: "financialReports", action: "view", moduleKey: "accounts" },
  "acc-budget":                    { resource: "financialReports", action: "view", moduleKey: "accounts" },
  "acc-budget-analysis":           { resource: "financialReports", action: "view", moduleKey: "accounts" },
  "acc-accounting-periods":        { resource: "financialReports", action: "view", moduleKey: "accounts" },
  "acc-gl-integrity":              { resource: "financialReports", action: "view", moduleKey: "accounts" },
  "acc-year-end-close":            { resource: "financialReports", action: "view", moduleKey: "accounts" },
  "acc-financial-ratios":          { resource: "financialReports", action: "view", moduleKey: "accounts" },
  "acc-period-management":         { resource: "financialReports", action: "view", moduleKey: "accounts" },
  "comm-sms-manager":     { resource: "sms",   action: "view"   },
  "comm-sms-templates":   { resource: "sms",   action: "manage" },
  "comm-email-manager":   { resource: "email", action: "view"   },
  "comm-email-templates": { resource: "email", action: "manage" },
  "sale-dashboard":       { resource: "sale-dashboard",       action: "view", moduleKey: "propertySale" },
  "sale-listings":        { resource: "sale-listings",        action: "view", moduleKey: "propertySale" },
  "sale-projects":        { resource: "sale-listings",        action: "view", moduleKey: "propertySale" },
  "sale-units":           { resource: "sale-listings",        action: "view", moduleKey: "propertySale" },
  "sale-availability":    { resource: "sale-listings",        action: "view", moduleKey: "propertySale" },
  "sale-buyers":          { resource: "sale-buyers",          action: "view", moduleKey: "propertySale" },
  "sale-agents":          { resource: "sale-agents",          action: "view", moduleKey: "propertySale" },
  "sale-owners":          { resource: "sale-owners",          action: "view", moduleKey: "propertySale" },
  "sale-owner-statements": { resource: "sale-owner-statements", action: "view", moduleKey: "propertySale" },
  "sale-owner-statements-approved": { resource: "sale-owner-statements", action: "view", moduleKey: "propertySale" },
  "sale-owner-payouts":   { resource: "sale-owners",             action: "view", moduleKey: "propertySale" },
  "sale-advocates":       { resource: "sale-advocates",       action: "view", moduleKey: "propertySale" },
  "sale-advocate-remittances": { resource: "sale-advocates",  action: "view", moduleKey: "propertySale" },
  "sale-advocate-recharge-history": { resource: "sale-advocates", action: "view", moduleKey: "propertySale" },
  "sale-offers":          { resource: "sale-offers",          action: "view", moduleKey: "propertySale" },
  "sale-deals":           { resource: "sale-deals",           action: "view", moduleKey: "propertySale" },
  "sale-payments":        { resource: "sale-payments",        action: "view", moduleKey: "propertySale" },
  "sale-commissions":     { resource: "sale-commissions",     action: "view", moduleKey: "propertySale" },
  "sale-agency-commissions": { resource: "sale-commissions",  action: "view", moduleKey: "propertySale" },
  "sale-commission-receipts": { resource: "sale-commissions", action: "view", moduleKey: "propertySale" },
  "sale-commission-payouts": { resource: "sale-commissions",  action: "view", moduleKey: "propertySale" },
  "sale-reports":         { resource: "sale-reports",         action: "view", moduleKey: "propertySale" },
  "sale-cash-flow":       { resource: "sale-reports",         action: "view", moduleKey: "propertySale" },
  "sale-monthly":         { resource: "sale-reports",         action: "view", moduleKey: "propertySale" },
  "sale-funnel":          { resource: "sale-reports",         action: "view", moduleKey: "propertySale" },
  "sale-crm-leads":       { resource: "sale-crm-leads",       action: "view", moduleKey: "propertySale" },
  "sale-crm-activities":  { resource: "sale-crm-activities",  action: "view", moduleKey: "propertySale" },
  "sale-schedule":        { resource: "sale-deals",           action: "view", moduleKey: "propertySale" },
  "sale-agent-perf":      { resource: "sale-agents",          action: "view", moduleKey: "propertySale" },
  "sale-settings":        { resource: "companySettings",      action: "view", moduleKey: "propertySale" },
  "sale-comm-templates":  { resource: "companySettings",      action: "view", moduleKey: "propertySale" },
  "legal-dashboard":      { resource: "legalReports",         action: "view", moduleKey: "legal" },
  "legal-matters":        { resource: "legalMatters",         action: "view", moduleKey: "legal" },
  "legal-matter-new":     { resource: "legalMatters",         action: "create", moduleKey: "legal" },
  "legal-conflicts":      { resource: "legalConflicts",       action: "view", moduleKey: "legal" },
  "legal-conflict-run":   { resource: "legalConflicts",       action: "run", moduleKey: "legal" },
  "legal-clients":        { resource: "clientRecords",        action: "view", moduleKey: "clients" },
  "legal-client-add":     { resource: "clientRecords",        action: "create", moduleKey: "clients" },
  "legal-settings":       { resource: "legalSettings",        action: "view", moduleKey: "legal" },
};

const filterMenuByPermissions = (items = [], currentUser = {}, activeCompany = null) =>
  items
    .map((item) => {
      if (!Array.isArray(item?.submenu)) return item;
      const submenu = item.submenu.filter((entry) => {
        if (!entry || entry.type === "separator" || !entry.id) return true;
        const rule = MENU_PERMISSION_MAP[entry.id];
        if (!rule) return true;
        return hasCompanyPermission(currentUser, activeCompany, rule.resource, rule.action, rule.moduleKey);
      });
      const cleaned = submenu.filter((entry, index) => {
        if (entry?.type !== "separator") return true;
        const prev = submenu[index - 1];
        const next = submenu[index + 1];
        return prev && prev.type !== "separator" && next && next.type !== "separator";
      });
      return cleaned.length ? { ...item, submenu: cleaned } : null;
    })
    .filter(Boolean);

const DARK_MODE_STORAGE_KEY = "milik_dark_mode";

// Milik subscription warning for the company's own users: payment overdue (grace period) or a trial
// about to end. Suspension itself signs everyone out, so there is nothing to show for it here.
const TRIAL_WARN_DAYS = 5;
const LicenceNotice = ({ licence }) => {
  const [now] = useState(() => Date.now());
  if (!licence?.status) return null;
  const on = licence.suspendsOn ? new Date(licence.suspendsOn) : null;
  const when = on ? on.toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" }) : "";
  if (licence.status === "grace") {
    const amount = Number(licence.overdueAmount || 0).toLocaleString("en-KE", { maximumFractionDigits: 2 });
    return (
      <div className="border-t border-amber-200 bg-amber-50 px-3 py-1 text-[11px] font-semibold text-amber-800">
        {/* no date = a perpetual licence late on support fees, which is never suspended */}
        {when
          ? `Your Milik subscription payment of KES ${amount} is overdue. Access will be suspended on ${when} unless it is paid.`
          : `Your Milik support payment of KES ${amount} is overdue.`}
      </div>
    );
  }
  if (licence.status === "trial" && on && on.getTime() - now < TRIAL_WARN_DAYS * 864e5) {
    return (
      <div className="border-t border-blue-200 bg-blue-50 px-3 py-1 text-[11px] font-semibold text-blue-800">
        Your free trial ends on {when}. Contact Milik to subscribe and keep your data.
      </div>
    );
  }
  return null;
};

// Only show the "Switching Company" banner when the company has NOT yet been
// optimistically set — i.e. currentCompany still differs from the target.
const selectIsCompanySwitching = (state) => {
  if (!state.company?.isSwitching) return false;
  const targetId = state.company?.switchTargetCompanyId;
  const currentId = state.company?.currentCompany?._id;
  // If already showing the target company (optimistic update applied), stay silent.
  return !targetId || String(currentId) !== String(targetId);
};

const readDarkMode = () => {
  try {
    return localStorage.getItem(DARK_MODE_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
};

const MemoTabManager = React.memo(TabManager);
const MemoModuleTabManager = React.memo(ModuleTabManager);

// The app chrome (toolbar, page tabs, module bar) around a content slot. Rendered once by AppShell
// for in-app routes, or by a standalone DashboardLayout on a route outside the shell.
export const DashboardChrome = ({ children, lockContentScroll = false, setLockContentScroll }) => {
  // Persisted (read lazily so the very first paint is already correct) so it survives a reload
  // and a standalone layout remounting on navigation.
  const [darkMode, setDarkMode] = useState(readDarkMode);

  useEffect(() => {
    try {
      localStorage.setItem(DARK_MODE_STORAGE_KEY, String(darkMode));
    } catch {
      // ignore storage write failures (private browsing, quota, etc.)
    }
  }, [darkMode]);
  const location = useLocation();
  const currentUser = useSelector(selectCurrentUser);
  const currentCompany = useSelector(selectCurrentCompany);
  const currentWorkspace = useMemo(() => getWorkspaceFromRoute(location.pathname), [location.pathname]);
  const workspaceLabel = useMemo(() => getWorkspaceLabel(currentWorkspace), [currentWorkspace]);
  const activeCompanyContext = currentCompany || currentUser?.company || null;
  const isLandlordMode = useMemo(
    () => isSelfManagingLandlordCompany(activeCompanyContext),
    [activeCompanyContext]
  );
  const shellValue = useMemo(() => ({ darkMode, setLockContentScroll }), [darkMode, setLockContentScroll]);
  const contentRef = useRef(null);
  useScrollMemory(contentRef, location.pathname, currentCompany?._id);
  useUnsavedChangesGuard(contentRef, location.pathname);
  // drafts (utils/draftStore) are kept per signed-in user + active company; set before any page renders
  setDraftScope(currentUser?._id || currentUser?.id, currentCompany?._id || localStorage.getItem("milik_active_company_id"));
  // other people's saves refresh what's on screen (utils/liveRefresh)
  useLiveRefresh(currentCompany?._id || null, currentUser?._id || currentUser?.id || null);

  return (
    <div
      className={`${
        lockContentScroll ? "h-screen overflow-hidden flex flex-col" : "min-h-screen overflow-x-hidden"
      } ${darkMode ? "dark bg-gray-900" : "bg-white"}`}
    >
      <ToastContainer
        position="top-right"
        autoClose={4000}
        newestOnTop
        closeOnClick
        pauseOnHover
        draggable
        theme={darkMode ? "dark" : "light"}
      />

      <div
        className={`sticky top-0 left-0 right-0 z-50 flex-shrink-0 ${
          darkMode ? "bg-gray-800" : "bg-white"
        } border-b ${darkMode ? "border-gray-700" : "border-gray-200"}`}
      >
        <TopToolbar
          darkMode={darkMode}
          setDarkMode={setDarkMode}
          currentWorkspace={currentWorkspace}
          workspaceLabel={workspaceLabel}
          isLandlordMode={isLandlordMode}
          currentUser={currentUser}
          activeCompanyContext={activeCompanyContext}
        />
        <div className={`${darkMode ? "border-gray-700 bg-gray-800" : "border-gray-200 bg-white"} border-t`}>
          <div className="max-w-full overflow-x-auto overflow-y-hidden whitespace-nowrap">
            <MemoTabManager darkMode={darkMode} />
          </div>
        </div>
        <LicenceNotice licence={activeCompanyContext?.licence} />
      </div>

      <div
        className={`flex bg-white min-h-0 ${
          lockContentScroll
            ? "flex-1 min-h-0 overflow-hidden pb-10"
            : "flex-1 min-h-screen overflow-x-hidden pb-10"
        }`}
      >
        <main
          className={`flex-1 min-h-0 overflow-hidden bg-white ${
            lockContentScroll
              ? "h-full"
              : "min-h-[calc(100vh-6rem)]"
          }`}
        >
          <div
            ref={contentRef}
            className={`max-w-full ${
              lockContentScroll ? "h-full min-h-0" : "min-h-[calc(100vh-6rem)]"
            }`}
          >
            <ShellContext.Provider value={shellValue}>{children}</ShellContext.Provider>
          </div>
        </main>
      </div>

      <MemoModuleTabManager darkMode={darkMode} />
    </div>
  );
};

// The page's own content inside the chrome: the company-switch placeholder, then the page under a
// per-path error boundary with darkMode handed to its direct component children.
const PageBody = ({ children }) => {
  const { darkMode } = useContext(ShellContext);
  const { pathname } = useLocation();
  const isCompanySwitching = useSelector(selectIsCompanySwitching);

  return (
    <PageBodyContext.Provider value>
      {isCompanySwitching ? (
        <>
          <div className="mx-4 mb-4 rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-4 text-sm shadow-sm">
            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="font-extrabold uppercase tracking-[0.18em] text-emerald-700">
                  Switching Company
                </p>
                <p className="mt-1 font-semibold text-slate-800">
                  Loading the new workspace and clearing previous company data.
                </p>
              </div>
              <div className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-white px-4 py-2 text-xs font-bold uppercase tracking-[0.14em] text-emerald-700">
                <span className="inline-block h-2.5 w-2.5 animate-pulse rounded-full bg-emerald-500" />
                Please wait
              </div>
            </div>
          </div>
          <div className="mx-4 rounded-2xl border border-slate-200 bg-white px-5 py-10 text-center shadow-sm">
            <p className="text-sm font-semibold text-slate-700">
              Preparing the selected company workspace...
            </p>
          </div>
        </>
      ) : (
        <ErrorBoundary key={pathname}>
          {React.Children.map(children, (child) => {
            if (!React.isValidElement(child)) return child;
            if (typeof child.type === "string") return child;
            return React.cloneElement(child, { darkMode });
          })}
        </ErrorBoundary>
      )}
    </PageBodyContext.Provider>
  );
};

// Under the persistent AppShell: tell the shell this page's scroll mode, render only the content.
const ShellPage = ({ lockContentScroll, setLockContentScroll, children }) => {
  useLayoutEffect(() => {
    setLockContentScroll(lockContentScroll);
  }, [lockContentScroll, setLockContentScroll]);
  return <PageBody>{children}</PageBody>;
};

// Every page wraps itself in this. Inside AppShell the chrome is already mounted (and stays mounted
// across navigations), so only the page content renders here; outside it, the full chrome renders.
const DashboardLayout = ({ children, lockContentScroll = false }) => {
  const shell = useContext(ShellContext);
  const nested = useContext(PageBodyContext);
  if (nested) return children;
  if (shell?.setLockContentScroll) {
    return (
      <ShellPage lockContentScroll={lockContentScroll} setLockContentScroll={shell.setLockContentScroll}>
        {children}
      </ShellPage>
    );
  }
  return (
    <DashboardChrome lockContentScroll={lockContentScroll}>
      <PageBody>{children}</PageBody>
    </DashboardChrome>
  );
};

const ALL_HELP_MODULES = [
  { label: "Property Management", icon: FaBuilding,  path: "/dashboard",         moduleKey: "propertyManagement" },
  { label: "Accounting",          icon: FaBook,       path: "/accounts/dashboard", moduleKey: "accounts" },
  { label: "Human Resources",     icon: FaUsers,      path: "/hr/dashboard",       moduleKey: "hr" },
  { label: "Car Wash",            icon: FaCar,        path: "/carwash/dashboard",  moduleKey: "carwash" },
  { label: "Property Sales",      icon: FaKey,        path: "/sale/dashboard",     moduleKey: "propertySale" },
  { label: "Inventory",           icon: FaHandshake,  path: "/inventory/dashboard",moduleKey: "inventory" },
  { label: "Contract Management", icon: FaFileContract, path: "/clients/dashboard", moduleKey: "clients" },
  { label: "Legal",               icon: FaBalanceScale, path: "/legal/dashboard",   moduleKey: "legal" },
];

const HELP_RESOURCES = [
  { label: "Documentation", icon: FaBook,      path: "/help/documentation" },
  { label: "Support",       icon: FaHeadset,   path: "/help/support" },
  { label: "About Milik",   icon: FaInfoCircle,path: "/help/about" },
];

const HelpMegaPanel = ({ darkMode, onClose, navigate, activeCompany }) => {
  const panelBase = darkMode
    ? "bg-gray-900 border-gray-700 text-gray-100"
    : "bg-white border-gray-200 text-gray-800";
  const sectionHead = darkMode ? "text-gray-400" : "text-gray-400";
  const divider = darkMode ? "border-gray-700" : "border-gray-100";
  const rowHover = darkMode ? "hover:bg-gray-800" : "hover:bg-emerald-50";
  const iconWrap = darkMode ? "bg-gray-800 text-emerald-400" : "bg-emerald-50 text-[#0B3B2E]";
  const contactBg = darkMode ? "bg-gray-800" : "bg-[#f7fbf9]";

  const enabledModules = useMemo(() => {
    if (!activeCompany) return ALL_HELP_MODULES;
    const filtered = ALL_HELP_MODULES.filter(({ moduleKey }) =>
      hasCompanyModule(activeCompany, moduleKey)
    );
    return filtered.length > 0 ? filtered : ALL_HELP_MODULES;
  }, [activeCompany]);

  return (
    <div
      className={`absolute left-0 top-full z-[120] mt-0 w-[480px] rounded-b-xl border shadow-2xl ${panelBase}`}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Header */}
      <div className={`border-b px-5 py-3 ${divider}`}>
        <p className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-[#0B3B2E]">Help &amp; Resources</p>
      </div>

      <div className="grid grid-cols-2 gap-0">
        {/* Left: Enabled modules only */}
        <div className={`border-r px-4 py-3 ${divider}`}>
          <p className={`mb-2 text-[9px] font-extrabold uppercase tracking-[0.2em] ${sectionHead}`}>Your Modules</p>
          {enabledModules.length === 0 ? (
            <p className={`text-[11px] ${darkMode ? "text-gray-500" : "text-gray-400"}`}>No modules active.</p>
          ) : enabledModules.map(({ label, icon: Icon, path }) => (
            <button
              key={label}
              onClick={() => { navigate(path); onClose(); }}
              className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors ${rowHover}`}
            >
              <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${iconWrap}`}>
                <Icon className="text-[11px]" />
              </span>
              <span className="text-[11px] font-semibold">{label}</span>
            </button>
          ))}
        </div>

        {/* Right: Resources */}
        <div className="px-4 py-3">
          <p className={`mb-2 text-[9px] font-extrabold uppercase tracking-[0.2em] ${sectionHead}`}>Resources</p>
          {HELP_RESOURCES.map(({ label, icon: Icon, path }) => (
            <button
              key={label}
              onClick={() => { navigate(path); onClose(); }}
              className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors ${rowHover}`}
            >
              <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${iconWrap}`}>
                <Icon className="text-[11px]" />
              </span>
              <span className="text-[11px] font-semibold">{label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Contact footer */}
      <div className={`rounded-b-xl border-t px-5 py-3 ${divider} ${contactBg}`}>
        <p className={`mb-1.5 text-[9px] font-extrabold uppercase tracking-[0.2em] ${sectionHead}`}>Support</p>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
          {[["0790607640", "0790 607 640"], ["0141455841", "0141 455 841"]].map(([tel, label]) => (
            <a
              key={tel}
              href={`tel:${tel}`}
              className={`inline-flex items-center gap-1.5 text-[11px] font-bold transition-colors ${darkMode ? "text-emerald-400 hover:text-emerald-300" : "text-[#0B3B2E] hover:text-[#0A3127]"}`}
            >
              <FaPhone className="text-[10px]" />
              {label}
            </a>
          ))}
          <span className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${darkMode ? "text-gray-400" : "text-gray-500"}`}>
            <FaHeadset className="text-[10px]" />
            Mon–Fri, 8 am–6 pm EAT
          </span>
        </div>
        <p className={`mt-1 text-[10px] ${darkMode ? "text-gray-500" : "text-gray-400"}`}>
          Outside office hours, email <span className="font-semibold">support@milik.co.ke</span>
        </p>
      </div>
    </div>
  );
};

const ProfessionalDropdown = ({ menuId, items, darkMode, onMenuEnter, onMenuLeave, onItemClick }) => {
  return (
    <div
      className={`absolute left-full top-0 w-56 shadow-lg z-[120] overflow-visible border pointer-events-auto ${
        darkMode ? "bg-gray-800 border-gray-700" : "bg-white border-gray-100"
      }`}
      style={{ marginLeft: "0px" }}
      onMouseEnter={() => onMenuEnter(menuId)}
      onMouseLeave={onMenuLeave}
    >
      <div className={`${darkMode ? "bg-gray-800" : "bg-white"} max-h-96 overflow-y-auto`}>
        {items.map((item, idx) => (
          <React.Fragment key={item.id || `sep-${idx}`}>
            {item.type === "separator" ? (
              <div className={`h-px ${darkMode ? "bg-gray-700" : "bg-gray-200"} my-1`} />
            ) : (
              <button
                onClick={() => onItemClick(item.id)}
                className={`w-full text-left px-3 py-1.5 text-xs flex items-center gap-2 ${
                  darkMode
                    ? "text-gray-200 hover:bg-gray-700 hover:text-white"
                    : "text-gray-800 hover:bg-gray-100"
                }`}
              >
                {item.icon && (
                  <span className="flex-shrink-0 text-gray-500">
                    <item.icon size={16} />
                  </span>
                )}
                <div className="flex-1">
                  <span>{item.label}</span>
                  {item.shortcut && (
                    <span className={`ml-2 text-xs ${darkMode ? "text-gray-500" : "text-gray-400"}`}>
                      {item.shortcut}
                    </span>
                  )}
                </div>
                <span className="text-xs text-gray-400">&gt;</span>
              </button>
            )}
          </React.Fragment>
        ))}
      </div>
    </div>
  );
};

const FinancialDropdown = ({ categoryId, items, darkMode, onMenuEnter, onMenuLeave, onItemClick }) => {
  return (
    <div
      className={`absolute left-full top-0 w-56 shadow-lg z-[120] overflow-visible border pointer-events-auto ${
        darkMode ? "bg-gray-800 border-gray-700" : "bg-white border-gray-100"
      }`}
      style={{ marginLeft: "0px" }}
      onMouseEnter={() => onMenuEnter(categoryId)}
      onMouseLeave={onMenuLeave}
    >
      <div className={`${darkMode ? "bg-gray-800" : "bg-white"} max-h-96 overflow-y-auto`}>
        {items.map((item, idx) => (
          <React.Fragment key={item.id || `sep-${idx}`}>
            {item.type === "separator" ? (
              <div className={`h-px ${darkMode ? "bg-gray-700" : "bg-gray-200"} my-1`} />
            ) : (
              <button
                onClick={() => onItemClick(item.id)}
                className={`w-full text-left px-3 py-1.5 text-xs flex items-center gap-2 ${
                  darkMode
                    ? "text-gray-200 hover:bg-gray-700 hover:text-white"
                    : "text-gray-800 hover:bg-gray-100"
                }`}
              >
                {item.icon && (
                  <span className="flex-shrink-0 text-gray-500">
                    <item.icon size={16} />
                  </span>
                )}
                <span>{item.label}</span>
                <span className="text-xs text-gray-400">&gt;</span>
              </button>
            )}
          </React.Fragment>
        ))}
      </div>
    </div>
  );
};

const TopToolbar = React.memo(({
  darkMode,
  setDarkMode,
  currentWorkspace,
  workspaceLabel,
  isLandlordMode,
  currentUser,
  activeCompanyContext,
}) => {
  const [activeMenu, setActiveMenu] = useState(null);
  const [hoveredFinancialItem, setHoveredFinancialItem] = useState(null);
  const hoverCloseTimerRef = useRef(null);
  const navigate = useNavigate();
  const { pathname } = useLocation();

  // The toolbar outlives navigations under AppShell, so close any open menu when the page changes.
  const [menuPath, setMenuPath] = useState(pathname);
  if (menuPath !== pathname) {
    setMenuPath(pathname);
    setActiveMenu(null);
    setHoveredFinancialItem(null);
  }

  const clearHoverCloseTimer = useCallback(() => {
    if (hoverCloseTimerRef.current) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  }, []);

  const openHoveredFinancialItem = useCallback((menuId) => {
    clearHoverCloseTimer();
    setHoveredFinancialItem(menuId);
  }, [clearHoverCloseTimer]);

  const closeHoveredFinancialItem = useCallback(() => {
    clearHoverCloseTimer();
    // Long enough that moving the cursor diagonally from the trigger toward an item
    // lower in a tall flyout doesn't get caught by this and close the menu before the
    // cursor lands on it (the classic "safe triangle" hover problem) — any re-entry
    // (trigger, bridge, or the flyout itself) cancels this via openHoveredFinancialItem.
    hoverCloseTimerRef.current = window.setTimeout(() => {
      setHoveredFinancialItem(null);
      hoverCloseTimerRef.current = null;
    }, 350);
  }, [clearHoverCloseTimer]);

  const isSystemAdminWorkspace    = currentWorkspace === WORKSPACE_IDS.SYSTEM_ADMIN;
  const isCompanySetupWorkspace   = currentWorkspace === WORKSPACE_IDS.COMPANY_SETUP;

  // Terminology hooks — respect company-level label overrides
  const termTenant     = useTerm("tenant");
  const termTenants    = useTerm("tenants");
  const termProperty   = useTerm("property");
  const termProperties = useTerm("properties");
  const termLandlord   = useTerm("landlord");
  const termLandlords  = useTerm("landlords");
  const termUnit       = useTerm("unit");
  const termUnits      = useTerm("units");
  const termRent       = useTerm("rent");
  const termLease      = useTerm("lease");
  // Sales workspace words (one subscription; stable while the values are unchanged)
  const saleT = useTerms("saleListings", "saleProjects", "saleUnits", "saleLeads", "saleBuyers", "saleOffers", "saleDeals", "saleAgent", "saleAgents", "saleOwners", "saleOwnerStatements", "saleAdvocates");

  // For neutral pages (e.g. /my-account), derive menu from what this user can actually open
  // — not just what the company has enabled — so a user denied Car Wash doesn't land on the
  // Car Wash navbar by default. (The 'humanResource' key below was also dead: company module
  // flags are keyed 'hr', so this branch could never match — fixed alongside the user check.)
  const effectiveMenuWorkspace = useMemo(() => {
    if (currentWorkspace !== WORKSPACE_IDS.NEUTRAL) return currentWorkspace;
    if (isModuleVisibleToUser(currentUser, activeCompanyContext, 'carwash'))            return WORKSPACE_IDS.CARWASH;
    if (isModuleVisibleToUser(currentUser, activeCompanyContext, 'propertyManagement')) return WORKSPACE_IDS.PROPERTY;
    if (isModuleVisibleToUser(currentUser, activeCompanyContext, 'inventory'))          return WORKSPACE_IDS.INVENTORY;
    if (isModuleVisibleToUser(currentUser, activeCompanyContext, 'propertySale'))       return WORKSPACE_IDS.PROPERTY_SALE;
    if (isModuleVisibleToUser(currentUser, activeCompanyContext, 'hr'))                 return WORKSPACE_IDS.HUMAN_RESOURCE;
    if (isModuleVisibleToUser(currentUser, activeCompanyContext, 'accounts'))           return WORKSPACE_IDS.ACCOUNTS;
    return WORKSPACE_IDS.PROPERTY;
  }, [currentWorkspace, currentUser, activeCompanyContext]);

  const isAccountsWorkspace       = effectiveMenuWorkspace === WORKSPACE_IDS.ACCOUNTS;
  const isCarWashWorkspace        = effectiveMenuWorkspace === WORKSPACE_IDS.CARWASH;
  const isInventoryWorkspace      = effectiveMenuWorkspace === WORKSPACE_IDS.INVENTORY;
  const isPropertySaleWorkspace   = effectiveMenuWorkspace === WORKSPACE_IDS.PROPERTY_SALE;
  // Sale Settings -> Selling Mode: shows the Projects and Units pages (shares the query cache with the Sales pages)
  const { data: saleSettings } = useQuery({
    queryKey: ["sale-settings", activeCompanyContext?._id],
    queryFn: () => saleApi.getSettings(),
    enabled: isPropertySaleWorkspace && !!activeCompanyContext?._id,
    staleTime: 10 * 60_000,
  });
  // Before this query resolves, saleSettings is undefined — defaulting these to `false` made every
  // settings-gated menu item (Projects/Units, Owners/Advocates, and the whole "Remittances" top-level
  // group, which has no unconditional child to keep it from vanishing) momentarily disappear, then pop
  // back in once the fetch completed. Default to showing them while genuinely unknown; only a resolved
  // "false" from real settings should ever hide something.
  const saleSettingsKnown = saleSettings !== undefined;
  const saleUsesProjects = saleSettingsKnown ? Boolean(saleSettings?.useProjects) : true;
  const saleUsesOwners = saleSettingsKnown ? Boolean(saleSettings?.useOwners) : true;
  const saleUsesAdvocates = saleSettingsKnown ? Boolean(saleSettings?.useAdvocates) : true;
  const isHumanResourceWorkspace  = effectiveMenuWorkspace === WORKSPACE_IDS.HUMAN_RESOURCE;
  const isCommunicationsWorkspace = effectiveMenuWorkspace === WORKSPACE_IDS.COMMUNICATIONS;
  const isClientsWorkspace        = effectiveMenuWorkspace === WORKSPACE_IDS.CLIENTS;
  const isLegalWorkspace          = effectiveMenuWorkspace === WORKSPACE_IDS.LEGAL;

  const routeConfig = useMemo(() => {
    if (isSystemAdminWorkspace) {
      return {
        overview: "/system-setup/overview",
        "new-company": "/add-company",
        "new-user": "/add-user",
        companies: "/system-setup/companies",
        users: "/system-setup/users",
        setup: "/system-setup/setup",
        licences: "/system-setup/licences",
        security: "/system-setup/security",
        health: "/system-setup/health",
        analytics: "/system-setup/analytics",
        audit: "/system-setup/audit",
        "company-setup-workspace": "/company-setup",
        "property-workspace": "/dashboard",
      };
    }

    if (isCompanySetupWorkspace) {
      return {
        "company-setup-home": "/company-setup",
        "company-structure": "/company-setup/structure",
        "company-payments": "/company-setup/payments",
        "company-payments-coop": "/company-setup/payments?paymentSubTab=banks",
        "company-payments-equity": "/company-setup/payments?paymentSubTab=equity",
        "company-payments-kcb": "/company-setup/payments?paymentSubTab=kcb",
        "company-payments-ncba": "coming-soon:NCBA Bank integration",
        "company-payments-absa": "coming-soon:Absa Bank integration",
        "company-payments-family": "coming-soon:Family Bank integration",
        "company-payments-im": "coming-soon:I&M Bank integration",
        "company-email": "/company-setup/email",
        "company-email-sent": "/company-setup/email?emailSubTab=sent",
        "company-sms": "/company-setup/sms",
        "company-sms-sent": "/company-setup/sms?smsTab=sent",
        "company-activities": "/company-setup/activities",
        "company-sessions": "/company-setup/activities?activityView=sessions",
        "system-admin-workspace": "/system-setup/overview",
        "property-workspace": "/dashboard",
        settings: "/settings",
        "portal-advocates": "/portal-users/advocates",
        "portal-tenants": "/portal-users/tenants",
        "portal-landlords": "/portal-users/landlords",
        "portal-employees": "/portal-users/employees",
      };
    }

    if (isCarWashWorkspace) {
      return {
        "property-workspace": "/dashboard",
        "carwash-dashboard": "/carwash/dashboard",
        "carwash-jobs": "/carwash/jobs",
        "carwash-washboard": "/carwash/washboard",
        "carwash-services": "/carwash/services",
        "carwash-payments": "/carwash/payments",
        "carwash-mpesa-notifications": "/carwash/mpesa-notifications",
        "carwash-deposits": "/carwash/deposits",
        "carwash-expenses": "/carwash/expenses",
        "carwash-staff": "/carwash/staff",
        "carwash-reports": "/carwash/reports",
        "carwash-service-report":  "/carwash/reports/services",
        "carwash-staff-report":    "/carwash/reports/staff",
        "carwash-expense-report":  "/carwash/reports/expenses",
        "carwash-commissions":        "/carwash/commissions",
        "carwash-commission-payouts": "/carwash/commissions/payouts",
        "carwash-commission-rules":   "/carwash/commissions/rules",
        "carwash-staff-savings":      "/carwash/commissions/savings",
        "carwash-staff-damages":      "/carwash/commissions/damages",
        "carwash-all-customers": "/carwash/customers",
        "carwash-loyalty": "/carwash/loyalty",
        "carwash-credit-balances": "/carwash/customers/credit-balances",
        "carwash-accounts": "/carwash/accounts",
        "carwash-branches": "/carwash/branches",
        "carwash-settings": "/settings?tab=cwOperations",
        "carwash-cashbooks": "/carwash/cashbooks",
        "carwash-chart-of-accounts": "/carwash/chart-of-accounts",
        documentation: "/help/documentation",
        support: "/help/support",
        about: "/help/about",
      };
    }

    if (isInventoryWorkspace) {
      return {
        "inv-dashboard":       "/inventory/dashboard",
        "inv-products":        "/inventory/products",
        "inv-stock-movements": "/inventory/stock-movements",
        "inv-transfers":       "/inventory/transfers",
        "inv-purchase-orders": "/inventory/purchase-orders",
        "inv-locations":       "/inventory/locations",
        "inv-categories":      "/inventory/categories",
        "inv-suppliers":       "/inventory/suppliers",
        "inv-tills":           "/inventory/tills",
        "inv-pos-pins":        "/inventory/pos-pins",
        "inv-etims":           "/inventory/etims",
        "inv-adjustments":       "/inventory/adjustments",
        "inv-stock-takes":       "/inventory/stock-takes",
        "inv-valuation":         "/inventory/valuation",
        "inv-expiring":          "/inventory/expiring",
        "inv-serials":           "/inventory/serials",
        "inv-tax-groups":        "/inventory/setup/tax-groups",
        "inv-units":             "/inventory/setup/units",
        "inv-cost-types":        "/inventory/setup/cost-types",
        "inv-payment-methods":   "/inventory/setup/payment-methods",
        "inv-pos-settings":      "/settings?tab=invPOSSettings",
        "pos-terminal":        "/pos/terminal",
        "pos-sales":           "/pos/sales",
        "pos-returns":         "/pos/returns",
        "pos-credit":          "/inventory/credit-customers",
        "pos-credit-payments": "/inventory/credit-payments",
        "pos-cash-diffs":      "/inventory/cash-differences",
        "pos-staff-shortages": "/inventory/staff-shortages",
        "pos-sessions":        "/pos/sessions",
        documentation: "/help/documentation",
        support: "/help/support",
        about: "/help/about",
      };
    }

    if (isPropertySaleWorkspace) {
      return {
        "sale-dashboard":      "/sale/dashboard",
        "sale-listings":       "/sale/listings",
        "sale-projects":       "/sale/projects",
        "sale-units":          "/sale/units",
        "sale-availability":   "/sale/availability",
        "sale-buyers":         "/sale/buyers",
        "sale-agents":         "/sale/agents",
        "sale-owners":         "/sale/owners",
        "sale-owner-statements": "/sale/owner-statements",
        "sale-owner-statements-approved": "/sale/owner-statements/approved",
        "sale-owner-payouts":   "/sale/owner-payouts",
        "sale-advocates":      "/sale/advocates",
        "sale-advocate-remittances": "/sale/advocate-remittances",
        "sale-advocate-recharge-history": "/sale/advocate-remittances/history",
        "sale-offers":         "/sale/offers",
        "sale-deals":          "/sale/deals",
        "sale-payments":       "/sale/payments",
        "sale-commissions":    "/sale/commissions",
        "sale-agency-commissions": "/sale/agency-commissions",
        "sale-commission-receipts": "/sale/commission-receipts",
        "sale-commission-payouts": "/sale/commission-payouts",
        "sale-reports":        "/sale/reports",
        "sale-monthly":        "/sale/reports/sales",
        "sale-cash-flow":      "/sale/reports/cash-flow",
        "sale-funnel":         "/sale/reports/funnel",
        "sale-schedule":       "/sale/schedule",
        "sale-invoices":       "/sale/invoices",
        "sale-agent-perf":     "/sale/agents/performance",
        "sale-crm-leads":      "/sale/crm/leads",
        "sale-crm-activities": "/sale/crm/activities",
        "sale-settings":       "/settings?tab=saleStages",
        "sale-comm-templates": "/sale/templates",
        documentation: "/help/documentation",
        support: "/help/support",
        about: "/help/about",
      };
    }

    if (isClientsWorkspace) {
      return {
        "clients-dashboard": "/clients/dashboard",
        "clients-list":      "/clients",
        "clients-add":       "/clients/new",
        "clients-contracts": "/clients/contracts",
        "clients-invoices":  "/clients/invoices",
        "clients-billing-run":      "/clients/billing/run",
        "clients-billing-runs":     "/clients/billing/runs",
        "clients-notes":            "/clients/notes",
        "clients-quotes":           "/clients/quotes",
        "clients-revenue":          "/clients/revenue",
        "clients-billing-settings": "/clients/billing/settings",
        "clients-receipts":         "/clients/receipts",
        "clients-receipt-new":      "/clients/receipts/new",
        "clients-mpesa-unmatched":  "/clients/mpesa-unmatched",
        "clients-wht-certificates": "/clients/wht-certificates",
        "clients-collections":      "/clients/collections",
        "clients-rpt-ar-aging":     "/clients/reports/ar-aging",
        "clients-rpt-revenue":      "/clients/reports/revenue",
        "clients-rpt-forecast":     "/clients/reports/billing-forecast",
        "clients-rpt-register":     "/clients/reports/contract-register",
        "clients-rpt-renewals":     "/clients/reports/renewals",
        "clients-rpt-sales-vat":    "/clients/reports/sales-vat",
        "clients-rpt-wht":          "/clients/reports/wht-by-client",
        "clients-etims":            "/clients/etims",
        "clients-dunning-settings": "/clients/collections/settings",
        documentation: "/help/documentation",
        support: "/help/support",
        about: "/help/about",
      };
    }

    if (isLegalWorkspace) {
      return {
        "legal-dashboard":  "/legal/dashboard",
        "legal-matters":    "/legal/matters",
        "legal-matter-new": "/legal/matters/new",
        "legal-conflicts":  "/legal/conflicts",
        "legal-conflict-run": "/legal/conflicts/new",
        "legal-clients":    "/legal/clients",
        "legal-client-add": "/legal/clients/new",
        "legal-settings":   "/legal/settings",
        documentation: "/help/documentation",
        support: "/help/support",
        about: "/help/about",
      };
    }

    if (isHumanResourceWorkspace) {
      return {
        // Employees — Phase 1 (live)
        "hr-dashboard":             "/hr/dashboard",
        "hr-employees":             "/hr/employees",
        "hr-add-employee":          "/hr/employees/new",
        // Leave — Phase 2 (live)
        "hr-leave-applications":    "/hr/leave",
        "hr-leave-approvals":       "/hr/leave",
        "hr-leave-types":           "/hr/leave/types",
        "hr-leave-balances":        "/hr/leave/balances",
        // Payroll — Phase 3 (live)
        "hr-run-payroll":           "/hr/payroll",
        "hr-payroll-history":       "/hr/payroll",
        "hr-payslips":              "/hr/payroll",
        "hr-payroll-register":      "/hr/payroll/register",
        "hr-statutory":             "/hr/statutory",
        // Reports — Phase 4 (live)
        "hr-report-headcount":      "/hr/reports/headcount",
        "hr-report-p9":             "/hr/reports/p9",
        "hr-report-payroll":        "/hr/reports/payroll",
        "hr-report-leave":          "/hr/reports/leave",
        "hr-remittance":            "/hr/reports/remittance",
        "hr-report-attendance":     "/hr/reports/attendance",
        // Appraisals — Phase 5 (live)
        "hr-appraisal-cycles":      "/hr/appraisals/cycles",
        "hr-appraisals":            "/hr/appraisals",
        "hr-kpis":                  "/hr/appraisals/kpis",
        // Attendance (live)
        "hr-attendance":            "/hr/attendance",
        // Documents (live)
        "hr-letters":               "/hr/letters",
        // Setup — Phase 1 + 2 (live)
        "hr-setup":                 "/hr/setup",
        "hr-setup-leave-types":     "/hr/leave/types",
        // Help
        documentation: "/help/documentation",
        support:       "/help/support",
        about:         "/help/about",
      };
    }

    if (isCommunicationsWorkspace) {
      return {
        "comm-sms-manager":     "/communications/sms",
        "comm-sms-templates":   "/communications/sms/templates",
        "comm-email-manager":   "/communications/email",
        "comm-email-templates": "/communications/email/templates",
      };
    }

    if (isAccountsWorkspace) {
      return {
        "acc-dashboard":         "/accounts/dashboard",
        "acc-chart-of-accounts": "/accounts/chart-of-accounts",
        "acc-cost-centres":      "/accounts/cost-centres",
        "acc-journals":          "/accounts/journals",
        "acc-payment-vouchers":  "/accounts/payment-vouchers",
        "acc-petty-cash":        "/accounts/petty-cash",
        "acc-petty-cash-accounts": "/accounts/petty-cash/accounts",
        "acc-expenses":          "/accounts/expenses",
        "acc-service-providers": "/accounts/service-providers",
        "acc-trial-balance":     "/accounts/trial-balance",
        "acc-income-statement":  "/accounts/income-statement",
        "acc-profit-by-tag":     "/accounts/profit-by-tag",
        "acc-balance-sheet":          "/accounts/balance-sheet",
        "acc-liability-subledger":    "/accounts/liability-subledger",
        "acc-tax-reports":       "/accounts/tax-reports",
        "acc-vat-remittance":    "/accounts/vat-remittance",
        "acc-wht-remittance":    "/accounts/wht-remittance",
        "acc-cash-flow":         "/accounts/cash-flow",
        "acc-arrears-analysis":     "/accounts/arrears-aged-analysis",
        "acc-payment-analysis":     "/accounts/payment-aged-analysis",
        "acc-bank-reconciliation":       "/accounts/bank-reconciliation",
        "acc-fixed-assets":              "/accounts/fixed-assets",
        "acc-fixed-assets-depreciation": "/accounts/fixed-assets/depreciation",
        "acc-budget":                    "/accounts/budget",
        "acc-budget-analysis":           "/accounts/budget/analysis",
        "acc-accounting-periods":        "/accounts/accounting-periods",
        "acc-gl-integrity":              "/accounts/gl-integrity",
        "acc-year-end-close":            "/accounts/year-end-close",
        "acc-financial-ratios":          "/accounts/financial-ratios",
        documentation: "/help/documentation",
        support:       "/help/support",
        about:         "/help/about",
      };
    }

    return {
      "landlord-list": "/landlords",
      "add-landlord": "/landlords/new",
      "properties-list": "/properties",
      "add-property": "/properties/new",
      "zones": "/properties/zones",
      "property-commission-settings": "/properties/commission-settings",
      "commissions-list": "/properties/commissions-list",
      availability: "/vacants",
      "units-list": "/units",
      "add-unit": "/units/new",
      "space-types": "/units/space-types",
      "tenants-list": "/tenants",
      "terminated-tenants": "/tenants/terminated",
      "add-tenant": "/tenant/new",
      "tenant-agreements": "/agreements",
      "tenant-deposits": "/tenants/deposits",
      "tenant-take-on-balances": "/tenants/take-on-balances",
      "rental-invoices-list": "/invoices/rental",
      "credit-notes": "/invoices/notes",
      "debit-notes": "/invoices/notes",
      "credit-debit-notes": "/invoices/notes",
      "lease-fees": "/invoices/lease-fee",
      "utility-bills": "/invoices/utility-bills",
      "late-penalties": "/invoices/late-penalties",
      "rental-invoices-vat": "/invoices/vat",
      "withholding-vat": "/invoices/withholding-vat",
      "withholding-tax": "/invoices/withholding-tax",
      "rental-aged-analysis": "/reports/rental-aged-analysis",
      "landlord-invoices": "/invoices/landlord",
      "rental-receipts": "/receipts",
      "mpesa-collections":  "/receipts/mpesa-collections",
      "coop-collections":   "/receipts/coop-collections",
      "kcb-collections":    "/receipts/kcb-collections",
      "equity-payment-links": "/receipts/equity-payment-links",
      "tenant-prepayments": "/receipts/prepayments",
      "landlord-receipt": "/receipts/landlord",
      "landlord-standing-orders": "/landlords/standing-orders",
      "landlord-advancement": "/landlords/advancement",
      "commission-landlord-statement": "/financial/landlord-statement",
      "processed-statements": "/landlord/processed-statements",
      "management-fee-invoices": "/landlord/management-fee-invoices",
      "landlord-statements": "/landlord/statements",
      "property-performance-statement": "/financial/property-performance-statement",
      "statement-allocations": "/landlord/statement-allocations",
      "rental-collection": "/reports/rental-collection",
      "paid-balance": "/reports/paid-balance",
      "aged-analysis": "/reports/aged-analysis",
      "zone-vacancy": "/reports/zone-vacancy",
      "commission-reports": "/reports/commissions",
      "property-income-summary": "/reports/property-income-summary",
      "mri-tax-summary": "/reports/mri-tax-summary",
      "income-statement": "/reports/income-statement",
      "property-expenses": "/property-expenses",
      settings: "/settings",
      users: "/users",
      backup: "/tools/backup",
      "import-export": "/tools/import-export",
      "meter-readings": "/meter-readings",
      maintenance: "/maintenances",
      inspections: "/inspections",
      documentation: "/help/documentation",
      support: "/help/support",
      about: "/help/about",
    };
  }, [activeCompanyContext, currentUser, isAccountsWorkspace, isCarWashWorkspace, isClientsWorkspace, isLegalWorkspace, isCommunicationsWorkspace, isCompanySetupWorkspace, isHumanResourceWorkspace, isInventoryWorkspace, isLandlordMode, isPropertySaleWorkspace, isSystemAdminWorkspace]);

  const mainMenuItems = useMemo(() => {
    if (isSystemAdminWorkspace) {
      // One navbar word per section, like Company Setup — not one "Control Centre" dropdown.
      // Overview has no menu entry of its own: it's the workspace's permanent, non-closable home
      // tab (see workspaceRoutes.js's defaultTab), not a sibling choice alongside Companies/Licences/etc.
      return [
        {
          id: "sysadmin-companies-menu",
          label: "Companies",
          icon: FaBuilding,
          submenu: [
            { id: "companies", label: "All Companies", icon: FaBuilding },
            { id: "new-company", label: "Register Company", icon: FaBuilding },
            { id: "setup", label: "Setup", icon: FaDatabase },
          ],
        },
        {
          id: "sysadmin-licences-menu",
          label: "Licences",
          icon: FaClipboard,
          submenu: [{ id: "licences", label: "Licences & Billing", icon: FaClipboard }],
        },
        {
          id: "sysadmin-users-menu",
          label: "Users",
          icon: FaUsers,
          submenu: [
            { id: "users", label: "Users & Access", icon: FaUsers },
            { id: "new-user", label: "Add User", icon: FaUsers },
          ],
        },
        {
          id: "sysadmin-audit-menu",
          label: "Audit Log",
          icon: FaClipboard,
          submenu: [{ id: "audit", label: "Audit Log", icon: FaClipboard }],
        },
        {
          id: "sysadmin-security-menu",
          label: "Security",
          icon: FaKey,
          submenu: [{ id: "security", label: "Two-Factor & Devices", icon: FaKey }],
        },
        {
          id: "sysadmin-health-menu",
          label: "Health",
          icon: FaChartBar,
          submenu: [{ id: "health", label: "Platform Health", icon: FaChartBar }],
        },
        {
          id: "sysadmin-analytics-menu",
          label: "Analytics",
          icon: FaChartBar,
          submenu: [{ id: "analytics", label: "Usage Analytics", icon: FaChartBar }],
        },
        {
          id: "workspace",
          label: "Workspace",
          icon: FaBuilding,
          submenu: [
            { id: "company-setup-workspace", label: "Company Setup", icon: FaBuilding },
            { id: "property-workspace", label: "Property Management", icon: FaHome },
          ],
        },
      ];
    }

    if (isCompanySetupWorkspace) {
      const csHasPM = hasCompanyModule(activeCompanyContext, "propertyManagement");
      const csCanAccessCredentials = Boolean(currentUser?.adminAccess || currentUser?.isSystemAdmin || currentUser?.superAdminAccess || currentUser?.companySetupAccess);
      return [
        {
          id: "company",
          label: "Company",
          icon: FaBuilding,
          submenu: [
            { id: "company-setup-home", label: "Profile", icon: FaBuilding },
            ...(csHasPM ? [{ id: "company-structure", label: "Structure", icon: FaLayerGroup }] : []),
          ],
        },
        ...(csCanAccessCredentials ? [{
          id: "company-payments-menu",
          label: "Payments",
          icon: FaMoneyCheckAlt,
          submenu: [
            { id: "company-payments", label: "M-Pesa Paybill", icon: FaMoneyCheckAlt },
            { id: "company-payments-coop", label: "Co-operative Bank", icon: FaUniversity },
            { id: "company-payments-equity", label: "Equity Bank", icon: FaUniversity },
            { id: "company-payments-kcb", label: "KCB Bank", icon: FaUniversity },
            { id: "company-payments-ncba", label: "NCBA Bank", icon: FaUniversity },
            { id: "company-payments-absa", label: "Absa Bank", icon: FaUniversity },
            { id: "company-payments-family", label: "Family Bank", icon: FaUniversity },
            { id: "company-payments-im", label: "I&M Bank", icon: FaUniversity },
          ],
        }] : []),
        ...(csCanAccessCredentials ? [{
          id: "company-email-menu",
          label: "Email",
          icon: FaEnvelope,
          submenu: [
            { id: "company-email", label: "Email Configuration", icon: FaEnvelope },
            { id: "company-email-sent", label: "Sent Emails", icon: FaArchive },
          ],
        }] : []),
        ...(csCanAccessCredentials ? [{
          id: "company-sms-menu",
          label: "SMS",
          icon: FaSms,
          submenu: [
            { id: "company-sms", label: "SMS Configuration", icon: FaSms },
            { id: "company-sms-sent", label: "Sent SMS", icon: FaArchive },
          ],
        }] : []),
        {
          id: "company-activities-menu",
          label: "Activities",
          icon: FaClipboard,
          submenu: [
            { id: "company-activities", label: "Activities", icon: FaClipboard },
            { id: "company-sessions", label: "Sessions", icon: FaUserClock },
          ],
        },
        {
          id: "company-settings-menu",
          label: "Settings",
          icon: FaCog,
          submenu: [
            { id: "settings", label: "Operational Settings", icon: FaCog },
          ],
        },
        {
          id: "portal-users",
          label: "Portal Users",
          icon: FaUserShield,
          submenu: [
            { id: "portal-advocates", label: "Advocates Portal", icon: FaGavel },
            { id: "portal-tenants", label: "Tenants Portal", icon: FaUsers },
            { id: "portal-landlords", label: "Landlords Portal", icon: FaHome },
            { id: "portal-employees", label: "Employees Portal", icon: FaUserTie },
          ],
        },
        {
          id: "workspace",
          label: "Workspace",
          icon: FaCog,
          submenu: [
            { id: "system-admin-workspace", label: "System Admin", icon: FaCog },
            { id: "property-workspace", label: "Property Management", icon: FaHome },
          ],
        },
      ];
    }

    if (isPropertySaleWorkspace) {
      const saleItems = [
        {
          id: "sale-listings-grp",
          label: saleT.saleListings,
          icon: FaBuilding,
          submenu: [
            { id: "sale-listings", label: saleT.saleListings, icon: FaBuilding },
            { id: "sale-availability", label: "Availability Search", icon: FaSearchLocation },
            ...(saleUsesProjects ? [
              { id: "sale-projects", label: saleT.saleProjects, icon: FaLayerGroup },
              { id: "sale-units",    label: saleT.saleUnits,    icon: FaThLarge },
            ] : []),
          ],
        },
        {
          id: "sale-crm",
          label: "CRM",
          icon: FaUserClock,
          submenu: [
            { id: "sale-crm-leads",      label: saleT.saleLeads,      icon: FaUserFriends },
            { id: "sale-crm-activities", label: "Activities", icon: FaClipboard },
            { id: "sale-buyers",         label: saleT.saleBuyers,     icon: FaUsers },
          ],
        },
        {
          id: "sale-pipeline",
          label: saleT.saleDeals,
          icon: FaHandshake,
          submenu: [
            { id: "sale-offers", label: saleT.saleOffers, icon: FaTag },
            { id: "sale-deals",  label: saleT.saleDeals,  icon: FaHandshake },
          ],
        },
        {
          id: "sale-payments-group",
          label: "Payments",
          icon: FaMoneyBillWave,
          submenu: [
            { id: "sale-payments", label: "Payments", icon: FaMoneyBillWave },
            { id: "sale-schedule", label: "Schedule",  icon: FaCalendarAlt },
            { id: "sale-invoices", label: "Invoices",  icon: FaFileInvoice },
          ],
        },
        {
          id: "sale-commissions-group",
          label: "Commissions",
          icon: FaChartLine,
          submenu: [
            { id: "sale-commissions",         label: "Broker Commissions",  icon: FaChartLine },
            { id: "sale-agency-commissions",  label: "Agency Commissions",  icon: FaChartLine },
            { id: "sale-commission-receipts", label: "Commission Receipts", icon: FaMoneyBillWave },
            { id: "sale-commission-payouts",  label: "Payouts",             icon: FaMoneyBillWave },
          ],
        },
        {
          id: "sale-remittances",
          label: "Remittances",
          icon: FaMoneyBillWave,
          submenu: [
            ...(saleUsesOwners ? [
              { id: "sale-owner-statements", label: saleT.saleOwnerStatements, icon: FaFileAlt },
              { id: "sale-owner-statements-approved", label: "Approved Statements", icon: FaCheckCircle },
              { id: "sale-owner-payouts", label: "Owner Payouts", icon: FaMoneyBillWave },
            ] : []),
            ...(saleUsesAdvocates ? [
              { id: "sale-advocate-remittances", label: "Rechargeable Expenses", icon: FaFileAlt },
              { id: "sale-advocate-recharge-history", label: "Recharge History", icon: FaFileAlt },
            ] : []),
          ],
        },
        {
          id: "sale-parties",
          label: "Parties",
          icon: FaUser,
          submenu: [
            { id: "sale-agents", label: saleT.saleAgents, icon: FaUser },
            ...(saleUsesOwners ? [{ id: "sale-owners", label: saleT.saleOwners, icon: FaUsers }] : []),
            ...(saleUsesAdvocates ? [{ id: "sale-advocates", label: saleT.saleAdvocates, icon: FaUsers }] : []),
          ],
        },
        {
          id: "sale-reporting",
          label: "Reports",
          icon: FaFileAlt,
          submenu: [
            { id: "sale-reports",    label: "Report Center",      icon: FaChartLine },
            { id: "sale-monthly",    label: "Monthly Sales",      icon: FaChartLine },
            { id: "sale-cash-flow",  label: "Cash Flow Forecast", icon: FaCalendarAlt },
            { id: "sale-funnel",     label: "Conversion Funnel",  icon: FaChartLine },
            { id: "sale-agent-perf", label: `${saleT.saleAgent} Performance`,  icon: FaUser },
          ],
        },
        {
          id: "sale-setup",
          label: "Setup",
          icon: FaCog,
          submenu: [
            { id: "sale-settings",       label: "Operational Settings",   icon: FaCog },
            { id: "sale-comm-templates", label: "SMS & Email Templates",  icon: FaEnvelope },
          ],
        },
      ];

      return filterMenuByPermissions(saleItems, currentUser, activeCompanyContext);
    }

    if (isClientsWorkspace) {
      const clientsItems = [
        {
          id: "clients-overview",
          label: "Overview",
          icon: FaChartBar,
          submenu: [
            { id: "clients-dashboard", label: "Dashboard", icon: FaChartBar },
          ],
        },
        {
          id: "clients-main",
          label: "Clients",
          icon: FaUsers,
          submenu: [
            { id: "clients-list", label: "All Clients", icon: FaUsers },
            { id: "clients-add",  label: "Add Client",  icon: FaUserPlus },
          ],
        },
        {
          id: "clients-billing",
          label: "Billing",
          icon: FaFileInvoice,
          submenu: [
            { id: "clients-contracts",    label: "Contracts",            icon: FaHandshake },
            { id: "clients-billing-run",  label: "Billing Run",          icon: FaCalculator },
            { id: "clients-billing-runs", label: "Billing Runs",         icon: FaList },
            { id: "clients-invoices",     label: "Invoices",             icon: FaFileInvoice },
            { id: "clients-notes",        label: "Credit & Debit Notes", icon: FaExchangeAlt },
            { id: "clients-quotes",       label: "Quotes",               icon: FaFileAlt },
            { id: "clients-revenue",      label: "Revenue Recognition",  icon: FaChartPie },
          ],
        },
        {
          id: "clients-collections-group",
          label: "Collections",
          icon: FaReceipt,
          submenu: [
            { id: "clients-receipts",         label: "Receipts",             icon: FaReceipt },
            { id: "clients-receipt-new",      label: "Record Receipt",       icon: FaPlus },
            { id: "clients-mpesa-unmatched",  label: "Unmatched M-Pesa",     icon: FaMoneyBillWave },
            { id: "clients-wht-certificates", label: "WHT Certificates",     icon: FaPercent },
            { type: "separator" },
            { id: "clients-collections",      label: "Collections & Dunning", icon: FaExclamationTriangle },
          ],
        },
        {
          id: "clients-reports",
          label: "Reports",
          icon: FaChartLine,
          submenu: [
            { id: "clients-rpt-ar-aging",  label: "AR Aging",           icon: FaBalanceScale },
            { id: "clients-rpt-revenue",   label: "Revenue",            icon: FaChartLine },
            { id: "clients-rpt-forecast",  label: "Billing Forecast",   icon: FaChartPie },
            { id: "clients-rpt-register",  label: "Contract Register",  icon: FaList },
            { id: "clients-rpt-renewals",  label: "Renewals",           icon: FaCalendarAlt },
            { id: "clients-rpt-sales-vat", label: "Sales VAT",          icon: FaFileAlt },
            { id: "clients-rpt-wht",       label: "WHT by Client",      icon: FaPercent },
          ],
        },
        {
          id: "clients-settings",
          label: "Settings",
          icon: FaCog,
          submenu: [
            { id: "clients-billing-settings", label: "Billing Settings", icon: FaCog },
            { id: "clients-etims",            label: "KRA eTIMS",        icon: FaShieldAlt },
            { id: "clients-dunning-settings", label: "Dunning Settings", icon: FaCog },
          ],
        },
      ];
      return filterMenuByPermissions(clientsItems, currentUser, activeCompanyContext);
    }

    // Milik Legal: each menu entry appears as its screen is built (matters, diary, time, fee notes, trust).
    if (isLegalWorkspace) {
      const legalItems = [
        {
          id: "legal-overview",
          label: "Overview",
          icon: FaChartBar,
          submenu: [
            { id: "legal-dashboard", label: "Dashboard", icon: FaChartBar },
          ],
        },
        {
          id: "legal-matters-group",
          label: "Matters",
          icon: FaGavel,
          submenu: [
            { id: "legal-matters",    label: "All Matters", icon: FaGavel },
            { id: "legal-matter-new", label: "New Matter",  icon: FaPlus },
          ],
        },
        {
          id: "legal-conflicts-group",
          label: "Conflict Checks",
          icon: FaShieldAlt,
          submenu: [
            { id: "legal-conflicts",    label: "Register",  icon: FaShieldAlt },
            { id: "legal-conflict-run", label: "Run Check", icon: FaPlus },
          ],
        },
        {
          id: "legal-clients-group",
          label: "Clients",
          icon: FaUsers,
          submenu: [
            { id: "legal-clients",    label: "All Clients", icon: FaUsers },
            { id: "legal-client-add", label: "Add Client",  icon: FaUserPlus },
          ],
        },
        {
          id: "legal-setup",
          label: "Settings",
          icon: FaCog,
          submenu: [
            { id: "legal-settings", label: "Legal Settings", icon: FaCog },
          ],
        },
      ];
      return filterMenuByPermissions(legalItems, currentUser, activeCompanyContext);
    }

    if (isHumanResourceWorkspace) {
      return [
        {
          id: "hr-people",
          label: "Employees",
          icon: FaUsers,
          submenu: [
            { id: "hr-dashboard",    label: "HR Dashboard",  icon: FaChartBar },
            { id: "hr-employees",    label: "All Employees", icon: FaUsers },
            { id: "hr-add-employee", label: "Add Employee",  icon: FaUserPlus },
          ],
        },
        {
          id: "hr-leave",
          label: "Leave",
          icon: FaCalendarAlt,
          submenu: [
            { id: "hr-leave-applications", label: "Leave Applications", icon: FaFileAlt },
            { id: "hr-leave-approvals",    label: "Leave Approvals",    icon: FaUserCheck },
            { type: "separator" },
            { id: "hr-leave-types",        label: "Leave Types",        icon: FaTag },
            { id: "hr-leave-balances",     label: "Leave Balances",     icon: FaChartBar },
          ],
        },
        {
          id: "hr-payroll",
          label: "Payroll",
          icon: FaMoneyBillWave,
          submenu: [
            { id: "hr-run-payroll",       label: "Run Payroll",           icon: FaMoneyBillWave },
            { id: "hr-payroll-history",   label: "Payroll History",       icon: FaBook },
            { id: "hr-payslips",          label: "Payslips",              icon: FaFileAlt },
            { id: "hr-payroll-register",  label: "Payroll Register",      icon: FaClipboard },
            { type: "separator" },
            { id: "hr-statutory",         label: "Statutory Deductions",  icon: FaCalculator },
          ],
        },
        {
          id: "hr-reports",
          label: "Reports",
          icon: FaChartBar,
          submenu: [
            { id: "hr-report-headcount", label: "Headcount Report",       icon: FaUsers },
            { id: "hr-report-payroll",   label: "Payroll Summary",        icon: FaMoneyBillWave },
            { id: "hr-report-leave",       label: "Leave Summary",          icon: FaCalendarAlt },
            { id: "hr-report-attendance",  label: "Attendance Report",      icon: FaUserClock },
            { type: "separator" },
            { id: "hr-remittance",       label: "Statutory Remittance",   icon: FaCalculator },
            { id: "hr-report-p9",        label: "P9 Form (Annual)",       icon: FaFileAlt },
          ],
        },
        {
          id: "hr-appraisals",
          label: "Appraisals",
          icon: FaChartLine,
          submenu: [
            { id: "hr-appraisal-cycles", label: "Appraisal Cycles",     icon: FaCalendarAlt },
            { id: "hr-appraisals",       label: "Employee Appraisals",  icon: FaClipboard },
            { type: "separator" },
            { id: "hr-kpis",             label: "KPI Library",          icon: FaTag },
          ],
        },
        {
          id: "hr-attendance",
          label: "Attendance",
          icon: FaUserClock,
          submenu: [
            { id: "hr-attendance", label: "Attendance Records", icon: FaUserClock },
          ],
        },
        {
          id: "hr-documents",
          label: "Documents",
          icon: FaFileAlt,
          submenu: [
            { id: "hr-letters", label: "HR Letters", icon: FaFileAlt },
          ],
        },
        {
          id: "hr-config",
          label: "Setup",
          icon: FaCog,
          submenu: [
            { id: "hr-setup",             label: "Departments & Designations", icon: FaBuilding },
            { id: "hr-setup-leave-types", label: "Leave Types",                icon: FaTag },
          ],
        },
        {
          id: "help",
          label: "Help",
          icon: FaInfoCircle,
          submenu: [
            { id: "documentation", label: "Documentation", icon: FaBook },
            { id: "support",       label: "Support",       icon: FaHeadset },
            { id: "about",         label: "About",         icon: FaInfoCircle },
          ],
        },
      ];
    }

    if (isCommunicationsWorkspace) {
      const commItems = [
        {
          id: "comm-sms",
          label: "SMS",
          icon: FaSms,
          submenu: [
            { id: "comm-sms-manager",   label: "SMS Manager",   icon: FaSms },
            { id: "comm-sms-templates", label: "SMS Templates", icon: FaFileAlt },
          ],
        },
        {
          id: "comm-email",
          label: "Email",
          icon: FaEnvelope,
          submenu: [
            { id: "comm-email-manager",   label: "Email Manager",   icon: FaEnvelope },
            { id: "comm-email-templates", label: "Email Templates", icon: FaFileAlt },
          ],
        },
      ];
      return filterMenuByPermissions(commItems, currentUser, activeCompanyContext);
    }

    if (isAccountsWorkspace) {
      const accountsItems = [
        {
          id: "acc-ledger",
          label: "General Ledger",
          icon: FaBook,
          submenu: [
            { id: "acc-chart-of-accounts",  label: "Chart of Accounts",   icon: FaLayerGroup },
            { id: "acc-cost-centres",       label: "Cost Centres",        icon: FaTag },
            { id: "acc-journals",           label: "Journal Entries",     icon: FaBook },
            { id: "acc-bank-reconciliation", label: "Bank Reconciliation", icon: FaUniversity },
          ],
        },
        {
          id: "acc-fixed-assets-group",
          label: "Fixed Assets",
          icon: FaToolbox,
          submenu: [
            { id: "acc-fixed-assets",              label: "Asset Register",  icon: FaList },
            { id: "acc-fixed-assets-depreciation", label: "Depreciation",    icon: FaCalculator },
          ],
        },
        {
          id: "acc-budget-group",
          label: "Budgets",
          icon: FaChartPie,
          submenu: [
            { id: "acc-budget",          label: "Budget Plans",      icon: FaFileAlt },
            { id: "acc-budget-analysis", label: "Budget vs Actual",  icon: FaChartPie },
          ],
        },
        {
          id: "acc-payables",
          label: "Payables",
          icon: FaCreditCard,
          submenu: [
            { id: "acc-payment-vouchers",  label: "Payment Vouchers",     icon: FaCreditCard },
            { id: "acc-petty-cash",        label: "Petty Cash Ledger",    icon: FaWallet },
            { id: "acc-petty-cash-accounts", label: "Petty Cash Accounts", icon: FaCog },
            { type: "separator" },
            { id: "acc-expenses",          label: "Expense Requisitions", icon: FaFileInvoice },
            { id: "acc-service-providers", label: "Service Providers",    icon: FaCog },
          ],
        },
        {
          id: "acc-statements",
          label: "Reports",
          icon: FaFileAlt,
          submenu: [
            { id: "acc-trial-balance",    label: "Trial Balance",          icon: FaBook },
            { id: "acc-income-statement", label: "Income Statement (P&L)", icon: FaFileAlt },
            { id: "acc-profit-by-tag",    label: "Profit by Tag",          icon: FaLayerGroup },
            { id: "acc-balance-sheet",       label: "Balance Sheet",          icon: FaBalanceScale },
            { id: "acc-liability-subledger", label: "Liability Sub-Ledger",   icon: FaLayerGroup },
            { id: "acc-cash-flow",           label: "Cash Flow Statement",    icon: FaExchangeAlt },
            { id: "acc-financial-ratios", label: "Financial Ratios",       icon: FaChartPie },
            ...(hasCompanyModule(activeCompanyContext, "propertyManagement")
              ? [{ id: "acc-arrears-analysis", label: "Arrears Aged Analysis", icon: FaChartBar }]
              : []),
            { id: "acc-payment-analysis", label: "Payment Aged Analysis",  icon: FaChartBar },
            { id: "acc-tax-reports",      label: "Tax Reports",            icon: FaCalculator },
            { id: "acc-vat-remittance",   label: "VAT Remittance",         icon: FaReceipt },
            { id: "acc-wht-remittance",   label: "WHT Remittance",         icon: FaReceipt },
          ],
        },
        {
          id: "acc-period-management",
          label: "Period Management",
          icon: FaCalendarAlt,
          submenu: [
            { id: "acc-accounting-periods", label: "Accounting Periods",  icon: FaCalendarAlt },
            { id: "acc-year-end-close",     label: "Year-End Close",      icon: FaArchive },
            { id: "acc-gl-integrity",       label: "GL Health Centre",    icon: FaShieldAlt },
          ],
        },
        {
          id: "help",
          label: "Help",
          icon: FaInfoCircle,
          submenu: [
            { id: "documentation", label: "Documentation", icon: FaBook },
            { id: "support",       label: "Support",       icon: FaHeadset },
            { id: "about",         label: "About",         icon: FaInfoCircle },
          ],
        },
      ];
      return filterMenuByPermissions(accountsItems, currentUser, activeCompanyContext);
    }

    if (isCarWashWorkspace) {
      const carWashItems = [
        {
          id: "carwash-operations",
          label: "Operations",
          icon: FaCar,
          submenu: [
            { id: "carwash-dashboard", label: "Dashboard",   icon: FaChartBar },
            { id: "carwash-jobs",      label: "Jobs",        icon: FaCar },
            { id: "carwash-washboard", label: "Washboard",   icon: FaList },
          ],
        },
        {
          id: "carwash-customers",
          label: "Customers",
          icon: FaUsers,
          submenu: [
            { id: "carwash-all-customers",   label: "All Customers",      icon: FaUsers },
            { id: "carwash-accounts",        label: "Credit Accounts",    icon: FaFileInvoice },
            { id: "carwash-credit-balances", label: "Credit Balances",    icon: FaWallet },
            { id: "carwash-loyalty",         label: "Loyalty Program",    icon: FaStar },
          ],
        },
        {
          id: "carwash-finance",
          label: "Finance",
          icon: FaMoneyBillWave,
          submenu: [
            { id: "carwash-payments", label: "Payments", icon: FaMoneyBillWave },
            { id: "carwash-mpesa-notifications", label: "M-Pesa Notifications", icon: FaPhone },
            { id: "carwash-deposits", label: "Deposits", icon: FaCoins },
            { id: "carwash-expenses", label: "Expenses", icon: FaFileInvoice },
          ],
        },
        {
          id: "carwash-accounting",
          label: "Accounting",
          icon: FaLayerGroup,
          submenu: [
            { id: "carwash-cashbooks",           label: "Cashbooks",          icon: FaCoins },
            { id: "carwash-chart-of-accounts",  label: "Chart of Accounts",  icon: FaLayerGroup },
          ],
        },
        {
          id: "carwash-commissions-group",
          label: "Commissions",
          icon: FaHandshake,
          submenu: [
            { id: "carwash-commissions",        label: "Commission Ledger", icon: FaChartLine },
            { id: "carwash-commission-payouts", label: "Payouts",           icon: FaMoneyBillWave },
            { id: "carwash-commission-rules",   label: "Rules",             icon: FaCog },
            { id: "carwash-staff-savings",      label: "Staff Savings",     icon: FaCoins },
            { id: "carwash-staff-damages",      label: "Staff Damages",     icon: FaExclamationTriangle },
          ],
        },
        {
          id: "carwash-reporting",
          label: "Reports",
          icon: FaChartBar,
          submenu: [
            { id: "carwash-reports",        label: "Daily / Weekly / Monthly", icon: FaChartLine },
            { id: "carwash-service-report", label: "Service Report",           icon: FaChartBar },
            { id: "carwash-staff-report",   label: "Staff Report",             icon: FaUsers },
            { id: "carwash-expense-report", label: "Expenses Report",          icon: FaFileInvoice },
          ],
        },
        {
          id: "carwash-setup",
          label: "Setup",
          icon: FaCog,
          submenu: [
            { id: "carwash-services", label: "Services",             icon: FaCog },
            { id: "carwash-staff",    label: "Staff",                icon: FaUsers },
            { id: "carwash-branches", label: "Branches",             icon: FaCodeBranch },
            { id: "carwash-settings", label: "Operational Settings", icon: FaCog },
          ],
        },
      ];

      return filterMenuByPermissions(carWashItems, currentUser, activeCompanyContext);
    }

    if (isInventoryWorkspace) {
      const inventoryItems = [
        {
          id: "inv-pos",
          label: "Point of Sale",
          icon: FaCashRegister,
          submenu: [
            { id: "pos-terminal", label: "POS Terminal",  icon: FaCashRegister },
            { id: "pos-sales",    label: "Sales History", icon: FaFileInvoice },
            { id: "pos-returns",  label: "Returns",       icon: FaUndoAlt },
            { type: "separator" },
            { id: "pos-credit",   label: "Credit Customers", icon: FaHandHolding },
            { id: "pos-credit-payments", label: "Credit Payments", icon: FaMoneyBillWave },
            { type: "separator" },
            { id: "pos-cash-diffs",      label: "Cash Differences", icon: FaBalanceScaleLeft },
            { id: "pos-staff-shortages", label: "Staff Shortages",  icon: FaUserTag },
          ],
        },
        {
          id: "inv-catalog",
          label: "Products",
          icon: FaBoxes,
          submenu: [
            { id: "inv-products",   label: "Product Catalogue", icon: FaBoxes },
            { id: "inv-categories", label: "Categories",        icon: FaTag },
          ],
        },
        {
          id: "inv-stock-ops",
          label: "Stock",
          icon: FaExchangeAlt,
          submenu: [
            { id: "inv-dashboard",       label: "Stock Overview",    icon: FaChartBar },
            { type: "separator" },
            { id: "inv-stock-movements", label: "Movements Ledger",  icon: FaList },
            { id: "inv-adjustments",     label: "Adjustments",       icon: FaClipboard },
            { id: "inv-stock-takes",     label: "Stock Takes",       icon: FaClipboardCheck },
            { id: "inv-transfers",       label: "Stock Transfers",   icon: FaExchangeAlt },
            { type: "separator" },
            { id: "inv-valuation",       label: "Stock Valuation",   icon: FaChartPie },
            { id: "inv-expiring",        label: "Expiring Stock",    icon: FaCalendarAlt },
            { id: "inv-serials",         label: "Serial Numbers",    icon: FaBarcode },
          ],
        },
        {
          id: "inv-purchasing",
          label: "Purchasing",
          icon: FaFileInvoice,
          submenu: [
            { id: "inv-purchase-orders", label: "Purchase Orders", icon: FaFileInvoice },
            { id: "inv-suppliers",       label: "Suppliers",       icon: FaUsers },
          ],
        },
        {
          id: "inv-tills-sessions",
          label: "Tills & Sessions",
          icon: FaCashRegister,
          submenu: [
            { id: "inv-tills",    label: "Tills / Registers", icon: FaCashRegister },
            { id: "inv-pos-pins", label: "Till Staff",        icon: FaKey },
            { type: "separator" },
            { id: "pos-sessions", label: "Sessions",          icon: FaList },
          ],
        },
        {
          id: "inv-setup",
          label: "Setup",
          icon: FaCog,
          submenu: [
            { id: "inv-locations",       label: "Locations / Branches", icon: FaWarehouse },
            { type: "separator" },
            { id: "inv-tax-groups",      label: "Tax Groups",           icon: FaPercent },
            { id: "inv-units",           label: "Units of Measure",     icon: FaRulerCombined },
            { id: "inv-cost-types",      label: "Extra Cost Types",     icon: FaTruckLoading },
            { id: "inv-payment-methods", label: "Payment Methods",      icon: FaMoneyCheckAlt },
            { type: "separator" },
            { id: "inv-pos-settings",    label: "Receipt Settings",     icon: FaCog },
            { id: "inv-etims",           label: "KRA eTIMS",            icon: FaShieldAlt },
          ],
        },
      ];
      return filterMenuByPermissions(inventoryItems, currentUser, activeCompanyContext);
    }

    const landlordModeHiddenMainMenuIds = isLandlordMode ? new Set(["landlord"]) : new Set();

    const items = [
      {
        id: "landlord",
        label: termLandlords,
        icon: FaUser,
        submenu: [
          { id: "landlord-list", label: `${termLandlord} Listing`, icon: FaUser },
          { id: "add-landlord", label: `Add New ${termLandlord}`, icon: FaPlus },
        ],
      },
      {
        id: "properties",
        label: termProperties,
        icon: FaHome,
        submenu: [
          { id: "properties-list", label: `${termProperty} Listing`, icon: FaHome },
          { id: "add-property", label: `Add New ${termProperty}`, icon: FaPlus },
          { id: "zones", label: "Zones", icon: FaLayerGroup },
          { type: "separator" },
          { id: "property-commission-settings", label: "Commission Settings", icon: FaCog },
          { id: "commissions-list", label: "Commission Rates", icon: FaList },
        ],
      },
      {
        id: "units",
        label: termUnits,
        icon: FaSquare,
        submenu: [
          { id: "units-list", label: `${termUnits} Listing`, icon: FaSquare },
          { id: "add-unit", label: `Add New ${termUnit}`, icon: FaPlus },
          { id: "space-types", label: `${termUnit} Types`, icon: FaTag },
          { type: "separator" },
          { id: "availability", label: "Availability Status", icon: FaCheck },
        ],
      },
      {
        id: "tenants",
        label: termTenants,
        icon: FaUsers,
        submenu: [
          { id: "tenants-list", label: `${termTenant} Listing`, icon: FaUsers },
          { id: "terminated-tenants", label: `Terminated ${termTenants}`, icon: FaUserSlash },
          { id: "add-tenant", label: `New ${termTenant}`, icon: FaPlus },
          { type: "separator" },
          { id: "tenant-deposits", label: `${termTenant} Deposits`, icon: FaCoins },
          { id: "tenant-agreements", label: `${termTenant} Agreements`, icon: FaClipboard },
          { id: "tenant-take-on-balances", label: "Take-On Balances", icon: FaMoneyBillWave },
        ],
      },
      {
        id: "financial",
        label: "Billing & Receipting",
        icon: FaFileInvoice,
        submenu: [
          { id: "rental-invoicing", label: `${termRent} Invoicing`, hasSubmenu: true, icon: FaFileInvoice, category: "invoicing", categoryColor: "#4F46E5" },
          { id: "rental-receipting", label: `${termRent} Receipting`, hasSubmenu: true, icon: FaReceipt, category: "receipting", categoryColor: "#10B981" },
          { type: "separator" },
          { id: "landlord-payments", label: `${termLandlord} Payments`, hasSubmenu: true, icon: FaHandHolding, category: "landlord", categoryColor: "#8B5CF6" },
        ],
      },
      {
        id: "reports",
        label: "Reports",
        icon: FaChartBar,
        submenu: [
          { id: "rental-collection", label: "Rental Collection Report", icon: FaChartBar },
          { id: "property-income-summary", label: `${termProperty} Income Summary`, icon: FaChartLine },
          { id: "mri-tax-summary", label: "MRI Tax Summary", icon: FaCalculator },
          { id: "paid-balance", label: "Paid & Balance Report", icon: FaChartLine },
          { id: "aged-analysis", label: "Aged Analysis", icon: FaChartPie },
          { id: "zone-vacancy", label: "Zone Vacancy Report", icon: FaLayerGroup },
          { type: "separator" },
          { id: "commission-reports", label: "Commission Reports", icon: FaMoneyBillWave },
        ],
      },
      {
        id: "tools",
        label: "Operations",
        icon: FaToolbox,
        submenu: [
          { id: "settings", label: "Settings", icon: FaCog },
          { id: "users", label: "Users", icon: FaUsers },
          { type: "separator" },
          { id: "maintenance", label: "Maintenance", icon: FaWrench },
          { id: "inspections", label: "Inspections", icon: FaClipboard },
        ],
      },
      {
        id: "help",
        label: "Help",
        icon: FaInfoCircle,
        submenu: [
          { id: "documentation", label: "Documentation", icon: FaBook },
          { id: "support", label: "Support", icon: FaHeadset },
          { id: "about", label: "About", icon: FaInfoCircle },
        ],
      },
    ]
      .filter((item) => !landlordModeHiddenMainMenuIds.has(item.id))
      .map((item) => {
        if (!isLandlordMode) {
          if (item.id === "reports") {
            return {
              ...item,
              submenu: item.submenu.filter((subItem) => subItem.id !== "mri-tax-summary"),
            };
          }
          return item;
        }

        if (item.id === "properties") {
          return {
            ...item,
            label: `My ${termProperties}`,
            submenu: item.submenu
              .filter((subItem) => !["property-commission-settings", "commissions-list"].includes(subItem.id))
              .map((subItem) => {
                if (subItem.id === "properties-list") return { ...subItem, label: `My ${termProperties}` };
                if (subItem.id === "add-property") return { ...subItem, label: `Add ${termProperty}` };
                return subItem;
              }),
          };
        }

        if (item.id === "financial") {
          return {
            ...item,
            submenu: [
              ...item.submenu
                .filter((subItem) => subItem.id !== "landlord-payments")
                .map((subItem) => {
                  if (subItem.id === "rental-invoicing") return { ...subItem, label: `${termTenant} Invoicing` };
                  if (subItem.id === "rental-receipting") return { ...subItem, label: `${termRent} Collections` };
                  return subItem;
                }),
              { id: "property-expenses", label: `${termProperty} Expenses`, icon: FaMoneyBillWave },
              // "landlord-payments" (which held the manager-mode Landlord Statement) is removed
              // above — this is the self-managed replacement: same underlying statement engine,
              // reframed as your own monthly record instead of a manager's remittance document.
              { id: "property-performance-statement", label: "Property Performance Statement", icon: FaFileAlt },
              // The statement is built from how each receipt was allocated to invoices, so the allocation tool belongs beside it
              // (the manager-mode menu that normally holds it is removed for self-managed landlords). Milik Admin only, as elsewhere.
              ...(currentUser?.isSystemAdmin || currentUser?.superAdminAccess ? [{ id: "statement-allocations", label: "Statement Allocations", icon: FaExchangeAlt }] : []),
            ],
          };
        }

        if (item.id === "reports") {
          return {
            ...item,
            label: "Reports",
            submenu: item.submenu
              .filter((subItem) => !["commission-reports"].includes(subItem.id))
              .map((subItem) => {
                if (subItem.id === "rental-collection") return { ...subItem, label: `${termRent} Collection Report` };
                if (subItem.id === "property-income-summary") return { ...subItem, label: "Income & Expense Summary" };
                if (subItem.id === "mri-tax-summary") return { ...subItem, label: "Rental Income Tax (MRI)" };
                if (subItem.id === "paid-balance") return { ...subItem, label: "Paid & Balance" };
                if (subItem.id === "aged-analysis") return { ...subItem, label: "Arrears Analysis" };
                return subItem;
              }),
          };
        }

        if (item.id === "tools") {
          return item;
        }

        return item;
      });

    return filterMenuByPermissions(items, currentUser, activeCompanyContext);
  }, [activeCompanyContext, currentUser, isAccountsWorkspace, isCarWashWorkspace, isClientsWorkspace, isLegalWorkspace, isCommunicationsWorkspace, isCompanySetupWorkspace, isHumanResourceWorkspace, isInventoryWorkspace, isLandlordMode, isPropertySaleWorkspace, isSystemAdminWorkspace, termTenant, termTenants, termUnit, termUnits, termProperty, termProperties, termLandlord, termLandlords, termRent, termLease, saleT, saleUsesProjects, saleUsesOwners, saleUsesAdvocates]);

  const nestedSubmenus = useMemo(() => {
    if (isSystemAdminWorkspace || isCompanySetupWorkspace || isAccountsWorkspace || isCarWashWorkspace || isClientsWorkspace || isLegalWorkspace || isPropertySaleWorkspace || isHumanResourceWorkspace || isCommunicationsWorkspace) {
      return {};
    }

    const submenus = {
      "rental-invoicing": [
        { id: "rental-invoices-list", label: `${termRent} Invoices`, icon: FaFileInvoice },
        { id: "credit-debit-notes", label: "Credit & Debit Notes", icon: FaFileInvoice },
        { id: "lease-fees", label: `${termLease} Fees`, icon: FaFileInvoice },
        { id: "utility-bills", label: "Utility Bills", icon: FaFileInvoice },
        { id: "late-penalties", label: "Late Penalties", icon: FaExclamationTriangle },
        { id: "meter-readings", label: "Meter Readings", icon: FaDatabase },
        { type: "separator" },
        { id: "rental-invoices-vat", label: "Rental Invoices VAT", icon: FaFileInvoice },
        { id: "rental-aged-analysis", label: `${termTenant} Arrears Analysis`, icon: FaChartBar },
      ],
      "rental-receipting": [
        { id: "rental-receipts", label: `${termRent} Receipts`, icon: FaReceipt },
        { id: "mpesa-collections", label: "M-Pesa Collections",  icon: FaPhone },
        { id: "coop-collections",  label: "Co-op Collections",   icon: FaPhone },
        { id: "kcb-collections",   label: "KCB Collections",     icon: FaPhone },
        { id: "equity-payment-links", label: "Equity Payment Links", icon: FaPhone },
        { id: "tenant-prepayments", label: `${termTenant} Prepayments`, icon: FaCoins },
        { id: "landlord-receipt", label: `${termLandlord} Receipts`, icon: FaReceipt },
      ],
      "landlord-payments": [
        { id: "commission-landlord-statement", label: `${termLandlord} Statement`, icon: FaFileAlt },
        { id: "landlord-standing-orders", label: `${termLandlord} Standing Orders`, icon: FaCalendarAlt },
        { id: "landlord-advancement", label: `${termLandlord} Advances`, icon: FaMoneyBillWave },
        { id: "management-fee-invoices", label: "Management Fee Invoices", icon: FaFileInvoice },
        { id: "processed-statements", label: "Landlord Statement History", icon: FaCheckCircle },
        ...(currentUser?.isSystemAdmin || currentUser?.superAdminAccess
          ? [{ id: "statement-allocations", label: "Statement Allocations", icon: FaExchangeAlt }]
          : []),
      ],
    };

    if (isLandlordMode) {
      submenus["rental-invoicing"] = submenus["rental-invoicing"].map((item) => {
        if (item.id === "rental-aged-analysis") return { ...item, label: `${termTenant} Arrears Analysis` };
        return item;
      });
      submenus["rental-receipting"] = submenus["rental-receipting"]
        .filter((item) => item.id !== "landlord-receipt")
        .map((item) => {
          if (item.id === "tenant-prepayments") return { ...item, label: "Prepayments & Credits" };
          return item;
        });
      delete submenus["landlord-payments"];
      // property-expenses links directly — no nested submenu needed
    }

    Object.keys(submenus).forEach((key) => {
      const filtered = submenus[key].filter((entry) => {
        if (!entry || entry.type === "separator" || !entry.id) return true;
        const rule = MENU_PERMISSION_MAP[entry.id];
        if (!rule) return true;
        return hasCompanyPermission(currentUser, activeCompanyContext, rule.resource, rule.action, rule.moduleKey);
      });
      submenus[key] = filtered.filter((entry, index) => {
        if (entry?.type !== "separator") return true;
        const prev = filtered[index - 1];
        const next = filtered[index + 1];
        return prev && prev.type !== "separator" && next && next.type !== "separator";
      });
    });

    return submenus;
  }, [activeCompanyContext, currentUser, isAccountsWorkspace, isCarWashWorkspace, isClientsWorkspace, isLegalWorkspace, isCommunicationsWorkspace, isCompanySetupWorkspace, isHumanResourceWorkspace, isLandlordMode, isPropertySaleWorkspace, isSystemAdminWorkspace, termTenant, termLandlord, termRent, termLease, termProperty]);

  const handleMenuItemClick = useCallback((menuId) => {
    const route = routeConfig[menuId];
    if (!route) return;
    if (route.startsWith("coming-soon:")) {
      const feature = route.replace("coming-soon:", "");
      toast.info(`${feature} is coming soon.`, { autoClose: 2500 });
      setActiveMenu(null);
      clearHoverCloseTimer();
      setHoveredFinancialItem(null);
      return;
    }
    navigate(route);
    setActiveMenu(null);
    clearHoverCloseTimer();
    setHoveredFinancialItem(null);
  }, [routeConfig, navigate, clearHoverCloseTimer]);

  const renderMenuItem = (item, index) => {
    if (item.type === "separator") {
      return (
        <div
          key={`sep-${index}`}
          className={`h-px ${darkMode ? "bg-gray-700" : "bg-gray-300"} my-1`}
        />
      );
    }

    if (item.hasSubmenu) {
      return (
        <div
          key={item.id}
          className="relative overflow-visible"
          onMouseEnter={() => openHoveredFinancialItem(item.id)}
          onMouseLeave={closeHoveredFinancialItem}
        >
          <button
            className={`w-full text-left px-3 py-1.5 text-xs flex items-center justify-between transition-all duration-200 ${
              darkMode
                ? "text-gray-300 hover:bg-gray-700 hover:text-white"
                : "text-gray-700 hover:bg-gray-100 hover:text-gray-900"
            }`}
          >
            <div className="flex items-center space-x-3">
              {item.icon && (
                <span
                  style={{
                    color: activeMenu === "financial"
                      ? (item.categoryColor || "#666")
                      : "#64748b",
                  }}
                  className="transition-transform duration-200"
                >
                  <item.icon size={16} />
                </span>
              )}
              <span>{item.label}</span>
            </div>
            <span className="text-xs">&gt;</span>
          </button>

          {hoveredFinancialItem === item.id && nestedSubmenus[item.id] && (
            <div
              className="absolute left-full top-0 w-4 h-full pointer-events-auto"
              onMouseEnter={() => openHoveredFinancialItem(item.id)}
              onMouseLeave={closeHoveredFinancialItem}
            />
          )}

          {nestedSubmenus[item.id] && hoveredFinancialItem === item.id && (
            activeMenu === "financial" ? (
              <FinancialDropdown
                categoryId={item.id}
                items={nestedSubmenus[item.id]}
                darkMode={darkMode}
                onMenuEnter={openHoveredFinancialItem}
                onMenuLeave={closeHoveredFinancialItem}
                onItemClick={handleMenuItemClick}
              />
            ) : (
              <ProfessionalDropdown
                menuId={item.id}
                items={nestedSubmenus[item.id]}
                darkMode={darkMode}
                onMenuEnter={openHoveredFinancialItem}
                onMenuLeave={closeHoveredFinancialItem}
                onItemClick={handleMenuItemClick}
              />
            )
          )}
        </div>
      );
    }

    return (
      <button
        key={item.id}
        onClick={() => handleMenuItemClick(item.id)}
        className={`w-full text-left px-3 py-1.5 text-xs flex items-center justify-between transition-all duration-200 ${
          darkMode
            ? "text-gray-300 hover:bg-gray-700 hover:text-white"
            : "text-gray-700 hover:bg-gray-100 hover:text-gray-900"
        }`}
      >
        <div className="flex items-center space-x-3">
          {item.icon && (
            <span
              style={{
                color: activeMenu === "financial"
                  ? (item.categoryColor || "#666")
                  : "#64748b",
              }}
              className="transition-transform duration-200"
            >
              <item.icon size={16} />
            </span>
          )}
          <span>{item.label}</span>
        </div>
        {item.shortcut && (
          <span className={`text-xs ${darkMode ? "text-gray-400" : "text-gray-500"}`}>
            {item.shortcut}
          </span>
        )}
      </button>
    );
  };

  return (
    <div className="relative bg-[#a5c9b7]">
      <Navbar darkMode={darkMode} setDarkMode={setDarkMode} workspaceLabel={workspaceLabel} />

      <div className={`relative z-50 flex min-h-[22px] items-center overflow-visible ${darkMode ? "bg-gray-800" : "bg-[#0B3B2E]"}`}>
        <StartMenu darkMode={darkMode} variant="header" />

        {mainMenuItems.map((item) => (
          <div key={item.id} className="relative group">
            <button
              onClick={() => {
                setActiveMenu(activeMenu === item.id ? null : item.id);
              }}
              className={`whitespace-nowrap px-2 py-1 text-[11px] font-semibold text-white transition-colors sm:px-2.5 sm:text-xs ${
                activeMenu === item.id
                  ? darkMode
                    ? "bg-gray-700 text-white"
                    : "bg-white/15 text-white"
                  : darkMode
                    ? "text-gray-300 hover:bg-gray-700 hover:text-white"
                    : "text-gray-100 hover:bg-emerald-700 hover:text-white"
              }`}
            >
              {item.label}
            </button>

            {activeMenu === item.id && item.submenu && (
              item.id === "help" ? (
                <HelpMegaPanel
                  darkMode={darkMode}
                  navigate={navigate}
                  onClose={() => setActiveMenu(null)}
                  activeCompany={activeCompanyContext}
                />
              ) : (
                <div
                  className={`absolute left-0 top-full mt-0 max-h-[70vh] w-56 overflow-visible shadow-lg z-[90] border ${
                    darkMode ? "bg-gray-800 border-gray-700" : "bg-white border-gray-200"
                  }`}
                >
                  {item.submenu.map((subItem, index) => (
                    <React.Fragment key={subItem.id || `submenu-${item.id}-${index}`}>
                      {renderMenuItem(subItem, index)}
                    </React.Fragment>
                  ))}
                </div>
              )
            )}
          </div>
        ))}

        <div className="flex-1" />

        {isHumanResourceWorkspace && (
        <div className="flex items-center space-x-1 px-1.5 py-0 text-[11px]">
          <button
            onClick={() => navigate("/hr/employees/new")}
            className={`flex items-center gap-1 rounded px-1.5 py-0.5 ${darkMode ? "hover:bg-gray-700 text-gray-300" : "hover:bg-gray-500 text-gray-200"}`}
            title="Add Employee"
          >
            <FaUserPlus className="xl:hidden shrink-0" aria-hidden="true" />
            <span className="hidden xl:inline">+ Employee</span>
          </button>
          <div className={`h-5 w-px ${darkMode ? "bg-gray-600" : "bg-gray-300"} mx-1`} />
          <button
            onClick={() => window.location.reload()}
            className={`rounded px-1.5 py-0.5 ${darkMode ? "hover:bg-gray-700 text-gray-300" : "hover:bg-gray-500 text-gray-200"}`}
            title="Refresh"
          >
            <FaRedoAlt aria-hidden="true" />
          </button>
          <button
            onClick={() => navigate("/hr/setup")}
            className={`rounded px-1.5 py-0.5 ${darkMode ? "hover:bg-gray-700 text-gray-300" : "hover:bg-gray-500 text-gray-200"}`}
            title="HR Setup"
          >
            <FaCog aria-hidden="true" />
          </button>
        </div>
        )}
        {isAccountsWorkspace && (
        <div className="flex items-center space-x-1 px-1.5 py-0 text-[11px]">
          <button
            onClick={() => navigate("/accounts/journals")}
            className={`flex items-center gap-1 rounded px-1.5 py-0.5 ${darkMode ? "hover:bg-gray-700 text-gray-300" : "hover:bg-gray-500 text-gray-200"}`}
            title="New Journal Entry"
          >
            <FaBook className="xl:hidden shrink-0" aria-hidden="true" />
            <span className="hidden xl:inline">+ Journal</span>
          </button>
          <button
            onClick={() => navigate("/accounts/payment-vouchers/new")}
            className={`flex items-center gap-1 rounded px-1.5 py-0.5 ${darkMode ? "hover:bg-gray-700 text-gray-300" : "hover:bg-gray-500 text-gray-200"}`}
            title="New Voucher"
          >
            <FaFileInvoice className="xl:hidden shrink-0" aria-hidden="true" />
            <span className="hidden xl:inline">+ Voucher</span>
          </button>
          <div className={`h-5 w-px ${darkMode ? "bg-gray-600" : "bg-gray-300"} mx-1`} />
          <button
            onClick={() => window.location.reload()}
            className={`rounded px-1.5 py-0.5 ${darkMode ? "hover:bg-gray-700 text-gray-300" : "hover:bg-gray-500 text-gray-200"}`}
            title="Refresh"
          >
            <FaRedoAlt aria-hidden="true" />
          </button>
        </div>
        )}
        {!isAccountsWorkspace && !isCarWashWorkspace && !isClientsWorkspace && !isLegalWorkspace && !isPropertySaleWorkspace && !isHumanResourceWorkspace && !isCommunicationsWorkspace && !isInventoryWorkspace && !isCompanySetupWorkspace && !isSystemAdminWorkspace && (
        <div className="flex items-center space-x-1 px-1.5 py-0 text-[11px]">
          <button
            onClick={() => navigate("/tenant/new")}
            className={`flex items-center gap-1 rounded px-1.5 py-0.5 ${darkMode ? "hover:bg-gray-700 text-gray-300" : "hover:bg-gray-500 text-gray-200"}`}
            title={`New ${termTenant}`}
          >
            <FaUserPlus className="xl:hidden shrink-0" aria-hidden="true" />
            <span className="hidden xl:inline">+ {termTenant}</span>
          </button>
          <button
            onClick={() => navigate("/invoices/new")}
            className={`flex items-center gap-1 rounded px-1.5 py-0.5 ${darkMode ? "hover:bg-gray-700 text-gray-300" : "hover:bg-gray-500 text-gray-200"}`}
            title="New Invoice"
          >
            <FaFileInvoice className="xl:hidden shrink-0" aria-hidden="true" />
            <span className="hidden xl:inline">+ Invoice</span>
          </button>
          <button
            onClick={() => navigate("/receipts")}
            className={`flex items-center gap-1 rounded px-1.5 py-0.5 ${darkMode ? "hover:bg-gray-700 text-gray-300" : "hover:bg-gray-500 text-gray-200"}`}
            title="Receive Payment"
          >
            <FaReceipt className="xl:hidden shrink-0" aria-hidden="true" />
            <span className="hidden xl:inline">+ Payment</span>
          </button>
          <div className={`h-5 w-px ${darkMode ? "bg-gray-600" : "bg-gray-300"} mx-1`} />
          <button
            onClick={() => window.location.reload()}
            className={`rounded px-1.5 py-0.5 ${darkMode ? "hover:bg-gray-700 text-gray-300" : "hover:bg-gray-500 text-gray-200"}`}
            title="Refresh"
          >
            <FaRedoAlt aria-hidden="true" />
          </button>
        </div>
        )}
        <button
          onClick={() => {
            const settingsRoutes = {
              carwash:          "/settings?tab=cwOperations",
              inventory:        "/settings?tab=invPOSSettings",
              "human-resource": "/hr/setup",
              "property-sale":  "/settings?tab=saleStages",
            };
            navigate(settingsRoutes[currentWorkspace] ?? "/settings");
          }}
          className={`rounded px-1.5 py-0.5 ${darkMode ? "hover:bg-gray-700 text-gray-300" : "hover:bg-gray-500 text-gray-200"}`}
          title="Operational Settings"
        >
          <FaCog aria-hidden="true" />
        </button>
      </div>

      {activeMenu && (
        <div
          className="fixed inset-0 z-30"
          onClick={() => setActiveMenu(null)}
        />
      )}
    </div>
  );
});

export default DashboardLayout;
