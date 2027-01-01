import { getTerm } from '../hooks/useTerm';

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
  '/accounts/service-providers/new': 'New Service Provider',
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
  '/legal/dashboard': 'Dashboard',
  '/legal/settings': 'Legal Settings',
  '/legal/matters': 'Matters',
  '/legal/matters/new': 'New Matter',
  '/legal/conflicts': 'Conflict Checks',
  '/legal/conflicts/new': 'Run Conflict Check',
  '/legal/clients': 'Clients',
  '/legal/clients/new': 'New Client',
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
  '/inventory/stock-takes': 'Stock Takes',
  '/inventory/valuation': 'Stock Valuation',
  '/inventory/tills': 'Tills & Registers',
  '/inventory/etims': 'KRA eTIMS',
  '/inventory/pos-pins': 'Till Staff',
  '/pos/terminal': 'POS Terminal',
  '/pos/sales': 'Sales History',
  '/pos/returns': 'Returns',
  '/inventory/credit-customers': 'Credit Customers',
  '/inventory/credit-payments': 'Credit Payments',
  '/inventory/cash-differences': 'Cash Differences',
  '/inventory/staff-shortages': 'Staff Shortages',
  '/inventory/suppliers/new': 'New Supplier',
  '/inventory/products/new': 'New Product',
  '/inventory/purchase-orders/new': 'New Purchase Order',
  '/inventory/adjustments/new': 'New Stock Entry',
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
  // pages offered by the menu search (named here so neither shows a guessed name)
  '/my-account': 'My Account',
  '/accounts/cost-centres': 'Cost Centres',
  '/accounts/journals/new': 'New Journal',
  '/accounts/liability-subledger': 'Liability Subledger',
  '/accounts/gl-integrity': 'GL Integrity',
  '/accounts/vat-remittance': 'VAT Remittance',
  '/accounts/wht-remittance': 'WHT Remittance',
  '/accounts/accounting-periods': 'Accounting Periods',
  '/accounts/year-end-close': 'Year-End Close',
  '/accounts/financial-ratios': 'Financial Ratios',
  '/carwash/washboard': 'Washboard',
  '/carwash/customers': 'Customers',
  '/carwash/customers/opening-balances': 'Customer Opening Balances',
  '/carwash/customers/credit-balances': 'Customer Credit Balances',
  '/carwash/reports/expenses': 'Expenses Report',
  '/carwash/commissions/damages': 'Staff Damages',
  '/carwash/mpesa-notifications': 'M-Pesa Notifications',
  '/inventory/low-stock': 'Low Stock',
  '/inventory/expiring': 'Expiring Stock',
  '/inventory/serials': 'Serial Numbers',
  '/inventory/setup/tax-groups': 'Tax Groups',
  '/inventory/setup/units': 'Units of Measure',
  '/inventory/setup/payment-methods': 'Payment Methods',
  '/hr/payroll/register': 'Payroll Register',
  '/hr/reports/attendance': 'Attendance Report',
  '/hr/reports/remittance': 'Statutory Remittance Report',
  '/hr/attendance': 'Attendance',
  '/hr/financials': 'GL & Accounts',
  '/hr/chart-of-accounts': 'Chart of Accounts',
  '/sale/availability': 'Availability',
  '/sale/owners': 'Owners',
  '/sale/owner-statements': 'Owner Statements',
  '/sale/owner-statements/approved': 'Approved Owner Statements',
  '/sale/owner-payouts': 'Owner Payouts',
  '/sale/advocates': 'Advocates',
  '/sale/advocate-remittances': 'Advocate Remittances',
  '/sale/advocate-remittances/history': 'Advocate Remittance History',
  '/sale/agency-commissions': 'Agency Commissions',
  '/sale/commission-payouts': 'Commission Payouts',
  '/sale/commission-receipts': 'Commission Receipts',
  '/sale/reports/commission-receivable': 'Commission Receivable',
  '/sale/reports/deposits-pending': 'Deposits Pending',
  '/sale/reports/commission-earned-vs-received': 'Commission Earned vs Received',
  '/sale/reports/cash-flow': 'Sales Cash Flow',
  '/sale/reports/funnel': 'Sales Funnel',
  '/sale/crm/activities': 'CRM Activities',
  '/sale/schedule': 'Payment Schedule',
  '/sale/invoices': 'Sale Invoices',
  '/sale/templates': 'Message Templates',
  '/users': 'Users',
  '/users/new': 'New User',
  '/users/access-report': 'Access Report',
  '/landlord-payment-history': 'Landlord Payment History',
  '/financial/property-performance-statement': 'Property Performance Statement',
  '/landlord/management-fee-invoices': 'Management Fee Invoices',
  '/landlord/statement-allocations': 'Statement Allocations',
  '/properties/zones': 'Zones',
  '/property-expenses': 'Property Expenses',
  '/invoices/lease-fee': 'Lease Fees',
  '/invoices/utility-bills': 'Utility Bills',
  '/invoices/vat': 'VAT Invoices',
  '/receipts/batch': 'Batch Receipts',
  '/financial/petty-cash': 'Petty Cash',
  '/expenses/payment-vouchers': 'Payment Vouchers',
  '/financial/journals/new': 'New Journal',
  '/reports/export': 'Report Export',
  '/reports/rental-aged-analysis': 'Rental Aged Analysis',
  '/help/documentation': 'Documentation',
  '/help/support': 'Support',
  '/help/about': 'About Milik',
};

