export const ACCESS_SECTIONS = [
  // ─── Workspace & Setup ──────────────────────────────────────────────────────
  {
    id: 'workspace',
    label: 'Workspace & Setup',
    permissions: [
      { resource: 'dashboard',       action: 'view',   label: 'View dashboard' },
      { resource: 'companySettings', action: 'view',   label: 'Open company setup & settings' },
      { resource: 'companySettings', action: 'update', label: 'Update company setup & settings' },
    ],
  },

  // ─── Users & Access ─────────────────────────────────────────────────────────
  {
    id: 'users',
    label: 'Users & Access',
    permissions: [
      { resource: 'users', action: 'view',   label: 'View users' },
      { resource: 'users', action: 'create', label: 'Create users' },
      { resource: 'users', action: 'update', label: 'Update user details & permissions' },
      { resource: 'users', action: 'lock',   label: 'Lock or unlock users' },
      { resource: 'users', action: 'delete', label: 'Deactivate or delete users' },
    ],
  },

  // ─── Properties, Units & Tenants ────────────────────────────────────────────
  {
    id: 'property',
    label: 'Properties, Units & Tenants',
    permissions: [
      { resource: 'properties', action: 'view',      label: 'View properties',                    moduleKey: 'propertyManagement' },
      { resource: 'properties', action: 'create',    label: 'Create properties',                  moduleKey: 'propertyManagement' },
      { resource: 'properties', action: 'update',    label: 'Update properties',                  moduleKey: 'propertyManagement' },
      { resource: 'properties', action: 'delete',    label: 'Delete / archive properties',        moduleKey: 'propertyManagement' },
      { resource: 'units',      action: 'view',      label: 'View units & availability',          moduleKey: 'propertyManagement' },
      { resource: 'units',      action: 'create',    label: 'Create units',                       moduleKey: 'propertyManagement' },
      { resource: 'units',      action: 'update',    label: 'Update units',                       moduleKey: 'propertyManagement' },
      { resource: 'units',      action: 'delete',    label: 'Delete / archive units',             moduleKey: 'propertyManagement' },
      { resource: 'tenants',    action: 'view',      label: 'View tenants',                       moduleKey: 'propertyManagement' },
      { resource: 'tenants',    action: 'create',    label: 'Create tenants',                     moduleKey: 'propertyManagement' },
      { resource: 'tenants',    action: 'update',    label: 'Update tenants',                     moduleKey: 'propertyManagement' },
      { resource: 'tenants',    action: 'terminate', label: 'Process tenant terminations / notices', moduleKey: 'propertyManagement' },
      { resource: 'tenants',    action: 'delete',    label: 'Delete tenant records',              moduleKey: 'propertyManagement' },
    ],
  },

  // ─── Leases & Agreements ────────────────────────────────────────────────────
  {
    id: 'leases',
    label: 'Leases & Agreements',
    permissions: [
      { resource: 'leases', action: 'view',      label: 'View lease agreements',             moduleKey: 'propertyManagement' },
      { resource: 'leases', action: 'create',    label: 'Create lease agreements',           moduleKey: 'propertyManagement' },
      { resource: 'leases', action: 'update',    label: 'Update / renew leases',             moduleKey: 'propertyManagement' },
      { resource: 'leases', action: 'terminate', label: 'Terminate leases',                  moduleKey: 'propertyManagement' },
      { resource: 'leases', action: 'delete',    label: 'Delete lease records',              moduleKey: 'propertyManagement' },
      { resource: 'deposits',       action: 'view',   label: 'View tenant deposits',         moduleKey: 'propertyManagement' },
      { resource: 'deposits',       action: 'create', label: 'Record tenant deposits',       moduleKey: 'propertyManagement' },
      { resource: 'deposits',       action: 'refund', label: 'Refund / release deposits',    moduleKey: 'propertyManagement' },
      { resource: 'takeOnBalances', action: 'view',   label: 'View take-on balances',        moduleKey: 'propertyManagement' },
      { resource: 'takeOnBalances', action: 'create', label: 'Create / edit take-on entries',moduleKey: 'propertyManagement' },
      { resource: 'takeOnBalances', action: 'update', label: 'Edit existing take-on entries', moduleKey: 'propertyManagement' },
    ],
  },

  // ─── Invoicing, Receipting & Statements ─────────────────────────────────────
  {
    id: 'collections',
    label: 'Invoicing, Receipting & Statements',
    permissions: [
      { resource: 'tenantInvoices', action: 'view',    label: 'View tenant invoices',                 moduleKey: 'propertyManagement' },
      { resource: 'tenantInvoices', action: 'create',  label: 'Create invoices / credit & debit notes',moduleKey: 'propertyManagement' },
      { resource: 'tenantInvoices', action: 'update',  label: 'Update tenant invoices',               moduleKey: 'propertyManagement' },
      { resource: 'tenantInvoices', action: 'reverse', label: 'Reverse / cancel invoices',            moduleKey: 'propertyManagement' },
      { resource: 'tenantInvoices', action: 'delete',  label: 'Delete invoice records',               moduleKey: 'propertyManagement' },
      { resource: 'tenantInvoices', action: 'export',  label: 'Print / export invoices',              moduleKey: 'propertyManagement' },
      { resource: 'receipts',       action: 'view',    label: 'View receipts',                        moduleKey: 'propertyManagement' },
      { resource: 'receipts',       action: 'create',  label: 'Record, edit & confirm receipts',      moduleKey: 'propertyManagement' },
      { resource: 'receipts',       action: 'import',  label: 'Import M-Pesa statements',             moduleKey: 'propertyManagement' },
      { resource: 'receipts',       action: 'reverse', label: 'Reverse receipts',                     moduleKey: 'propertyManagement' },
      { resource: 'receipts',       action: 'delete',  label: 'Delete receipt records',               moduleKey: 'propertyManagement' },
      { resource: 'receipts',       action: 'export',  label: 'Print / export receipts',              moduleKey: 'propertyManagement' },
      { resource: 'receipts',       action: 'reallocate',      label: 'Reallocate receipt invoice lines', moduleKey: 'propertyManagement' },
      { resource: 'receipts',       action: 'movePrepayment',  label: 'Move receipt to unapplied / prepayment', moduleKey: 'propertyManagement' },
      { resource: 'prepayments',    action: 'view',    label: 'View tenant prepayments',              moduleKey: 'propertyManagement' },
      { resource: 'prepayments',    action: 'create',  label: 'Record / apply prepayments',           moduleKey: 'propertyManagement' },
      { resource: 'statements',     action: 'view',    label: 'View landlord statements',             moduleKey: 'propertyManagement' },
      { resource: 'statements',     action: 'create',  label: 'Create landlord statements',           moduleKey: 'propertyManagement' },
      { resource: 'statements',     action: 'approve', label: 'Approve landlord statements',          moduleKey: 'propertyManagement' },
      { resource: 'statements',     action: 'update',  label: 'Revise / edit landlord statements',    moduleKey: 'propertyManagement' },
      { resource: 'statements',     action: 'send',    label: 'Send statements to landlords',         moduleKey: 'propertyManagement' },
      { resource: 'statements',     action: 'export',  label: 'Print / export landlord statements',   moduleKey: 'propertyManagement' },
      { resource: 'statements',     action: 'reverse', label: 'Reverse / cancel landlord statements', moduleKey: 'propertyManagement' },
      { resource: 'statements',         action: 'delete',  label: 'Delete landlord statement records',             moduleKey: 'propertyManagement' },
      { resource: 'processedStatements', action: 'view',    label: 'View processed statements',                    moduleKey: 'accounts' },
      { resource: 'processedStatements', action: 'update',  label: 'Edit processed statements',                    moduleKey: 'accounts' },
      { resource: 'processedStatements', action: 'reverse', label: 'Reverse processed statements',                 moduleKey: 'accounts' },
      { resource: 'processedStatements', action: 'send',    label: 'Send processed statements to landlords',       moduleKey: 'accounts' },
      { resource: 'processedStatements', action: 'export',  label: 'Print / export processed statements',          moduleKey: 'accounts' },
      { resource: 'landlordPayments',    action: 'view',    label: 'View landlord payment history',                moduleKey: 'accounts' },
      { resource: 'landlordPayments',    action: 'process', label: 'Pay landlords / post commission',              moduleKey: 'accounts' },
      { resource: 'landlordPayments',    action: 'export',  label: 'Print / export landlord payment records',      moduleKey: 'accounts' },
    ],
  },

  // ─── Accounting & General Ledger ────────────────────────────────────────────
  {
    id: 'accounts',
    label: 'Accounting & General Ledger',
    permissions: [
      { resource: 'chartOfAccounts',     action: 'view',       label: 'View chart of accounts',                  moduleKey: 'accounts' },
      { resource: 'chartOfAccounts',     action: 'create',     label: 'Create chart of accounts entries',        moduleKey: 'accounts' },
      { resource: 'chartOfAccounts',     action: 'update',     label: 'Update chart of accounts entries',        moduleKey: 'accounts' },
      { resource: 'chartOfAccounts',     action: 'delete',     label: 'Delete chart of accounts entries',        moduleKey: 'accounts' },
      { resource: 'costCentres',         action: 'view',       label: 'View cost centres',                       moduleKey: 'accounts' },
      { resource: 'costCentres',         action: 'create',     label: 'Create cost centres',                     moduleKey: 'accounts' },
      { resource: 'costCentres',         action: 'update',     label: 'Update cost centres',                     moduleKey: 'accounts' },
      { resource: 'costCentres',         action: 'delete',     label: 'Delete cost centres',                     moduleKey: 'accounts' },
      { resource: 'journals',            action: 'view',       label: 'View journal entries',                     moduleKey: 'accounts' },
      { resource: 'journals',            action: 'create',     label: 'Create journal entries',                  moduleKey: 'accounts' },
      { resource: 'journals',            action: 'update',     label: 'Update / submit journal entries',         moduleKey: 'accounts' },
      { resource: 'journals',            action: 'process',    label: 'Post journal entries',                    moduleKey: 'accounts' },
      { resource: 'journals',            action: 'approve',    label: 'Review / approve / reject journal entries', moduleKey: 'accounts' },
      { resource: 'journals',            action: 'reverse',    label: 'Reverse journal entries',                 moduleKey: 'accounts' },
      { resource: 'journals',            action: 'delete',     label: 'Delete journal entries',                  moduleKey: 'accounts' },
      { resource: 'bankReconciliation',  action: 'view',       label: 'View bank reconciliation',               moduleKey: 'accounts' },
      { resource: 'bankReconciliation',  action: 'create',     label: 'Start a bank reconciliation',            moduleKey: 'accounts' },
      { resource: 'bankReconciliation',  action: 'update',     label: 'Save reconciliation progress',           moduleKey: 'accounts' },
      { resource: 'bankReconciliation',  action: 'process',    label: 'Finalize / post reconciliation',         moduleKey: 'accounts' },
      { resource: 'bankReconciliation',  action: 'reopen',     label: 'Reopen a finalised reconciliation',      moduleKey: 'accounts' },
      { resource: 'bankReconciliation',  action: 'delete',     label: 'Delete a reconciliation',                moduleKey: 'accounts' },
      { resource: 'paymentVouchers',     action: 'view',       label: 'View payment vouchers',                   moduleKey: 'accounts' },
      { resource: 'paymentVouchers',     action: 'process',    label: 'Create / post payment vouchers',          moduleKey: 'accounts' },
      { resource: 'paymentVouchers',     action: 'approve',    label: 'Approve payment vouchers',               moduleKey: 'accounts' },
      { resource: 'paymentVouchers',     action: 'reverse',    label: 'Reverse / cancel payment vouchers',      moduleKey: 'accounts' },
      { resource: 'expenses',            action: 'view',       label: 'View expenses & service providers',       moduleKey: 'accounts' },
      { resource: 'expenses',            action: 'create',     label: 'Create expense requisitions',             moduleKey: 'accounts' },
      { resource: 'expenses',            action: 'approve',    label: 'Approve expense requisitions',           moduleKey: 'accounts' },
      { resource: 'expenses',            action: 'approveHighValue', label: 'Approve high-value expense requisitions (above company threshold)', moduleKey: 'accounts' },
      { resource: 'expenses',            action: 'update',     label: 'Update expenses & providers',             moduleKey: 'accounts' },
      { resource: 'expenses',            action: 'delete',     label: 'Delete expense records',                  moduleKey: 'accounts' },
      { resource: 'vendorTakeOnBalances', action: 'create',    label: 'Record vendor opening balances (take-on)', moduleKey: 'accounts' },
      { resource: 'pettyCash',           action: 'view',       label: 'View petty cash',                         moduleKey: 'accounts' },
      { resource: 'pettyCash',           action: 'create',     label: 'Record petty cash disbursements',         moduleKey: 'accounts' },
      { resource: 'pettyCash',           action: 'approve',    label: 'Approve petty cash replenishments',       moduleKey: 'accounts' },
      { resource: 'pettyCash',           action: 'reverse',    label: 'Void petty cash disbursements',           moduleKey: 'accounts' },
      { resource: 'budgets',             action: 'view',       label: 'View budget plans',                       moduleKey: 'accounts' },
      { resource: 'budgets',             action: 'create',     label: 'Create budget plans',                     moduleKey: 'accounts' },
      { resource: 'budgets',             action: 'update',     label: 'Edit budget plans',                       moduleKey: 'accounts' },
      { resource: 'budgets',             action: 'approve',    label: 'Approve budgets',                         moduleKey: 'accounts' },
      { resource: 'budgets',             action: 'delete',     label: 'Delete budget plans',                     moduleKey: 'accounts' },
      { resource: 'fixedAssets',         action: 'view',       label: 'View fixed asset register',              moduleKey: 'accounts' },
      { resource: 'fixedAssets',         action: 'create',     label: 'Add fixed assets',                       moduleKey: 'accounts' },
      { resource: 'fixedAssets',         action: 'update',     label: 'Update fixed assets',                    moduleKey: 'accounts' },
      { resource: 'fixedAssets',         action: 'depreciate', label: 'Run depreciation',                       moduleKey: 'accounts' },
      { resource: 'fixedAssets',         action: 'dispose',    label: 'Dispose fixed assets',                   moduleKey: 'accounts' },
      { resource: 'creditorLedger',      action: 'view',       label: 'View creditors ledger',                  moduleKey: 'accounts' },
      { resource: 'financialReports',    action: 'view',       label: 'View financial reports',                  moduleKey: 'accounts' },
      { resource: 'financialReports',    action: 'export',     label: 'Print / export financial reports',        moduleKey: 'accounts' },
      { resource: 'financialReports',    action: 'close',      label: 'Run year-end close',                      moduleKey: 'accounts' },
      { resource: 'landlordAdvancements',action: 'view',       label: 'View landlord advancements',             moduleKey: 'accounts' },
      { resource: 'landlordAdvancements',action: 'create',     label: 'Create landlord advancements',           moduleKey: 'accounts' },
      { resource: 'landlordAdvancements',action: 'update',     label: 'Update landlord advancements',           moduleKey: 'accounts' },
      { resource: 'landlordAdvancements',action: 'process',    label: 'Recover landlord advancements',          moduleKey: 'accounts' },
      { resource: 'landlordAdvancements',action: 'reverse',    label: 'Cancel advancement recoveries',          moduleKey: 'accounts' },
      { resource: 'landlordAdvancements',action: 'delete',     label: 'Delete landlord advancements',           moduleKey: 'accounts' },
      { resource: 'standingOrders',      action: 'view',       label: 'View standing orders',                    moduleKey: 'accounts' },
      { resource: 'standingOrders',      action: 'create',     label: 'Create standing orders',                  moduleKey: 'accounts' },
      { resource: 'standingOrders',      action: 'update',     label: 'Update standing orders',                  moduleKey: 'accounts' },
      { resource: 'standingOrders',      action: 'process',    label: 'Run standing orders',                     moduleKey: 'accounts' },
      { resource: 'standingOrders',      action: 'reverse',    label: 'Reverse a standing order run',            moduleKey: 'accounts' },
      { resource: 'standingOrders',      action: 'delete',     label: 'Delete standing orders',                  moduleKey: 'accounts' },
      { resource: 'landlordReceipts',    action: 'view',       label: 'View landlord receipts',                  moduleKey: 'accounts' },
      { resource: 'landlordReceipts',    action: 'create',     label: 'Record landlord receipts',                moduleKey: 'accounts' },
      { resource: 'landlordReceipts',    action: 'update',     label: 'Update landlord receipts',                moduleKey: 'accounts' },
      { resource: 'landlordReceipts',    action: 'process',    label: 'Post landlord receipts',                  moduleKey: 'accounts' },
      { resource: 'landlordReceipts',    action: 'reverse',    label: 'Reverse landlord receipts',               moduleKey: 'accounts' },
      { resource: 'landlordReceipts',    action: 'delete',     label: 'Delete landlord receipts',                moduleKey: 'accounts' },
      { resource: 'ledger',              action: 'view',       label: 'View GL diagnostics & health centre',     moduleKey: 'accounts' },
      { resource: 'ledger',              action: 'repair',     label: 'Run GL repair & correction tools',        moduleKey: 'accounts' },
      { resource: 'accountingPeriods',   action: 'view',       label: 'View accounting periods',                 moduleKey: 'accounts' },
      { resource: 'accountingPeriods',   action: 'create',     label: 'Create accounting periods',               moduleKey: 'accounts' },
      { resource: 'accountingPeriods',   action: 'update',     label: 'Update accounting periods',               moduleKey: 'accounts' },
      { resource: 'accountingPeriods',   action: 'close',      label: 'Close accounting periods',                moduleKey: 'accounts' },
      { resource: 'accountingPeriods',   action: 'reverse',    label: 'Reopen accounting periods',               moduleKey: 'accounts' },
      { resource: 'accountingPeriods',   action: 'lock',       label: 'Lock accounting periods',                 moduleKey: 'accounts' },
      { resource: 'taxRemittance',       action: 'view',       label: 'View VAT / WHT remittance',               moduleKey: 'accounts' },
      { resource: 'taxRemittance',       action: 'process',    label: 'Record VAT / WHT remittance',             moduleKey: 'accounts' },
      { resource: 'taxRemittance',       action: 'reverse',    label: 'Void VAT / WHT remittance',               moduleKey: 'accounts' },
    ],
  },

  // ─── Property Management Reports ────────────────────────────────────────────
  {
    id: 'pmReports',
    label: 'Property Management Reports',
    permissions: [
      { resource: 'pmReports',         action: 'view',   label: 'View rental collection report',    moduleKey: 'propertyManagement' },
      { resource: 'pmReports',         action: 'export', label: 'Print / export rental reports',    moduleKey: 'propertyManagement' },
      { resource: 'agedAnalysis',      action: 'view',   label: 'View arrears & aged analysis',     moduleKey: 'propertyManagement' },
      { resource: 'agedAnalysis',      action: 'export', label: 'Export aged analysis',             moduleKey: 'propertyManagement' },
      { resource: 'commissionReports', action: 'view',   label: 'View commission reports',          moduleKey: 'propertyManagement' },
      { resource: 'commissionReports', action: 'export', label: 'Export commission reports',        moduleKey: 'propertyManagement' },
      { resource: 'taxReports',        action: 'view',   label: 'View tax & VAT reports',           moduleKey: 'propertyManagement' },
      { resource: 'taxReports',        action: 'export', label: 'Export tax reports',               moduleKey: 'propertyManagement' },
    ],
  },

  // ─── Operations Tools ────────────────────────────────────────────────────────
  {
    id: 'operations',
    label: 'Operations Tools',
    permissions: [
      { resource: 'landlords',     action: 'view',    label: 'View landlords',                  moduleKey: 'propertyManagement' },
      { resource: 'landlords',     action: 'create',  label: 'Create landlords',                moduleKey: 'propertyManagement' },
      { resource: 'landlords',     action: 'update',  label: 'Update landlords',                moduleKey: 'propertyManagement' },
      { resource: 'landlords',     action: 'delete',  label: 'Delete / archive landlords',      moduleKey: 'propertyManagement' },
      { resource: 'commissions',   action: 'view',    label: 'View commission configurations',  moduleKey: 'propertyManagement' },
      { resource: 'commissions',   action: 'create',  label: 'Create / edit commission rules',  moduleKey: 'propertyManagement' },
      { resource: 'commissions',   action: 'process', label: 'Process & pay commissions',       moduleKey: 'propertyManagement' },
      { resource: 'maintenances',      action: 'view',    label: 'View maintenance requests',        moduleKey: 'propertyManagement' },
      { resource: 'maintenances',      action: 'create',  label: 'Create maintenance requests',      moduleKey: 'propertyManagement' },
      { resource: 'maintenances',      action: 'update',  label: 'Update maintenance requests',      moduleKey: 'propertyManagement' },
      { resource: 'maintenances',      action: 'close',   label: 'Close / resolve maintenance',      moduleKey: 'propertyManagement' },
      { resource: 'maintenances',      action: 'delete',  label: 'Delete maintenance requests',      moduleKey: 'propertyManagement' },
      { resource: 'inspections',       action: 'view',    label: 'View inspections',                 moduleKey: 'propertyManagement' },
      { resource: 'inspections',       action: 'create',  label: 'Create inspections',               moduleKey: 'propertyManagement' },
      { resource: 'inspections',       action: 'update',  label: 'Update inspections',               moduleKey: 'propertyManagement' },
      { resource: 'inspections',       action: 'close',   label: 'Complete / close inspections',     moduleKey: 'propertyManagement' },
      { resource: 'inspections',       action: 'delete',  label: 'Delete inspections',               moduleKey: 'propertyManagement' },
      { resource: 'meterReadings',     action: 'view',    label: 'View meter readings',              moduleKey: 'propertyManagement' },
      { resource: 'meterReadings',     action: 'create',  label: 'Create, edit, bill or delete meter readings', moduleKey: 'propertyManagement' },
      { resource: 'meterReadings',     action: 'billEarly', label: 'Bill a meter reading before its period starts', moduleKey: 'propertyManagement' },
      { resource: 'utilities',         action: 'view',    label: 'View utilities',                   moduleKey: 'propertyManagement' },
      { resource: 'utilities',         action: 'create',  label: 'Create utilities',                 moduleKey: 'propertyManagement' },
      { resource: 'utilities',         action: 'update',  label: 'Edit utilities',                   moduleKey: 'propertyManagement' },
      { resource: 'utilities',         action: 'delete',  label: 'Delete utilities',                 moduleKey: 'propertyManagement' },
      { resource: 'notifications',     action: 'view',    label: 'View notices',                     moduleKey: 'propertyManagement' },
      { resource: 'notifications',     action: 'create',  label: 'Send notices',                     moduleKey: 'propertyManagement' },
      { resource: 'notifications',     action: 'delete',  label: 'Delete notices',                   moduleKey: 'propertyManagement' },
      { resource: 'latePenalties',     action: 'view',    label: 'View late penalties',              moduleKey: 'propertyManagement' },
      { resource: 'latePenalties',     action: 'process', label: 'Apply late penalties',             moduleKey: 'propertyManagement' },
      { resource: 'propertyExpenses',  action: 'view',    label: 'View property expenses',           moduleKey: 'propertyManagement' },
      { resource: 'propertyExpenses',  action: 'create',  label: 'Record / edit property expenses',  moduleKey: 'propertyManagement' },
      { resource: 'propertyExpenses',  action: 'update',  label: 'Update property expense records',  moduleKey: 'propertyManagement' },
      { resource: 'propertyExpenses',  action: 'delete',  label: 'Delete property expense records',  moduleKey: 'propertyManagement' },
      { resource: 'zones',             action: 'view',    label: 'View zones',                       moduleKey: 'propertyManagement' },
      { resource: 'zones',             action: 'create',  label: 'Create zones',                     moduleKey: 'propertyManagement' },
      { resource: 'zones',             action: 'update',  label: 'Update zones',                     moduleKey: 'propertyManagement' },
      { resource: 'zones',             action: 'delete',  label: 'Delete zones',                     moduleKey: 'propertyManagement' },
      { resource: 'mpesaCollections',  action: 'view',    label: 'View M-Pesa collections',          moduleKey: 'propertyManagement' },
      { resource: 'mpesaCollections',  action: 'create',  label: 'Import / assign M-Pesa collections', moduleKey: 'propertyManagement' },
      { resource: 'mpesaCollections',  action: 'delete',  label: 'Delete M-Pesa collections',        moduleKey: 'propertyManagement' },
      { resource: 'coopCollections',   action: 'view',    label: 'View Co-op collections',           moduleKey: 'propertyManagement' },
      { resource: 'coopCollections',   action: 'create',  label: 'Assign Co-op collections',         moduleKey: 'propertyManagement' },
      { resource: 'coopCollections',   action: 'delete',  label: 'Delete Co-op collections',         moduleKey: 'propertyManagement' },
      { resource: 'kcbCollections',    action: 'view',    label: 'View KCB collections',              moduleKey: 'propertyManagement' },
      { resource: 'kcbCollections',    action: 'create',  label: 'Assign KCB collections',            moduleKey: 'propertyManagement' },
      { resource: 'kcbCollections',    action: 'delete',  label: 'Delete KCB collections',            moduleKey: 'propertyManagement' },
      { resource: 'equityPaymentLinks', action: 'view',    label: 'View Equity payment links',        moduleKey: 'propertyManagement' },
      { resource: 'equityPaymentLinks', action: 'create',  label: 'Send Equity payment links',        moduleKey: 'propertyManagement' },
      { resource: 'equityPaymentLinks', action: 'delete',  label: 'Delete Equity payment links',      moduleKey: 'propertyManagement' },
    ],
  },

  // ─── Property Sales ──────────────────────────────────────────────────────────
  // Resource keys here are kebab-case and match the exact strings the backend routes check
  // (requireCompanyPermission("sale-deals", ...) etc. in MilikApi/modules/propertySale/routes/*.js) —
  // this must stay a direct match, since hasCompanyActionPermission's nested lookup is
  // permissions[resource][action] with `resource` being whatever the route passed in. Previously these
  // were camelCase ('saleDeals'), which never matched anything server-side, silently making every
  // propertySale role's granular grants a no-op (moduleAccess level was the only real gate).
  {
    id: 'propertySale',
    label: 'Property Sales',
    permissions: [
      { resource: 'sale-listings',    action: 'view',    label: 'View sale listings',             moduleKey: 'propertySale' },
      { resource: 'sale-listings',    action: 'create',  label: 'Create sale listings',           moduleKey: 'propertySale' },
      { resource: 'sale-listings',    action: 'update',  label: 'Update sale listings',           moduleKey: 'propertySale' },
      { resource: 'sale-listings',    action: 'approve', label: 'Approve discounted selling prices', moduleKey: 'propertySale' },
      { resource: 'sale-buyers',      action: 'view',    label: 'View buyers',                    moduleKey: 'propertySale' },
      { resource: 'sale-buyers',      action: 'create',  label: 'Add buyers',                     moduleKey: 'propertySale' },
      { resource: 'sale-buyers',      action: 'update',  label: 'Update buyer details',           moduleKey: 'propertySale' },
      { resource: 'sale-agents',      action: 'view',    label: 'View sales agents',              moduleKey: 'propertySale' },
      { resource: 'sale-agents',      action: 'create',  label: 'Add agents',                     moduleKey: 'propertySale' },
      { resource: 'sale-agents',      action: 'update',  label: 'Update / remove agents',         moduleKey: 'propertySale' },
      { resource: 'sale-owners',      action: 'view',    label: 'View property owners',           moduleKey: 'propertySale' },
      { resource: 'sale-owners',      action: 'create',  label: 'Add owners, record owner payouts', moduleKey: 'propertySale' },
      { resource: 'sale-owners',      action: 'update',  label: 'Update / remove owners',          moduleKey: 'propertySale' },
      { resource: 'sale-owner-statements', action: 'view',    label: 'View owner statements',          moduleKey: 'propertySale' },
      { resource: 'sale-owner-statements', action: 'create',  label: 'Generate owner statements',      moduleKey: 'propertySale' },
      { resource: 'sale-owner-statements', action: 'approve', label: 'Approve / reverse owner statements', moduleKey: 'propertySale' },
      { resource: 'sale-buyer-statements', action: 'view',    label: 'View buyer statements',          moduleKey: 'propertySale' },
      { resource: 'sale-buyer-statements', action: 'create',  label: 'Generate buyer statements',      moduleKey: 'propertySale' },
      { resource: 'sale-buyer-statements', action: 'approve', label: 'Approve / reverse buyer statements', moduleKey: 'propertySale' },
      { resource: 'sale-owner-payouts',    action: 'view',    label: 'View owner payouts',             moduleKey: 'propertySale' },
      { resource: 'sale-owner-payouts',    action: 'create',  label: 'Record owner payouts',           moduleKey: 'propertySale' },
      { resource: 'sale-advocates',   action: 'view',    label: 'View conveyancing advocates',    moduleKey: 'propertySale' },
      { resource: 'sale-advocates',   action: 'create',  label: 'Add advocates',                  moduleKey: 'propertySale' },
      { resource: 'sale-advocates',   action: 'update',  label: 'Update / remove advocates',      moduleKey: 'propertySale' },
      { resource: 'sale-advocates',   action: 'manage',  label: 'Reconcile advocate trust balances', moduleKey: 'propertySale' },
      { resource: 'sale-advocate-payments', action: 'view',   label: "View an advocate's own deal payments", moduleKey: 'propertySale' },
      { resource: 'sale-advocate-payments', action: 'create', label: "Record payments (advocate's own deals)", moduleKey: 'propertySale' },
      { resource: 'sale-advocate-remittances', action: 'view',   label: "View an advocate's own trust balance and rechargeable expenses", moduleKey: 'propertySale' },
      { resource: 'sale-advocate-remittances', action: 'create', label: "Record recharge remittances (recoverable owner expenses)", moduleKey: 'propertySale' },
      { resource: 'sale-offers',      action: 'view',    label: 'View offers',                    moduleKey: 'propertySale' },
      { resource: 'sale-offers',      action: 'create',  label: 'Create offers',                  moduleKey: 'propertySale' },
      { resource: 'sale-offers',      action: 'update',  label: 'Update / accept / reject offers', moduleKey: 'propertySale' },
      { resource: 'sale-offers',      action: 'approve', label: 'Approve a discounted offer price before it can be accepted', moduleKey: 'propertySale' },
      { resource: 'sale-deals',       action: 'view',    label: 'View deals',                     moduleKey: 'propertySale' },
      { resource: 'sale-deals',       action: 'create',  label: 'Create deals',                   moduleKey: 'propertySale' },
      { resource: 'sale-deals',       action: 'update',  label: 'Update deals',                   moduleKey: 'propertySale' },
      { resource: 'sale-deals',       action: 'process', label: 'Close / cancel deals',           moduleKey: 'propertySale' },
      { resource: 'sale-deals',       action: 'delete',  label: 'Delete deals',                   moduleKey: 'propertySale' },
      { resource: 'sale-payments',    action: 'view',    label: 'View sale payments',             moduleKey: 'propertySale' },
      { resource: 'sale-payments',    action: 'create',  label: 'Record sale payments',           moduleKey: 'propertySale' },
      { resource: 'sale-payments',    action: 'update',  label: 'Update / void sale payments',    moduleKey: 'propertySale' },
      { resource: 'sale-payments',    action: 'process', label: 'Confirm sale payments (post to the books)', moduleKey: 'propertySale' },
      { resource: 'sale-invoices',    action: 'view',    label: 'View buyer invoices',            moduleKey: 'propertySale' },
      { resource: 'sale-invoices',    action: 'create',  label: 'Raise buyer invoices',           moduleKey: 'propertySale' },
      { resource: 'sale-invoices',    action: 'delete',  label: 'Void buyer invoices',            moduleKey: 'propertySale' },
      { resource: 'sale-commissions', action: 'view',    label: 'View sale commissions',          moduleKey: 'propertySale' },
      { resource: 'sale-commissions', action: 'process', label: 'Recalculate commissions, change WHT, record agency commission receipts', moduleKey: 'propertySale' },
      { resource: 'sale-commissions', action: 'approve', label: 'Approve or cancel sale commissions', moduleKey: 'propertySale' },
      { resource: 'sale-commissions', action: 'payout',  label: 'Pay out or reverse sale commission payments', moduleKey: 'propertySale' },
      { resource: 'sale-crm-leads',     action: 'view',   label: 'View CRM leads',                moduleKey: 'propertySale' },
      { resource: 'sale-crm-leads',     action: 'create', label: 'Add leads',                     moduleKey: 'propertySale' },
      { resource: 'sale-crm-leads',     action: 'update', label: 'Update / convert / remove leads', moduleKey: 'propertySale' },
      { resource: 'sale-crm-activities', action: 'view',   label: 'View CRM activities',          moduleKey: 'propertySale' },
      { resource: 'sale-crm-activities', action: 'create', label: 'Add activities',               moduleKey: 'propertySale' },
      { resource: 'sale-crm-activities', action: 'update', label: 'Update / remove activities',   moduleKey: 'propertySale' },
      { resource: 'sale-dashboard',   action: 'view',    label: 'View Property Sales dashboard',  moduleKey: 'propertySale' },
      { resource: 'sale-reports',     action: 'view',    label: 'View / export sale reports',     moduleKey: 'propertySale' },
      { resource: 'sale-settings',    action: 'update',  label: 'Change Property Sales setup (types, commission & accounting defaults, templates)', moduleKey: 'propertySale' },
      { resource: 'sale-project-units', action: 'createProject', label: 'Sales agent: create projects (managers can always)', moduleKey: 'propertySale' },
      { resource: 'sale-project-units', action: 'generate', label: 'Sales agent: generate units in a project (managers can always)', moduleKey: 'propertySale' },
      { resource: 'sale-project-units', action: 'assign',   label: 'Sales agent: add their own existing listings to a project', moduleKey: 'propertySale' },
      { resource: 'sale-project-units', action: 'add',      label: 'Sales agent: add a single unit to a project', moduleKey: 'propertySale' },
      { resource: 'sale-records',     action: 'viewAll', label: "See every sales agent's leads, buyers, offers, deals and payments (for a login that is also a sales agent; others always see all)", moduleKey: 'propertySale' },
    ],
  },

  // ─── Contract Management ─────────────────────────────────────────────────────
  // Resource keys and actions are the exact strings MilikApi/modules/clients/routes/*.js pass to
  // requireCompanyPermission(..., "clients"), mirrored 1:1 in MilikApi/utils/accessMatrix.js (whose
  // sanitizePermissionMap drops anything not declared there). 'post' and 'import' stay as written: the
  // server checks the raw action before its normalized alias.
  {
    id: 'clients',
    label: 'Contract Management',
    permissions: [
      { resource: 'clientRecords',      action: 'view',    label: 'View clients',                          moduleKey: 'clients' },
      { resource: 'clientRecords',      action: 'create',  label: 'Add clients',                           moduleKey: 'clients' },
      { resource: 'clientRecords',      action: 'update',  label: 'Update clients',                        moduleKey: 'clients' },
      { resource: 'clientRecords',      action: 'delete',  label: 'Delete / archive clients',              moduleKey: 'clients' },
      { resource: 'clientContracts',    action: 'view',    label: 'View contracts',                        moduleKey: 'clients' },
      { resource: 'clientContracts',    action: 'create',  label: 'Create contracts',                      moduleKey: 'clients' },
      { resource: 'clientContracts',    action: 'update',  label: 'Edit, activate, amend, suspend or renew contracts', moduleKey: 'clients' },
      { resource: 'clientContracts',    action: 'approve', label: 'Approve contracts',                     moduleKey: 'clients' },
      { resource: 'clientContracts',    action: 'process', label: 'Run contract escalations',              moduleKey: 'clients' },
      { resource: 'clientContracts',    action: 'delete',  label: 'Terminate / cancel contracts',          moduleKey: 'clients' },
      { resource: 'clientInvoices',     action: 'view',    label: 'View client invoices',                  moduleKey: 'clients' },
      { resource: 'clientInvoices',     action: 'create',  label: 'Create client invoices / record payments', moduleKey: 'clients' },
      { resource: 'clientInvoices',     action: 'update',  label: 'Edit draft client invoices',            moduleKey: 'clients' },
      { resource: 'clientInvoices',     action: 'post',    label: 'Post client invoices to the ledger',    moduleKey: 'clients' },
      { resource: 'clientInvoices',     action: 'send',    label: 'Email client invoices',                 moduleKey: 'clients' },
      { resource: 'clientInvoices',     action: 'reverse', label: 'Reverse client invoices',               moduleKey: 'clients' },
      { resource: 'clientInvoices',     action: 'delete',  label: 'Cancel client invoices',                moduleKey: 'clients' },
      { resource: 'clientCreditNotes',  action: 'view',    label: 'View credit / debit notes',             moduleKey: 'clients' },
      { resource: 'clientCreditNotes',  action: 'create',  label: 'Raise credit / debit notes & late interest', moduleKey: 'clients' },
      { resource: 'clientCreditNotes',  action: 'reverse', label: 'Reverse credit / debit notes',          moduleKey: 'clients' },
      { resource: 'clientQuotes',       action: 'view',    label: 'View quotes',                           moduleKey: 'clients' },
      { resource: 'clientQuotes',       action: 'create',  label: 'Create quotes',                         moduleKey: 'clients' },
      { resource: 'clientQuotes',       action: 'update',  label: 'Edit, send, accept or decline quotes',  moduleKey: 'clients' },
      { resource: 'clientBilling',      action: 'view',    label: 'View billing runs & billing settings',  moduleKey: 'clients' },
      { resource: 'clientBilling',      action: 'process', label: 'Run billing',                           moduleKey: 'clients' },
      { resource: 'clientRevenue',      action: 'view',    label: 'View revenue recognition',              moduleKey: 'clients' },
      { resource: 'clientRevenue',      action: 'process', label: 'Recognise revenue',                     moduleKey: 'clients' },
      { resource: 'clientReceipts',     action: 'view',    label: 'View client receipts, refunds & WHT certificates', moduleKey: 'clients' },
      { resource: 'clientReceipts',     action: 'create',  label: 'Record client receipts / apply credit', moduleKey: 'clients' },
      { resource: 'clientReceipts',     action: 'import',  label: 'Match unmatched M-Pesa payments',       moduleKey: 'clients' },
      { resource: 'clientReceipts',     action: 'manage',  label: 'Update cheque status & WHT certificates', moduleKey: 'clients' },
      { resource: 'clientReceipts',     action: 'reverse', label: 'Reverse receipts, allocations & refunds', moduleKey: 'clients' },
      { resource: 'clientCollections',  action: 'view',    label: 'View collections, disputes & promises', moduleKey: 'clients' },
      { resource: 'clientCollections',  action: 'manage',  label: 'Run reminders, manage disputes, promises, credit holds & dunning settings', moduleKey: 'clients' },
      { resource: 'clientInteractions', action: 'view',    label: 'View client interactions',              moduleKey: 'clients' },
      { resource: 'clientInteractions', action: 'create',  label: 'Log client interactions',               moduleKey: 'clients' },
      { resource: 'clientInteractions', action: 'delete',  label: 'Delete client interactions',            moduleKey: 'clients' },
      { resource: 'clientEtims',        action: 'view',    label: 'View eTIMS settings & submissions',     moduleKey: 'clients' },
      { resource: 'clientEtims',        action: 'manage',  label: 'Manage eTIMS settings',                 moduleKey: 'clients' },
      { resource: 'clientEtims',        action: 'process', label: 'Submit documents to eTIMS',             moduleKey: 'clients' },
      { resource: 'clientReports',      action: 'view',    label: 'View Contract Management dashboard & reports', moduleKey: 'clients' },
    ],
  },

  // ─── Milik Legal ─────────────────────────────────────────────────────────────
  // Mirrored 1:1 in MilikApi/utils/accessMatrix.js. Clients, fee note printing and receipts also need the
  // matching Contract Management rights above, since Legal runs on that module's records.
  {
    id: 'legal',
    label: 'Legal',
    permissions: [
      { resource: 'legalMatters',       action: 'view',      label: 'View matters',                                   moduleKey: 'legal' },
      { resource: 'legalMatters',       action: 'create',    label: 'Open matters',                                   moduleKey: 'legal' },
      { resource: 'legalMatters',       action: 'update',    label: 'Edit matters, parties and file location',        moduleKey: 'legal' },
      { resource: 'legalMatters',       action: 'close',     label: 'Close and reopen matters',                       moduleKey: 'legal' },
      { resource: 'legalMatters',       action: 'delete',    label: 'Delete matters opened in error',                 moduleKey: 'legal' },
      { resource: 'legalConflicts',     action: 'view',      label: 'View conflict checks',                           moduleKey: 'legal' },
      { resource: 'legalConflicts',     action: 'run',       label: 'Run conflict checks',                            moduleKey: 'legal' },
      { resource: 'legalConflicts',     action: 'override',  label: 'Override a conflict and open the matter anyway', moduleKey: 'legal' },
      { resource: 'legalDiary',         action: 'view',      label: 'View the court diary',                           moduleKey: 'legal' },
      { resource: 'legalDiary',         action: 'create',    label: 'Add court dates, deadlines and tasks',           moduleKey: 'legal' },
      { resource: 'legalDiary',         action: 'update',    label: 'Edit diary entries',                             moduleKey: 'legal' },
      { resource: 'legalDiary',         action: 'close',     label: 'Record outcomes and next dates',                 moduleKey: 'legal' },
      { resource: 'legalTime',          action: 'view',      label: 'View own time',                                  moduleKey: 'legal' },
      { resource: 'legalTime',          action: 'create',    label: 'Record time',                                    moduleKey: 'legal' },
      { resource: 'legalTime',          action: 'update',    label: 'Edit unbilled time',                             moduleKey: 'legal' },
      { resource: 'legalTime',          action: 'viewAll',   label: "View everyone's time",                           moduleKey: 'legal' },
      { resource: 'legalTime',          action: 'writeOff',  label: 'Write off time',                                 moduleKey: 'legal' },
      { resource: 'legalDisbursements', action: 'view',      label: 'View disbursements',                             moduleKey: 'legal' },
      { resource: 'legalDisbursements', action: 'create',    label: 'Record disbursements',                           moduleKey: 'legal' },
      { resource: 'legalDisbursements', action: 'update',    label: 'Edit unbilled disbursements',                    moduleKey: 'legal' },
      { resource: 'legalDisbursements', action: 'writeOff',  label: 'Write off disbursements',                        moduleKey: 'legal' },
      { resource: 'legalFeeNotes',      action: 'view',      label: 'View fee notes',                                 moduleKey: 'legal' },
      { resource: 'legalFeeNotes',      action: 'create',    label: 'Prepare fee notes',                              moduleKey: 'legal' },
      { resource: 'legalFeeNotes',      action: 'approve',   label: 'Approve fee notes',                              moduleKey: 'legal' },
      { resource: 'legalFeeNotes',      action: 'post',      label: 'Issue fee notes to the books',                   moduleKey: 'legal' },
      { resource: 'legalFeeNotes',      action: 'reverse',   label: 'Reverse fee notes',                              moduleKey: 'legal' },
      { resource: 'legalTrust',         action: 'view',      label: 'View client account (trust) balances',           moduleKey: 'legal' },
      { resource: 'legalTrust',         action: 'receive',   label: 'Receive money into client account',              moduleKey: 'legal' },
      { resource: 'legalTrust',         action: 'payout',    label: 'Request payments out of client account',         moduleKey: 'legal' },
      { resource: 'legalTrust',         action: 'approve',   label: 'Approve payments out of client account',         moduleKey: 'legal' },
      { resource: 'legalTrust',         action: 'transfer',  label: 'Transfer client money to office against a fee note', moduleKey: 'legal' },
      { resource: 'legalTrust',         action: 'reverse',   label: 'Reverse client account entries',                 moduleKey: 'legal' },
      { resource: 'legalTrust',         action: 'reconcile', label: 'Reconcile and sign off the client account',      moduleKey: 'legal' },
      { resource: 'legalReports',       action: 'view',      label: 'View Legal dashboard & reports',                 moduleKey: 'legal' },
      { resource: 'legalSettings',      action: 'view',      label: 'View Legal settings',                            moduleKey: 'legal' },
      { resource: 'legalSettings',      action: 'manage',    label: 'Change Legal settings',                          moduleKey: 'legal' },
    ],
  },

  // ─── Human Resource ──────────────────────────────────────────────────────────
  {
    id: 'humanResource',
    label: 'Human Resource',
    permissions: [
      { resource: 'hrEmployees',  action: 'view',      label: 'View employees',                  moduleKey: 'hr' },
      { resource: 'hrEmployees',  action: 'create',    label: 'Add employees',                   moduleKey: 'hr' },
      { resource: 'hrEmployees',  action: 'update',    label: 'Update employee details',         moduleKey: 'hr' },
      { resource: 'hrEmployees',  action: 'terminate', label: 'Terminate / exit employees',      moduleKey: 'hr' },
      { resource: 'hrLeave',      action: 'view',      label: 'View leave applications',         moduleKey: 'hr' },
      { resource: 'hrLeave',      action: 'create',    label: 'Apply for leave',                 moduleKey: 'hr' },
      { resource: 'hrLeave',      action: 'approve',   label: 'Approve / reject leave',          moduleKey: 'hr' },
      { resource: 'hrLeave',      action: 'manage',    label: 'Manage leave types & balances',   moduleKey: 'hr' },
      { resource: 'hrPayroll',    action: 'view',      label: 'View payroll periods & payslips', moduleKey: 'hr' },
      { resource: 'hrPayroll',    action: 'run',       label: 'Run payroll',                     moduleKey: 'hr' },
      { resource: 'hrPayroll',    action: 'approve',   label: 'Approve payroll',                 moduleKey: 'hr' },
      { resource: 'hrPayroll',    action: 'reverse',   label: 'Reverse payroll entries',         moduleKey: 'hr' },
      { resource: 'hrStatutory',  action: 'view',      label: 'View statutory deductions',       moduleKey: 'hr' },
      { resource: 'hrStatutory',  action: 'process',   label: 'Process statutory deductions',    moduleKey: 'hr' },
      { resource: 'hrAppraisals', action: 'view',      label: 'View appraisals & KPIs',          moduleKey: 'hr' },
      { resource: 'hrAppraisals', action: 'create',    label: 'Create appraisal cycles & KPIs',  moduleKey: 'hr' },
      { resource: 'hrAppraisals', action: 'complete',  label: 'Score / complete appraisals',     moduleKey: 'hr' },
      { resource: 'hrReports',    action: 'view',      label: 'View HR reports',                 moduleKey: 'hr' },
      { resource: 'hrReports',    action: 'export',    label: 'Export HR reports (P9, payroll)', moduleKey: 'hr' },
      { resource: 'hrSetup',      action: 'view',      label: 'View HR setup',                   moduleKey: 'hr' },
      { resource: 'hrSetup',      action: 'manage',    label: 'Manage departments, designations, leave types', moduleKey: 'hr' },
    ],
  },

  // ─── MILIK Car Wash ──────────────────────────────────────────────────────────
  {
    id: 'carwash',
    label: 'MILIK Car Wash',
    permissions: [
      { resource: 'carwash-dashboard',   action: 'view',   label: 'Open Car Wash dashboard',              moduleKey: 'carwash' },
      { resource: 'carwash-jobs',        action: 'view',   label: 'View wash jobs',                       moduleKey: 'carwash' },
      { resource: 'carwash-jobs',        action: 'create', label: 'Create wash jobs',                     moduleKey: 'carwash' },
      { resource: 'carwash-jobs',        action: 'update', label: 'Update wash jobs',                     moduleKey: 'carwash' },
      { resource: 'carwash-payments',    action: 'view',   label: 'View Car Wash payments',               moduleKey: 'carwash' },
      { resource: 'carwash-payments',    action: 'record', label: 'Record & reconcile Car Wash payments', moduleKey: 'carwash' },
      { resource: 'carwash-payments',    action: 'update', label: 'Allocate, reassign or reverse M-Pesa payments', moduleKey: 'carwash' },
      { resource: 'carwash-deposits',    action: 'view',   label: 'View Car Wash deposits',               moduleKey: 'carwash' },
      { resource: 'carwash-deposits',    action: 'create', label: 'Record Car Wash deposits',             moduleKey: 'carwash' },
      { resource: 'carwash-deposits',    action: 'update', label: 'Confirm or cancel Car Wash deposits',  moduleKey: 'carwash' },
      { resource: 'carwash-expenses',    action: 'view',   label: 'View Car Wash expenses',               moduleKey: 'carwash' },
      { resource: 'carwash-expenses',    action: 'create', label: 'Record Car Wash expenses',             moduleKey: 'carwash' },
      { resource: 'carwash-expenses',    action: 'update', label: 'Edit, pay or cancel Car Wash expenses', moduleKey: 'carwash' },
      { resource: 'carwash-expenses',    action: 'approve', label: 'Approve Car Wash expenses',           moduleKey: 'carwash' },
      { resource: 'carwash-expenses',    action: 'delete', label: 'Delete draft Car Wash expenses',       moduleKey: 'carwash' },
      { resource: 'carwash-services',    action: 'view',   label: 'View Car Wash services',               moduleKey: 'carwash' },
      { resource: 'carwash-services',    action: 'manage', label: 'Manage Car Wash services',             moduleKey: 'carwash' },
      { resource: 'carwash-staff',       action: 'view',   label: 'View Car Wash staff',                  moduleKey: 'carwash' },
      { resource: 'carwash-staff',       action: 'manage', label: 'Manage Car Wash staff',               moduleKey: 'carwash' },
      { resource: 'carwash-reports',     action: 'view',   label: 'View Car Wash reports',               moduleKey: 'carwash' },
      { resource: 'carwash-commissions', action: 'view',   label: 'View staff commissions',              moduleKey: 'carwash' },
      { resource: 'carwash-commissions', action: 'manage', label: 'Manage commission rules',             moduleKey: 'carwash' },
      { resource: 'carwash-commissions', action: 'pay',    label: 'Pay staff commissions',               moduleKey: 'carwash' },
      { resource: 'carwash-loyalty',     action: 'view',   label: 'View loyalty program & customers',    moduleKey: 'carwash' },
      { resource: 'carwash-loyalty',     action: 'manage', label: 'Manage loyalty program & customers',  moduleKey: 'carwash' },
      { resource: 'carwash-branches',    action: 'view',   label: 'View branches',                       moduleKey: 'carwash' },
      { resource: 'carwash-branches',    action: 'manage', label: 'Manage branches',                     moduleKey: 'carwash' },
      { resource: 'carwash-settings',    action: 'view',   label: 'View operational settings',           moduleKey: 'carwash' },
      { resource: 'carwash-settings',    action: 'manage', label: 'Manage operational settings',         moduleKey: 'carwash' },
    ],
  },

  // ─── Inventory ───────────────────────────────────────────────────────────────
  {
    id: 'inventory',
    label: 'Inventory',
    permissions: [
      { resource: 'inv-dashboard',       action: 'view',     label: 'View inventory dashboard',            moduleKey: 'inventory' },
      { resource: 'inv-locations',       action: 'view',     label: 'View locations / branches',           moduleKey: 'inventory' },
      { resource: 'inv-locations',       action: 'manage',   label: 'Create & manage locations',           moduleKey: 'inventory' },
      { resource: 'inv-categories',      action: 'view',     label: 'View product categories',             moduleKey: 'inventory' },
      { resource: 'inv-categories',      action: 'manage',   label: 'Create & manage product categories',  moduleKey: 'inventory' },
      { resource: 'inv-products',        action: 'view',     label: 'View product catalog',                moduleKey: 'inventory' },
      { resource: 'inv-products',        action: 'create',   label: 'Create products',                     moduleKey: 'inventory' },
      { resource: 'inv-products',        action: 'update',   label: 'Update products',                     moduleKey: 'inventory' },
      { resource: 'inv-products',        action: 'delete',   label: 'Delete / deactivate products',        moduleKey: 'inventory' },
      { resource: 'inv-suppliers',       action: 'view',     label: 'View suppliers',                      moduleKey: 'inventory' },
      { resource: 'inv-suppliers',       action: 'manage',   label: 'Create & manage suppliers',           moduleKey: 'inventory' },
      { resource: 'inv-purchase-orders', action: 'view',     label: 'View purchase orders',                moduleKey: 'inventory' },
      { resource: 'inv-purchase-orders', action: 'create',   label: 'Create purchase orders',              moduleKey: 'inventory' },
      { resource: 'inv-purchase-orders', action: 'receive',  label: 'Receive goods against a PO',          moduleKey: 'inventory' },
      { resource: 'inv-purchase-orders', action: 'cancel',   label: 'Cancel purchase orders',              moduleKey: 'inventory' },
      { resource: 'inv-transfers',       action: 'view',     label: 'View stock transfers',                moduleKey: 'inventory' },
      { resource: 'inv-transfers',       action: 'create',   label: 'Create stock transfers',              moduleKey: 'inventory' },
      { resource: 'inv-transfers',       action: 'dispatch', label: 'Dispatch stock transfers',            moduleKey: 'inventory' },
      { resource: 'inv-transfers',       action: 'receive',  label: 'Receive stock transfers',             moduleKey: 'inventory' },
      { resource: 'inv-stock',           action: 'view',     label: 'View stock movements & ledger',       moduleKey: 'inventory' },
      { resource: 'inv-stock',           action: 'adjust',   label: 'Post manual stock adjustments',       moduleKey: 'inventory' },
      { resource: 'inv-stock',           action: 'writeoff', label: 'Write off damaged / expired stock',   moduleKey: 'inventory' },
      { resource: 'inv-stock-takes',     action: 'view',     label: 'View stock takes',                    moduleKey: 'inventory' },
      { resource: 'inv-stock-takes',     action: 'create',   label: 'Start & count stock takes',           moduleKey: 'inventory' },
      { resource: 'inv-stock-takes',     action: 'post',     label: 'Post stock takes to stock & books',   moduleKey: 'inventory' },
      { resource: 'inv-tills',           action: 'view',     label: 'View tills / registers',              moduleKey: 'inventory' },
      { resource: 'inv-tills',           action: 'manage',   label: 'Create & manage tills',               moduleKey: 'inventory' },
      { resource: 'inv-reports',         action: 'view',     label: 'View inventory reports & valuation',  moduleKey: 'inventory' },
      { resource: 'inv-reports',         action: 'export',   label: 'Export inventory reports',            moduleKey: 'inventory' },
    ],
  },

  // ─── Point of Sale ───────────────────────────────────────────────────────────
  {
    id: 'pos',
    label: 'Point of Sale (POS)',
    permissions: [
      { resource: 'pos-terminal',  action: 'view',    label: 'Open the POS terminal',                moduleKey: 'inventory' },
      { resource: 'pos-terminal',  action: 'sell',    label: 'Record sales at POS',                  moduleKey: 'inventory' },
      { resource: 'pos-terminal',  action: 'void',    label: 'Void POS sales',                       moduleKey: 'inventory' },
      { resource: 'pos-terminal',  action: 'override', label: 'Change prices / discount above the limit', moduleKey: 'inventory' },
      { resource: 'pos-terminal',  action: 'refund',  label: 'Take back goods and refund customers', moduleKey: 'inventory' },
      { resource: 'pos-terminal',  action: 'credit',  label: 'Sell on credit (others need a manager PIN)', moduleKey: 'inventory' },
      { resource: 'pos-sessions',  action: 'view',    label: 'View POS sessions',                    moduleKey: 'inventory' },
      { resource: 'pos-sessions',  action: 'open',    label: 'Open a POS session / shift',           moduleKey: 'inventory' },
      { resource: 'pos-sessions',  action: 'close',   label: 'Close a POS session / shift',          moduleKey: 'inventory' },
      { resource: 'pos-sessions',  action: 'expected', label: 'See expected cash before counting',  moduleKey: 'inventory' },
      { resource: 'pos-sessions',  action: 'cashout', label: 'Take cash out of the till',           moduleKey: 'inventory' },
      { resource: 'pos-sessions',  action: 'variance', label: 'Approve closing with a cash difference (others need a manager PIN)', moduleKey: 'inventory' },
      { resource: 'pos-pins',      action: 'manage',  label: "Set or reset other staff's till PINs", moduleKey: 'inventory' },
      { resource: 'pos-sales',     action: 'view',    label: 'View sales history',                   moduleKey: 'inventory' },
      { resource: 'pos-sales',     action: 'export',  label: 'Export sales reports',                 moduleKey: 'inventory' },
      { resource: 'pos-reports',   action: 'view',    label: 'View POS reports & daily summaries',   moduleKey: 'inventory' },
      { resource: 'pos-credit',    action: 'view',    label: 'View credit customers & what they owe', moduleKey: 'inventory' },
      { resource: 'pos-credit',    action: 'receive', label: 'Receive payments from credit customers', moduleKey: 'inventory' },
      { resource: 'pos-credit',    action: 'void',    label: 'Void credit customer payments',          moduleKey: 'inventory' },
      { resource: 'pos-credit',    action: 'limit',   label: 'Set credit limits & approve going over them', moduleKey: 'inventory' },
      { resource: 'pos-shortages', action: 'view',    label: 'View till cash differences & staff shortages', moduleKey: 'inventory' },
      { resource: 'pos-shortages', action: 'decide',  label: 'Write off a shortage or charge it to the cashier', moduleKey: 'inventory' },
      { resource: 'pos-shortages', action: 'collect', label: 'Record shortage repayments & cancel charges', moduleKey: 'inventory' },
    ],
  },

  // ─── SMS & Email Communications ─────────────────────────────────────────────
  // No moduleKey — communications is cross-cutting and available to all companies
  {
    id: 'communications',
    label: 'SMS & Email Communications',
    permissions: [
      { resource: 'sms',   action: 'view',   label: 'View SMS logs & history' },
      { resource: 'sms',   action: 'send',   label: 'Send SMS messages' },
      { resource: 'sms',   action: 'manage', label: 'Manage SMS templates & settings' },
      { resource: 'email', action: 'view',   label: 'View email logs & history' },
      { resource: 'email', action: 'send',   label: 'Send email messages' },
      { resource: 'email', action: 'manage', label: 'Manage email templates & settings' },
    ],
  },
];

