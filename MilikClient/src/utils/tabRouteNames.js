const routeNames = {
  '/dashboard': 'Dashboard',
  '/moduleDashboard': 'Choose Module',
  // /system-setup redirects to the overview
  '/system-setup': 'Overview',
  '/system-setup/overview': 'Overview',
  '/system-setup/companies': 'Companies',
  '/system-setup/setup': 'Setup',
  '/system-setup/trials': 'Setup',
  '/system-setup/licences': 'Licences',
  '/system-setup/security': 'Security',
  '/system-setup/health': 'Health',
  '/system-setup/analytics': 'Analytics',
  '/system-setup/users': 'Users',
  '/system-setup/rights': 'System Rights',
  '/system-setup/database': 'Database',
  '/system-setup/sessions': 'Sessions',
  '/system-setup/audit': 'Audit Log',
  '/company-setup': 'Profile',
  '/company-setup/structure': 'Structure',
  '/company-setup/payments': 'Payments',
  '/company-setup/email': 'Email',
  '/company-setup/sms': 'SMS',
  '/company-setup/activities': 'Activities',
  '/add-company': 'New Company',
  '/add-user': 'New User',
  '/properties': 'Properties',
  '/properties/new': 'New Property',
  '/properties/commission-settings': 'Commission Settings',
  '/properties/commissions-list': 'Commission List',
  '/tenants': 'Tenants',
  '/tenants/deposits': 'Tenant Deposits',
  '/tenants/terminated': 'Terminated Tenants',
  '/tenants/take-on-balances': 'Take-On Balances',
  '/agreements': 'Tenant Agreements',
  '/invoices/rental': 'Rental Invoices',
  '/invoices/new': 'New Invoice',
  '/invoices/notes': 'Credit & Debit Notes',
  '/invoices/notes/new': 'New Note',
  '/invoices/lease-fee/new': 'New Lease Fee',
  '/receipts': 'Receipts',
  '/receipts/new': 'New Receipt',
  '/receipts/landlord': 'Landlord Receipts',
  '/receipts/mpesa-collections':  'M-Pesa Collections',
  '/receipts/coop-collections':   'Co-op Collections',
  '/receipts/kcb-collections':    'KCB Collections',
  '/receipts/equity-payment-links': 'Equity Payment Links',
  '/receipts/prepayments': 'Prepayments',
  '/receipts/instant': 'Instant Receipts',
  '/maintenances': 'Maintenance',
  '/inspections': 'Inspections',
  '/landlords': 'Landlords',
  '/landlords/new': 'New Landlord',
  '/landlord-payments': 'Landlord Payments',
  '/landlord/statements': 'Landlord Statements',
  '/landlord/processed-statements': 'Statement History',
  '/financial/landlord-statement': 'Landlord Statement',
  '/units': 'Units',
  '/units/new': 'New Unit',
  '/units/space-types': 'Unit Types',
  '/vacants': 'Availability Status',
  '/financial/chart-of-accounts': 'Chart of Accounts',
  '/financial/payment-vouchers': 'Payment Vouchers',
  '/financial/service-providers': 'Service Providers',
  '/expenses/requisition': 'Expense Requisition',
  '/landlords/standing-orders': 'Landlord Standing Orders',
  '/landlords/advancement': 'Landlord Advances',
  '/landlords/advancement/new': 'New Landlord Advance',
  '/financial/journals': 'Journals',
  '/reports/paid-balance': 'Paid & Balance',
  '/reports/rental-collection': 'Rental Collection',
  '/reports/aged-analysis': 'Aged Analysis',
  '/reports/zone-vacancy': 'Zone Vacancy',
  '/reports/property-income-summary': 'Income & Expense Summary',
  '/reports/mri-tax-summary': 'Rental Income Tax',
  '/reports/commissions': 'Commission Reports',
  '/reports/trial-balance': 'Trial Balance',
  '/reports/income-statement': 'Income Statement',
  '/reports/balance-sheet': 'Balance Sheet',
  '/reports/tax-reports': 'Tax Reports',
  '/accounts/dashboard': 'Dashboard',
  '/accounts/chart-of-accounts': 'Chart of Accounts',
  '/accounts/journals': 'Journal Entries',
  '/accounts/payment-vouchers': 'Payment Vouchers',
  '/accounts/payment-vouchers/new': 'New Voucher',
  '/accounts/petty-cash': 'Petty Cash Ledger',
  '/accounts/petty-cash/accounts': 'Petty Cash Accounts',
  '/accounts/expenses': 'Expense Requisitions',
  '/accounts/service-providers': 'Service Providers',
  '/accounts/trial-balance': 'Trial Balance',
  '/accounts/income-statement': 'Income Statement',
  '/accounts/profit-by-tag': 'Profit by Tag',
  '/accounts/balance-sheet': 'Balance Sheet',
  '/accounts/tax-reports': 'Tax Reports',
  '/accounts/cash-flow': 'Cash Flow Statement',
  '/accounts/arrears-aged-analysis': 'Arrears Aged Analysis',
  '/accounts/payment-aged-analysis': 'Payment Aged Analysis',
  '/accounts/bank-reconciliation': 'Bank Reconciliation',
  '/accounts/fixed-assets': 'Asset Register',
  '/accounts/fixed-assets/depreciation': 'Depreciation',
  '/accounts/budget': 'Budget Plans',
  '/accounts/budget/analysis': 'Budget vs Actual',
  '/accounts/creditor-ledger': 'Creditors Ledger',
  '/meter-readings': 'Meter Readings',
  '/invoices/late-penalties': 'Late Penalties',
  '/settings': 'Operational Settings',
  '/communications/sms': 'SMS Manager',
  '/communications/email': 'Email Manager',
  '/clients': 'Clients',
  '/clients/dashboard': 'Dashboard',
  '/clients/new': 'New Client',
  '/clients/contracts': 'Contracts',
  '/clients/invoices': 'Client Invoices',
  '/clients/receipts': 'Client Receipts',
  '/clients/receipts/new': 'Record Receipt',
  '/clients/mpesa-unmatched': 'Unmatched M-Pesa',
  '/clients/wht-certificates': 'WHT Certificates',
  '/clients/collections': 'Collections',
  '/clients/collections/settings': 'Dunning Settings',
  '/clients/reports/ar-aging': 'AR Aging',
  '/clients/reports/revenue': 'Client Revenue',
  '/clients/reports/billing-forecast': 'Billing Forecast',
  '/clients/reports/contract-register': 'Contract Register',
  '/clients/reports/renewals': 'Renewals',
  '/clients/reports/sales-vat': 'Sales VAT',
  '/clients/reports/wht-by-client': 'WHT by Client',
  '/clients/etims': 'KRA eTIMS',
  '/clients/contracts/new': 'New Contract',
  '/clients/billing/run': 'Billing Run',
  '/clients/billing/runs': 'Billing Runs',
  '/clients/billing/settings': 'Billing Settings',
  '/clients/invoices/new': 'New Invoice',
  '/clients/notes': 'Credit & Debit Notes',
  '/clients/quotes': 'Quotes',
  '/clients/quotes/new': 'New Quote',
  '/clients/revenue': 'Revenue Recognition',
  '/carwash/dashboard': 'Dashboard',
  '/carwash/jobs': 'Jobs',
  '/carwash/jobs/new': 'New Job',
  '/carwash/accounts': 'Credit Accounts',
  '/carwash/services': 'Services',
  '/carwash/payments': 'Payments',
  '/carwash/deposits': 'Deposits',
  '/carwash/expenses': 'Expenses',
  '/carwash/cashbooks': 'Cashbooks',
  '/carwash/chart-of-accounts': 'Chart of Accounts',
  '/carwash/staff': 'Staff',
  '/carwash/commissions': 'Commissions',
  '/carwash/commissions/payouts': 'Payouts',
  '/carwash/commissions/rules': 'Comm. Rules',
  '/carwash/commissions/savings': 'Staff Savings',
  '/carwash/loyalty': 'Loyalty',
  '/carwash/branches': 'Branches',
  '/carwash/reports': 'Reports',
  '/carwash/reports/services': 'Service Report',
  '/carwash/reports/staff': 'Staff Report',
  '/inventory/dashboard': 'Dashboard',
  '/inventory/locations': 'Locations',
  '/inventory/categories': 'Categories',
  '/inventory/products': 'Products',
  '/inventory/suppliers': 'Suppliers',
  '/inventory/purchase-orders': 'Purchase Orders',
  '/inventory/transfers': 'Transfers',
  '/inventory/stock-movements': 'Stock Movements',
  '/inventory/adjustments': 'Stock Adjustments',
  '/inventory/valuation': 'Stock Valuation',
  '/inventory/tills': 'Tills & Registers',
  '/pos/terminal': 'POS Terminal',
  '/pos/sales': 'Sales History',
  '/pos/sessions': 'Sessions',
  '/hr/dashboard': 'Dashboard',
  '/hr/employees': 'Employees',
  '/hr/employees/new': 'New Employee',
  '/hr/setup': 'Setup',
  '/hr/leave': 'Leave',
  '/hr/leave/types': 'Leave Types',
  '/hr/payroll': 'Payroll',
  '/hr/reports/headcount': 'Headcount Report',
  '/hr/reports/payroll': 'Payroll Summary',
  '/hr/reports/leave': 'Leave Summary',
  '/hr/reports/p9': 'P9 Form',
  '/hr/leave/balances': 'Leave Balances',
  '/hr/statutory': 'Statutory Deductions',
  '/hr/appraisals/kpis': 'KPI Library',
  '/hr/appraisals/cycles': 'Appraisal Cycles',
  '/hr/appraisals': 'Appraisals',
  '/hr/letters': 'HR Letters',
  '/sale/dashboard': 'Dashboard',
  '/sale/listings': 'Listings',
  '/sale/projects': 'Projects',
  '/sale/units': 'Units',
  '/sale/buyers': 'Buyers',
  '/sale/agents': 'Agents',
  '/sale/offers': 'Offers',
  '/sale/deals': 'Deals',
  '/sale/payments': 'Payments',
  '/sale/commissions': 'Broker Commissions',
  '/sale/reports': 'Reports',
  '/sale/reports/sales': 'Monthly Sales',
  '/sale/financials': 'GL & Accounts',
  '/sale/chart-of-accounts': 'Chart of Accounts',
};

