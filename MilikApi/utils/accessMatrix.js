const DEFINITIONS = [
  // ─── Workspace & Setup ──────────────────────────────────────────────────────
  { resource: 'dashboard',        moduleKey: null,                  actions: ['view'] },
  { resource: 'companies',        moduleKey: null,                  actions: ['view', 'create', 'update', 'delete'] },
  { resource: 'companySettings',  moduleKey: null,                  actions: ['view', 'update'] },
  { resource: 'users',            moduleKey: null,                  actions: ['view', 'create', 'update', 'delete', 'lock'] },

  // ─── Properties, Units & Tenants ─────────────────────────────────────────
  { resource: 'properties',       moduleKey: 'propertyManagement',  actions: ['view', 'create', 'update', 'delete'] },
  { resource: 'units',            moduleKey: 'propertyManagement',  actions: ['view', 'create', 'update', 'delete'] },
  { resource: 'tenants',          moduleKey: 'propertyManagement',  actions: ['view', 'create', 'update', 'terminate', 'delete'] },

  // ─── Leases & Agreements ─────────────────────────────────────────────────
  { resource: 'leases',           moduleKey: 'propertyManagement',  actions: ['view', 'create', 'update', 'terminate', 'delete'] },
  { resource: 'deposits',         moduleKey: 'propertyManagement',  actions: ['view', 'create', 'refund'] },
  { resource: 'takeOnBalances',   moduleKey: 'propertyManagement',  actions: ['view', 'create', 'update'] },

  // ─── Invoicing, Receipting & Statements ──────────────────────────────────
  { resource: 'tenantInvoices',   moduleKey: 'propertyManagement',  actions: ['view', 'create', 'update', 'reverse', 'delete', 'export'] },
  // 'reallocate' (gated in routes/propertyRoutes/rentPayments.js) and 'movePrepayment' (declared
  // here and in LEGACY_ALIASES below, but no backend route implements it yet) were missing from
  // this list — sanitizePermissionMap only preserves actions declared here, so without them any
  // grant of either checkbox was silently stripped on every user save, every time, for every company.
  { resource: 'receipts',         moduleKey: 'propertyManagement',  actions: ['view', 'create', 'import', 'reverse', 'delete', 'export', 'reallocate', 'movePrepayment'] },
  { resource: 'prepayments',      moduleKey: 'propertyManagement',  actions: ['view', 'create'] },
  { resource: 'statements',       moduleKey: 'propertyManagement',  actions: ['view', 'create', 'approve', 'update', 'send', 'reverse', 'delete', 'export'] },
  { resource: 'processedStatements', moduleKey: 'accounts', actions: ['view', 'update', 'reverse', 'send', 'export'] },

  // ─── Accounting & General Ledger ─────────────────────────────────────────
  { resource: 'chartOfAccounts',     moduleKey: 'accounts',         actions: ['view', 'create', 'update', 'delete'] },
  { resource: 'costCentres',         moduleKey: 'accounts',         actions: ['view', 'create', 'update', 'delete'] },
  { resource: 'journals',            moduleKey: 'accounts',         actions: ['view', 'create', 'update', 'process', 'approve', 'reverse', 'delete'] },
  { resource: 'bankReconciliation',  moduleKey: 'accounts',         actions: ['view', 'create', 'update', 'process', 'reopen', 'delete'] },
  { resource: 'paymentVouchers',     moduleKey: 'accounts',         actions: ['view', 'process', 'approve', 'reverse'] },
  { resource: 'expenses',            moduleKey: 'accounts',         actions: ['view', 'create', 'approve', 'approveHighValue', 'update', 'delete'] },
  { resource: 'vendorTakeOnBalances',moduleKey: 'accounts',         actions: ['create'] },
  { resource: 'pettyCash',           moduleKey: 'accounts',         actions: ['view', 'create', 'approve', 'reverse'] },
  { resource: 'budgets',             moduleKey: 'accounts',         actions: ['view', 'create', 'update', 'approve', 'delete'] },
  { resource: 'fixedAssets',         moduleKey: 'accounts',         actions: ['view', 'create', 'update', 'depreciate', 'dispose'] },
  { resource: 'creditorLedger',      moduleKey: 'accounts',         actions: ['view'] },
  { resource: 'financialReports',    moduleKey: 'accounts',         actions: ['view', 'export', 'close'] },
  { resource: 'landlordAdvancements',moduleKey: 'accounts',         actions: ['view', 'create', 'update', 'process', 'reverse', 'delete'] },
  { resource: 'standingOrders',      moduleKey: 'accounts',         actions: ['view', 'create', 'update', 'process', 'reverse', 'delete'] },
  { resource: 'landlordReceipts',    moduleKey: 'accounts',         actions: ['view', 'create', 'update', 'process', 'reverse', 'delete'] },
  { resource: 'landlordPayments',    moduleKey: 'accounts', actions: ['view', 'process', 'export'] },
  { resource: 'ledger',              moduleKey: 'accounts',         actions: ['view', 'repair'] },
  { resource: 'accountingPeriods',   moduleKey: 'accounts',         actions: ['view', 'create', 'update', 'close', 'reverse', 'lock'] },
  { resource: 'taxRemittance',       moduleKey: 'accounts',         actions: ['view', 'process', 'reverse'] },

  // ─── PM Reports ──────────────────────────────────────────────────────────
  { resource: 'pmReports',           moduleKey: 'propertyManagement', actions: ['view', 'export'] },
  { resource: 'agedAnalysis',        moduleKey: 'propertyManagement', actions: ['view', 'export'] },
  { resource: 'commissionReports',   moduleKey: 'propertyManagement', actions: ['view', 'export'] },
  { resource: 'taxReports',          moduleKey: 'propertyManagement', actions: ['view', 'export'] },

  // ─── Operations Tools ────────────────────────────────────────────────────
  { resource: 'landlords',        moduleKey: 'propertyManagement',  actions: ['view', 'create', 'update', 'delete'] },
  { resource: 'commissions',      moduleKey: 'propertyManagement',  actions: ['view', 'create', 'process'] },
  { resource: 'maintenances',     moduleKey: 'propertyManagement',  actions: ['view', 'create', 'update', 'close', 'delete'] },
  { resource: 'inspections',      moduleKey: 'propertyManagement',  actions: ['view', 'create', 'update', 'close', 'delete'] },
  { resource: 'meterReadings',    moduleKey: 'propertyManagement',  actions: ['view', 'create', 'billEarly'] },
  { resource: 'utilities',        moduleKey: 'propertyManagement',  actions: ['view', 'create', 'update', 'delete'] },
  { resource: 'notifications',    moduleKey: 'propertyManagement',  actions: ['view', 'create', 'delete'] },
  { resource: 'latePenalties',    moduleKey: 'propertyManagement',  actions: ['view', 'process'] },
  { resource: 'propertyExpenses', moduleKey: 'propertyManagement',  actions: ['view', 'create', 'update', 'delete'] },
  { resource: 'zones',            moduleKey: 'propertyManagement',  actions: ['view', 'create', 'update', 'delete'] },
  { resource: 'mpesaCollections', moduleKey: 'propertyManagement',  actions: ['view', 'create', 'delete'] },
  { resource: 'coopCollections',  moduleKey: 'propertyManagement',  actions: ['view', 'create', 'delete'] },
  // Declared on the frontend (MilikClient/src/utils/accessMatrix.js) but missing here, so any grant
  // of this checkbox was silently stripped on every user save, and the route itself had no backend
  // enforcement at all (see routes/propertyRoutes/kcbCollections.js).
  { resource: 'kcbCollections',   moduleKey: 'propertyManagement',  actions: ['view', 'create', 'delete'] },
  { resource: 'equityPaymentLinks', moduleKey: 'propertyManagement', actions: ['view', 'create', 'delete'] },

  // ─── Property Sales ───────────────────────────────────────────────────────
  // Resource keys match the actual `requireCompanyPermission("sale-X", action, "propertySale")` calls
  // across modules/propertySale/routes/*.js (and the frontend's own `SALE` constant in
  // moduleRolePresets.js) — NOT the earlier camelCase placeholder this replaced, which never matched
  // any real route and silently stripped every Property Sales permission grant on every user save.
  { resource: 'sale-dashboard',            moduleKey: 'propertySale', actions: ['view'] },
  { resource: 'sale-listings',             moduleKey: 'propertySale', actions: ['view', 'create', 'update', 'approve'] },
  { resource: 'sale-buyers',               moduleKey: 'propertySale', actions: ['view', 'create', 'update'] },
  { resource: 'sale-agents',               moduleKey: 'propertySale', actions: ['view', 'create', 'update'] },
  { resource: 'sale-owners',               moduleKey: 'propertySale', actions: ['view', 'create', 'update'] },
  { resource: 'sale-owner-statements',     moduleKey: 'propertySale', actions: ['view', 'create', 'approve'] },
  { resource: 'sale-buyer-statements',     moduleKey: 'propertySale', actions: ['view', 'create', 'approve'] },
  { resource: 'sale-owner-payouts',        moduleKey: 'propertySale', actions: ['view', 'create'] },
  { resource: 'sale-advocates',            moduleKey: 'propertySale', actions: ['view', 'create', 'update', 'manage'] },
  { resource: 'sale-advocate-payments',    moduleKey: 'propertySale', actions: ['view', 'create'] },
  { resource: 'sale-advocate-remittances', moduleKey: 'propertySale', actions: ['view', 'create'] },
  { resource: 'sale-offers',               moduleKey: 'propertySale', actions: ['view', 'create', 'update', 'approve'] },
  { resource: 'sale-deals',                moduleKey: 'propertySale', actions: ['view', 'create', 'update', 'process', 'delete'] },
  { resource: 'sale-payments',             moduleKey: 'propertySale', actions: ['view', 'create', 'update', 'process'] },
  { resource: 'sale-invoices',             moduleKey: 'propertySale', actions: ['view', 'create', 'delete'] },
  { resource: 'sale-commissions',          moduleKey: 'propertySale', actions: ['view', 'process', 'approve', 'payout'] },
  { resource: 'sale-crm-leads',            moduleKey: 'propertySale', actions: ['view', 'create', 'update'] },
  { resource: 'sale-crm-activities',       moduleKey: 'propertySale', actions: ['view', 'create', 'update'] },
  { resource: 'sale-reports',              moduleKey: 'propertySale', actions: ['view'] },
  // Writes to Property Sales Setup (modules/propertySale/routes/settings.js). Reads stay open to module users;
  // company setup rights (admin / setupAccess) also pass there.
  { resource: 'sale-settings',             moduleKey: 'propertySale', actions: ['update'] },
  // Lifts "own records only" for a login that is also a sales agent (a manager who sells) — see
  // modules/propertySale/middleware/agentScope.js. Logins with no agent profile are never agent-scoped.
  { resource: 'sale-records',              moduleKey: 'propertySale', actions: ['viewAll'] },
  // Project-unit rights a manager can give an own-records-only agent (explicit grant only — see agentScope.js)
  { resource: 'sale-project-units',        moduleKey: 'propertySale', actions: ['generate', 'assign', 'add', 'createProject'] },

  // ─── Human Resource ───────────────────────────────────────────────────────
  { resource: 'hrEmployees',      moduleKey: 'hr',                  actions: ['view', 'create', 'update', 'terminate'] },
  { resource: 'hrLeave',          moduleKey: 'hr',                  actions: ['view', 'create', 'approve', 'manage'] },
  { resource: 'hrPayroll',        moduleKey: 'hr',                  actions: ['view', 'run', 'approve', 'reverse'] },
  { resource: 'hrStatutory',      moduleKey: 'hr',                  actions: ['view', 'process'] },
  { resource: 'hrAppraisals',     moduleKey: 'hr',                  actions: ['view', 'create', 'complete'] },
  { resource: 'hrReports',        moduleKey: 'hr',                  actions: ['view', 'export'] },
  { resource: 'hrSetup',          moduleKey: 'hr',                  actions: ['view', 'manage'] },

  // ─── MILIK Car Wash ───────────────────────────────────────────────────────
  { resource: 'carwash-dashboard',   moduleKey: 'carwash',          actions: ['view'] },
  { resource: 'carwash-jobs',        moduleKey: 'carwash',          actions: ['view', 'create', 'update'] },
  // 'update' = allocate / reassign / reverse an M-Pesa notification (modules/carwash/routes/mpesa.js checks
  // "edit", which normalizes to "update") — undeclared until Dec 2026, so only Full access could do it.
  { resource: 'carwash-payments',    moduleKey: 'carwash',          actions: ['view', 'record', 'update'] },
  { resource: 'carwash-deposits',    moduleKey: 'carwash',          actions: ['view', 'create', 'update'] },
  { resource: 'carwash-expenses',    moduleKey: 'carwash',          actions: ['view', 'create', 'update', 'approve', 'delete'] },
  { resource: 'carwash-services',    moduleKey: 'carwash',          actions: ['view', 'manage'] },
  { resource: 'carwash-staff',       moduleKey: 'carwash',          actions: ['view', 'manage'] },
  { resource: 'carwash-reports',     moduleKey: 'carwash',          actions: ['view'] },
  { resource: 'carwash-commissions', moduleKey: 'carwash',          actions: ['view', 'manage', 'pay'] },
  { resource: 'carwash-loyalty',     moduleKey: 'carwash',          actions: ['view', 'manage'] },
  { resource: 'carwash-branches',    moduleKey: 'carwash',          actions: ['view', 'manage'] },
  { resource: 'carwash-settings',    moduleKey: 'carwash',          actions: ['view', 'manage'] },

  // ─── Inventory ────────────────────────────────────────────────────────────
  { resource: 'inv-dashboard',       moduleKey: 'inventory',        actions: ['view'] },
  { resource: 'inv-locations',       moduleKey: 'inventory',        actions: ['view', 'manage'] },
  { resource: 'inv-categories',      moduleKey: 'inventory',        actions: ['view', 'manage'] },
  { resource: 'inv-products',        moduleKey: 'inventory',        actions: ['view', 'create', 'update', 'delete'] },
  { resource: 'inv-suppliers',       moduleKey: 'inventory',        actions: ['view', 'manage'] },
  { resource: 'inv-purchase-orders', moduleKey: 'inventory',        actions: ['view', 'create', 'receive', 'cancel'] },
  { resource: 'inv-transfers',       moduleKey: 'inventory',        actions: ['view', 'create', 'dispatch', 'receive'] },
  { resource: 'inv-stock',           moduleKey: 'inventory',        actions: ['view', 'adjust', 'writeoff'] },
  { resource: 'inv-stock-takes',     moduleKey: 'inventory',        actions: ['view', 'create', 'post'] },
  { resource: 'inv-tills',           moduleKey: 'inventory',        actions: ['view', 'manage'] },
  { resource: 'inv-reports',         moduleKey: 'inventory',        actions: ['view', 'export'] },

  // ─── Point of Sale ────────────────────────────────────────────────────────
  { resource: 'pos-terminal',        moduleKey: 'inventory',        actions: ['view', 'sell', 'void', 'override', 'refund', 'credit'] },
  { resource: 'pos-sessions',        moduleKey: 'inventory',        actions: ['view', 'open', 'close', 'expected', 'cashout', 'variance'] },
  // Staff till PINs (set / reset / remove another person's PIN). Everyone may set their own.
  { resource: 'pos-pins',            moduleKey: 'inventory',        actions: ['manage'] },
  { resource: 'pos-sales',           moduleKey: 'inventory',        actions: ['view', 'export'] },
  { resource: 'pos-reports',         moduleKey: 'inventory',        actions: ['view'] },
  // Credit customers: what they owe for sales put on credit at the till, and taking their payments
  { resource: 'pos-credit',          moduleKey: 'inventory',        actions: ['view', 'receive', 'void', 'limit'] },
  { resource: 'pos-shortages',       moduleKey: 'inventory',        actions: ['view', 'decide', 'collect'] },

  // ─── Communications ───────────────────────────────────────────────────────
  { resource: 'sms',                 moduleKey: null,               actions: ['view', 'send', 'manage'] },
  { resource: 'email',               moduleKey: null,               actions: ['view', 'send', 'manage'] },

  // ─── Clients (billing/contracts module) ─────────────────────────────────────
  // Mirrored 1:1 by the "Contract Management" section of MilikClient/src/utils/accessMatrix.js, so each
  // can be granted/denied per user and role. Unset keys fall back to the `clients` module tier in
  // hasCompanyActionPermission ("Full access" gets everything, "View only" view/export only).
  { resource: 'clientRecords',       moduleKey: 'clients', actions: ['view', 'create', 'update', 'delete'] },
  { resource: 'clientContracts',     moduleKey: 'clients', actions: ['view', 'create', 'update', 'approve', 'delete', 'process'] },
  { resource: 'clientInvoices',      moduleKey: 'clients', actions: ['view', 'create', 'update', 'send', 'post', 'reverse', 'delete'] },
  { resource: 'clientCreditNotes',   moduleKey: 'clients', actions: ['view', 'create', 'reverse'] },
  { resource: 'clientQuotes',        moduleKey: 'clients', actions: ['view', 'create', 'update'] },
  { resource: 'clientBilling',       moduleKey: 'clients', actions: ['view', 'process'] },
  { resource: 'clientRevenue',       moduleKey: 'clients', actions: ['view', 'process'] },
  { resource: 'clientCollections',   moduleKey: 'clients', actions: ['view', 'manage'] },
  { resource: 'clientReceipts',      moduleKey: 'clients', actions: ['view', 'create', 'reverse', 'manage', 'import'] },
  { resource: 'clientReports',       moduleKey: 'clients', actions: ['view'] },
  { resource: 'clientInteractions',  moduleKey: 'clients', actions: ['view', 'create', 'delete'] },
  { resource: 'clientEtims',         moduleKey: 'clients', actions: ['view', 'manage', 'process'] },

  // ─── Milik Legal ──────────────────────────────────────────────────────────
  // Mirrored 1:1 by the "Milik Legal" section of MilikClient/src/utils/accessMatrix.js. Action names avoid
  // the ACTION_ALIASES in permissionControl.js on purpose ("pay" would read as "process"), so a trust
  // payout can never be granted by ticking an unrelated "process" box.
  { resource: 'legalMatters',        moduleKey: 'legal', actions: ['view', 'create', 'update', 'close', 'delete'] },
  { resource: 'legalConflicts',      moduleKey: 'legal', actions: ['view', 'run', 'override'] },
  { resource: 'legalDiary',          moduleKey: 'legal', actions: ['view', 'create', 'update', 'close'] },
  { resource: 'legalTime',           moduleKey: 'legal', actions: ['view', 'create', 'update', 'viewAll', 'writeOff'] },
  { resource: 'legalDisbursements',  moduleKey: 'legal', actions: ['view', 'create', 'update', 'writeOff'] },
  { resource: 'legalFeeNotes',       moduleKey: 'legal', actions: ['view', 'create', 'approve', 'post', 'reverse'] },
  { resource: 'legalTrust',          moduleKey: 'legal', actions: ['view', 'receive', 'payout', 'approve', 'transfer', 'reverse', 'reconcile'] },
  { resource: 'legalReports',        moduleKey: 'legal', actions: ['view'] },
  { resource: 'legalSettings',       moduleKey: 'legal', actions: ['view', 'manage'] },
];

