// Route-to-chunk preload map.
// Each entry: [routePrefix, () => import(chunkPath)]
// On hover, call preloadRoute(path) to fetch the chunk before the user clicks; preloadRoutesWhenIdle
// warms the pages of a company's open tabs in the background.
// Vite deduplicates these with App.jsx's lazy() imports — no extra bundle cost.
const PRELOAD_ENTRIES = [
  // Core
  ['/dashboard',                          () => import('../pages/Dashboard/Dashboard')],
  ['/accounts/dashboard',                 () => import('../pages/Accounts/AccountsDashboard')],

  // Landlords
  ['/landlords',                          () => import('../pages/Landlord/Landlord')],
  ['/landlords/new',                      () => import('../components/Landlord/AddLandlord')],
  ['/landlord-payments',                  () => import('../pages/Landlord/LandlordPayments')],
  ['/landlord-payment-history',           () => import('../pages/Landlord/LandlordPaymentHistory')],
  ['/landlord/statements',                () => import('../pages/Landlord/LandlordCommissionsStatement')],
  ['/financial/landlord-statement',       () => import('../pages/Landlord/LandlordCommissionsStatement')],
  ['/landlord/processed-statements',      () => import('../pages/Landlord/ProcessedStatements')],
  ['/landlord/management-fee-invoices',   () => import('../pages/Landlord/ManagementFeeInvoices')],
  ['/landlords/standing-orders',          () => import('../pages/Landlord/LandlordStandingOrders')],
  ['/landlords/advancement',              () => import('../pages/Landlord/LandlordAdvancements')],
  ['/receipts/landlord',                  () => import('../pages/Landlord/LandlordReceipts')],

  // Properties & Units
  ['/properties',                         () => import('../pages/Properties/Properties')],
  ['/properties/zones',                   () => import('../pages/Properties/Zones')],
  ['/property-expenses',                  () => import('../pages/Properties/PropertyExpenses')],
  ['/properties/commission-settings',     () => import('../pages/Properties/PropertyCommissionSettings')],
  ['/properties/commissions-list',        () => import('../pages/Properties/CommissionsList')],
  ['/units',                              () => import('../pages/Units/Units')],
  ['/units/new',                          () => import('../components/Units/AddUnit')],
  ['/units/space-types',                  () => import('../pages/Lease/Lease')],

  // Tenants
  ['/tenants',                            () => import('../pages/Tenants/Tenants')],
  ['/tenants/terminated',                 () => import('../pages/Tenants/TerminatedTenants')],
  ['/tenant/',                            () => import('../pages/Tenants/AddTenant')],
  ['/tenant/new',                         () => import('../pages/Tenants/AddTenant')],
  ['/tenants/deposits',                   () => import('../pages/Tenants/TenantDeposits')],
  ['/tenants/take-on-balances',           () => import('../pages/Tenants/TakeOnBalances')],
  ['/agreements',                         () => import('../pages/Tenants/TenantAgreements')],
  ['/invoices/rental',                    () => import('../pages/Tenants/RentalInvoices')],
  ['/invoices/notes',                     () => import('../pages/Tenants/InvoiceNotes')],
  ['/invoices/lease-fee',                 () => import('../pages/Tenants/LeaseFeeInvoices')],
  ['/invoices/utility-bills',             () => import('../pages/Tenants/UtilityBills')],
  ['/receipts',                           () => import('../pages/Tenants/Receipts')],
  ['/receipts/new',                       () => import('../pages/Tenants/AddReceipt')],
  ['/receipts/batch',                     () => import('../pages/Tenants/BatchReceipts')],
  ['/receipts/prepayments',               () => import('../pages/Tenants/TenantPrepayments')],
  ['/receipts/mpesa-collections',         () => import('../pages/Tenants/PmsMpesaNotifications')],
  ['/receipts/coop-collections',          () => import('../pages/Tenants/CoopCollections')],
  ['/receipts/kcb-collections',           () => import('../pages/Tenants/KcbCollections')],
  ['/receipts/equity-payment-links',      () => import('../pages/Tenants/EquityPaymentLinks')],

  // Operations
  ['/vacants',                            () => import('../pages/Vacants/Vacants')],
  ['/maintenances',                       () => import('../pages/Maintenances/Maintenances')],
  ['/inspections',                        () => import('../pages/Inspections/Inspections')],
  ['/meter-readings',                     () => import('../pages/Tools/MeterReadings')],
  ['/invoices/late-penalties',            () => import('../pages/Tools/LatePenalties')],

  // Financial
  ['/financial/payment-vouchers',         () => import('../pages/Financial/PaymentVouchers')],
  ['/financial/petty-cash',               () => import('../pages/Financial/PettyCash')],
  ['/financial/journals',                 () => import('../pages/Financial/JournalEntries')],
  ['/financial/chart-of-accounts',        () => import('../pages/Financial/ChartOfAccounts')],
  ['/expenses/requisition',               () => import('../pages/Financial/ExpenseRequisition')],

  // Reports (PMS)
  ['/reports/rental-collection',          () => import('../pages/Reports/RentalCollectionReport')],
  ['/reports/property-income-summary',    () => import('../pages/Reports/PropertyIncomeSummaryReport')],
  ['/reports/mri-tax-summary',            () => import('../pages/Reports/MRITaxSummaryReport')],
  ['/reports/paid-balance',               () => import('../pages/Reports/PaidBalanceReport')],
  ['/reports/aged-analysis',              () => import('../pages/Reports/AgedAnalysisReport')],
  ['/reports/rental-aged-analysis',       () => import('../pages/Reports/RentalAgedAnalysisReport')],
  ['/reports/commissions',                () => import('../pages/Reports/CommissionReports')],
  ['/reports/zone-vacancy',               () => import('../pages/Reports/ZoneVacancyReport')],

  // Accounts module
  ['/accounts/chart-of-accounts',         () => import('../pages/Financial/ChartOfAccounts')],
  ['/accounts/journals',                  () => import('../pages/Financial/JournalEntries')],
  ['/accounts/payment-vouchers',          () => import('../pages/Financial/PaymentVouchers')],
  ['/accounts/petty-cash',                () => import('../pages/Financial/PettyCash')],
  ['/accounts/petty-cash/accounts',       () => import('../pages/Financial/PettyCashAccounts')],
  ['/accounts/expenses',                  () => import('../pages/Financial/ExpenseRequisition')],
  ['/accounts/service-providers',         () => import('../pages/Financial/ServiceProviders')],
  ['/accounts/service-providers/',        () => import('../pages/Financial/ServiceProviderForm')], // /new and /:id/edit
  ['/accounts/trial-balance',             () => import('../pages/Reports/TrialBalanceReport')],
  ['/accounts/income-statement',          () => import('../pages/Reports/IncomeStatementReport')],
  ['/accounts/profit-by-tag',             () => import('../pages/Reports/ProfitByTagReport')],
  ['/accounts/balance-sheet',             () => import('../pages/Reports/BalanceSheetReport')],
  ['/accounts/cash-flow',                 () => import('../pages/Reports/CashFlowReport')],
  ['/accounts/tax-reports',               () => import('../pages/Reports/TaxReports')],
  ['/accounts/arrears-aged-analysis',     () => import('../pages/Reports/ArrearsAgedAnalysis')],
  ['/accounts/payment-aged-analysis',     () => import('../pages/Reports/PaymentAgedAnalysis')],
  ['/accounts/liability-subledger',       () => import('../pages/Reports/LiabilitySubledger')],
  ['/accounts/bank-reconciliation',       () => import('../pages/Accounts/BankReconciliation')],
  ['/accounts/fixed-assets',              () => import('../pages/Accounts/FixedAssets')],
  ['/accounts/budget',                    () => import('../pages/Accounts/BudgetVsActual')],
  ['/accounts/gl-integrity',              () => import('../pages/Accounts/GLIntegrityReport')],
  ['/accounts/vat-remittance',            () => import('../pages/Financial/VatRemittance')],
  ['/accounts/wht-remittance',            () => import('../pages/Financial/WhtRemittance')],
  ['/accounts/accounting-periods',        () => import('../pages/Financial/AccountingPeriods')],
  ['/accounts/year-end-close',            () => import('../pages/Financial/AccountingPeriods')],
  ['/accounts/financial-ratios',          () => import('../pages/Reports/FinancialRatiosDashboard')],

  // Car Wash
  ['/carwash/dashboard',                  () => import('../pages/CarWash/CarWashDashboard')],
  ['/carwash/jobs',                       () => import('../pages/CarWash/CarWashJobs')],
  ['/carwash/jobs/new',                   () => import('../pages/CarWash/CarWashAddJob')],
  ['/carwash/washboard',                  () => import('../pages/CarWash/CarWashWashboard')],
  ['/carwash/accounts',                   () => import('../pages/CarWash/CarWashAccounts')],
  ['/carwash/services',                   () => import('../pages/CarWash/CarWashServices')],
  ['/carwash/payments',                   () => import('../pages/CarWash/CarWashPayments')],
  ['/carwash/deposits',                   () => import('../pages/CarWash/CarWashDeposits')],
  ['/carwash/expenses',                   () => import('../pages/CarWash/CarWashExpenses')],
  ['/carwash/staff',                      () => import('../pages/CarWash/CarWashStaff')],
  ['/carwash/reports',                    () => import('../pages/CarWash/CarWashReports')],
  ['/carwash/customers',                  () => import('../pages/CarWash/CarWashCustomers')],
  ['/carwash/loyalty',                    () => import('../pages/CarWash/CarWashLoyalty')],
  ['/carwash/mpesa-notifications',        () => import('../pages/CarWash/CarWashMpesaNotifications')],

  // HR
  ['/hr/dashboard',                       () => import('../pages/HR/HRDashboard')],
  ['/hr/employees',                       () => import('../pages/HR/Employees')],
  ['/hr/employees/new',                   () => import('../pages/HR/AddEmployee')],
  ['/hr/setup',                           () => import('../pages/HR/HRSetup')],
  ['/hr/leave',                           () => import('../pages/HR/LeaveApplications')],
  ['/hr/payroll',                         () => import('../pages/HR/PayrollPeriods')],
  ['/hr/statutory',                       () => import('../pages/HR/StatutoryDeductions')],
  ['/hr/appraisals',                      () => import('../pages/HR/Appraisals')],
  ['/hr/attendance',                      () => import('../pages/HR/HRAttendance')],
  ['/hr/leave/types',                     () => import('../pages/HR/LeaveTypes')],
  ['/hr/leave/balances',                  () => import('../pages/HR/LeaveBalances')],
  ['/hr/appraisals/kpis',                 () => import('../pages/HR/KpiLibrary')],
  ['/hr/appraisals/cycles',               () => import('../pages/HR/AppraisalCycles')],
  ['/hr/appraisals',                      () => import('../pages/HR/Appraisals')],
  ['/hr/letters',                         () => import('../pages/HR/HRLetters')],
  ['/hr/statutory',                       () => import('../pages/HR/StatutoryDeductions')],
  ['/hr/reports/headcount',               () => import('../pages/HR/HRReportHeadcount')],
  ['/hr/reports/payroll',                 () => import('../pages/HR/HRReportPayroll')],
  ['/hr/reports/leave',                   () => import('../pages/HR/HRReportLeave')],
  ['/hr/reports/p9',                      () => import('../pages/HR/HRReportP9')],
  ['/hr/reports/attendance',              () => import('../pages/HR/HRReportAttendance')],
  ['/hr/reports/remittance',              () => import('../pages/HR/HRRemittance')],

  // Property Sale
  ['/sale/dashboard',                     () => import('../pages/PropertySale/PropertySaleDashboard')],
  ['/sale/listings',                      () => import('../pages/PropertySale/SaleListings')],
  ['/sale/projects',                      () => import('../pages/PropertySale/SaleProjects')],
  ['/sale/units',                         () => import('../pages/PropertySale/SaleUnits')],
  ['/sale/buyers',                        () => import('../pages/PropertySale/SaleBuyers')],
  ['/sale/agents',                        () => import('../pages/PropertySale/SaleAgents')],
  ['/sale/offers',                        () => import('../pages/PropertySale/SaleOffers')],
  ['/sale/deals',                         () => import('../pages/PropertySale/SaleDeals')],
  ['/sale/payments',                      () => import('../pages/PropertySale/SalePayments')],
  ['/sale/commissions',                   () => import('../pages/PropertySale/SaleCommissions')],
  ['/sale/reports',                       () => import('../pages/PropertySale/SaleReportsHub')],
  ['/sale/crm/leads',                     () => import('../pages/PropertySale/SaleLeads')],
  ['/sale/crm/activities',                () => import('../pages/PropertySale/SaleActivities')],
  ['/sale/listings/new',                  () => import('../pages/PropertySale/SaleListingForm')],
  ['/sale/deals/new',                     () => import('../pages/PropertySale/SaleDealForm')],
  ['/sale/buyers/new',                    () => import('../pages/PropertySale/SaleBuyerForm')],
  ['/sale/owners/new',                    () => import('../pages/PropertySale/SaleOwnerForm')],
  ['/sale/agents/new',                    () => import('../pages/PropertySale/SaleAgentForm')],

  // Inventory & POS
  ['/inventory/dashboard',                () => import('../pages/Inventory/InventoryDashboard')],
  ['/inventory/products',                 () => import('../pages/Inventory/InvProducts')],
  ['/inventory/purchase-orders',          () => import('../pages/Inventory/InvPurchaseOrders')],
  ['/inventory/suppliers',                () => import('../pages/Inventory/InvSuppliers')],
  ['/inventory/etims',                    () => import('../pages/Inventory/InvEtimsSettings')],
  ['/inventory/transfers',                () => import('../pages/Inventory/InvStockTransfers')],
  ['/inventory/adjustments',              () => import('../pages/Inventory/InvStockAdjustments')],
  ['/inventory/stock-takes',              () => import('../pages/Inventory/InvStockTakes')],
  ['/inventory/expiring',                 () => import('../pages/Inventory/InvExpiringStock')],
  ['/inventory/serials',                  () => import('../pages/Inventory/InvSerials')],
  ['/pos/terminal',                       () => import('../pages/Inventory/POSTerminal')],
  ['/pos/sales',                          () => import('../pages/Inventory/POSSalesHistory')],
  ['/pos/returns',                        () => import('../pages/Inventory/POSReturns')],
  ['/inventory/credit-customers',         () => import('../pages/Inventory/InvCreditCustomers')],
  ['/inventory/credit-payments',          () => import('../pages/Inventory/InvCreditCustomers')],
  ['/inventory/cash-differences',         () => import('../pages/Inventory/InvTillShortages')],
  ['/inventory/staff-shortages',          () => import('../pages/Inventory/InvTillShortages')],
  ['/inventory/suppliers/new',            () => import('../pages/Inventory/InvSupplierForm')],
  ['/inventory/products/new',             () => import('../pages/Inventory/InvProductForm')],
  ['/inventory/purchase-orders/new',      () => import('../pages/Inventory/InvPurchaseOrderForm')],
  ['/inventory/adjustments/new',          () => import('../pages/Inventory/InvStockEntryForm')],
  ['/inventory/pos-pins',                 () => import('../pages/Inventory/POSPins')],

  // Milik Legal
  ['/legal/dashboard',                    () => import('../pages/Legal/LegalDashboard')],
  ['/legal/settings',                     () => import('../pages/Legal/LegalSettings')],
  ['/legal/matters/new',                  () => import('../pages/Legal/MatterForm')],
  ['/legal/matters',                      () => import('../pages/Legal/LegalMatters')],
  ['/legal/conflicts/new',                () => import('../pages/Legal/ConflictCheckRun')],
  ['/legal/conflicts',                    () => import('../pages/Legal/LegalConflicts')],
  ['/legal/clients/new',                  () => import('../pages/Clients/ClientForm')],
  ['/legal/clients',                      () => import('../pages/Clients/ClientsList')],

  // Clients (Contract Management)
  ['/clients/dashboard',                  () => import('../pages/Clients/ClientsDashboard')],
  ['/clients/contracts',                  () => import('../pages/Clients/ClientsContracts')],
  ['/clients/billing/run',                () => import('../pages/Clients/BillingRun')],
  ['/clients/billing/runs',               () => import('../pages/Clients/BillingRunHistory')],
  ['/clients/billing/settings',           () => import('../pages/Clients/BillingSettings')],
  ['/clients/invoices',                   () => import('../pages/Clients/ClientsInvoices')],
  ['/clients/notes',                      () => import('../pages/Clients/CreditNotes')],
  ['/clients/quotes',                     () => import('../pages/Clients/Quotes')],
  ['/clients/revenue',                    () => import('../pages/Clients/RevenueRecognition')],
  ['/clients/receipts',                   () => import('../pages/Clients/ClientReceipts')],
  ['/clients/mpesa-unmatched',            () => import('../pages/Clients/ClientMpesaUnmatched')],
  ['/clients/wht-certificates',           () => import('../pages/Clients/ClientWhtCertificates')],
  ['/clients/collections/settings',       () => import('../pages/Clients/ClientDunningSettings')],
  ['/clients/collections',                () => import('../pages/Clients/ClientCollections')],
  ['/clients/reports',                    () => import('../pages/Clients/ClientReports')],
  ['/clients/etims',                      () => import('../pages/Clients/ClientEtimsSettings')],
  ['/clients/new',                        () => import('../pages/Clients/ClientForm')],
  ['/clients',                            () => import('../pages/Clients/ClientsList')],

  // System Admin / Company Setup
  ['/system-setup',                       () => import('../pages/SystemSetup/SystemSetup')],
  ['/add-company',                        () => import('../pages/SystemSetup/AddCompanyWizard')],
  ['/add-user',                           () => import('../pages/SystemSetup/AddUsers')],
  ['/company-setup',                      () => import('../pages/companySetup/CompanySetupPage')],
  ['/portal-users',                       () => import('../pages/companySetup/PortalUsersPage')],
];

