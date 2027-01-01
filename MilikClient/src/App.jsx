import { lazy, Suspense, useEffect, useMemo, useRef } from "react";
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";
import ScrollToTop from "./components/common/ScrollToTop";
import { useDispatch, useSelector } from "react-redux";
import { clearCurrentCompany, getCompanySuccess, setCurrentCompany } from "./redux/companiesRedux";
import { initializeAuth, tokenRefreshed, logoutSuccess } from "./redux/authSlice";
import { getAccessibleCompanies, refreshAccessToken } from "./redux/apiCalls";
import { refreshCompanySettings } from "./redux/companySettingsRedux";
import useInactivityLogout from "./hooks/useInactivityLogout";
import useAppUpdate from "./hooks/useAppUpdate";
import { clearClientSessionStorage } from "./utils/sessionCleanup";
import { hasSessionTimedOut, getLastActivityAt, getEffectiveInactivityTimeoutMs, SIGNOUT_BROADCAST_KEY, notifyServerLogout } from "./utils/sessionTimeout";
import "./App.css";
import { checkUserModuleAccess, hasCompanyPermission } from "./utils/permissions";
import { moduleLandingRoute } from "./utils/moduleLanding";
import { selectCurrentUser, selectCurrentCompany } from "./redux/selectors";
import { SettingsSync, onSettingsChanged } from "./utils/settingsSync";
import { GL_ACCESS_MODULES, hasAnyCompanyModule, hasCompanyModule, isPropertyManagerCompany, isSelfManagingLandlordCompany } from "./utils/companyModules";
import { ConfirmProvider } from "./context/ConfirmContext";
import { ESSContextProvider } from "./context/ESSContext";
import { LandlordPortalContextProvider } from "./context/LandlordPortalContext";
import ErrorBoundary from "./components/common/ErrorBoundary";
import MilikLoader from "./components/common/MilikLoader";
import StepUpPrompt from "./components/common/StepUpPrompt";
import ViewAsBanner from "./components/common/ViewAsBanner";
import { hadSignedInSessionThisPageLoad } from "./utils/sessionMemory";

// ─── Page loader shown while lazy chunks are downloading ─────────────────────
const PageLoader = () => <MilikLoader size="lg" fullscreen />;

// ─── Lazy page imports ────────────────────────────────────────────────────────
// Persistent chrome for in-app routes (see components/Layout/AppShell.jsx)
const AppShell          = lazy(() => import("./components/Layout/AppShell"));

// Public / auth
const NotFound          = lazy(() => import("./pages/NotFound/NotFound"));
const Home              = lazy(() => import("./site/pages/Home"));
const SitePricing       = lazy(() => import("./site/pages/Pricing"));
const SiteContact       = lazy(() => import("./site/pages/Contact"));
const SiteThankYou      = lazy(() => import("./site/pages/ThankYou"));
const RentalListings    = lazy(() => import("./pages/Listings/RentalListings"));
const PrivacyPolicy     = lazy(() => import("./pages/Public/PrivacyPolicy"));
// Module landing pages (public, SEO-indexed)
const ProductPage       = lazy(() => import("./site/pages/Product"));
const SolutionPage      = lazy(() => import("./site/pages/Solution"));
const BlogIndex         = lazy(() => import("./site/pages/Blog"));
const BlogPost          = lazy(() => import("./site/pages/BlogPost"));
const Login             = lazy(() => import("./pages/Login/Login"));
const FirstTimePassword = lazy(() => import("./pages/Login/FirstTimePassword"));

// ESS Portal
const ESSLogin      = lazy(() => import("./pages/ESS/ESSLogin"));
const ESSLayout     = lazy(() => import("./pages/ESS/ESSLayout"));
const ESSDashboard  = lazy(() => import("./pages/ESS/ESSDashboard"));
const ESSPayslips   = lazy(() => import("./pages/ESS/ESSPayslips"));
const ESSLeave      = lazy(() => import("./pages/ESS/ESSLeave"));
const ESSAttendance = lazy(() => import("./pages/ESS/ESSAttendance"));
const ESSLetters    = lazy(() => import("./pages/ESS/ESSLetters"));
const ESSProfile      = lazy(() => import("./pages/ESS/ESSProfile"));
const ESSAppraisals   = lazy(() => import("./pages/ESS/ESSAppraisals"));

// Landlord Portal
const LandlordPortalLogin      = lazy(() => import("./pages/LandlordPortal/LandlordPortalLogin"));
const LandlordPortalLayout     = lazy(() => import("./pages/LandlordPortal/LandlordPortalLayout"));
const LandlordPortalStatements = lazy(() => import("./pages/LandlordPortal/LandlordPortalStatements"));
const LandlordPortalUnits      = lazy(() => import("./pages/LandlordPortal/LandlordPortalUnits"));
const LandlordPortalTenants    = lazy(() => import("./pages/LandlordPortal/LandlordPortalTenants"));

// Core
const ModulesDashboard  = lazy(() => import("./pages/moduleDashboard/ModulesDashboard"));
const Dashboard         = lazy(() => import("./pages/Dashboard/Dashboard"));
const MyAccount         = lazy(() => import("./pages/Account/MyAccount"));
const SmsManager        = lazy(() => import("./pages/Communications/SmsManager"));
const EmailManager      = lazy(() => import("./pages/Communications/EmailManager"));
const CompanySetupPage  = lazy(() => import("./pages/companySetup/CompanySetupPage"));
const PortalUsersPage   = lazy(() => import("./pages/companySetup/PortalUsersPage"));
const SystemSetupPage   = lazy(() => import("./pages/SystemSetup/SystemSetup"));
const AddCompanyWizard  = lazy(() => import("./pages/SystemSetup/AddCompanyWizard"));
const AddUserPage       = lazy(() => import("./pages/SystemSetup/AddUsers"));
const CompanyUsers      = lazy(() => import("./pages/Users/CompanyUsers"));
const AccessReport      = lazy(() => import("./pages/Users/AccessReport"));
const CompanySettings   = lazy(() => import("./pages/SystemSetup/CompanySettings"));

// Landlords
const Landlords                      = lazy(() => import("./pages/Landlord/Landlord"));
const AddLandlord                    = lazy(() => import("./components/Landlord/AddLandlord"));
const LandlordPayments               = lazy(() => import("./pages/Landlord/LandlordPayments"));
const LandlordPaymentHistory         = lazy(() => import("./pages/Landlord/LandlordPaymentHistory"));
const LandlordReceipts               = lazy(() => import("./pages/Landlord/LandlordReceipts"));
const LandlordCommissionsStatement   = lazy(() => import("./pages/Landlord/LandlordCommissionsStatement"));
const LandlordStandingOrders         = lazy(() => import("./pages/Landlord/LandlordStandingOrders"));
const LandlordAdvancements           = lazy(() => import("./pages/Landlord/LandlordAdvancements"));
const AddLandlordAdvancement         = lazy(() => import("./pages/Landlord/AddLandlordAdvancement"));
const ProcessedStatements            = lazy(() => import("./pages/Landlord/ProcessedStatements"));
const ManagementFeeInvoices          = lazy(() => import("./pages/Landlord/ManagementFeeInvoices"));
const LandlordStatementAllocations   = lazy(() => import("./pages/Admin/LandlordStatementAllocations"));

// Properties & Units
const Properties                  = lazy(() => import("./pages/Properties/Properties"));
const Zones                       = lazy(() => import("./pages/Properties/Zones"));
const PropertyCommissionSettings  = lazy(() => import("./pages/Properties/PropertyCommissionSettings"));
const CommissionsList             = lazy(() => import("./pages/Properties/CommissionsList"));
const PropertyExpenses            = lazy(() => import("./pages/Properties/PropertyExpenses"));
const Units                       = lazy(() => import("./pages/Units/Units"));
const AddUnit                     = lazy(() => import("./components/Units/AddUnit"));
const AddProperty                 = lazy(() => import("./components/Properties/AddProperties"));
const EditProperty                = lazy(() => import("./components/Properties/EditProperties"));
const PropertyDetail              = lazy(() => import("./components/Properties/PropertyDetail"));
const PropertyLedger              = lazy(() => import("./pages/Properties/PropertyLedger"));

// Tenants
const Tenants             = lazy(() => import("./pages/Tenants/Tenants"));
const TerminatedTenants   = lazy(() => import("./pages/Tenants/TerminatedTenants"));
const AddTenant           = lazy(() => import("./pages/Tenants/AddTenant"));
const TenantStatement     = lazy(() => import("./pages/Tenants/TenantStatement"));
const RentalInvoices      = lazy(() => import("./pages/Tenants/RentalInvoices"));
const Receipts            = lazy(() => import("./pages/Tenants/Receipts"));
const BatchReceipts       = lazy(() => import("./pages/Tenants/BatchReceipts"));
const InvoiceNotes        = lazy(() => import("./pages/Tenants/InvoiceNotes"));
const LeaseFeeInvoices    = lazy(() => import("./pages/Tenants/LeaseFeeInvoices"));
const UtilityBills        = lazy(() => import("./pages/Tenants/UtilityBills"));
const AddReceipt          = lazy(() => import("./pages/Tenants/AddReceipt"));
const TenantDeposits      = lazy(() => import("./pages/Tenants/TenantDeposits"));
const TenantPrepayments   = lazy(() => import("./pages/Tenants/TenantPrepayments"));
const TakeOnBalances      = lazy(() => import("./pages/Tenants/TakeOnBalances"));
const TenantAgreements    = lazy(() => import("./pages/Tenants/TenantAgreements"));
const PmsMpesaNotifications   = lazy(() => import("./pages/Tenants/PmsMpesaNotifications"));
const CoopCollections         = lazy(() => import("./pages/Tenants/CoopCollections"));
const KcbCollections          = lazy(() => import("./pages/Tenants/KcbCollections"));
const EquityPaymentLinks      = lazy(() => import("./pages/Tenants/EquityPaymentLinks"));

// Lease / Vacants / Ops
const UnitTypesPage  = lazy(() => import("./pages/Lease/Lease"));
const Vacants        = lazy(() => import("./pages/Vacants/Vacants"));
const Maintenances   = lazy(() => import("./pages/Maintenances/Maintenances"));
const Inspections    = lazy(() => import("./pages/Inspections/Inspections"));
const MeterReadings  = lazy(() => import("./pages/Tools/MeterReadings"));
const LatePenalties  = lazy(() => import("./pages/Tools/LatePenalties"));

// Financial Accounts module
const AccountsDashboard     = lazy(() => import("./pages/Accounts/AccountsDashboard"));

// Financial
const PaymentVouchers       = lazy(() => import("./pages/Financial/PaymentVouchers"));
const PettyCash             = lazy(() => import("./pages/Financial/PettyCash"));
const PettyCashAccounts     = lazy(() => import("./pages/Financial/PettyCashAccounts"));
const ServiceProviders      = lazy(() => import("./pages/Financial/ServiceProviders"));
const ServiceProviderForm   = lazy(() => import("./pages/Financial/ServiceProviderForm"));
const ExpenseRequisition    = lazy(() => import("./pages/Financial/ExpenseRequisition"));
const ChartOfAccounts       = lazy(() => import("./pages/Financial/ChartOfAccounts"));
const CostCentres           = lazy(() => import("./pages/Financial/CostCentres"));
const LedgerAccountActivity = lazy(() => import("./pages/Financial/LedgerAccountActivity"));
const JournalEntries        = lazy(() => import("./pages/Financial/JournalEntries"));
const JournalEntryForm      = lazy(() => import("./pages/Financial/JournalEntryForm"));

// Reports
const RentalCollectionReport      = lazy(() => import("./pages/Reports/RentalCollectionReport"));
const PropertyIncomeSummaryReport = lazy(() => import("./pages/Reports/PropertyIncomeSummaryReport"));
const MRITaxSummaryReport         = lazy(() => import("./pages/Reports/MRITaxSummaryReport"));
const RentalInvoiceVATReport      = lazy(() => import("./pages/Reports/RentalInvoiceVATReport"));
const RentalAgedAnalysisReport    = lazy(() => import("./pages/Reports/RentalAgedAnalysisReport"));
const PaidBalanceReport           = lazy(() => import("./pages/Reports/PaidBalanceReport"));
const AgedAnalysisReport          = lazy(() => import("./pages/Reports/AgedAnalysisReport"));
const CommissionReports           = lazy(() => import("./pages/Reports/CommissionReports"));
const ZoneVacancyReport           = lazy(() => import("./pages/Reports/ZoneVacancyReport"));
const TrialBalanceReport          = lazy(() => import("./pages/Reports/TrialBalanceReport"));
const IncomeStatementReport       = lazy(() => import("./pages/Reports/IncomeStatementReport"));
const ProfitByTagReport           = lazy(() => import("./pages/Reports/ProfitByTagReport"));
const BalanceSheetReport          = lazy(() => import("./pages/Reports/BalanceSheetReport"));
const LiabilitySubledger          = lazy(() => import("./pages/Reports/LiabilitySubledger"));
const TaxReports                  = lazy(() => import("./pages/Reports/TaxReports"));
const CashFlowReport              = lazy(() => import("./pages/Reports/CashFlowReport"));
const ArrearsAgedAnalysis         = lazy(() => import("./pages/Reports/ArrearsAgedAnalysis"));
const PaymentAgedAnalysis         = lazy(() => import("./pages/Reports/PaymentAgedAnalysis"));
const BankReconciliation          = lazy(() => import("./pages/Accounts/BankReconciliation"));
const FixedAssets                 = lazy(() => import("./pages/Accounts/FixedAssets"));
const FixedAssetsDepreciation     = lazy(() => import("./pages/Accounts/FixedAssetsDepreciation"));
const BudgetVsActual              = lazy(() => import("./pages/Accounts/BudgetVsActual"));
const GLIntegrityReport           = lazy(() => import("./pages/Accounts/GLIntegrityReport"));
const AccountingPeriods           = lazy(() => import("./pages/Financial/AccountingPeriods"));
const VatRemittance               = lazy(() => import("./pages/Financial/VatRemittance"));
const WhtRemittance               = lazy(() => import("./pages/Financial/WhtRemittance"));
const FinancialRatiosDashboard    = lazy(() => import("./pages/Reports/FinancialRatiosDashboard"));