const LEGACY_ALIASES = {
  dashboard: { view: ['view_dashboard'] },
  companySettings: {
    view: ['view_company_settings'],
    update: ['update_company_settings'],
  },
  users: {
    view: ['view_users'],
    create: ['create_user'],
    update: ['update_user'],
    delete: ['delete_user', 'update_user'],
    lock: ['lock_user'],
  },
  tenants: {
    view: ['view_tenants'],
    create: ['create_tenant'],
    update: ['update_tenant'],
    delete: ['delete_tenant'],
  },
  tenantInvoices: {
    view: ['view_invoices'],
    create: ['create_invoice', 'create_debit_note', 'create_credit_note'],
    update: ['update_invoice'],
    delete: ['delete_invoice'],
    process: ['create_debit_note', 'create_credit_note'],
    export: ['view_invoices'],
  },
  receipts: {
    view: ['view_receipts'],
    create: ['record_receipt'],
    process: ['record_receipt'],
    reverse: ['reverse_receipt'],
    delete: ['delete_receipt'],
    export: ['view_receipts'],
    reallocate: ['reallocate_receipt'],
    movePrepayment: ['move_receipt_to_prepayment'],
  },
  chartOfAccounts: { view: ['view_chart_of_accounts'] },
  financialReports: {
    view: ['view_reports'],
    export: ['view_reports'],
  },
  journals: {
    view: ['view_reports'],
    process: ['post_journal'],
    reverse: ['reverse_journal'],
  },
  statements: {
    view: ['view_statements'],
    create: ['create_statement'],
    approve: ['approve_statement'],
    export: ['view_statements'],
  },
  landlordPayments: {
    view: ['view_statements'],
    process: ['pay_landlord'],
    export: ['view_statements'],
  },
  'carwash-dashboard': { view: ['carwash.dashboard.view'] },
  'carwash-jobs': {
    view: ['carwash.jobs.view'],
    create: ['carwash.jobs.create'],
    update: ['carwash.jobs.update'],
  },
  'carwash-payments': {
    view: ['carwash.payments.view'],
    record: ['carwash.payments.record'],
  },
  'carwash-deposits': {
    view: ['carwash.deposits.view'],
    create: ['carwash.deposits.create'],
    update: ['carwash.deposits.update'],
  },
  'carwash-expenses': {
    view: ['carwash.expenses.view'],
    create: ['carwash.expenses.create'],
    update: ['carwash.expenses.update'],
    approve: ['carwash.expenses.approve'],
  },
  'carwash-services': {
    view: ['carwash.services.view', 'carwash.services.manage'],
    manage: ['carwash.services.manage'],
  },
  'carwash-staff': {
    view: ['carwash.staff.view', 'carwash.staff.manage'],
    manage: ['carwash.staff.manage'],
  },
  'carwash-reports': { view: ['carwash.reports.view'] },
  'carwash-commissions': {
    view: ['carwash.commissions.view', 'carwash.commissions.manage', 'carwash.commissions.pay'],
    manage: ['carwash.commissions.manage'],
    pay: ['carwash.commissions.pay'],
  },
  'carwash-loyalty': {
    view: ['carwash.loyalty.view', 'carwash.loyalty.manage'],
    manage: ['carwash.loyalty.manage'],
  },
  'carwash-branches': {
    view: ['carwash.branches.view', 'carwash.branches.manage'],
    manage: ['carwash.branches.manage'],
  },
  'carwash-settings': {
    view: ['carwash.settings.view', 'carwash.settings.manage'],
    manage: ['carwash.settings.manage'],
  },
};