export const RESOURCE_PERMISSION_MAP = ACCESS_SECTIONS.reduce((acc, section) => {
  section.permissions.forEach((permission) => {
    if (!acc[permission.resource]) acc[permission.resource] = {};
    acc[permission.resource][permission.action] = permission;
  });
  return acc;
}, {});

// Returns a genuinely empty map — no pre-seeded keys. A key's mere ABSENCE is meaningful: it means
// "nothing explicitly set here, fall back to the company's module-access tier" (mirrors
// hasCompanyActionPermission in MilikApi/utils/permissionControl.js). Pre-seeding every action to
// `false` here used to make that fallback unreachable on save — see getEffectivePermissionValue below
// for how a checkbox should actually be *displayed* (tier-aware), independent of what's stored.
export const buildEmptyPermissionMap = () => ({});

export const LEGACY_PERMISSION_ALIASES = {
  dashboard:         { view: ['view_dashboard'] },
  companySettings:   { view: ['view_company_settings'], update: ['update_company_settings'] },
  users:             { view: ['view_users'], create: ['create_user'], update: ['update_user'], delete: ['delete_user', 'update_user'], lock: ['lock_user'] },
  properties:        { view: ['view_properties'], create: ['create_property'], update: ['update_property'], delete: ['delete_property'] },
  units:             { view: ['view_units'], create: ['create_unit'], update: ['update_unit'], delete: ['delete_unit'] },
  tenants:           { view: ['view_tenants'], create: ['create_tenant'], update: ['update_tenant'], terminate: ['terminate_tenant'], delete: ['delete_tenant'] },
  leases:            { view: ['view_leases'], create: ['create_lease'], update: ['update_lease'], terminate: ['terminate_lease'] },
  deposits:          { view: ['view_deposits'], create: ['create_deposit'], refund: ['refund_deposit'] },
  takeOnBalances:    { view: ['view_take_on_balances'], create: ['create_take_on_balance'] },
  tenantInvoices:    { view: ['view_invoices'], create: ['create_invoice', 'create_debit_note', 'create_credit_note'], update: ['update_invoice'], reverse: ['reverse_invoice'], delete: ['delete_invoice'], export: ['view_invoices'] },
  receipts:          { view: ['view_receipts'], create: ['record_receipt'], import: ['import_mpesa'], reverse: ['reverse_receipt'], delete: ['delete_receipt'], export: ['view_receipts'], reallocate: ['reallocate_receipt'], movePrepayment: ['move_receipt_to_prepayment'] },
  prepayments:       { view: ['view_prepayments'], create: ['record_prepayment'] },
  statements:        { view: ['view_statements'], create: ['create_statement'], approve: ['approve_statement'], update: ['update_statement'], send: ['send_statement'], reverse: ['reverse_statement'], export: ['view_statements'], delete: ['delete_statement'] },
  chartOfAccounts:   { view: ['view_chart_of_accounts'], create: ['create_coa'], update: ['update_coa'], delete: ['delete_coa'] },
  journals:          { view: ['view_reports'], process: ['post_journal'], reverse: ['reverse_journal'] },
  bankReconciliation:{ view: ['view_bank_reconciliation'], process: ['process_bank_reconciliation'], reopen: ['process_bank_reconciliation'] },
  paymentVouchers:   { view: ['view_payment_vouchers'], process: ['post_payment_voucher'], approve: ['approve_payment_voucher'], reverse: ['reverse_payment_voucher'] },
  expenses:          { view: ['view_expenses'], create: ['create_expense'], approve: ['approve_expense'], update: ['update_expense'], delete: ['delete_expense'] },
  pettyCash:         { view: ['view_petty_cash'], create: ['record_petty_cash'], approve: ['approve_petty_cash'] },
  budgets:           { view: ['view_budgets'], create: ['create_budget'], approve: ['approve_budget'] },
  fixedAssets:       { view: ['view_fixed_assets'], create: ['create_fixed_asset'], depreciate: ['run_depreciation'] },
  creditorLedger:    { view: ['view_creditor_ledger'] },
  financialReports:  { view: ['view_reports'], export: ['view_reports'] },
  landlordAdvancements: { view: ['view_advancements'], create: ['create_advancement'] },
  standingOrders:    { view: ['view_standing_orders'], create: ['create_standing_order'] },
  landlordReceipts:  { view: ['view_landlord_receipts'], create: ['record_landlord_receipt'], reverse: ['reverse_landlord_receipt'] },
  landlordPayments:  { view: ['view_statements'], process: ['pay_landlord'], export: ['view_statements'] },
  processedStatements: { view: ['view_processed_statements'], reverse: ['reverse_processed_statement'], send: ['send_processed_statement'], export: ['view_processed_statements'] },
  pmReports:         { view: ['view_pm_reports'], export: ['export_pm_reports'] },
  agedAnalysis:      { view: ['view_aged_analysis'], export: ['export_aged_analysis'] },
  commissionReports: { view: ['view_commission_reports'], export: ['export_commission_reports'] },
  taxReports:        { view: ['view_tax_reports'], export: ['export_tax_reports'] },
  landlords:         { view: ['view_landlords'], create: ['create_landlord'], update: ['update_landlord'], delete: ['delete_landlord'] },
  commissions:       { view: ['view_commissions'], create: ['create_commission'], process: ['process_commission'] },
  maintenances:      { view: ['view_maintenance'], create: ['create_maintenance'], update: ['update_maintenance'], close: ['close_maintenance'], delete: ['delete_maintenance'] },
  inspections:       { view: ['view_inspections'], create: ['create_inspection'], update: ['update_inspection'], close: ['close_inspection'], delete: ['delete_inspection'] },
  propertyExpenses:  { view: ['view_property_expenses'], create: ['create_property_expense'], update: ['update_property_expense'], delete: ['delete_property_expense'] },
  meterReadings:     { view: ['view_meter_readings'], create: ['create_meter_reading'] },
  latePenalties:     { view: ['view_late_penalties'], process: ['apply_late_penalty'] },
  saleListings:      { view: ['view_sale_listings'], create: ['create_sale_listing'], update: ['update_sale_listing'], delete: ['delete_sale_listing'] },
  saleBuyers:        { view: ['view_sale_buyers'], create: ['create_sale_buyer'], update: ['update_sale_buyer'] },
  saleAgents:        { view: ['view_sale_agents'], manage: ['manage_sale_agents'] },
  saleOwners:        { view: ['view_sale_owners'], manage: ['manage_sale_owners'] },
  saleOwnerStatements: { view: ['view_sale_owner_statements'], manage: ['manage_sale_owner_statements'] },
  saleAdvocates:     { view: ['view_sale_advocates'], manage: ['manage_sale_advocates'] },
  saleOffers:        { view: ['view_sale_offers'], create: ['create_sale_offer'], approve: ['approve_sale_offer'] },
  saleDeals:         { view: ['view_sale_deals'], create: ['create_sale_deal'], close: ['close_sale_deal'] },
  salePayments:      { view: ['view_sale_payments'], record: ['record_sale_payment'] },
  saleCommissions:   { view: ['view_sale_commissions'], pay: ['pay_sale_commissions'] },
  saleReports:       { view: ['view_sale_reports'], export: ['export_sale_reports'] },
  hrEmployees:       { view: ['view_hr_employees'], create: ['create_hr_employee'], update: ['update_hr_employee'], terminate: ['terminate_hr_employee'] },
  hrLeave:           { view: ['view_hr_leave'], create: ['apply_hr_leave'], approve: ['approve_hr_leave'], manage: ['manage_hr_leave'] },
  hrPayroll:         { view: ['view_hr_payroll'], run: ['run_hr_payroll'], approve: ['approve_hr_payroll'], reverse: ['reverse_hr_payroll'] },
  hrStatutory:       { view: ['view_hr_statutory'], process: ['process_hr_statutory'] },
  hrAppraisals:      { view: ['view_hr_appraisals'], create: ['create_hr_appraisal'], complete: ['complete_hr_appraisal'] },
  hrReports:         { view: ['view_hr_reports'], export: ['export_hr_reports'] },
  hrSetup:           { view: ['view_hr_setup'], manage: ['manage_hr_setup'] },
  'carwash-dashboard':   { view: ['carwash.dashboard.view'] },
  'carwash-jobs':        { view: ['carwash.jobs.view'], create: ['carwash.jobs.create'], update: ['carwash.jobs.update'] },
  'carwash-payments':    { view: ['carwash.payments.view'], record: ['carwash.payments.record'] },
  'carwash-deposits':    { view: ['carwash.deposits.view'], create: ['carwash.deposits.create'], update: ['carwash.deposits.update'] },
  'carwash-expenses':    { view: ['carwash.expenses.view'], create: ['carwash.expenses.create'], update: ['carwash.expenses.update'], approve: ['carwash.expenses.approve'], delete: ['carwash.expenses.delete'] },
  'carwash-services':    { view: ['carwash.services.view', 'carwash.services.manage'], manage: ['carwash.services.manage'] },
  'carwash-staff':       { view: ['carwash.staff.view', 'carwash.staff.manage'], manage: ['carwash.staff.manage'] },
  'carwash-reports':     { view: ['carwash.reports.view'] },
  'carwash-commissions': { view: ['carwash.commissions.view', 'carwash.commissions.manage', 'carwash.commissions.pay'], manage: ['carwash.commissions.manage'], pay: ['carwash.commissions.pay'] },
  'carwash-loyalty':     { view: ['carwash.loyalty.view', 'carwash.loyalty.manage'], manage: ['carwash.loyalty.manage'] },
  'carwash-branches':    { view: ['carwash.branches.view', 'carwash.branches.manage'], manage: ['carwash.branches.manage'] },
  'carwash-settings':    { view: ['carwash.settings.view', 'carwash.settings.manage'], manage: ['carwash.settings.manage'] },
  'inv-dashboard':       { view: ['inv.dashboard.view'] },
  'inv-locations':       { view: ['inv.locations.view'], manage: ['inv.locations.manage'] },
  'inv-categories':      { view: ['inv.categories.view'], manage: ['inv.categories.manage'] },
  'inv-products':        { view: ['inv.products.view'], create: ['inv.products.create'], update: ['inv.products.update'], delete: ['inv.products.delete'] },
  'inv-suppliers':       { view: ['inv.suppliers.view'], manage: ['inv.suppliers.manage'] },
  'inv-purchase-orders': { view: ['inv.po.view'], create: ['inv.po.create'], receive: ['inv.po.receive'], cancel: ['inv.po.cancel'] },
  'inv-transfers':       { view: ['inv.transfers.view'], create: ['inv.transfers.create'], dispatch: ['inv.transfers.dispatch'], receive: ['inv.transfers.receive'] },
  'inv-stock':           { view: ['inv.stock.view'], adjust: ['inv.stock.adjust'], writeoff: ['inv.stock.writeoff'] },
  'inv-stock-takes':     { view: ['inv.stocktakes.view'], create: ['inv.stocktakes.create'], post: ['inv.stocktakes.post'] },
  'inv-reports':         { view: ['inv.reports.view'], export: ['inv.reports.export'] },
  'pos-terminal':        { view: ['pos.terminal.view'], sell: ['pos.terminal.sell'], void: ['pos.terminal.void'], override: ['pos.terminal.override'], refund: ['pos.terminal.refund'], credit: ['pos.terminal.credit'] },
  'pos-sessions':        { view: ['pos.sessions.view'], open: ['pos.sessions.open'], close: ['pos.sessions.close'], expected: ['pos.sessions.expected'], cashout: ['pos.sessions.cashout'], variance: ['pos.sessions.variance'] },
  'pos-pins':            { manage: ['pos.pins.manage'] },
  'pos-sales':           { view: ['pos.sales.view'], export: ['pos.sales.export'] },
  'pos-reports':         { view: ['pos.reports.view'] },
  'pos-credit':          { view: ['pos.credit.view'], receive: ['pos.credit.receive'], void: ['pos.credit.void'], limit: ['pos.credit.limit'] },
  'pos-shortages':       { view: ['pos.shortages.view'], decide: ['pos.shortages.decide'], collect: ['pos.shortages.collect'] },
  sms:                   { view: ['sms.view'], send: ['sms.send'], manage: ['sms.manage'] },
  email:                 { view: ['email.view'], send: ['email.send'], manage: ['email.manage'] },
};