// Help
const SupportDocumentation = lazy(() => import("./pages/Help/SupportDocumentation"));
const AboutMilik           = lazy(() => import("./pages/Help/AboutMilik"));

// Car Wash module
const CarWashDashboard      = lazy(() => import("./pages/CarWash/CarWashDashboard"));
const CarWashJobs           = lazy(() => import("./pages/CarWash/CarWashJobs"));
const CarWashWashboard      = lazy(() => import("./pages/CarWash/CarWashWashboard"));
const CarWashAddJob         = lazy(() => import("./pages/CarWash/CarWashAddJob"));
const CarWashAccounts       = lazy(() => import("./pages/CarWash/CarWashAccounts"));
const CarWashCustomers       = lazy(() => import("./pages/CarWash/CarWashCustomers"));
const CarWashOpeningBalances  = lazy(() => import("./pages/CarWash/CarWashOpeningBalances"));
const CarWashCreditBalances   = lazy(() => import("./pages/CarWash/CarWashCreditBalances"));
const CarWashServices       = lazy(() => import("./pages/CarWash/CarWashServices"));
const CarWashPayments       = lazy(() => import("./pages/CarWash/CarWashPayments"));
const CarWashDeposits       = lazy(() => import("./pages/CarWash/CarWashDeposits"));
const CarWashExpenses       = lazy(() => import("./pages/CarWash/CarWashExpenses"));
const CarWashCashbooks      = lazy(() => import("./pages/CarWash/CarWashCashbooks"));
const CarWashStaff          = lazy(() => import("./pages/CarWash/CarWashStaff"));
const CarWashReports        = lazy(() => import("./pages/CarWash/CarWashReports"));
const CarWashServiceReport  = lazy(() => import("./pages/CarWash/CarWashServiceReport"));
const CarWashStaffReport    = lazy(() => import("./pages/CarWash/CarWashStaffReport"));
const CarWashExpensesReport = lazy(() => import("./pages/CarWash/CarWashExpensesReport"));
const CarWashCommissions         = lazy(() => import("./pages/CarWash/CarWashCommissions"));
const CarWashCommissionPayouts   = lazy(() => import("./pages/CarWash/CarWashCommissionPayouts"));
const CarWashCommissionRules     = lazy(() => import("./pages/CarWash/CarWashCommissionRules"));
const CarWashStaffSavings        = lazy(() => import("./pages/CarWash/CarWashStaffSavings"));
const CarWashStaffDamages        = lazy(() => import("./pages/CarWash/CarWashStaffDamages"));
const CarWashLoyalty             = lazy(() => import("./pages/CarWash/CarWashLoyalty"));
const CarWashBranches       = lazy(() => import("./pages/CarWash/CarWashBranches"));
const CarWashMpesaNotifications  = lazy(() => import("./pages/CarWash/CarWashMpesaNotifications"));
const CarWashQueueDisplay        = lazy(() => import("./pages/CarWash/CarWashQueueDisplay"));

// Inventory & POS module
const InventoryDashboard    = lazy(() => import("./pages/Inventory/InventoryDashboard"));
const InvLocations          = lazy(() => import("./pages/Inventory/InvLocations"));
const InvCategories         = lazy(() => import("./pages/Inventory/InvCategories"));
const InvProducts           = lazy(() => import("./pages/Inventory/InvProducts"));
const InvSuppliers          = lazy(() => import("./pages/Inventory/InvSuppliers"));
const InvPurchaseOrders     = lazy(() => import("./pages/Inventory/InvPurchaseOrders"));
const InvStockTransfers     = lazy(() => import("./pages/Inventory/InvStockTransfers"));
const InvStockMovements     = lazy(() => import("./pages/Inventory/InvStockMovements"));
const InvStockAdjustments  = lazy(() => import("./pages/Inventory/InvStockAdjustments"));
const InvStockTakes        = lazy(() => import("./pages/Inventory/InvStockTakes"));
const InvStockValuation    = lazy(() => import("./pages/Inventory/InvStockValuation"));
const InvLowStock          = lazy(() => import("./pages/Inventory/InvLowStock"));
const InvExpiringStock     = lazy(() => import("./pages/Inventory/InvExpiringStock"));
const InvTills              = lazy(() => import("./pages/Inventory/InvTills"));
const InvEtimsSettings      = lazy(() => import("./pages/Inventory/InvEtimsSettings"));
const InvSerials            = lazy(() => import("./pages/Inventory/InvSerials"));
const POSPins               = lazy(() => import("./pages/Inventory/POSPins"));
const POSTerminal           = lazy(() => import("./pages/Inventory/POSTerminal"));
const POSSalesHistory       = lazy(() => import("./pages/Inventory/POSSalesHistory"));
const POSReturns            = lazy(() => import("./pages/Inventory/POSReturns"));
const InvCreditCustomers    = lazy(() => import("./pages/Inventory/InvCreditCustomers"));
const InvTillShortages      = lazy(() => import("./pages/Inventory/InvTillShortages"));
const InvCreditStatement    = lazy(() => import("./pages/Inventory/InvCreditStatement"));
const InvSupplierForm       = lazy(() => import("./pages/Inventory/InvSupplierForm"));
const InvProductForm        = lazy(() => import("./pages/Inventory/InvProductForm"));
const InvPurchaseOrderForm  = lazy(() => import("./pages/Inventory/InvPurchaseOrderForm"));
const InvStockEntryForm     = lazy(() => import("./pages/Inventory/InvStockEntryForm"));
const POSSessions           = lazy(() => import("./pages/Inventory/POSSessions"));
const InvTaxGroups          = lazy(() => import("./pages/Inventory/InvTaxGroups"));
const InvUnitsOfMeasure     = lazy(() => import("./pages/Inventory/InvUnitsOfMeasure"));
const InvCostTypes          = lazy(() => import("./pages/Inventory/InvCostTypes"));
const InvReceiveGoods       = lazy(() => import("./pages/Inventory/InvReceiveGoods"));
const InvSupplierStatement  = lazy(() => import("./pages/Inventory/InvSupplierStatement"));
const InvPaymentMethods     = lazy(() => import("./pages/Inventory/InvPaymentMethods"));

// HR module
const HRFinancials       = lazy(() => import("./pages/HR/HRFinancials"));
const HRDashboard        = lazy(() => import("./pages/HR/HRDashboard"));
const HREmployees        = lazy(() => import("./pages/HR/Employees"));
const HRAddEmployee      = lazy(() => import("./pages/HR/AddEmployee"));
const HREmployeeProfile  = lazy(() => import("./pages/HR/EmployeeProfile"));
const HRSetup            = lazy(() => import("./pages/HR/HRSetup"));
const HRLeaveApplications  = lazy(() => import("./pages/HR/LeaveApplications"));
const HRLeaveTypes         = lazy(() => import("./pages/HR/LeaveTypes"));
const HRPayrollPeriods      = lazy(() => import("./pages/HR/PayrollPeriods"));
const HRPayrollPeriodDetail = lazy(() => import("./pages/HR/PayrollPeriodDetail"));
const HRPayslip             = lazy(() => import("./pages/HR/Payslip"));
const HRReportHeadcount     = lazy(() => import("./pages/HR/HRReportHeadcount"));
const HRReportPayroll       = lazy(() => import("./pages/HR/HRReportPayroll"));
const HRReportLeave         = lazy(() => import("./pages/HR/HRReportLeave"));
const HRReportP9            = lazy(() => import("./pages/HR/HRReportP9"));
const HRLeaveBalances       = lazy(() => import("./pages/HR/LeaveBalances"));
const HRStatutoryDeductions = lazy(() => import("./pages/HR/StatutoryDeductions"));
const HRKpiLibrary          = lazy(() => import("./pages/HR/KpiLibrary"));
const HRAppraisalCycles     = lazy(() => import("./pages/HR/AppraisalCycles"));
const HRAppraisals          = lazy(() => import("./pages/HR/Appraisals"));
const HRPayrollRegister     = lazy(() => import("./pages/HR/HRPayrollRegister"));
const HRRemittance          = lazy(() => import("./pages/HR/HRRemittance"));
const HRLetters             = lazy(() => import("./pages/HR/HRLetters"));
const HRAttendance          = lazy(() => import("./pages/HR/HRAttendance"));
const HRReportAttendance    = lazy(() => import("./pages/HR/HRReportAttendance"));

// Property Sale module
const PropertySaleDashboard = lazy(() => import("./pages/PropertySale/PropertySaleDashboard"));
const SaleListings          = lazy(() => import("./pages/PropertySale/SaleListings"));
const SaleProjects          = lazy(() => import("./pages/PropertySale/SaleProjects"));
const SaleProjectDetail     = lazy(() => import("./pages/PropertySale/SaleProjectDetail"));
const SaleProjectForm       = lazy(() => import("./pages/PropertySale/SaleProjectForm"));
const SaleListingForm       = lazy(() => import("./pages/PropertySale/SaleListingForm"));
const SaleDealForm          = lazy(() => import("./pages/PropertySale/SaleDealForm"));
const SaleBuyerForm         = lazy(() => import("./pages/PropertySale/SaleBuyerForm"));
const SaleOwnerForm         = lazy(() => import("./pages/PropertySale/SaleOwnerForm"));
const SaleAgentForm         = lazy(() => import("./pages/PropertySale/SaleAgentForm"));
const SaleUnits             = lazy(() => import("./pages/PropertySale/SaleUnits"));
const SaleAvailabilitySearch = lazy(() => import("./pages/PropertySale/SaleAvailabilitySearch"));
const SaleBuyers            = lazy(() => import("./pages/PropertySale/SaleBuyers"));
const SaleAgents            = lazy(() => import("./pages/PropertySale/SaleAgents"));
const SaleOwners            = lazy(() => import("./pages/PropertySale/SaleOwners"));
const SaleOwnerStatements   = lazy(() => import("./pages/PropertySale/SaleOwnerStatements"));
const SaleOwnerStatementsApproved = lazy(() => import("./pages/PropertySale/SaleOwnerStatementsApproved"));
const SaleOwnerPayouts      = lazy(() => import("./pages/PropertySale/SaleOwnerPayouts"));
const SaleAdvocates         = lazy(() => import("./pages/PropertySale/SaleAdvocates"));
const SaleAdvocateRemittances = lazy(() => import("./pages/PropertySale/SaleAdvocateRemittances"));
const SaleAdvocateRechargeHistory = lazy(() => import("./pages/PropertySale/SaleAdvocateRechargeHistory"));
const SaleOffers            = lazy(() => import("./pages/PropertySale/SaleOffers"));
const SaleDeals             = lazy(() => import("./pages/PropertySale/SaleDeals"));
const SalePayments          = lazy(() => import("./pages/PropertySale/SalePayments"));
const SaleCommissions       = lazy(() => import("./pages/PropertySale/SaleCommissions"));
const SaleAgencyCommissions = lazy(() => import("./pages/PropertySale/SaleAgencyCommissions"));
const SaleCommissionPayouts = lazy(() => import("./pages/PropertySale/SaleCommissionPayouts"));
const SaleCommissionReceipts = lazy(() => import("./pages/PropertySale/SaleCommissionReceipts"));
const SaleCommissionReceivable = lazy(() => import("./pages/PropertySale/SaleCommissionReceivable"));
const SaleDepositsPending   = lazy(() => import("./pages/PropertySale/SaleDepositsPending"));
const SaleCommissionEarnedVsReceived = lazy(() => import("./pages/PropertySale/SaleCommissionEarnedVsReceived"));
const SaleReports           = lazy(() => import("./pages/PropertySale/SaleReports"));
const SaleReportsHub        = lazy(() => import("./pages/PropertySale/SaleReportsHub"));
const SaleMonthlyDetail     = lazy(() => import("./pages/PropertySale/SaleMonthlyDetail"));
const SaleLeads                  = lazy(() => import("./pages/PropertySale/SaleLeads"));
const SaleActivities             = lazy(() => import("./pages/PropertySale/SaleActivities"));
const SalePaymentReceipt         = lazy(() => import("./pages/PropertySale/SalePaymentReceipt"));
const SaleDealStatement          = lazy(() => import("./pages/PropertySale/SaleDealStatement"));
const SaleCommissionStatement    = lazy(() => import("./pages/PropertySale/SaleCommissionStatement"));
const SaleDealSummary            = lazy(() => import("./pages/PropertySale/SaleDealSummary"));
const SaleAgentPerformance       = lazy(() => import("./pages/PropertySale/SaleAgentPerformance"));
const SaleAgentsPerformance      = lazy(() => import("./pages/PropertySale/SaleAgentsPerformance"));
const SaleSchedule               = lazy(() => import("./pages/PropertySale/SaleSchedule"));
const SaleInvoices               = lazy(() => import("./pages/PropertySale/SaleInvoices"));
const SaleCashFlow               = lazy(() => import("./pages/PropertySale/SaleCashFlow"));
const SaleConversionFunnel       = lazy(() => import("./pages/PropertySale/SaleConversionFunnel"));
const SaleTemplates              = lazy(() => import("./pages/PropertySale/SaleTemplates"));