const normalizeBoolean = (value) => value === true;

export const ACCESS_MATRIX = DEFINITIONS;
export const LEGACY_PERMISSION_ALIASES = LEGACY_ALIASES;

// Returns a genuinely empty map — no pre-seeded keys. A key's mere ABSENCE is meaningful: it means
// "nothing explicitly set here, fall back to the company's module-access tier" (see
// hasCompanyActionPermission in permissionControl.js). Pre-seeding every action to `false` here used to
// make that fallback unreachable — every unset action looked identical to a deliberate denial, so
// "Full access" (and "View only"'s view/export baseline) never actually took effect for anything nobody
// had explicitly touched. See MilikApi/scripts/migrateSparsePermissionMaps.js for the one-time cleanup
// this required for data saved under the old (dense) behavior.
export const buildEmptyPermissionMap = () => ({});

export const sanitizePermissionMap = (rawPermissions = {}) => {
  const normalized = {};
  if (!rawPermissions || typeof rawPermissions !== 'object') {
    return normalized;
  }

  for (const definition of DEFINITIONS) {
    const resourcePermissions = rawPermissions?.[definition.resource];
    for (const action of definition.actions) {
      const directNested = resourcePermissions && typeof resourcePermissions === 'object'
        ? resourcePermissions[action]
        : undefined;
      let value = typeof directNested === 'boolean' ? directNested : undefined;

      if (value === undefined) {
        const flatKeys = [
          `${definition.resource}.${action}`,
          `${definition.resource}:${action}`,
          `${definition.resource}_${action}`,
          `${action}_${definition.resource}`,
          `${action}:${definition.resource}`,
        ];
        const legacyKeys = LEGACY_ALIASES?.[definition.resource]?.[action] || [];
        const matchedKey = [...flatKeys, ...legacyKeys].find((key) => typeof rawPermissions?.[key] === 'boolean');
        if (matchedKey) {
          value = normalizeBoolean(rawPermissions[matchedKey]);
        }
      }

      // Only write a key when an explicit boolean was actually found — never synthesize one. A
      // resource with no explicit keys at all is omitted entirely.
      if (typeof value === 'boolean') {
        if (!normalized[definition.resource]) normalized[definition.resource] = {};
        normalized[definition.resource][action] = value;
      }
    }
  }

  return normalized;
};

export const flattenPermissionMap = (permissions = {}) => {
  const normalized = sanitizePermissionMap(permissions);
  return Object.entries(normalized).reduce((acc, [resource, actions]) => {
    acc[resource] = { ...actions };
    return acc;
  }, {});
};