export const normalizePermissionMap = (rawPermissions = {}) => {
  const normalized = {};
  if (!rawPermissions || typeof rawPermissions !== 'object') {
    return normalized;
  }

  ACCESS_SECTIONS.forEach((section) => {
    section.permissions.forEach(({ resource, action }) => {
      const nestedValue = rawPermissions?.[resource] && typeof rawPermissions[resource] === 'object'
        ? rawPermissions[resource][action]
        : undefined;
      let value = typeof nestedValue === 'boolean' ? nestedValue : undefined;

      if (value === undefined) {
        const flatKeys = [
          `${resource}.${action}`,
          `${resource}:${action}`,
          `${resource}_${action}`,
          `${action}_${resource}`,
          `${action}:${resource}`,
        ];
        const legacyKeys = LEGACY_PERMISSION_ALIASES?.[resource]?.[action] || [];
        const matchedKey = [...flatKeys, ...legacyKeys].find((key) => typeof rawPermissions?.[key] === 'boolean');
        if (matchedKey) value = rawPermissions[matchedKey] === true;
      }

      // Only write a key when an explicit boolean was actually found — never synthesize one.
      if (typeof value === 'boolean') {
        if (!normalized[resource]) normalized[resource] = {};
        normalized[resource][action] = value;
      }
    });
  });

  return normalized;
};