// Client Management module
const ClientsDashboard  = lazy(() => import("./pages/Clients/ClientsDashboard"));
const LegalDashboard    = lazy(() => import("./pages/Legal/LegalDashboard"));
const LegalSettings     = lazy(() => import("./pages/Legal/LegalSettings"));
const LegalMatters      = lazy(() => import("./pages/Legal/LegalMatters"));
const MatterForm        = lazy(() => import("./pages/Legal/MatterForm"));
const MatterDetail      = lazy(() => import("./pages/Legal/MatterDetail"));
const LegalConflicts    = lazy(() => import("./pages/Legal/LegalConflicts"));
const ConflictCheckRun  = lazy(() => import("./pages/Legal/ConflictCheckRun"));
const ClientsList       = lazy(() => import("./pages/Clients/ClientsList"));
const ClientDetail      = lazy(() => import("./pages/Clients/ClientDetail"));
const ClientsContracts  = lazy(() => import("./pages/Clients/ClientsContracts"));
const ClientsInvoices   = lazy(() => import("./pages/Clients/ClientsInvoices"));
const ClientForm            = lazy(() => import("./pages/Clients/ClientForm"));
const ClientReceipts        = lazy(() => import("./pages/Clients/ClientReceipts"));
const AddClientReceipt      = lazy(() => import("./pages/Clients/AddClientReceipt"));
const ClientMpesaUnmatched  = lazy(() => import("./pages/Clients/ClientMpesaUnmatched"));
const ClientWhtCertificates = lazy(() => import("./pages/Clients/ClientWhtCertificates"));
const ClientCollections     = lazy(() => import("./pages/Clients/ClientCollections"));
const ClientDunningSettings = lazy(() => import("./pages/Clients/ClientDunningSettings"));
const ClientReports         = lazy(() => import("./pages/Clients/ClientReports"));
const ClientEtimsSettings   = lazy(() => import("./pages/Clients/ClientEtimsSettings"));
const ContractForm          = lazy(() => import("./pages/Clients/ContractForm"));
const ContractDetail        = lazy(() => import("./pages/Clients/ContractDetail"));
const InvoiceForm           = lazy(() => import("./pages/Clients/InvoiceForm"));
const InvoiceDetail         = lazy(() => import("./pages/Clients/InvoiceDetail"));
const BillingRun            = lazy(() => import("./pages/Clients/BillingRun"));
const BillingRunHistory     = lazy(() => import("./pages/Clients/BillingRunHistory"));
const BillingSettings       = lazy(() => import("./pages/Clients/BillingSettings"));
const CreditNotes           = lazy(() => import("./pages/Clients/CreditNotes"));
const Quotes                = lazy(() => import("./pages/Clients/Quotes"));
const QuoteForm             = lazy(() => import("./pages/Clients/QuoteForm"));
const RevenueRecognition    = lazy(() => import("./pages/Clients/RevenueRecognition"));

// ─── Constants ────────────────────────────────────────────────────────────────
const EXTRA_SESSION_KEYS = ["milik_active_company_id"];

