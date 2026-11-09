// Content for every /products/:slug page — verified against the live route
// table (MilikClient/src/App.jsx) and controllers before writing, not copied
// from the brief's mockup labels. Each entry drives the shared
// ProductPage.jsx template. Keep claims to what the app actually does; no
// invented integrations, certifications, customer counts or percentages.

export const PRODUCT_PAGES = {
  "property-management": {
    key: "property_management",
    title: "Property Management",
    heroHeadline: "Run your rental portfolio from one workspace — billing, collection and reporting, all connected.",
    heroSubhead: "Bill tenants automatically, collect rent by M-Pesa with every payment matched to the right invoice, and give every landlord a statement that reconciles itself.",
    metaDescription: "Property management software for Kenya — tenant billing, M-Pesa rent collection, landlord statements and full financial reporting in one system.",
    problems: [
      { title: "Rent collection is manual and error-prone", description: "Checking M-Pesa messages by hand, matching them to the right tenant and unit, and chasing the ones that don't reconcile." },
      { title: "Landlord statements take days to prepare", description: "Pulling collections, deductions and remittances together in a spreadsheet every month, then redoing it when a number is wrong." },
      { title: "No single view of a tenant's account", description: "Invoices, receipts, deposits and arrears scattered across different records instead of one running ledger." },
    ],
    featureGroups: [
      {
        title: "Tenant & lease management",
        items: ["Properties, units and tenant records in one place", "Lease agreements with renewal and move-out tracking", "Tenant statements showing every invoice and payment"],
      },
      {
        title: "Billing & collection",
        items: ["Automated recurring rent and utility invoicing", "M-Pesa payments matched to the right invoice automatically", "Receipts generated the moment a payment is confirmed", "Deposit tracking, including deposit-applied settlements"],
      },
      {
        title: "Landlord reporting",
        items: ["Landlord remittance statements with management fee and commission already calculated", "Arrears aged analysis and collection-rate reporting", "Rental tax (MRI) reports"],
      },
      {
        title: "Operations",
        items: ["Maintenance and inspection tracking per unit", "Bulk SMS and email to tenants or landlords", "Public vacant-unit listings via Milik Listings, included at no extra cost"],
      },
    ],
    workflow: [
      { title: "Set up properties and units", description: "Add your properties, units and tenants once — leases, rent amounts and billing cycles are configured per unit." },
      { title: "Invoices generate automatically", description: "Rent and utility invoices are raised on schedule, with late penalties applied per your own rules." },
      { title: "Payments match themselves", description: "A tenant pays by M-Pesa, the payment is matched to their open invoice, and a receipt is issued — no manual entry." },
      { title: "Landlords get their statement", description: "At period end, every landlord's remittance statement is ready, with collections, deductions and the amount due calculated from the same ledger." },
    ],
    connectedModules: ["financial_accounting"],
    faqs: [
      { question: "Does rent collection work with M-Pesa Paybill or Till?", answer: "Yes — tenants pay to your existing M-Pesa Paybill number and Milik matches the payment to the right invoice automatically." },
      { question: "Can I manage more than one landlord?", answer: "Yes, with no limit on landlords or properties. Each landlord gets their own statement, management fee deduction and remittance record." },
      { question: "What happens to a tenant's deposit?", answer: "Deposits are tracked per tenant and can be applied to move-out charges or arrears through a recorded settlement, visible on the tenant's own statement." },
      { question: "Is accounting included?", answer: "Yes — every invoice, receipt and landlord remittance posts to a full Chart of Accounts automatically, at no extra module-purchase cost." },
    ],
  },

  "property-land-sales": {
    key: "property_sales",
    title: "Property & Land Sales",
    heroHeadline: "Take a plot or unit from listing to a fully paid, documented sale.",
    heroSubhead: "Track leads through to signed deals, collect instalment payments against a payment plan, and pay agents, owners and advocates from the same system.",
    metaDescription: "Property and land sales management software for Kenya — listings, buyer CRM, deal pipeline, instalment collections and agent commissions.",
    problems: [
      { title: "Leads and follow-ups live in someone's phone", description: "No shared record of who a prospect spoke to, what they were offered, or when to follow up." },
      { title: "Instalment plans are tracked on paper", description: "Hard to see at a glance who's behind on a payment plan across dozens of active deals." },
      { title: "Commission payouts are a manual calculation", description: "Agent, agency and advocate commissions worked out by hand for every closed deal." },
    ],
    featureGroups: [
      {
        title: "Listings & inventory",
        items: ["Projects, plots and units with sale status", "Owner records for properties taken on for sale"],
      },
      {
        title: "CRM & deal pipeline",
        items: ["Leads and follow-up activities tracked per prospect", "Offers and deals moved through a defined pipeline", "A schedule view of upcoming deal milestones"],
      },
      {
        title: "Payments & documentation",
        items: ["Instalment payment plans with a running deal statement", "Buyer payment receipts generated per transaction", "Reusable sale document templates"],
      },
      {
        title: "Commissions & payouts",
        items: ["Agent and agency commission calculation per deal", "Commission payout runs with a printable statement", "Advocate remittance tracking", "Owner statements and payout records"],
      },
      {
        title: "Reporting",
        items: ["Sales and monthly performance reports", "Cash flow and conversion-funnel reporting", "Agent performance reporting"],
      },
    ],
    workflow: [
      { title: "Capture the lead", description: "A prospect's interest is logged against a project or unit, with follow-up activities tracked from first contact." },
      { title: "Move it to an offer, then a deal", description: "Qualified leads become offers; accepted offers become deals with their own payment plan." },
      { title: "Collect instalments", description: "Payments against the plan are recorded and reflected on the buyer's deal statement automatically." },
      { title: "Close out and pay commissions", description: "Once a deal is fully paid, agent and advocate commissions calculate from the same deal record — no separate spreadsheet." },
    ],
    connectedModules: ["financial_accounting"],
    faqs: [
      { question: "Can I track plots and units across multiple projects?", answer: "Yes — each project holds its own plots or units, each with its own sale status, buyer and payment plan." },
      { question: "How are agent commissions calculated?", answer: "Per the commission rules set for your business, applied automatically against each closed deal, with a statement generated per agent." },
      { question: "Does it handle instalment sales, not just one-off payments?", answer: "Yes — a deal's payment plan tracks every instalment against the agreed schedule, and the buyer's statement reflects the running balance." },
      { question: "Is accounting included?", answer: "Yes — buyer payments, commission payouts and advocate remittances post to a full Chart of Accounts at no extra module-purchase cost." },
    ],
  },

  "car-wash-management": {
    key: "car_wash",
    title: "Car Wash Management",
    heroHeadline: "Run the queue, pay your team fairly, and keep customers coming back.",
    heroSubhead: "Track every job by vehicle plate, split commissions correctly across staff, and run a loyalty program that rewards customers automatically.",
    metaDescription: "Car wash management system for Kenya — job tracking, M-Pesa payments, staff commissions, loyalty program and branch reporting.",
    problems: [
      { title: "No record of who washed which car", description: "Commission disputes because there's no reliable log tying a job to the staff who did it." },
      { title: "Loyalty is tracked on a paper card", description: "Cards get lost, stamps get forged, and there's no way to see which customers are actually repeat business." },
      { title: "Multiple branches, no combined view", description: "Each branch's cash, jobs and expenses sit in a separate notebook with no consolidated picture." },
    ],
    featureGroups: [
      {
        title: "Job & queue management",
        items: ["Jobs tracked by vehicle plate and service type", "A live washboard view of jobs in progress", "Job-level staff assignment for commission tracking"],
      },
      {
        title: "Payments & customer accounts",
        items: ["M-Pesa and other payment methods per job", "Customer credit balances and opening balances", "Customer records with job history"],
      },
      {
        title: "Staff commissions",
        items: ["Configurable commission rules per service or staff role", "Commission payout runs, deducting staff savings and damages where recorded", "Staff savings and damages tracking"],
      },
      {
        title: "Loyalty & branches",
        items: ["A stamp-based loyalty program with automatic reward redemption", "Multi-branch support with branch-level reporting", "Service, staff, and expense reports per branch"],
      },
      {
        title: "Accounting",
        items: ["Branch cashbooks tied to a full Chart of Accounts", "Deposits and expenses recorded against the right account"],
      },
    ],
    workflow: [
      { title: "Log the job", description: "A job is opened against a vehicle plate, service type and the staff assigned to it." },
      { title: "Take payment", description: "Payment is recorded — M-Pesa or otherwise — and a receipt is issued against the job." },
      { title: "Loyalty updates itself", description: "The customer's stamp count updates automatically; once they hit your set threshold, the reward applies with an SMS notification." },
      { title: "Pay commissions on schedule", description: "A commission payout run calculates what each staff member is owed from their completed jobs, net of any savings or damage deductions." },
    ],
    connectedModules: ["financial_accounting"],
    faqs: [
      { question: "Can I run more than one branch?", answer: "Yes — branches are tracked separately with their own cashbook, staff and reporting, while still rolling up under one business." },
      { question: "How does the loyalty program work?", answer: "Customers are tracked by vehicle plate. A stamp is awarded per completed job, and once they reach your configured threshold the reward is applied automatically, with an SMS sent to the customer." },
      { question: "How are staff commissions calculated?", answer: "Per the commission rules you configure — by service, staff role, or both — applied automatically to each completed job, with savings and recorded damages deducted at payout." },
      { question: "Is accounting included?", answer: "Yes — job payments, expenses and commission payouts post to a full Chart of Accounts at no extra module-purchase cost." },
    ],
  },

  "hr-payroll": {
    key: "human_resources",
    title: "HR & Payroll",
    heroHeadline: "Employee records, leave, payroll and appraisals — without a separate system for each one.",
    heroSubhead: "Run a full payroll cycle with statutory deductions calculated correctly, give employees self-service access to their own payslips and leave, and track performance with KPI-based appraisals.",
    metaDescription: "HR and payroll software for Kenya — employee records, leave management, payroll processing, statutory deductions, payslips and KPI appraisals.",
    problems: [
      { title: "Payroll is rebuilt in a spreadsheet every month", description: "Statutory deductions recalculated by hand, with real risk of an error reaching a payslip." },
      { title: "Leave balances are tracked informally", description: "No single record of who's on leave, how much they've accrued, or whether a request was actually approved." },
      { title: "Employees have to ask HR for basic information", description: "Payslips, leave balances and letters requested one at a time instead of being available directly to staff." },
    ],
    featureGroups: [
      {
        title: "Employee records",
        items: ["Full employee profiles with employment history", "Attendance tracking", "Employee letters (offer, confirmation, etc.) generated from templates"],
      },
      {
        title: "Leave management",
        items: ["Configurable leave types and accrual rules", "Leave applications with an approval workflow", "Leave balance tracking per employee"],
      },
      {
        title: "Payroll",
        items: ["Payroll periods run with an itemized payroll register", "Statutory deductions calculated per Kenyan requirements", "Individual payslips generated per employee, per period", "P9 and statutory remittance reports"],
      },
      {
        title: "Appraisals & reporting",
        items: ["KPI-based appraisal cycles", "Headcount, payroll, leave and attendance reports"],
      },
      {
        title: "Employee self-service",
        items: ["Employees log in separately to view their own payslips, leave balance, attendance and letters", "Leave requests and appraisal participation from the employee's own login"],
      },
    ],
    workflow: [
      { title: "Set up employees", description: "Add employee records once, including employment terms and leave entitlements." },
      { title: "Run the payroll period", description: "A payroll period is processed with statutory deductions applied automatically, producing an itemized register." },
      { title: "Payslips are ready", description: "Each employee's payslip is generated and available to them directly through employee self-service." },
      { title: "Track performance over time", description: "Appraisal cycles run against defined KPIs, giving a record you can review period over period." },
    ],
    connectedModules: ["financial_accounting"],
    faqs: [
      { question: "Does payroll calculate statutory deductions automatically?", answer: "Yes — statutory deductions are calculated per Kenyan requirements as part of each payroll run, with P9 and remittance reports available." },
      { question: "Can employees see their own payslips without asking HR?", answer: "Yes — employee self-service gives each employee their own login for payslips, leave balance, attendance records and letters." },
      { question: "How does leave approval work?", answer: "Employees submit leave requests against configured leave types; approval moves through the workflow and the balance updates once approved." },
      { question: "Is accounting included?", answer: "Yes — payroll runs post to a full Chart of Accounts at no extra module-purchase cost." },
    ],
  },

  "inventory-pos": {
    key: "inventory_pos",
    title: "Inventory & POS",
    heroHeadline: "Know your stock position in real time, and sell against it at the till.",
    heroSubhead: "Track stock across locations, manage purchase orders and suppliers, and run point-of-sale with till sessions that reconcile against what was actually sold.",
    metaDescription: "Inventory and POS management software for Kenya — stock control, purchase orders, supplier tracking, point of sale and till reconciliation.",
    problems: [
      { title: "Stock counts don't match what's on the shelf", description: "No running record of stock movements, so a physical count is the only way to know what's actually there." },
      { title: "Purchase orders and supplier accounts are tracked separately from stock", description: "No link between what was ordered, what arrived, and what it did to stock levels." },
      { title: "Till reconciliation takes too long", description: "Cash, M-Pesa and card sales from a shift have to be pulled together manually against what the till actually recorded." },
    ],
    featureGroups: [
      {
        title: "Stock control",
        items: ["Products organized by category and storage location", "Stock movements, transfers between locations, and adjustments all logged", "Stock valuation and low-stock reporting"],
      },
      {
        title: "Procurement",
        items: ["Supplier records with purchase history", "Purchase orders tracked from order to receipt"],
      },
      {
        title: "Point of sale",
        items: ["A POS terminal for till-based sales", "POS sessions with opening/closing reconciliation", "Sales history searchable by receipt, product or customer"],
      },
      {
        title: "Setup & configuration",
        items: ["Tax groups, units of measure and payment methods configured per business"],
      },
    ],
    workflow: [
      { title: "Set up products and locations", description: "Products are catalogued with categories, units of measure and starting stock per location." },
      { title: "Order and receive stock", description: "Purchase orders are raised against suppliers; receiving stock updates the location's stock level automatically." },
      { title: "Sell at the till", description: "A POS session is opened, sales are recorded against live stock, and the session is reconciled at close." },
      { title: "Review stock position anytime", description: "Stock valuation and low-stock reports reflect every movement, transfer and adjustment as it happens." },
    ],
    connectedModules: ["financial_accounting"],
    faqs: [
      { question: "Can I manage stock across more than one location?", answer: "Yes — products are tracked per location, with transfers between locations logged as their own stock movement." },
      { question: "Does POS work offline or only at a fixed till?", answer: "The POS terminal is built for till-based sales with session open/close reconciliation against what was actually sold in that shift." },
      { question: "Can I track purchase orders against suppliers?", answer: "Yes — purchase orders are tracked per supplier from order through to stock receipt." },
      { question: "Is accounting included?", answer: "Yes — purchases, sales and stock adjustments post to a full Chart of Accounts at no extra module-purchase cost." },
    ],
  },

  "financial-accounting": {
    key: "financial_accounting",
    title: "Financial Accounting",
    heroHeadline: "A real set of books, built into every module — not a bolt-on.",
    heroSubhead: "Every invoice, receipt, payroll run and sale posts to a proper Chart of Accounts automatically, so Trial Balance, Income Statement and Balance Sheet are always current.",
    metaDescription: "Double-entry accounting built into Milik — Chart of Accounts, Trial Balance, Income Statement, Balance Sheet, bank reconciliation and financial reporting for Kenyan businesses.",
    included: true,
    problems: [
      { title: "The accounting is a separate step, done later", description: "Operational records kept in one system, then re-entered into accounting software at month-end — with room for the two to disagree." },
      { title: "Reconciling the bank statement is manual", description: "Matching bank lines against recorded transactions by hand, one by one." },
      { title: "Reports take real effort to produce", description: "Trial Balance, Income Statement and Balance Sheet assembled specially when someone asks for them, instead of being ready continuously." },
    ],
    featureGroups: [
      {
        title: "Core ledger",
        items: ["Full double-entry Chart of Accounts", "Journal entries, including manual journals where needed", "Cost centres for tracking performance by segment", "Defined accounting periods with year-end close"],
      },
      {
        title: "Payables & cash",
        items: ["Payment vouchers and expense requisitions with an approval trail", "Petty cash accounts and float management", "Service provider (creditor) tracking", "Bank reconciliation"],
      },
      {
        title: "Fixed assets & budgets",
        items: ["Fixed asset register with depreciation runs", "Budget vs. actual tracking"],
      },
      {
        title: "Reporting",
        items: ["Trial Balance, Income Statement and Balance Sheet, always current", "Cash flow reporting", "Aged receivables and aged payables analysis", "Liability subledger", "GL integrity checks so the books reconcile to zero", "Financial ratios dashboard"],
      },
      {
        title: "Tax",
        items: ["VAT remittance reporting", "Withholding tax (WHT) remittance reporting"],
      },
    ],
    workflow: [
      { title: "Every module posts automatically", description: "A tenant receipt, a car wash payment, a payroll run or a property sale instalment all generate the correct journal entry the moment they happen — no separate bookkeeping step." },
      { title: "Reconcile the bank", description: "Bank statement lines are matched against posted transactions, with a clear tick-to-clear reconciliation record." },
      { title: "Close the period", description: "Accounting periods are opened and closed formally, so prior figures stay locked once reviewed." },
      { title: "Pull the reports", description: "Trial Balance, Income Statement, Balance Sheet and tax reports reflect the same ledger in real time — no separate reporting cycle." },
    ],
    connectedModules: ["property_management", "car_wash", "human_resources", "inventory_pos", "property_sales"],
    faqs: [
      { question: "Do I need to buy Financial Accounting separately?", answer: "No — it's included with every module (Property Management, Car Wash, HR, Inventory & POS, Property Sales) at no additional module-purchase cost. External services such as SMS or M-Pesa transaction charges are billed separately, as with any Kenyan business software." },
      { question: "Is it real double-entry accounting, or just a transaction log?", answer: "Full double-entry — every posting has a matching debit and credit against a proper Chart of Accounts, which is what makes Trial Balance, Income Statement and Balance Sheet possible without manual reconciliation." },
      { question: "Can I see if the books actually balance?", answer: "Yes — a GL integrity check is available that confirms the ledger reconciles, the same standard used internally before any statement or report is relied on." },
      { question: "Does it handle VAT and withholding tax?", answer: "Yes — VAT and withholding tax remittance reports are generated from the same transaction data as everything else." },
    ],
  },
};

export const PRODUCT_PAGE_SLUGS = Object.keys(PRODUCT_PAGES);