const started = new Set(); // paths already preloaded (or with nothing to preload)

const factoryFor = (path) => {
  let best = null;
  let bestLen = 0;
  for (const [prefix, factory] of PRELOAD_ENTRIES) {
    const matches = prefix.endsWith('/')
      ? path.startsWith(prefix)
      : path === prefix || path.startsWith(prefix + '/');
    if (matches && prefix.length > bestLen) {
      best = factory;
      bestLen = prefix.length;
    }
  }
  return best;
};

export function preloadRoute(route) {
  if (!route) return;
  const path = route.split('?')[0];
  if (started.has(path)) return;
  started.add(path);
  const factory = factoryFor(path);
  if (factory) factory().catch(() => started.delete(path)); // a failed load may be retried later
}

// Background preloads, one chunk per idle moment so they never compete with the page being opened.
const queue = [];
let idleHandle = null;
const hasIdle = typeof requestIdleCallback === 'function';

const drain = () => {
  idleHandle = null;
  preloadRoute(queue.shift());
  if (queue.length) idleHandle = hasIdle ? requestIdleCallback(drain, { timeout: 3000 }) : setTimeout(drain, 300);
};

/** Preloads these pages when the browser is idle, skipping any already loaded or queued. */
export function preloadRoutesWhenIdle(routes) {
  for (const route of routes) {
    const path = route?.split('?')[0];
    if (path && !started.has(path) && !queue.includes(path)) queue.push(path);
  }
  if (queue.length && idleHandle === null) {
    idleHandle = hasIdle ? requestIdleCallback(drain, { timeout: 3000 }) : setTimeout(drain, 300);
  }
}