// ─── Helpers ──────────────────────────────────────────────────────────────────
const getStoredUser = () => {
  try {
    const raw = localStorage.getItem("milik_user");
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

const decodeTokenPayload = (token) => {
  try {
    if (!token || typeof token !== "string") return null;
    const [, payload] = token.split(".");
    if (!payload) return null;
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
    return JSON.parse(window.atob(padded));
  } catch {
    return null;
  }
};

const isTokenExpired = (token) => {
  const payload = decodeTokenPayload(token);
  if (!payload?.exp) return false;
  return Date.now() >= Number(payload.exp) * 1000;
};

// reason: "inactive" (idle too long while the page wasn't running — e.g. the computer slept) or
// "expired" (the login itself ran out). Recorded for the login page after the clear, which wipes
// sessionStorage; the last activity time is read before it is cleared.
const clearExpiredStoredSession = (reason = "expired") => {
  const lastActivityAt = getLastActivityAt();
  // Idle past the limit while the page wasn't open: the token itself is still valid, so revoke it
  // on the server too (read before the clear below removes it).
  if (reason === "inactive") notifyServerLogout();
  clearClientSessionStorage();
  EXTRA_SESSION_KEYS.forEach((key) => {
    try { localStorage.removeItem(key); } catch { /* ignore */ }
  });
  try {
    sessionStorage.setItem("milik_signout_notice", JSON.stringify({ reason, lastActivityAt: lastActivityAt || null }));
  } catch { /* storage blocked: no notice */ }
};

const getStoredAuthSession = () => {
  const token = localStorage.getItem("milik_token");
  if (!token) return { token: null, user: null };

  const user = getStoredUser();
  // Same limit as the page being opened (10 min, 60 on Car Wash), not always the longer one.
  if (hasSessionTimedOut(Date.now(), getEffectiveInactivityTimeoutMs(window.location.pathname))) {
    clearExpiredStoredSession("inactive");
    return { token: null, user: null };
  }
  if (isTokenExpired(token)) {
    clearExpiredStoredSession();
    return { token: null, user: null };
  }
  return { token, user };
};

const getResolvedAuthUser = (currentUser, storedSession = getStoredAuthSession()) =>
  currentUser || storedSession.user;

const getSignedOutRedirectPath = () => "/login";

// ─── Route guards ─────────────────────────────────────────────────────────────
// Single unified guard that replaces ProtectedRoute, CompanyModuleRoute,
// PermissionRoute, and CompanyModeRoute. Reads Redux state once per render.
//
// Props:
//   moduleKey   – company module key (string | string[]).
//                 Gates on: (a) module enabled for the company AND
//                           (b) user has at least view-only module-level access.
//   resource    – granular permission resource. When supplied, hasCompanyPermission
//                 runs the full check (module-level + granular + adminAccess).
//   action      – permission action (default "view").
//   companyMode – { allowLandlord?, allowManager?, allowOther?, fallback? }
//                 Replicates CompanyModeRoute behaviour inline.
//   fallback    – redirect when denied (default "/moduleDashboard").
//   allowMustChangePassword – set true only for /first-time-password itself.
function Guard({
  children,
  moduleKey   = null,
  resource    = null,
  action      = "view",
  companyMode = null,
  fallback    = "/moduleDashboard",
  allowMustChangePassword = false,
}) {
  const currentUser    = useSelector(selectCurrentUser);
  const currentCompany = useSelector(selectCurrentCompany);
  const { pathname } = useLocation();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const storedSession = useMemo(() => getStoredAuthSession(), []);
  const resolvedUser  = getResolvedAuthUser(currentUser, storedSession);

  // 1. Authentication
  if (!resolvedUser && !storedSession.token) {
    return <Navigate to={getSignedOutRedirectPath()} replace />;
  }

  // 2. Force password change
  if (
    !allowMustChangePassword &&
    resolvedUser?.mustChangePassword &&
    !resolvedUser?.isSystemAdmin &&
    !resolvedUser?.superAdminAccess
  ) {
    return <Navigate to="/first-time-password" replace />;
  }

  const activeCompany = currentCompany || resolvedUser?.company || null;

  // Super/sys admins bypass user permissions, but not the company's own setup: a module the company
  // doesn't have stays closed (switch it on in System Administration first). Mirrored in utils/pageAccess.js.
  if (resolvedUser?.isSystemAdmin || resolvedUser?.superAdminAccess) {
    if (moduleKey) {
      const enabled = Array.isArray(moduleKey)
        ? hasAnyCompanyModule(activeCompany, moduleKey)
        : hasCompanyModule(activeCompany, moduleKey);
      if (!enabled) return <Navigate to={fallback} replace />;
    }
    return children;
  }

  // 3. Company operating-mode gate (replaces CompanyModeRoute)
  if (companyMode) {
    const isLandlord = isSelfManagingLandlordCompany(activeCompany);
    const isManager  = isPropertyManagerCompany(activeCompany);
    const isOther    = !isLandlord && !isManager;
    const modeFallback = companyMode.fallback ?? "/dashboard";
    if (
      (isLandlord && companyMode.allowLandlord === false) ||
      (isManager  && companyMode.allowManager  === false) ||
      (isOther    && companyMode.allowOther    === false)
    ) {
      return <Navigate to={modeFallback} replace />;
    }
  }

  // 4. Company subscription check — is this module enabled for the company?
  if (moduleKey) {
    const enabled = Array.isArray(moduleKey)
      ? hasAnyCompanyModule(activeCompany, moduleKey)
      : hasCompanyModule(activeCompany, moduleKey);
    if (!enabled) return <Navigate to={fallback} replace />;
  }

  // 5. User-level access
  //    • With resource → hasCompanyPermission handles adminAccess + module-level +
  //      granular permissions in one call.
  //    • Without resource but with moduleKey → checkUserModuleAccess enforces
  //      moduleAccess != 'none', which is the check that was missing on dashboard
  //      routes and all HR / Property Sale routes.
  if (resource) {
    if (!hasCompanyPermission(resolvedUser, activeCompany, resource, action, moduleKey)) {
      // Refused this page but allowed others in the module (e.g. a cashier opening Inventory lands on
      // the till): go there instead of back to the module chooser.
      const landing = fallback === "/moduleDashboard" && typeof moduleKey === "string"
        ? moduleLandingRoute(resolvedUser, activeCompany, moduleKey, pathname)
        : null;
      return <Navigate to={landing || fallback} replace />;
    }
  } else if (moduleKey) {
    const key = Array.isArray(moduleKey) ? moduleKey[0] : moduleKey;
    if (!checkUserModuleAccess(resolvedUser, activeCompany, key)) {
      return <Navigate to={fallback} replace />;
    }
  }

  return children;
}

function ESSProtectedRoute({ children }) {
  const token = localStorage.getItem('ess_token');
  if (!token) return <Navigate to="/ess/login" replace />;
  return children;
}

function LandlordPortalProtectedRoute({ children }) {
  const token = localStorage.getItem('landlord_portal_token');
  if (!token) return <Navigate to="/landlord-portal/login" replace />;
  return children;
}

function SuperAdminRoute({ children }) {
  const currentUser = useSelector(selectCurrentUser);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const storedSession = useMemo(() => getStoredAuthSession(), []);
  const resolvedUser = getResolvedAuthUser(currentUser, storedSession);
  const isAuthenticated = Boolean(resolvedUser || storedSession.token);
  const canAccess = Boolean(resolvedUser?.isSystemAdmin || resolvedUser?.superAdminAccess);

  if (!isAuthenticated) return <Navigate to={getSignedOutRedirectPath()} replace />;
  return canAccess ? children : <Navigate to="/moduleDashboard" replace />;
}

function resolveDefaultAuthenticatedRoute(currentUser) {
  if (currentUser?.mustChangePassword && !currentUser?.isSystemAdmin && !currentUser?.superAdminAccess) {
    return "/first-time-password";
  }
  return "/moduleDashboard";
}

function PublicOnlyRoute({ children }) {
  const currentUser = useSelector(selectCurrentUser);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const storedSession = useMemo(() => getStoredAuthSession(), []);
  const resolvedUser = getResolvedAuthUser(currentUser, storedSession);
  const isAuthenticated = Boolean(resolvedUser || storedSession.token);
  // Reached after a sign-out in this same page load (any path: Navbar, expired or revoked session):
  // reload once so the next person starts with empty in-memory caches — see utils/sessionMemory.js.
  // Nothing is rendered first, so a sign-in notice waiting in sessionStorage survives for the
  // reloaded login page.
  const mustStartFresh = !isAuthenticated && hadSignedInSessionThisPageLoad();
  useEffect(() => {
    if (mustStartFresh) window.location.replace(`${window.location.pathname}${window.location.search}`);
  }, [mustStartFresh]);

  if (mustStartFresh) return null;
  if (!isAuthenticated) return children;
  return <Navigate to={resolveDefaultAuthenticatedRoute(resolvedUser)} replace />;
}

const PUBLIC_TITLE_PATHS = new Set(["/", "/login", "/property-management", "/car-wash", "/human-resources", "/inventory-pos", "/property-sales"]);

function AppDocumentTitleGuard() {
  const location = useLocation();
  useAppUpdate(); // a tab left open across a deploy moves to the new build at its next page change

  useEffect(() => {
    // Only reset to "MILIK" for authenticated app routes.
    // Public pages (landing, login, module pages) manage their own titles.
    if (!PUBLIC_TITLE_PATHS.has(location.pathname)) {
      document.title = "MILIK";
    }
  }, [location.pathname]);

  return null;
}

// Must live inside <BrowserRouter> (unlike App() itself, which renders it) — the hook calls
// useLocation() to re-derive the inactivity timeout from whichever route is currently active.
function AppInactivityGuard() {
  const { warningVisible, secondsLeft, staySignedIn } = useInactivityLogout();
  if (!warningVisible) return null;
  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-slate-950/50 px-4 backdrop-blur-[2px]">
      <div className="w-full max-w-sm border border-slate-200 bg-white shadow-2xl">
        <div className="border-b border-slate-200 bg-[#0B3B2E] px-4 py-3 text-white">
          <h2 className="text-sm font-extrabold uppercase tracking-wide">Still there?</h2>
        </div>
        <div className="px-4 py-4 text-sm text-slate-700">
          You've been inactive for a while. For your security, you'll be signed out in{" "}
          <span className="font-bold tabular-nums">{secondsLeft}s</span> unless you stay signed in.
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-200 px-4 py-3">
          <button
            type="button"
            onClick={staySignedIn}
            className="bg-[#0B3B2E] px-4 py-1.5 text-xs font-bold text-white hover:bg-[#0A3127]"
          >
            Stay signed in
          </button>
        </div>
      </div>
    </div>
  );
}

// Saved settings reach every open screen (and other Milik tabs) without a refresh — utils/settingsSync.js.
function AppSettingsSync() {
  const dispatch = useDispatch();
  const companyId = useSelector((state) => selectCurrentCompany(state)?._id || null);
  useEffect(() => {
    if (!companyId) return undefined;
    return onSettingsChanged("companySettings", () => dispatch(refreshCompanySettings(companyId)));
  }, [companyId, dispatch]);
  return <SettingsSync />;
}

function PublicEntryRoute() {
  const currentUser = useSelector(selectCurrentUser);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const storedSession = useMemo(() => getStoredAuthSession(), []);
  const resolvedUser = getResolvedAuthUser(currentUser, storedSession);
  const isAuthenticated = Boolean(resolvedUser || storedSession.token);

  if (isAuthenticated) return <Navigate to={resolveDefaultAuthenticatedRoute(resolvedUser)} replace />;
  return <Home />;
}

// Layout route for everything outside the app shell: switching company remounts the open page, so
// nothing loaded for the previous company survives the switch (AppShell does the same for its pages).
function CompanyKeyedOutlet() {
  const companyKey = useSelector((state) => String(selectCurrentCompany(state)?._id || "none"));
  return <Outlet key={companyKey} />;
}

// ─── App ──────────────────────────────────────────────────────────────────────
function App() {
  const dispatch = useDispatch();
  const currentUser = useSelector(selectCurrentUser);
  const token = useSelector((state) => state.auth.token);
  const currentCompany = useSelector(selectCurrentCompany);
  const isCompanySwitching = useSelector((state) => Boolean(state.company?.isSwitching));

  useEffect(() => {
    if (currentUser) return;
    const { token: storedToken, user: storedUser } = getStoredAuthSession();
    if (!storedToken || !storedUser) return;
    dispatch(initializeAuth({ user: storedUser, token: storedToken }));
  }, [currentUser, dispatch]);

  // Silent token refresh on mount — runs once per distinct token value, and only
  // when that token is actually close to expiring (server applies the same gate
  // independently — see REFRESH_ROTATION_WINDOW_MS in authController.js). The
  // backend rotates the token in place and immediately revokes the one it
  // replaces; calling this unconditionally on every page load meant every
  // browser refresh in any tab could invalidate the token every OTHER open tab
  // (or an in-flight request in the same tab) was still using, surfacing as a
  // spurious "logged out while actively using it". Skipping the call entirely
  // while the token still has most of its life left removes that race for the
  // overwhelming majority of page loads instead of triggering it on every one.
  // If refresh succeeds the new token is stored in Redux + localStorage.
  // If it fails the existing 401 interceptor in requestMethods.js handles logout.
  const REFRESH_THRESHOLD_MS = 2 * 24 * 60 * 60 * 1000; // matches server's rotation window
  const lastRefreshAttemptTokenRef = useRef(null);
  useEffect(() => {
    if (!currentUser || !token) return;
    if (lastRefreshAttemptTokenRef.current === token) return;

    const payload = decodeTokenPayload(token);
    const msRemaining = payload?.exp ? Number(payload.exp) * 1000 - Date.now() : 0;
    if (msRemaining > REFRESH_THRESHOLD_MS) return; // plenty of life left — nothing to do yet

    lastRefreshAttemptTokenRef.current = token;

    refreshAccessToken().then((data) => {
      if (data?.token) {
        dispatch(tokenRefreshed(data.token));
        return;
      }

      // Refresh failed. A definitive rejection (token revoked/blacklisted server-side)
      // means the session can never recover even though its own exp claim may still
      // be in the future — log out immediately rather than leaving the user stuck in
      // a half-authenticated state that just repeats this same failed call on every
      // page reload. A transient failure (network blip, rate-limited) is NOT treated
      // as a logout signal — only the local exp-claim fallback applies there, so a
      // momentary hiccup doesn't force a perfectly valid session out.
      if (data?.definitivelyInvalid) {
        dispatch(logoutSuccess());
        return;
      }

      const storedToken = localStorage.getItem("milik_token");
      if (storedToken && isTokenExpired(storedToken)) {
        dispatch(logoutSuccess());
      }
    });
  }, [currentUser, token, dispatch]);

  // Cross-tab session sync. Redux state lives in each tab's own memory, so logging out
  // (or being force-logged-out) in one tab only clears localStorage there — sibling tabs
  // keep a stale token in memory and go on behaving as logged in until their next API
  // call 401s. Mirror both logout and silent-refresh token rotation across tabs instead.
  useEffect(() => {
    const handleStorageChange = (event) => {
      if (event.key !== "milik_token") return;
      if (!event.newValue) {
        // Why: the tab that timed out leaves its reason in localStorage (fresh = under a minute old);
        // otherwise someone signed out in another tab.
        let notice = JSON.stringify({ reason: "elsewhere" });
        try {
          const shared = localStorage.getItem(SIGNOUT_BROADCAST_KEY);
          if (shared && Date.now() - Number(JSON.parse(shared).at) < 60_000) notice = shared;
        } catch { /* ignore */ }
        clearClientSessionStorage();
        try { sessionStorage.setItem("milik_signout_notice", notice); } catch { /* ignore */ }
        dispatch(logoutSuccess());
        if (!window.location.pathname.startsWith("/login")) {
          window.location.replace("/login");
        }
        return;
      }
      if (event.newValue !== event.oldValue) {
        dispatch(tokenRefreshed(event.newValue));
      }
    };

    window.addEventListener("storage", handleStorageChange);
    return () => window.removeEventListener("storage", handleStorageChange);
  }, [dispatch]);

  useEffect(() => {
    let cancelled = false;

    const syncActiveCompany = async () => {
      if (isCompanySwitching) return;

      const resolvedUser = getResolvedAuthUser(currentUser, getStoredAuthSession());
      if (!resolvedUser) return;

      const isSystemAdmin = Boolean(resolvedUser?.isSystemAdmin || resolvedUser?.superAdminAccess);
      const currentCompanyId = String(currentCompany?._id || "");
      const userCompany = resolvedUser?.company?._id ? resolvedUser.company : null;
      const userCompanyId = String(userCompany?._id || "");
      const preferredCompanyId = String(localStorage.getItem("milik_active_company_id") || "");

      const applyCompany = (company) => {
        if (!company?._id || cancelled) return;
        dispatch(setCurrentCompany(company));
        dispatch(getCompanySuccess(company));
        localStorage.setItem("milik_active_company_id", company._id);
      };

      if (!isSystemAdmin && userCompanyId && (!preferredCompanyId || preferredCompanyId === userCompanyId)) {
        if (currentCompanyId !== userCompanyId) applyCompany(userCompany);
        else localStorage.setItem("milik_active_company_id", userCompanyId);
        return;
      }

      if (!isSystemAdmin && !preferredCompanyId && !userCompanyId) {
        if (currentCompanyId) {
          dispatch(clearCurrentCompany());
          localStorage.removeItem("milik_active_company_id");
        }
        return;
      }

      if (preferredCompanyId && currentCompanyId === preferredCompanyId) {
        localStorage.setItem("milik_active_company_id", preferredCompanyId);
        return;
      }

      try {
        const companies = await getAccessibleCompanies();
        if (cancelled) return;
        const availableCompanies = Array.isArray(companies) ? companies : [];
        const resolvedCompany =
          availableCompanies.find((c) => String(c?._id || "") === preferredCompanyId) ||
          availableCompanies.find((c) => String(c?._id || "") === userCompanyId) ||
          userCompany ||
          availableCompanies[0] ||
          null;
        if (resolvedCompany?._id) { applyCompany(resolvedCompany); return; }
      } catch (error) {
        console.error("Failed to rehydrate active company context:", error);
      }

      if (userCompanyId) { applyCompany(userCompany); return; }
      if (currentCompanyId) {
        dispatch(clearCurrentCompany());
        localStorage.removeItem("milik_active_company_id");
      }
    };

    syncActiveCompany();
    return () => { cancelled = true; };
  }, [currentUser, currentCompany?._id, dispatch, isCompanySwitching]);

  useEffect(() => {
    if (!currentCompany?._id) return;
    localStorage.setItem("milik_active_company_id", currentCompany._id);
    // Refresh from the server on every load (not just when nothing is stored) so terminology and other settings
    // changed elsewhere are picked up
    dispatch(refreshCompanySettings(currentCompany._id));
  }, [currentCompany?._id, dispatch]);

  return (
    <ESSContextProvider>
    <LandlordPortalContextProvider>
    <ConfirmProvider>
      <BrowserRouter>
        <ScrollToTop />
        <AppDocumentTitleGuard />
        <AppInactivityGuard />
        <AppSettingsSync />
        <StepUpPrompt />
        <ViewAsBanner />
        <ErrorBoundary>
        <Suspense fallback={<PageLoader />}>
          <Routes>
            {/* ── Outside the app shell: public pages, sign-in, portals, and in-app pages that bring their
                own full-screen chrome (module launcher, print views). Keyed by company like the shell page. */}
            <Route element={<CompanyKeyedOutlet />}>
              {/* ── Public display screens (no auth) ─────────────────────── */}
              <Route path="/display/carwash/:businessId" element={<CarWashQueueDisplay />} />
              <Route path="/listings/:businessId" element={<RentalListings />} />
              <Route path="/privacy" element={<PrivacyPolicy />} />

              {/* ── Public ────────────────────────────────────────────────── */}
              <Route path="/" element={<PublicEntryRoute />} />
              <Route path="/home" element={<Navigate to="/" replace />} />
              <Route path="/products/:slug" element={<ProductPage />} />
              <Route path="/solutions/:slug" element={<SolutionPage />} />
              <Route path="/pricing" element={<SitePricing />} />
              <Route path="/guides" element={<BlogIndex />} />
              <Route path="/guides/:slug" element={<BlogPost />} />
              <Route path="/contact" element={<SiteContact />} />
              <Route path="/thank-you" element={<SiteThankYou />} />
              <Route path="/demo" element={<Navigate to="/contact" replace />} />
              {/* Old module URLs — kept as redirects so nothing already indexed/linked 404s. */}
              <Route path="/property-management" element={<Navigate to="/products/property-management" replace />} />
              <Route path="/car-wash" element={<Navigate to="/products/car-wash-management" replace />} />
              <Route path="/human-resources" element={<Navigate to="/products/hr-payroll" replace />} />
              <Route path="/inventory-pos" element={<Navigate to="/products/inventory-pos" replace />} />
              <Route path="/property-sales" element={<Navigate to="/products/property-land-sales" replace />} />
              <Route path="/login" element={<PublicOnlyRoute><Login /></PublicOnlyRoute>} />
              {/* Backend super-admin creation route (/auth/super-admin) was disabled — always 410s now.
                  Super admin access is via the embedded Milik admin credentials at /login instead. */}
              <Route path="/setup-admin" element={<Navigate to="/login" replace />} />
              <Route path="/first-time-password" element={<Guard allowMustChangePassword><FirstTimePassword /></Guard>} />

              {/* ── Module launcher (own full-screen chrome) ─────────────── */}
              <Route path="/moduleDashboard" element={<Guard><ModulesDashboard /></Guard>} />

              {/* ── Property Sale print views (full-screen, no app chrome) ─ */}
              <Route path="/sale/payments/:id/receipt"         element={<Guard moduleKey="propertySale" resource="sale-payments"><SalePaymentReceipt /></Guard>} />
              <Route path="/sale/deals/:id/statement"          element={<Guard moduleKey="propertySale" resource="sale-deals"><SaleDealStatement /></Guard>} />
              <Route path="/sale/commissions/:id/statement"    element={<Guard moduleKey="propertySale" resource="sale-commissions"><SaleCommissionStatement /></Guard>} />
              <Route path="/sale/deals/:id/summary"            element={<Guard moduleKey="propertySale" resource="sale-deals"><SaleDealSummary /></Guard>} />
              <Route path="/sale/agents/:id/performance"       element={<Guard moduleKey="propertySale" resource="sale-agents"><SaleAgentPerformance /></Guard>} />

              {/* ── ESS Portal ───────────────────────────────────────────── */}
              <Route path="/ess/login" element={<ESSLogin />} />
              <Route path="/ess" element={<ESSProtectedRoute><ESSLayout /></ESSProtectedRoute>}>
                <Route index element={<Navigate to="/ess/dashboard" replace />} />
                <Route path="dashboard"  element={<ESSDashboard />} />
                <Route path="payslips"   element={<ESSPayslips />} />
                <Route path="leave"      element={<ESSLeave />} />
                <Route path="attendance" element={<ESSAttendance />} />
                <Route path="letters"     element={<ESSLetters />} />
                <Route path="appraisals" element={<ESSAppraisals />} />
                <Route path="profile"    element={<ESSProfile />} />
              </Route>

              {/* ── Landlord Portal ──────────────────────────────────────── */}
              <Route path="/landlord-portal/login" element={<LandlordPortalLogin />} />
              <Route path="/landlord-portal" element={<LandlordPortalProtectedRoute><LandlordPortalLayout /></LandlordPortalProtectedRoute>}>
                <Route index element={<Navigate to="/landlord-portal/statements" replace />} />
                <Route path="statements" element={<LandlordPortalStatements />} />
                <Route path="units"      element={<LandlordPortalUnits />} />
                <Route path="tenants"    element={<LandlordPortalTenants />} />
              </Route>

              <Route path="*" element={<NotFound />} />
            </Route>

            {/* ── App shell: the chrome mounts once and stays alive across navigations; only the page
                swaps. Every page below wraps itself in DashboardLayout, which renders just its content here. */}
            <Route element={<Guard><AppShell /></Guard>}>
              {/* ── Core dashboards ───────────────────────────────────────── */}
              <Route path="/dashboard"       element={<Guard moduleKey="propertyManagement"><Dashboard /></Guard>} />
              <Route path="/my-account"      element={<Guard><MyAccount /></Guard>} />
              <Route path="/communications/sms"   element={<Guard resource="communications"><SmsManager /></Guard>} />
              <Route path="/communications/email" element={<Guard resource="communications"><EmailManager /></Guard>} />

              {/* ── Financial Accounts module ─────────────────────────────── */}
              <Route path="/accounts" element={<Navigate to="/accounts/dashboard" replace />} />
              <Route path="/accounts/dashboard"                              element={<Guard moduleKey="accounts"><AccountsDashboard /></Guard>} />
              <Route path="/accounts/chart-of-accounts"                      element={<Guard moduleKey="accounts" resource="chartOfAccounts"><ChartOfAccounts /></Guard>} />
              <Route path="/accounts/chart-of-accounts/:accountId/activity"  element={<Guard moduleKey="accounts" resource="chartOfAccounts"><LedgerAccountActivity /></Guard>} />
              <Route path="/accounts/cost-centres"                           element={<Guard moduleKey="accounts" resource="costCentres"><CostCentres /></Guard>} />
              <Route path="/accounts/journals"                               element={<Guard moduleKey="accounts" resource="journals"><JournalEntries /></Guard>} />
              <Route path="/accounts/journals/new"                           element={<Guard moduleKey="accounts" resource="journals" action="create"><JournalEntryForm /></Guard>} />
              <Route path="/accounts/journals/:id"                           element={<Guard moduleKey="accounts" resource="journals"><JournalEntryForm /></Guard>} />
              <Route path="/accounts/payment-vouchers"                       element={<Guard moduleKey="accounts" resource="paymentVouchers"><PaymentVouchers /></Guard>} />
              <Route path="/accounts/payment-vouchers/new"                   element={<Guard moduleKey="accounts" resource="paymentVouchers"><PaymentVouchers /></Guard>} />
              <Route path="/accounts/petty-cash"                             element={<Guard moduleKey="accounts" resource="pettyCash"><PettyCash /></Guard>} />
              <Route path="/accounts/petty-cash/accounts"                    element={<Guard moduleKey="accounts" resource="pettyCash"><PettyCashAccounts /></Guard>} />
              <Route path="/accounts/expenses"                               element={<Guard moduleKey="accounts" resource="expenses"><ExpenseRequisition /></Guard>} />
              <Route path="/accounts/service-providers"                      element={<Guard moduleKey="accounts" resource="expenses"><ServiceProviders /></Guard>} />
              <Route path="/accounts/service-providers/new"                  element={<Guard moduleKey="accounts" resource="expenses" action="create"><ServiceProviderForm /></Guard>} />
              <Route path="/accounts/service-providers/:id/edit"             element={<Guard moduleKey="accounts" resource="expenses" action="update"><ServiceProviderForm /></Guard>} />
              <Route path="/accounts/trial-balance"                          element={<Guard moduleKey="accounts" resource="financialReports"><TrialBalanceReport /></Guard>} />
              <Route path="/accounts/income-statement"                       element={<Guard moduleKey="accounts" resource="financialReports"><IncomeStatementReport /></Guard>} />
              <Route path="/accounts/profit-by-tag"                          element={<Guard moduleKey="accounts" resource="financialReports"><ProfitByTagReport /></Guard>} />
              <Route path="/accounts/balance-sheet"                          element={<Guard moduleKey="accounts" resource="financialReports"><BalanceSheetReport /></Guard>} />
              <Route path="/accounts/liability-subledger"                    element={<Guard moduleKey="accounts" resource="financialReports"><LiabilitySubledger /></Guard>} />
              <Route path="/accounts/tax-reports"                            element={<Guard moduleKey="accounts" resource="financialReports"><TaxReports /></Guard>} />
              <Route path="/accounts/cash-flow"                              element={<Guard moduleKey="accounts" resource="financialReports"><CashFlowReport /></Guard>} />
              <Route path="/accounts/arrears-aged-analysis"                  element={<Guard moduleKey="accounts" resource="financialReports"><ArrearsAgedAnalysis /></Guard>} />
              <Route path="/accounts/payment-aged-analysis"                  element={<Guard moduleKey="accounts" resource="financialReports"><PaymentAgedAnalysis /></Guard>} />
              <Route path="/accounts/bank-reconciliation"                    element={<Guard moduleKey="accounts" resource="bankReconciliation"><BankReconciliation /></Guard>} />
              <Route path="/accounts/fixed-assets"                           element={<Guard moduleKey="accounts" resource="fixedAssets"><FixedAssets /></Guard>} />
              <Route path="/accounts/fixed-assets/depreciation"              element={<Guard moduleKey="accounts" resource="fixedAssets" action="depreciate"><FixedAssetsDepreciation /></Guard>} />
              <Route path="/accounts/budget"                                 element={<Guard moduleKey="accounts" resource="budgets"><BudgetVsActual /></Guard>} />
              <Route path="/accounts/budget/analysis"                        element={<Guard moduleKey="accounts" resource="budgets"><BudgetVsActual /></Guard>} />
              {/* Retired — Service Providers now carries the Outstanding column, statement drill-down and
                  opening-balance flow this page used to duplicate, reading the same backend data. */}
              <Route path="/accounts/creditor-ledger"                        element={<Navigate to="/accounts/service-providers" replace />} />
              <Route path="/accounts/gl-integrity"                           element={<Guard moduleKey="accounts" resource="financialReports"><GLIntegrityReport /></Guard>} />
              <Route path="/accounts/vat-remittance"                         element={<Guard moduleKey="accounts" resource="financialReports"><VatRemittance /></Guard>} />
              <Route path="/accounts/wht-remittance"                         element={<Guard moduleKey="accounts" resource="financialReports"><WhtRemittance /></Guard>} />
              <Route path="/accounts/accounting-periods"                     element={<Guard moduleKey="accounts"><AccountingPeriods /></Guard>} />
              <Route path="/accounts/year-end-close"                         element={<Guard moduleKey="accounts"><AccountingPeriods /></Guard>} />
              <Route path="/accounts/financial-ratios"                       element={<Guard moduleKey="accounts"><FinancialRatiosDashboard /></Guard>} />

              {/* ── Car Wash module ───────────────────────────────────────── */}
              {/* Dashboard falls back to /carwash/jobs so users without dashboard access don't get ejected from the module */}
              <Route path="/carwash/dashboard"                  element={<Guard moduleKey="carwash" resource="carwash-dashboard"><CarWashDashboard /></Guard>} />
              <Route path="/carwash/jobs"                       element={<Guard moduleKey="carwash" resource="carwash-jobs"><CarWashJobs /></Guard>} />
              <Route path="/carwash/washboard"                  element={<Guard moduleKey="carwash" resource="carwash-jobs"><CarWashWashboard /></Guard>} />
              <Route path="/carwash/jobs/new"                   element={<Guard moduleKey="carwash" resource="carwash-jobs" action="create"><CarWashAddJob /></Guard>} />
              <Route path="/carwash/jobs/:id/edit"              element={<Guard moduleKey="carwash" resource="carwash-jobs" action="update"><CarWashAddJob /></Guard>} />
              <Route path="/carwash/customers"                    element={<Guard moduleKey="carwash" resource="carwash-loyalty"><CarWashCustomers /></Guard>} />
              <Route path="/carwash/customers/opening-balances"  element={<Guard moduleKey="carwash" resource="carwash-loyalty"><CarWashOpeningBalances /></Guard>} />
              <Route path="/carwash/customers/credit-balances"   element={<Guard moduleKey="carwash" resource="carwash-loyalty"><CarWashCreditBalances /></Guard>} />
              <Route path="/carwash/accounts"                   element={<Guard moduleKey="carwash" resource="carwash-payments"><CarWashAccounts /></Guard>} />
              <Route path="/carwash/services"                   element={<Guard moduleKey="carwash" resource="carwash-services"><CarWashServices /></Guard>} />
              <Route path="/carwash/payments"                   element={<Guard moduleKey="carwash" resource="carwash-payments"><CarWashPayments /></Guard>} />
              <Route path="/carwash/deposits"                   element={<Guard moduleKey="carwash" resource="carwash-deposits"><CarWashDeposits /></Guard>} />
              <Route path="/carwash/expenses"                   element={<Guard moduleKey="carwash" resource="carwash-expenses"><CarWashExpenses /></Guard>} />
              <Route path="/carwash/cashbooks"                  element={<Guard moduleKey={GL_ACCESS_MODULES} resource="chartOfAccounts"><CarWashCashbooks /></Guard>} />
              <Route path="/carwash/chart-of-accounts"          element={<Guard moduleKey={GL_ACCESS_MODULES} resource="chartOfAccounts"><ChartOfAccounts /></Guard>} />
              <Route path="/carwash/chart-of-accounts/:accountId/activity" element={<Guard moduleKey="carwash" resource="chartOfAccounts"><LedgerAccountActivity /></Guard>} />
              <Route path="/carwash/staff"                      element={<Guard moduleKey="carwash" resource="carwash-staff"><CarWashStaff /></Guard>} />
              <Route path="/carwash/reports"                    element={<Guard moduleKey="carwash" resource="carwash-reports"><CarWashReports /></Guard>} />
              <Route path="/carwash/reports/services"           element={<Guard moduleKey="carwash" resource="carwash-reports"><CarWashServiceReport /></Guard>} />
              <Route path="/carwash/reports/staff"              element={<Guard moduleKey="carwash" resource="carwash-reports"><CarWashStaffReport /></Guard>} />
              <Route path="/carwash/reports/expenses"           element={<Guard moduleKey="carwash" resource="carwash-reports"><CarWashExpensesReport /></Guard>} />
              <Route path="/carwash/commissions"                element={<Guard moduleKey="carwash" resource="carwash-commissions"><CarWashCommissions /></Guard>} />
              <Route path="/carwash/commissions/payouts"        element={<Guard moduleKey="carwash" resource="carwash-commissions"><CarWashCommissionPayouts /></Guard>} />
              <Route path="/carwash/commissions/rules"          element={<Guard moduleKey="carwash" resource="carwash-commissions"><CarWashCommissionRules /></Guard>} />
              <Route path="/carwash/commissions/savings"        element={<Guard moduleKey="carwash" resource="carwash-commissions"><CarWashStaffSavings /></Guard>} />
              <Route path="/carwash/commissions/damages"        element={<Guard moduleKey="carwash" resource="carwash-commissions"><CarWashStaffDamages /></Guard>} />
              <Route path="/carwash/loyalty"                    element={<Guard moduleKey="carwash" resource="carwash-loyalty"><CarWashLoyalty /></Guard>} />
              <Route path="/carwash/branches"                   element={<Guard moduleKey="carwash" resource="carwash-branches"><CarWashBranches /></Guard>} />
              <Route path="/carwash/mpesa-notifications"        element={<Guard moduleKey="carwash" resource="carwash-payments"><CarWashMpesaNotifications /></Guard>} />

              {/* ── Inventory & POS module ────────────────────────────────── */}
              <Route path="/inventory/dashboard"       element={<Guard moduleKey="inventory" resource="inv-dashboard"><InventoryDashboard /></Guard>} />
              <Route path="/inventory/locations"       element={<Guard moduleKey="inventory" resource="inv-locations"><InvLocations /></Guard>} />
              <Route path="/inventory/categories"      element={<Guard moduleKey="inventory" resource="inv-categories"><InvCategories /></Guard>} />
              <Route path="/inventory/products"        element={<Guard moduleKey="inventory" resource="inv-products"><InvProducts /></Guard>} />
              <Route path="/inventory/products/new"    element={<Guard moduleKey="inventory" resource="inv-products" action="create"><InvProductForm /></Guard>} />
              <Route path="/inventory/products/:id/edit" element={<Guard moduleKey="inventory" resource="inv-products" action="update"><InvProductForm /></Guard>} />
              <Route path="/inventory/suppliers"       element={<Guard moduleKey="inventory" resource="inv-suppliers"><InvSuppliers /></Guard>} />
              <Route path="/inventory/suppliers/new"   element={<Guard moduleKey="inventory" resource="inv-suppliers" action="manage"><InvSupplierForm /></Guard>} />
              <Route path="/inventory/suppliers/:id/statement" element={<Guard moduleKey="inventory" resource="inv-suppliers"><InvSupplierStatement /></Guard>} />
              <Route path="/inventory/suppliers/:id/edit" element={<Guard moduleKey="inventory" resource="inv-suppliers" action="manage"><InvSupplierForm /></Guard>} />
              <Route path="/inventory/purchase-orders" element={<Guard moduleKey="inventory" resource="inv-purchase-orders"><InvPurchaseOrders /></Guard>} />
              <Route path="/inventory/purchase-orders/new" element={<Guard moduleKey="inventory" resource="inv-purchase-orders" action="create"><InvPurchaseOrderForm /></Guard>} />
              <Route path="/inventory/purchase-orders/:id/receive" element={<Guard moduleKey="inventory" resource="inv-purchase-orders" action="receive"><InvReceiveGoods /></Guard>} />
              <Route path="/inventory/purchase-orders/:id/edit" element={<Guard moduleKey="inventory" resource="inv-purchase-orders" action="create"><InvPurchaseOrderForm /></Guard>} />
              <Route path="/inventory/transfers"       element={<Guard moduleKey="inventory" resource="inv-transfers"><InvStockTransfers /></Guard>} />
              <Route path="/inventory/stock-movements" element={<Guard moduleKey="inventory" resource="inv-stock"><InvStockMovements /></Guard>} />
              <Route path="/inventory/adjustments"     element={<Guard moduleKey="inventory" resource="inv-stock"><InvStockAdjustments /></Guard>} />
              <Route path="/inventory/adjustments/new" element={<Guard moduleKey="inventory" resource="inv-stock"><InvStockEntryForm /></Guard>} />
              <Route path="/inventory/stock-takes"     element={<Guard moduleKey="inventory" resource="inv-stock-takes"><InvStockTakes /></Guard>} />
              <Route path="/inventory/valuation"       element={<Guard moduleKey="inventory" resource="inv-reports"><InvStockValuation /></Guard>} />
              <Route path="/inventory/low-stock"       element={<Guard moduleKey="inventory" resource="inv-reports"><InvLowStock /></Guard>} />
              <Route path="/inventory/expiring"        element={<Guard moduleKey="inventory" resource="inv-stock"><InvExpiringStock /></Guard>} />
              <Route path="/inventory/serials"         element={<Guard moduleKey="inventory" resource="inv-stock"><InvSerials /></Guard>} />
              <Route path="/inventory/tills"           element={<Guard moduleKey="inventory" resource="inv-tills"><InvTills /></Guard>} />
              <Route path="/inventory/etims"           element={<Guard moduleKey="inventory" resource="inv-tills"><InvEtimsSettings /></Guard>} />
              <Route path="/inventory/pos-pins"        element={<Guard moduleKey="inventory" resource="pos-pins" action="manage"><POSPins /></Guard>} />
              <Route path="/pos/terminal"              element={<Guard moduleKey="inventory" resource="pos-terminal"><POSTerminal /></Guard>} />
              <Route path="/pos/sales"                 element={<Guard moduleKey="inventory" resource="pos-sales"><POSSalesHistory /></Guard>} />
              <Route path="/pos/returns"               element={<Guard moduleKey="inventory" resource="pos-sales"><POSReturns /></Guard>} />
              <Route path="/inventory/credit-customers" element={<Guard moduleKey="inventory" resource="pos-credit"><InvCreditCustomers /></Guard>} />
              <Route path="/inventory/credit-payments"  element={<Guard moduleKey="inventory" resource="pos-credit"><InvCreditCustomers mode="payments" /></Guard>} />
              <Route path="/inventory/cash-differences" element={<Guard moduleKey="inventory" resource="pos-shortages"><InvTillShortages /></Guard>} />
              <Route path="/inventory/staff-shortages"  element={<Guard moduleKey="inventory" resource="pos-shortages"><InvTillShortages mode="charges" /></Guard>} />
              <Route path="/inventory/credit-customers/statement" element={<Guard moduleKey="inventory" resource="pos-credit"><InvCreditStatement /></Guard>} />
              <Route path="/pos/sessions"              element={<Guard moduleKey="inventory" resource="pos-sessions"><POSSessions /></Guard>} />
              <Route path="/inventory/setup/tax-groups"      element={<Guard moduleKey="inventory" resource="inv-locations"><InvTaxGroups /></Guard>} />
              <Route path="/inventory/setup/units"           element={<Guard moduleKey="inventory" resource="inv-locations"><InvUnitsOfMeasure /></Guard>} />
              <Route path="/inventory/setup/cost-types"      element={<Guard moduleKey="inventory" resource="inv-categories"><InvCostTypes /></Guard>} />
              <Route path="/inventory/setup/payment-methods" element={<Guard moduleKey="inventory" resource="inv-locations"><InvPaymentMethods /></Guard>} />

              {/* ── HR module ─────────────────────────────────────────────── */}
              <Route path="/hr/dashboard"                        element={<Guard moduleKey="hr"><HRDashboard /></Guard>} />
              <Route path="/hr/employees"                        element={<Guard moduleKey="hr" resource="hrEmployees"><HREmployees /></Guard>} />
              <Route path="/hr/employees/new"                    element={<Guard moduleKey="hr" resource="hrEmployees" action="create"><HRAddEmployee /></Guard>} />
              <Route path="/hr/employees/:id"                    element={<Guard moduleKey="hr" resource="hrEmployees"><HREmployeeProfile /></Guard>} />
              <Route path="/hr/employees/:id/edit"               element={<Guard moduleKey="hr" resource="hrEmployees" action="update"><HRAddEmployee /></Guard>} />
              <Route path="/hr/setup"                            element={<Guard moduleKey="hr" resource="hrSetup"><HRSetup /></Guard>} />
              <Route path="/hr/leave"                            element={<Guard moduleKey="hr" resource="hrLeave"><HRLeaveApplications /></Guard>} />
              <Route path="/hr/leave/types"                      element={<Guard moduleKey="hr" resource="hrLeave"><HRLeaveTypes /></Guard>} />
              <Route path="/hr/leave/balances"                   element={<Guard moduleKey="hr" resource="hrLeave"><HRLeaveBalances /></Guard>} />
              <Route path="/hr/payroll"                          element={<Guard moduleKey="hr" resource="hrPayroll"><HRPayrollPeriods /></Guard>} />
              <Route path="/hr/payroll/register"                 element={<Guard moduleKey="hr" resource="hrPayroll"><HRPayrollRegister /></Guard>} />
              <Route path="/hr/payroll/:periodId"                element={<Guard moduleKey="hr" resource="hrPayroll"><HRPayrollPeriodDetail /></Guard>} />
              <Route path="/hr/payroll/:periodId/payslip/:payslipId" element={<Guard moduleKey="hr" resource="hrPayroll"><HRPayslip /></Guard>} />
              <Route path="/hr/statutory"                        element={<Guard moduleKey="hr" resource="hrStatutory"><HRStatutoryDeductions /></Guard>} />
              <Route path="/hr/appraisals"                       element={<Guard moduleKey="hr" resource="hrAppraisals"><HRAppraisals /></Guard>} />
              <Route path="/hr/appraisals/kpis"                  element={<Guard moduleKey="hr" resource="hrAppraisals"><HRKpiLibrary /></Guard>} />
              <Route path="/hr/appraisals/cycles"                element={<Guard moduleKey="hr" resource="hrAppraisals"><HRAppraisalCycles /></Guard>} />
              <Route path="/hr/reports/headcount"                element={<Guard moduleKey="hr" resource="hrReports"><HRReportHeadcount /></Guard>} />
              <Route path="/hr/reports/payroll"                  element={<Guard moduleKey="hr" resource="hrReports"><HRReportPayroll /></Guard>} />
              <Route path="/hr/reports/leave"                    element={<Guard moduleKey="hr" resource="hrReports"><HRReportLeave /></Guard>} />
              <Route path="/hr/reports/p9"                       element={<Guard moduleKey="hr" resource="hrReports"><HRReportP9 /></Guard>} />
              <Route path="/hr/reports/attendance"               element={<Guard moduleKey="hr" resource="hrReports"><HRReportAttendance /></Guard>} />
              <Route path="/hr/reports/remittance"               element={<Guard moduleKey="hr" resource="hrReports"><HRRemittance /></Guard>} />
              <Route path="/hr/letters"                          element={<Guard moduleKey="hr" resource="hrEmployees"><HRLetters /></Guard>} />
              <Route path="/hr/attendance"                       element={<Guard moduleKey="hr" resource="hrEmployees"><HRAttendance /></Guard>} />
              <Route path="/hr/financials"                       element={<Guard moduleKey={GL_ACCESS_MODULES} resource="chartOfAccounts"><HRFinancials /></Guard>} />
              <Route path="/hr/chart-of-accounts"                element={<Guard moduleKey={GL_ACCESS_MODULES} resource="chartOfAccounts"><ChartOfAccounts /></Guard>} />
              <Route path="/hr/chart-of-accounts/:accountId/activity" element={<Guard moduleKey="hr" resource="chartOfAccounts"><LedgerAccountActivity /></Guard>} />

              {/* ── Property Sale module ──────────────────────────────────── */}
              <Route path="/sale/dashboard"                    element={<Guard moduleKey="propertySale"><PropertySaleDashboard /></Guard>} />
              <Route path="/sale/listings"                     element={<Guard moduleKey="propertySale" resource="sale-listings"><SaleListings /></Guard>} />
              <Route path="/sale/listings/new"                 element={<Guard moduleKey="propertySale" resource="sale-listings" action="create"><SaleListingForm /></Guard>} />
              <Route path="/sale/listings/:id/edit"            element={<Guard moduleKey="propertySale" resource="sale-listings" action="update"><SaleListingForm /></Guard>} />
              <Route path="/sale/projects"                     element={<Guard moduleKey="propertySale" resource="sale-listings"><SaleProjects /></Guard>} />
              <Route path="/sale/projects/new"                 element={<Guard moduleKey="propertySale" resource="sale-listings" action="create"><SaleProjectForm /></Guard>} />
              <Route path="/sale/projects/:id/edit"            element={<Guard moduleKey="propertySale" resource="sale-listings" action="update"><SaleProjectForm /></Guard>} />
              <Route path="/sale/projects/:id"                 element={<Guard moduleKey="propertySale" resource="sale-listings"><SaleProjectDetail /></Guard>} />
              <Route path="/sale/units"                        element={<Guard moduleKey="propertySale" resource="sale-listings"><SaleUnits /></Guard>} />
              <Route path="/sale/availability"                 element={<Guard moduleKey="propertySale" resource="sale-listings"><SaleAvailabilitySearch /></Guard>} />
              <Route path="/sale/buyers"                       element={<Guard moduleKey="propertySale" resource="sale-buyers"><SaleBuyers /></Guard>} />
              <Route path="/sale/buyers/new"                   element={<Guard moduleKey="propertySale" resource="sale-buyers" action="create"><SaleBuyerForm /></Guard>} />
              <Route path="/sale/buyers/:id/edit"              element={<Guard moduleKey="propertySale" resource="sale-buyers" action="update"><SaleBuyerForm /></Guard>} />
              <Route path="/sale/agents"                       element={<Guard moduleKey="propertySale" resource="sale-agents"><SaleAgents /></Guard>} />
              <Route path="/sale/agents/new"                   element={<Guard moduleKey="propertySale" resource="sale-agents" action="create"><SaleAgentForm /></Guard>} />
              <Route path="/sale/agents/:id/edit"              element={<Guard moduleKey="propertySale" resource="sale-agents" action="update"><SaleAgentForm /></Guard>} />
              <Route path="/sale/owners"                       element={<Guard moduleKey="propertySale" resource="sale-owners"><SaleOwners /></Guard>} />
              <Route path="/sale/owners/new"                   element={<Guard moduleKey="propertySale" resource="sale-owners" action="create"><SaleOwnerForm /></Guard>} />
              <Route path="/sale/owners/:id/edit"              element={<Guard moduleKey="propertySale" resource="sale-owners" action="update"><SaleOwnerForm /></Guard>} />
              <Route path="/sale/owner-statements"             element={<Guard moduleKey="propertySale" resource="sale-owner-statements"><SaleOwnerStatements /></Guard>} />
              <Route path="/sale/owner-statements/approved"    element={<Guard moduleKey="propertySale" resource="sale-owner-statements"><SaleOwnerStatementsApproved /></Guard>} />
              <Route path="/sale/owner-payouts"                element={<Guard moduleKey="propertySale" resource="sale-owners"><SaleOwnerPayouts /></Guard>} />
              <Route path="/sale/advocates"                    element={<Guard moduleKey="propertySale" resource="sale-advocates"><SaleAdvocates /></Guard>} />
              <Route path="/sale/advocate-remittances"         element={<Guard moduleKey="propertySale" resource="sale-advocates"><SaleAdvocateRemittances /></Guard>} />
              <Route path="/sale/advocate-remittances/history" element={<Guard moduleKey="propertySale" resource="sale-advocates"><SaleAdvocateRechargeHistory /></Guard>} />
              <Route path="/sale/offers"                       element={<Guard moduleKey="propertySale" resource="sale-offers"><SaleOffers /></Guard>} />
              <Route path="/sale/deals"                        element={<Guard moduleKey="propertySale" resource="sale-deals"><SaleDeals /></Guard>} />
              <Route path="/sale/deals/new"                    element={<Guard moduleKey="propertySale" resource="sale-deals" action="create"><SaleDealForm /></Guard>} />
              <Route path="/sale/deals/:id/edit"               element={<Guard moduleKey="propertySale" resource="sale-deals" action="update"><SaleDealForm /></Guard>} />
              <Route path="/sale/payments"                     element={<Guard moduleKey="propertySale" resource="sale-payments"><SalePayments /></Guard>} />
              <Route path="/sale/commissions"                  element={<Guard moduleKey="propertySale" resource="sale-commissions"><SaleCommissions /></Guard>} />
              <Route path="/sale/agency-commissions"           element={<Guard moduleKey="propertySale" resource="sale-commissions"><SaleAgencyCommissions /></Guard>} />
              <Route path="/sale/commission-payouts"           element={<Guard moduleKey="propertySale" resource="sale-commissions"><SaleCommissionPayouts /></Guard>} />
              <Route path="/sale/commission-receipts"          element={<Guard moduleKey="propertySale" resource="sale-commissions"><SaleCommissionReceipts /></Guard>} />
              <Route path="/sale/reports/commission-receivable" element={<Guard moduleKey="propertySale" resource="sale-reports"><SaleCommissionReceivable /></Guard>} />
              <Route path="/sale/reports/deposits-pending"     element={<Guard moduleKey="propertySale" resource="sale-reports"><SaleDepositsPending /></Guard>} />
              <Route path="/sale/reports/commission-earned-vs-received"    element={<Guard moduleKey="propertySale" resource="sale-reports"><SaleCommissionEarnedVsReceived /></Guard>} />
              <Route path="/sale/reports"                      element={<Guard moduleKey="propertySale" resource="sale-reports"><SaleReportsHub /></Guard>} />
              <Route path="/sale/reports/sales"                element={<Guard moduleKey="propertySale" resource="sale-reports"><SaleReports /></Guard>} />
              <Route path="/sale/reports/monthly/:year/:month" element={<Guard moduleKey="propertySale" resource="sale-reports"><SaleMonthlyDetail /></Guard>} />
              <Route path="/sale/reports/cash-flow"            element={<Guard moduleKey="propertySale" resource="sale-reports"><SaleCashFlow /></Guard>} />
              <Route path="/sale/reports/funnel"               element={<Guard moduleKey="propertySale" resource="sale-reports"><SaleConversionFunnel /></Guard>} />
              <Route path="/sale/crm/leads"                    element={<Guard moduleKey="propertySale" resource="sale-crm-leads"><SaleLeads /></Guard>} />
              <Route path="/sale/crm/activities"               element={<Guard moduleKey="propertySale" resource="sale-crm-activities"><SaleActivities /></Guard>} />
              <Route path="/sale/agents/performance"           element={<Guard moduleKey="propertySale" resource="sale-agents"><SaleAgentsPerformance /></Guard>} />
              <Route path="/sale/schedule"                     element={<Guard moduleKey="propertySale" resource="sale-deals"><SaleSchedule /></Guard>} />
              <Route path="/sale/invoices"                     element={<Guard moduleKey="propertySale" resource="sale-invoices"><SaleInvoices /></Guard>} />
              <Route path="/sale/templates"                    element={<Guard moduleKey="propertySale"><SaleTemplates /></Guard>} />
              <Route path="/sale/chart-of-accounts"            element={<Guard moduleKey={GL_ACCESS_MODULES} resource="chartOfAccounts"><ChartOfAccounts /></Guard>} />
              <Route path="/sale/chart-of-accounts/:accountId/activity" element={<Guard moduleKey="propertySale" resource="chartOfAccounts"><LedgerAccountActivity /></Guard>} />

              {/* ── Client Management module ──────────────────────────────── */}
              <Route path="/clients/dashboard"          element={<Guard resource="clientReports" moduleKey="clients"><ClientsDashboard /></Guard>} />
              <Route path="/clients/contracts"         element={<Guard resource="clientContracts" moduleKey="clients"><ClientsContracts /></Guard>} />
              <Route path="/clients/contracts/new"     element={<Guard resource="clientContracts" moduleKey="clients" action="create"><ContractForm /></Guard>} />
              <Route path="/clients/contracts/:id/edit" element={<Guard resource="clientContracts" moduleKey="clients" action="edit"><ContractForm /></Guard>} />
              <Route path="/clients/contracts/:id"     element={<Guard resource="clientContracts" moduleKey="clients"><ContractDetail /></Guard>} />
              <Route path="/clients/billing/run"       element={<Guard resource="clientBilling" moduleKey="clients"><BillingRun /></Guard>} />
              <Route path="/clients/billing/runs"      element={<Guard resource="clientBilling" moduleKey="clients"><BillingRunHistory /></Guard>} />
              <Route path="/clients/billing/runs/:id"  element={<Guard resource="clientBilling" moduleKey="clients"><BillingRunHistory /></Guard>} />
              <Route path="/clients/billing/settings"  element={<Guard resource="clientBilling" moduleKey="clients"><BillingSettings /></Guard>} />
              <Route path="/clients/invoices"          element={<Guard resource="clientInvoices" moduleKey="clients"><ClientsInvoices /></Guard>} />
              <Route path="/clients/invoices/new"      element={<Guard resource="clientInvoices" moduleKey="clients" action="create"><InvoiceForm /></Guard>} />
              <Route path="/clients/invoices/:id/edit" element={<Guard resource="clientInvoices" moduleKey="clients" action="edit"><InvoiceForm /></Guard>} />
              <Route path="/clients/invoices/:id"      element={<Guard resource="clientInvoices" moduleKey="clients"><InvoiceDetail /></Guard>} />
              <Route path="/clients/notes"             element={<Guard resource="clientCreditNotes" moduleKey="clients"><CreditNotes /></Guard>} />
              <Route path="/clients/quotes"            element={<Guard resource="clientQuotes" moduleKey="clients"><Quotes /></Guard>} />
              <Route path="/clients/quotes/new"        element={<Guard resource="clientQuotes" moduleKey="clients" action="create"><QuoteForm /></Guard>} />
              <Route path="/clients/quotes/:id/edit"   element={<Guard resource="clientQuotes" moduleKey="clients" action="edit"><QuoteForm /></Guard>} />
              <Route path="/clients/revenue"           element={<Guard resource="clientRevenue" moduleKey="clients"><RevenueRecognition /></Guard>} />
              <Route path="/clients"                   element={<Guard resource="clientRecords" moduleKey="clients"><ClientsList /></Guard>} />
              <Route path="/clients/new"               element={<Guard resource="clientRecords" moduleKey="clients" action="create"><ClientForm /></Guard>} />
              <Route path="/clients/receipts"          element={<Guard resource="clientReceipts" moduleKey="clients"><ClientReceipts /></Guard>} />
              <Route path="/clients/receipts/new"      element={<Guard resource="clientReceipts" moduleKey="clients" action="create"><AddClientReceipt /></Guard>} />
              <Route path="/clients/mpesa-unmatched"   element={<Guard resource="clientReceipts" moduleKey="clients"><ClientMpesaUnmatched /></Guard>} />
              <Route path="/clients/wht-certificates"  element={<Guard resource="clientReceipts" moduleKey="clients"><ClientWhtCertificates /></Guard>} />
              <Route path="/clients/collections"       element={<Guard resource="clientCollections" moduleKey="clients"><ClientCollections /></Guard>} />
              <Route path="/clients/collections/settings" element={<Guard resource="clientCollections" moduleKey="clients"><ClientDunningSettings /></Guard>} />
              <Route path="/clients/reports/:report"   element={<Guard resource="clientReports" moduleKey="clients"><ClientReports /></Guard>} />
              <Route path="/clients/etims"             element={<Guard resource="clientEtims" moduleKey="clients"><ClientEtimsSettings /></Guard>} />
              <Route path="/clients/:id/edit"          element={<Guard resource="clientRecords" moduleKey="clients" action="edit"><ClientForm /></Guard>} />
              {/* Keep last: /clients/:id would otherwise swallow the static paths above. */}
              <Route path="/clients/:id"               element={<Guard resource="clientRecords" moduleKey="clients"><ClientDetail /></Guard>} />

              {/* ── Milik Legal ───────────────────────────────────────────── */}
              <Route path="/legal" element={<Navigate to="/legal/dashboard" replace />} />
              <Route path="/legal/dashboard" element={<Guard resource="legalReports" moduleKey="legal"><LegalDashboard /></Guard>} />
              <Route path="/legal/settings"  element={<Guard resource="legalSettings" moduleKey="legal"><LegalSettings /></Guard>} />
              <Route path="/legal/matters" element={<Guard resource="legalMatters" moduleKey="legal"><LegalMatters /></Guard>} />
              <Route path="/legal/matters/new" element={<Guard resource="legalMatters" moduleKey="legal" action="create"><MatterForm /></Guard>} />
              <Route path="/legal/matters/:id/edit" element={<Guard resource="legalMatters" moduleKey="legal" action="update"><MatterForm /></Guard>} />
              <Route path="/legal/matters/:id" element={<Guard resource="legalMatters" moduleKey="legal"><MatterDetail /></Guard>} />
              <Route path="/legal/conflicts" element={<Guard resource="legalConflicts" moduleKey="legal"><LegalConflicts /></Guard>} />
              <Route path="/legal/conflicts/new" element={<Guard resource="legalConflicts" moduleKey="legal" action="run"><ConflictCheckRun /></Guard>} />
              <Route path="/legal/conflicts/:id" element={<Guard resource="legalConflicts" moduleKey="legal"><ConflictCheckRun /></Guard>} />
              <Route path="/legal/clients" element={<Guard resource="clientRecords" moduleKey="clients"><ClientsList /></Guard>} />
              <Route path="/legal/clients/new" element={<Guard resource="clientRecords" moduleKey="clients" action="create"><ClientForm /></Guard>} />
              <Route path="/legal/clients/:id/edit" element={<Guard resource="clientRecords" moduleKey="clients" action="edit"><ClientForm /></Guard>} />
              <Route path="/legal/clients/:id" element={<Guard resource="clientRecords" moduleKey="clients"><ClientDetail /></Guard>} />

              {/* ── System setup ──────────────────────────────────────────── */}
              <Route path="/system-setup"          element={<SuperAdminRoute><Navigate to="/system-setup/overview" replace /></SuperAdminRoute>} />
              <Route path="/system-setup/overview" element={<SuperAdminRoute><SystemSetupPage /></SuperAdminRoute>} />
              <Route path="/system-setup/companies"element={<SuperAdminRoute><SystemSetupPage /></SuperAdminRoute>} />
              <Route path="/system-setup/licences" element={<SuperAdminRoute><SystemSetupPage /></SuperAdminRoute>} />
              <Route path="/system-setup/security" element={<SuperAdminRoute><SystemSetupPage /></SuperAdminRoute>} />
              <Route path="/system-setup/health" element={<SuperAdminRoute><SystemSetupPage /></SuperAdminRoute>} />
              <Route path="/system-setup/analytics" element={<SuperAdminRoute><SystemSetupPage /></SuperAdminRoute>} />
              <Route path="/system-setup/users"    element={<SuperAdminRoute><SystemSetupPage /></SuperAdminRoute>} />
              <Route path="/system-setup/setup"    element={<SuperAdminRoute><SystemSetupPage /></SuperAdminRoute>} />
              <Route path="/system-setup/trials"   element={<SuperAdminRoute><Navigate to="/system-setup/setup" replace /></SuperAdminRoute>} />
              <Route path="/system-setup/audit"    element={<SuperAdminRoute><SystemSetupPage /></SuperAdminRoute>} />
              <Route path="/system-setup/rights"   element={<SuperAdminRoute><Navigate to="/system-setup/users" replace /></SuperAdminRoute>} />
              <Route path="/system-setup/database" element={<SuperAdminRoute><Navigate to="/system-setup/overview" replace /></SuperAdminRoute>} />
              <Route path="/system-setup/sessions" element={<SuperAdminRoute><Navigate to="/system-setup/setup" replace /></SuperAdminRoute>} />
              <Route path="/add-company"           element={<SuperAdminRoute><AddCompanyWizard /></SuperAdminRoute>} />
              <Route path="/add-company/:id"       element={<SuperAdminRoute><AddCompanyWizard /></SuperAdminRoute>} />
              <Route path="/add-user"              element={<SuperAdminRoute><AddUserPage /></SuperAdminRoute>} />
              <Route path="/add-user/:id"          element={<SuperAdminRoute><AddUserPage /></SuperAdminRoute>} />

              {/* ── Company Users (Tools > Users) ─────────────────────── */}
              <Route path="/users"          element={<Guard resource="users"><CompanyUsers /></Guard>} />
              <Route path="/users/access-report" element={<Guard resource="users"><AccessReport /></Guard>} />
              <Route path="/users/new"      element={<Guard resource="users" action="create"><AddUserPage /></Guard>} />
              <Route path="/users/:id/edit" element={<Guard resource="users" action="update"><AddUserPage /></Guard>} />

              {/* ── Landlords ─────────────────────────────────────────────── */}
              <Route path="/landlords"                    element={<Guard companyMode={{ allowLandlord: false }} resource="landlords" moduleKey="propertyManagement"><Landlords /></Guard>} />
              <Route path="/landlords/new"                element={<Guard companyMode={{ allowLandlord: false }} resource="landlords" action="create" moduleKey="propertyManagement"><AddLandlord /></Guard>} />
              <Route path="/landlord-payments"            element={<Guard companyMode={{ allowLandlord: false }} resource="landlordPayments" moduleKey="accounts"><LandlordPayments /></Guard>} />
              <Route path="/landlord-payment-history"     element={<Guard companyMode={{ allowLandlord: false }} resource="landlordPayments" moduleKey="accounts"><LandlordPaymentHistory /></Guard>} />
              <Route path="/financial/landlord-statement" element={<Guard companyMode={{ allowLandlord: false }} resource="statements" moduleKey="propertyManagement"><LandlordCommissionsStatement /></Guard>} />
              {/* Self-managing landlord companies' equivalent — same page (it self-adapts based on
                  company mode into a "Property Performance Statement"), reached via its own route
                  since the manager-mode route above is deliberately blocked for landlord mode. */}
              <Route path="/financial/property-performance-statement" element={<Guard resource="statements" moduleKey="propertyManagement"><LandlordCommissionsStatement /></Guard>} />
              <Route path="/invoices/landlord"            element={<Navigate to="/landlord/statements" replace />} />
              <Route path="/landlord/processed-statements"element={<Guard companyMode={{ allowLandlord: false }} resource="processedStatements" moduleKey="accounts"><ProcessedStatements /></Guard>} />
              <Route path="/landlord/management-fee-invoices" element={<Guard companyMode={{ allowLandlord: false }} resource="processedStatements" moduleKey="accounts"><ManagementFeeInvoices /></Guard>} />
              <Route path="/landlord/statements"          element={<Guard companyMode={{ allowLandlord: false }} resource="statements" moduleKey="propertyManagement"><LandlordCommissionsStatement /></Guard>} />
              <Route path="/landlords/standing-orders"    element={<Guard companyMode={{ allowLandlord: false }} resource="standingOrders" moduleKey="accounts"><LandlordStandingOrders /></Guard>} />
              <Route path="/landlords/advancement"        element={<Guard companyMode={{ allowLandlord: false }} resource="landlordAdvancements" moduleKey="accounts"><LandlordAdvancements /></Guard>} />
              <Route path="/landlords/advancement/new"     element={<Guard companyMode={{ allowLandlord: false }} resource="landlordAdvancements" action="create" moduleKey="accounts"><AddLandlordAdvancement /></Guard>} />
              <Route path="/landlords/advancement/:id/edit" element={<Guard companyMode={{ allowLandlord: false }} resource="landlordAdvancements" action="update" moduleKey="accounts"><AddLandlordAdvancement /></Guard>} />
              <Route path="/landlord/statement-allocations" element={<SuperAdminRoute><LandlordStatementAllocations /></SuperAdminRoute>} />

              {/* ── Properties & Units ────────────────────────────────────── */}
              <Route path="/properties"                     element={<Guard resource="properties" moduleKey="propertyManagement"><Properties /></Guard>} />
              <Route path="/properties/new"                 element={<Guard resource="properties" action="create" moduleKey="propertyManagement"><AddProperty /></Guard>} />
              <Route path="/properties/zones"               element={<Guard resource="properties" moduleKey="propertyManagement"><Zones /></Guard>} />
              <Route path="/properties/:id"                 element={<Guard resource="properties" moduleKey="propertyManagement"><PropertyDetail /></Guard>} />
              <Route path="/properties/:id/ledger"          element={<Guard resource="properties" moduleKey="propertyManagement"><PropertyLedger /></Guard>} />
              <Route path="/properties/edit/:id"            element={<Guard resource="properties" action="update" moduleKey="propertyManagement"><EditProperty /></Guard>} />
              <Route path="/properties/commission-settings" element={<Guard companyMode={{ allowLandlord: false }} resource="commissions" moduleKey="propertyManagement"><PropertyCommissionSettings /></Guard>} />
              <Route path="/properties/commissions-list"    element={<Guard companyMode={{ allowLandlord: false }} resource="commissions" moduleKey="propertyManagement"><CommissionsList /></Guard>} />
              <Route path="/property-expenses"              element={<Guard resource="propertyExpenses" moduleKey="propertyManagement"><PropertyExpenses /></Guard>} />
              <Route path="/units"                          element={<Guard resource="units" moduleKey="propertyManagement"><Units /></Guard>} />
              <Route path="/units/new"                      element={<Guard resource="units" action="create" moduleKey="propertyManagement"><AddUnit /></Guard>} />
              <Route path="/units/:id"                      element={<Guard resource="units" action="update" moduleKey="propertyManagement"><AddUnit /></Guard>} />
              <Route path="/units/space-types"              element={<Guard resource="units" moduleKey="propertyManagement"><UnitTypesPage /></Guard>} />

              {/* ── Tenants ───────────────────────────────────────────────── */}
              <Route path="/agreements"           element={<Guard resource="tenants" moduleKey="propertyManagement"><TenantAgreements /></Guard>} />
              <Route path="/tenants"              element={<Guard resource="tenants" moduleKey="propertyManagement"><Tenants /></Guard>} />
              <Route path="/tenants/terminated"   element={<Guard resource="tenants" moduleKey="propertyManagement"><TerminatedTenants /></Guard>} />
              <Route path="/tenant/new"           element={<Guard resource="tenants" action="create" moduleKey="propertyManagement"><AddTenant /></Guard>} />
              <Route path="/tenant/:id/statement" element={<Guard resource="tenants" moduleKey="propertyManagement"><TenantStatement /></Guard>} />
              <Route path="/tenant/:id/edit"      element={<Guard resource="tenants" action="update" moduleKey="propertyManagement"><AddTenant /></Guard>} />
              <Route path="/tenants/deposits"         element={<Guard resource="deposits" moduleKey="propertyManagement"><TenantDeposits /></Guard>} />
              <Route path="/tenants/take-on-balances" element={<Guard resource="takeOnBalances" moduleKey="propertyManagement"><TakeOnBalances /></Guard>} />
              <Route path="/invoices/rental"          element={<Guard resource="tenantInvoices" moduleKey="propertyManagement"><RentalInvoices /></Guard>} />
              <Route path="/invoices/new"             element={<Guard resource="tenantInvoices" moduleKey="propertyManagement"><RentalInvoices initialOpenSingleBooking /></Guard>} />
              <Route path="/invoices/rental/:id"      element={<Guard resource="tenantInvoices" moduleKey="propertyManagement"><RentalInvoices /></Guard>} />
              <Route path="/invoices/notes"           element={<Guard resource="tenantInvoices" moduleKey="propertyManagement"><InvoiceNotes /></Guard>} />
              <Route path="/invoices/lease-fee"       element={<Guard resource="invoices" moduleKey="propertyManagement"><LeaseFeeInvoices /></Guard>} />
              <Route path="/invoices/lease-fee/new"   element={<Guard resource="invoices" moduleKey="propertyManagement"><InvoiceNotes lockedBillItemKey="lease_fee" newNotePage /></Guard>} />
              <Route path="/invoices/notes/new"       element={<Guard resource="tenantInvoices" moduleKey="propertyManagement"><InvoiceNotes newNotePage /></Guard>} />
              <Route path="/invoices/utility-bills"   element={<Guard resource="tenantInvoices" moduleKey="propertyManagement"><UtilityBills /></Guard>} />
              <Route path="/invoices/vat"             element={<Guard resource="tenantInvoices" moduleKey="propertyManagement"><RentalInvoiceVATReport /></Guard>} />
              <Route path="/invoices/withholding-vat" element={<Navigate to="/reports/tax-reports" replace />} />
              <Route path="/invoices/withholding-tax" element={<Navigate to="/reports/tax-reports" replace />} />
              <Route path="/receipts"                 element={<Guard resource="receipts" moduleKey="propertyManagement"><Receipts /></Guard>} />
              <Route path="/receipts/new"             element={<Guard resource="receipts" action="create" moduleKey="propertyManagement"><AddReceipt /></Guard>} />
              <Route path="/receipts/batch"           element={<Guard resource="receipts" action="create" moduleKey="propertyManagement"><BatchReceipts /></Guard>} />
              <Route path="/receipts/prepayments"     element={<Guard resource="prepayments" moduleKey="propertyManagement"><TenantPrepayments /></Guard>} />
              <Route path="/receipts/mpesa-collections"   element={<Guard resource="receipts" action="view"   moduleKey="propertyManagement"><PmsMpesaNotifications /></Guard>} />
              <Route path="/receipts/coop-collections"    element={<Guard resource="receipts" action="view"   moduleKey="propertyManagement"><CoopCollections /></Guard>} />
              <Route path="/receipts/kcb-collections"     element={<Guard resource="receipts" action="view"   moduleKey="propertyManagement"><KcbCollections /></Guard>} />
              <Route path="/receipts/equity-payment-links" element={<Guard resource="receipts" action="view"  moduleKey="propertyManagement"><EquityPaymentLinks /></Guard>} />
              <Route path="/receipts/landlord"        element={<Guard companyMode={{ allowLandlord: false }} resource="landlordReceipts" moduleKey="accounts"><LandlordReceipts /></Guard>} />
              <Route path="/receipts/:id"             element={<Guard resource="receipts" moduleKey="propertyManagement"><Receipts /></Guard>} />

              {/* ── Financial ─────────────────────────────────────────────── */}
              <Route path="/financial/payment-vouchers"              element={<Guard resource="paymentVouchers" moduleKey="accounts"><PaymentVouchers /></Guard>} />
              <Route path="/financial/petty-cash"                    element={<Guard resource="pettyCash" moduleKey="accounts"><PettyCash /></Guard>} />
              <Route path="/financial/service-providers"             element={<Guard resource="expenses" moduleKey="accounts"><ServiceProviders /></Guard>} />
              <Route path="/expenses/requisition"                    element={<Guard resource="expenses" moduleKey="accounts"><ExpenseRequisition /></Guard>} />
              <Route path="/expenses/payment-vouchers"               element={<Guard resource="paymentVouchers" moduleKey="accounts"><PaymentVouchers /></Guard>} />
              <Route path="/financial/journals"                      element={<Guard resource="journals" moduleKey={GL_ACCESS_MODULES}><JournalEntries /></Guard>} />
              <Route path="/financial/journals/new"                  element={<Guard resource="journals" action="create" moduleKey={GL_ACCESS_MODULES}><JournalEntryForm /></Guard>} />
              <Route path="/financial/journals/:id"                  element={<Guard resource="journals" moduleKey={GL_ACCESS_MODULES}><JournalEntryForm /></Guard>} />
              <Route path="/financial/chart-of-accounts"             element={<Guard resource="chartOfAccounts" moduleKey={GL_ACCESS_MODULES}><ChartOfAccounts /></Guard>} />
              <Route path="/financial/chart-of-accounts/:accountId/activity" element={<Guard resource="chartOfAccounts" moduleKey={GL_ACCESS_MODULES}><LedgerAccountActivity /></Guard>} />
              <Route path="/financial/ledger-entries"                element={<Navigate to="/financial/chart-of-accounts" replace />} />

              {/* ── Operations ────────────────────────────────────────────── */}
              <Route path="/vacants"                element={<Guard resource="units" moduleKey="propertyManagement"><Vacants /></Guard>} />
              <Route path="/maintenances"           element={<Guard resource="maintenances" moduleKey="propertyManagement"><Maintenances /></Guard>} />
              <Route path="/inspections"            element={<Guard resource="inspections" moduleKey="propertyManagement"><Inspections /></Guard>} />
              <Route path="/meter-readings"         element={<Guard resource="meterReadings" moduleKey="propertyManagement"><MeterReadings /></Guard>} />
              <Route path="/invoices/late-penalties"element={<Guard resource="latePenalties" moduleKey="propertyManagement"><LatePenalties /></Guard>} />
              <Route path="/tools/import-export"    element={<Navigate to="/reports/export" replace />} />
              <Route path="/tools/backup"           element={<Navigate to="/settings" replace />} />

              {/* ── Reports ───────────────────────────────────────────────── */}
              <Route path="/reports/zone-vacancy"            element={<Guard resource="pmReports" moduleKey="propertyManagement"><ZoneVacancyReport /></Guard>} />
              <Route path="/reports/rental-collection"       element={<Guard resource="pmReports" moduleKey="propertyManagement"><RentalCollectionReport /></Guard>} />
              <Route path="/reports/export"                  element={<Guard resource="pmReports" moduleKey="propertyManagement"><RentalCollectionReport /></Guard>} />
              <Route path="/reports/property-income-summary" element={<Guard resource="pmReports" moduleKey="propertyManagement"><PropertyIncomeSummaryReport /></Guard>} />
              <Route path="/reports/mri-tax-summary"         element={<Guard resource="pmReports" moduleKey="propertyManagement"><MRITaxSummaryReport /></Guard>} />
              <Route path="/reports/paid-balance"            element={<Guard resource="pmReports" moduleKey="propertyManagement"><PaidBalanceReport /></Guard>} />
              <Route path="/reports/aged-analysis"           element={<Guard resource="agedAnalysis" moduleKey="propertyManagement"><AgedAnalysisReport /></Guard>} />
              <Route path="/reports/rental-aged-analysis"    element={<Guard resource="agedAnalysis" moduleKey="propertyManagement"><RentalAgedAnalysisReport /></Guard>} />
              <Route path="/reports/commissions"             element={<Guard companyMode={{ allowLandlord: false }} resource="commissionReports" moduleKey="propertyManagement"><CommissionReports /></Guard>} />
              <Route path="/reports/trial-balance"           element={<Guard resource="financialReports" moduleKey="accounts"><TrialBalanceReport /></Guard>} />
              <Route path="/reports/income-statement"        element={<Guard resource="financialReports" moduleKey="accounts"><IncomeStatementReport /></Guard>} />
              <Route path="/reports/balance-sheet"           element={<Guard resource="financialReports" moduleKey="accounts"><BalanceSheetReport /></Guard>} />
              <Route path="/reports/tax-reports"             element={<Guard resource="financialReports" moduleKey="accounts"><TaxReports /></Guard>} />

              {/* ── Company & settings ────────────────────────────────────── */}
              <Route path="/company-setup"             element={<Guard resource="companySettings" action="update"><CompanySetupPage /></Guard>} />
              <Route path="/company-setup/structure"   element={<Guard resource="companySettings" action="update"><CompanySetupPage /></Guard>} />
              <Route path="/company-setup/payments"    element={<Guard resource="companySettings" action="update"><CompanySetupPage /></Guard>} />
              <Route path="/company-setup/email"       element={<Guard resource="companySettings" action="update"><CompanySetupPage /></Guard>} />
              <Route path="/company-setup/sms"         element={<Guard resource="companySettings" action="update"><CompanySetupPage /></Guard>} />
              <Route path="/company-setup/activities"  element={<Guard resource="companySettings" action="update"><CompanySetupPage /></Guard>} />
              <Route path="/settings"      element={<Guard resource="companySettings" action="update"><CompanySettings /></Guard>} />
              <Route path="/portal-users/:portalKey" element={<Guard resource="companySettings" action="update"><PortalUsersPage /></Guard>} />

              {/* ── Help ──────────────────────────────────────────────────── */}
              <Route path="/help/documentation" element={<Guard><SupportDocumentation /></Guard>} />
              <Route path="/help/support"       element={<Guard><SupportDocumentation /></Guard>} />
              <Route path="/help/about"         element={<Guard><AboutMilik /></Guard>} />
            </Route>
          </Routes>
        </Suspense>
        </ErrorBoundary>
      </BrowserRouter>
    </ConfirmProvider>
    </LandlordPortalContextProvider>
    </ESSContextProvider>
  );
}

export default App;