export const getPageTitle = (pathname) => {
  if (routeNames[pathname]) return routeNames[pathname];

  if (/^\/hr\/employees\/[^/]+\/edit$/.test(pathname)) return 'Edit Employee';
  if (/^\/inventory\/suppliers\/[^/]+\/edit$/.test(pathname)) return 'Edit Supplier';
  if (/^\/accounts\/service-providers\/[^/]+\/edit$/.test(pathname)) return 'Edit Service Provider';
  if (/^\/inventory\/products\/[^/]+\/edit$/.test(pathname)) return 'Edit Product';
  if (/^\/inventory\/purchase-orders\/[^/]+\/edit$/.test(pathname)) return 'Edit Purchase Order';
  if (/^\/hr\/employees\/[^/]+$/.test(pathname)) return 'Employee Profile';
  if (/^\/hr\/payroll\/[^/]+\/payslip\/[^/]+$/.test(pathname)) return 'Payslip';
  if (/^\/hr\/payroll\/[^/]+$/.test(pathname)) return 'Payroll Period';
  if (pathname === '/sale/projects/new') return 'New Project';
  if (/^\/sale\/projects\/[^/]+\/edit$/.test(pathname)) return 'Edit Project';
  if (pathname === '/sale/listings/new') return 'New Listing';
  if (/^\/sale\/listings\/[^/]+\/edit$/.test(pathname)) return 'Edit Listing';
  if (pathname === '/sale/deals/new') return 'New Deal';
  if (/^\/sale\/deals\/[^/]+\/edit$/.test(pathname)) return 'Edit Deal';
  if (pathname === '/sale/buyers/new') return 'New Buyer';
  if (/^\/sale\/buyers\/[^/]+\/edit$/.test(pathname)) return 'Edit Buyer';
  if (pathname === '/sale/owners/new') return 'New Owner';
  if (/^\/sale\/owners\/[^/]+\/edit$/.test(pathname)) return 'Edit Owner';
  if (pathname === '/sale/agents/new') return 'New Agent';
  if (/^\/sale\/agents\/[^/]+\/edit$/.test(pathname)) return 'Edit Agent';
  if (/^\/legal\/matters\/[^/]+\/edit$/.test(pathname)) return 'Edit Matter';
  if (/^\/legal\/matters\/[^/]+$/.test(pathname)) return 'Matter';
  if (/^\/legal\/conflicts\/[^/]+$/.test(pathname)) return 'Conflict Check';
  if (/^\/legal\/clients\/[^/]+\/edit$/.test(pathname)) return 'Edit Client';
  if (/^\/legal\/clients\/[^/]+$/.test(pathname)) return 'Client';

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

// A page's name in the company's own words (e.g. "Residents" for tenants); null when it has no such name.
export const resolveRouteTitle = (route, terminology) => {
  if (!route || !terminology) return null;
  const t = (key) => getTerm(terminology, key);
  const overrides = {
    '/tenants':                       t('tenants'),
    '/tenants/deposits':              `${t('tenant')} Deposits`,
    '/tenants/terminated':            `Terminated ${t('tenants')}`,
    '/tenants/take-on-balances':      'Take-On Balances',
    '/agreements':                    `${t('tenant')} Agreements`,
    '/properties':                    t('properties'),
    '/properties/new':                `New ${t('property')}`,
    '/landlords':                     t('landlords'),
    '/landlords/new':                 `New ${t('landlord')}`,
    '/landlord-payments':             `${t('landlord')} Payments`,
    '/landlord/statements':           `${t('landlord')} Statements`,
    '/landlord/processed-statements': 'Processed Statements',
    '/financial/landlord-statement':  `${t('landlord')} Statement`,
    '/units':                         t('units'),
    '/units/new':                     `New ${t('unit')}`,
    '/units/space-types':             `${t('unit')} Types`,
    '/vacants':                       `${t('unit')} Availability`,
    '/invoices/rental':               `Rental ${t('invoices')}`,
    '/receipts':                      t('receipts'),
    '/receipts/landlord':             `${t('landlord')} ${t('receipts')}`,
    '/meter-readings':                `${t('meter')} Readings`,
    // Sales module
    '/sale/listings':                 t('saleListings'),
    '/sale/projects':                 t('saleProjects'),
    '/sale/units':                    t('saleUnits'),
    '/sale/buyers':                   t('saleBuyers'),
    '/sale/agents':                   t('saleAgents'),
    '/sale/agents/performance':       `${t('saleAgent')} Performance`,
    '/sale/offers':                   t('saleOffers'),
    '/sale/deals':                    t('saleDeals'),
    '/sale/crm/leads':                t('saleLeads'),
  };
  if (overrides[route] != null) return overrides[route];

  if (route.startsWith('/properties/edit/')) return `${t('property')} Details`;
  if (route === '/sale/projects/new') return `New ${t('saleProject')}`;
  if (route.startsWith('/sale/projects/') && route.endsWith('/edit')) return `Edit ${t('saleProject')}`;
  if (route.startsWith('/sale/projects/')) return `${t('saleProject')} Details`;
  // New / edit pages for sale records: "New Buyer", "Edit Deal" in the company's own words
  {
    const m = /^\/sale\/(listings|deals|buyers|owners|agents)\/(?:new|[^/]+\/edit)$/.exec(route);
    if (m) {
      const term = { listings: 'saleListing', deals: 'saleDeal', buyers: 'saleBuyer', owners: 'saleOwner', agents: 'saleAgent' }[m[1]];
      return `${route.endsWith('/new') ? 'New' : 'Edit'} ${t(term)}`;
    }
  }
  if (
    route === '/tenant/new' ||
    (route.startsWith('/tenant/') && route.endsWith('/edit'))
  ) return `${t('tenant')} Details`;
  if (
    route.startsWith('/units/') &&
    route !== '/units/new' &&
    route.split('/').filter(Boolean).length === 2
  ) return `${t('unit')} Details`;

  return null;
};