// True if a saved permission record ever explicitly set resource.action, in any
// of the historical key formats. False means this specific action didn't exist
// (or wasn't reachable) the last time this record was saved — used to flag
// permissions a user's record has never actually been reviewed against, so a
// catalogue addition doesn't silently read as "deliberately denied".
export const isPermissionKeyPresent = (rawPermissions = {}, resource, action) => {
  if (!rawPermissions || typeof rawPermissions !== 'object') return false;
  const nested = rawPermissions?.[resource];
  if (nested && typeof nested === 'object' && Object.prototype.hasOwnProperty.call(nested, action)) {
    return true;
  }
  const flatKeys = [
    `${resource}.${action}`,
    `${resource}:${action}`,
    `${resource}_${action}`,
    `${action}_${resource}`,
    `${action}:${resource}`,
  ];
  if (flatKeys.some((key) => Object.prototype.hasOwnProperty.call(rawPermissions, key))) return true;
  const legacyKeys = LEGACY_PERMISSION_ALIASES?.[resource]?.[action] || [];
  return legacyKeys.some((key) => Object.prototype.hasOwnProperty.call(rawPermissions, key));
};

// Effective value for a checkbox: the explicit override if one was ever set, otherwise the module's
// current tier baseline (mirrors hasCompanyActionPermission's own fallback ladder exactly). `tier` is
// the resolved moduleAccess value for this permission's module ('Full access' | 'View only' | 'Not
// allowed' | falsy), or `null` for an unscoped resource (e.g. users, dashboard, sms, email).
export const getEffectivePermissionValue = (permissions, tier, { resource, action }) => {
  if (isPermissionKeyPresent(permissions, resource, action)) {
    return Boolean(permissions?.[resource]?.[action]);
  }
  if (tier == null) return action === 'view' || action === 'export';
  if (tier === 'Full access') return true;
  if (tier === 'View only') return action === 'view' || action === 'export';
  return false;
};

export const setPermissionGroupValue = (permissionMap = {}, permissions = [], nextValue = true) => {
  const updated = normalizePermissionMap(permissionMap);
  permissions.forEach(({ resource, action }) => {
    if (!updated[resource]) updated[resource] = {};
    updated[resource][action] = nextValue;
  });
  return updated;
};