export const getPageTitle = (pathname) => {
  if (routeNames[pathname]) return routeNames[pathname];

  if (/^\/hr\/employees\/[^/]+\/edit$/.test(pathname)) return 'Edit Employee';
  if (/^\/hr\/employees\/[^/]+$/.test(pathname)) return 'Employee Profile';
  if (/^\/hr\/payroll\/[^/]+\/payslip\/[^/]+$/.test(pathname)) return 'Payslip';
  if (/^\/hr\/payroll\/[^/]+$/.test(pathname)) return 'Payroll Period';

  const parts = pathname.split('/').filter(Boolean);

  if (pathname.startsWith('/add-company/')) return 'Company Details';
  if (pathname.startsWith('/add-user/')) return 'User Access';
  if (pathname.startsWith('/properties/edit/')) return 'Property Details';
  if (
    pathname === '/tenant/new' ||
    (pathname.startsWith('/tenant/') && pathname.endsWith('/edit'))
  ) return 'Tenant Details';
  if (/^\/landlords\/advancement\/[^/]+\/edit$/.test(pathname)) return 'Edit Landlord Advance';
  if (
    pathname.startsWith('/units/') &&
    pathname !== '/units/new' &&
    parts.length === 2
  ) return 'Unit Details';
  if (
    /^\/(financial|accounts|carwash|hr|sale)\/chart-of-accounts\/.+\/activity$/.test(pathname)
  ) return 'Ledger Activity';
  // Low-priority fallback for a raw/refreshed load of a client detail page —
  // callers that navigate here normally pass the real client name via
  // location.state.tabTitle (see ClientsList.jsx etc.), which takes priority
  // over this. Without it the tab title fell back to the raw ObjectId.
  if (/^\/clients\/contracts\/[a-f0-9]{24}$/i.test(pathname)) return 'Contract';
  if (/^\/clients\/contracts\/[a-f0-9]{24}\/edit$/i.test(pathname)) return 'Edit Contract';
  if (/^\/clients\/invoices\/[a-f0-9]{24}$/i.test(pathname)) return 'Invoice';
  if (/^\/clients\/invoices\/[a-f0-9]{24}\/edit$/i.test(pathname)) return 'Edit Invoice';
  if (/^\/clients\/quotes\/[a-f0-9]{24}\/edit$/i.test(pathname)) return 'Quote';
  if (/^\/clients\/billing\/runs\/[a-f0-9]{24}$/i.test(pathname)) return 'Billing Run Detail';
  if (/^\/clients\/[a-f0-9]{24}$/i.test(pathname)) return 'Client Details';
  if (/^\/clients\/[a-f0-9]{24}\/edit$/i.test(pathname)) return 'Edit Client';

  if (parts.length > 0) {
    const last = parts[parts.length - 1];
    return last.charAt(0).toUpperCase() + last.slice(1).replace(/-/g, ' ');
  }

  return 'New Tab';
};
