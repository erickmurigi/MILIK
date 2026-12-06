// Content for every /products/:slug page. Claims checked against the app's routes
// and controllers: keep to what the app actually does (no invented integrations,
// certifications, customer counts or percentages). Plain words, short sentences,
// no long dashes.

export const PRODUCT_PAGES = {
  "property-management": {
    key: "property_management",
    title: "Property Management",
    heroHeadline: "Collect every shilling of rent. Pay landlords on time. Without the spreadsheets.",
    heroSubhead: "Milik sends tenant invoices on time, matches every M-Pesa and bank payment to the right tenant, and gives each landlord a clear statement every month.",
    metaDescription: "Property management software: tenant invoices, M-Pesa and bank rent collection, landlord statements and full accounts in one system.",
    problems: [
      { title: "Checking payments by hand", description: "Going through M-Pesa messages and bank slips, working out which tenant paid, and chasing the ones that don't add up." },
      { title: "Landlord statements take days", description: "Putting rent, deductions and payouts together in a spreadsheet every month, then redoing it when one number is wrong." },
      { title: "No clear view of what a tenant owes", description: "Invoices, receipts, deposits and arrears kept in different places instead of one account per tenant." },
    ],
    featureGroups: [
      {
        title: "Tenants and leases",
        items: ["Properties, units and tenants in one place", "Leases with renewal and move-out tracking", "A statement for every tenant showing each invoice and payment"],
      },
      {
        title: "Billing and payments",
        items: ["Rent and utility invoices sent automatically every month", "M-Pesa and bank payments matched to the right invoice automatically", "A receipt sent the moment a payment comes in", "Deposits tracked and applied when a tenant moves out"],
      },
      {
        title: "Landlord reports",
        items: ["Landlord statements with your management fee already worked out", "Arrears by age and how much of the rent you collected", "Monthly rental income tax (MRI) reports"],
      },
      {
        title: "Day to day",
        items: ["Repairs and inspections tracked per unit", "Bulk SMS and email to tenants or landlords", "Vacant units listed on Milik Listings at no extra cost"],
      },
    ],
    workflow: [
      { title: "Add your properties", description: "Enter properties, units and tenants once. Rent amounts and billing dates are set per unit." },
      { title: "Invoices go out", description: "Rent and utility invoices are created on time, and late payment penalties follow your own rules." },
      { title: "Payments match themselves", description: "A tenant pays by M-Pesa or bank. Milik finds their invoice and sends the receipt. No typing." },
      { title: "Landlords get paid", description: "At month end every landlord's statement is ready, with rent collected, deductions and the amount due." },
    ],
    connectedModules: ["financial_accounting"],
    faqs: [
      { question: "Can tenants pay by M-Pesa or bank?", answer: "Yes. Milik works with M-Pesa and with banks. Equity, KCB and Co-op Bank are already connected, and we connect your bank as part of your setup. Every payment is matched to the right invoice and the receipt goes out on its own." },
      { question: "Can I manage more than one landlord?", answer: "Yes, as many landlords and properties as you have. Each landlord gets their own statement, fee deduction and payout record." },
      { question: "What happens to a tenant's deposit?", answer: "Milik keeps each tenant's deposit on record. When they move out you can use it to clear charges or arrears, and it shows on their statement." },
      { question: "Is accounting included?", answer: "Yes. Every invoice, receipt and landlord payout goes straight into your accounts at no extra cost." },
    ],
  },

  "property-land-sales": {
    key: "property_sales",
    title: "Property & Land Sales",
    heroHeadline: "Sell plots and units from first enquiry to the last instalment.",
    heroSubhead: "Follow up every buyer, collect instalments on a payment plan, and pay agents, owners and advocates from one system.",
    metaDescription: "Property and land sales software: plots and units, buyer follow-up, offers and deals, instalment payments and agent commissions.",
    problems: [
      { title: "Buyer follow-ups live in someone's phone", description: "No shared record of who called, what they were offered, or when to call them back." },
      { title: "Instalments tracked on paper", description: "Hard to see who is behind on their payment plan when you have dozens of buyers." },
      { title: "Commissions worked out by hand", description: "Agent, agency and advocate commissions calculated in a notebook for every sale." },
    ],
    featureGroups: [
      {
        title: "Projects and plots",
        items: ["Projects, plots and units with their sale status", "Owner records for properties you sell on someone's behalf"],
      },
      {
        title: "Buyers and deals",
        items: ["Every enquiry and follow-up recorded per buyer", "Offers and deals moved step by step to a sale", "A calendar of upcoming deal dates"],
      },
      {
        title: "Payments and documents",
        items: ["Instalment plans with a running statement for each buyer", "A receipt for every buyer payment", "Ready-made sale document templates"],
      },
      {
        title: "Commissions and payouts",
        items: ["Agent and agency commission worked out per deal", "Commission payouts with a printable statement", "Advocate payments tracked", "Owner statements and payout records"],
      },
      {
        title: "Reports",
        items: ["Sales and monthly performance reports", "Cash flow and how many enquiries turn into sales", "Agent performance reports"],
      },
    ],
    workflow: [
      { title: "Record the enquiry", description: "A buyer's interest is saved against a project or plot, with every follow-up from the first call." },
      { title: "Offer, then deal", description: "Serious buyers get an offer. Accepted offers become deals with their own payment plan." },
      { title: "Collect instalments", description: "Each payment is recorded and the buyer's statement updates on its own." },
      { title: "Pay commissions", description: "When a deal is paid up, agent and advocate commissions come straight from the deal. No spreadsheet." },
    ],
    connectedModules: ["financial_accounting"],
    faqs: [
      { question: "Can I track plots across several projects?", answer: "Yes. Each project has its own plots or units, each with its own status, buyer and payment plan." },
      { question: "How are agent commissions worked out?", answer: "Using the commission rules you set. They apply automatically to each closed deal, with a statement for every agent." },
      { question: "Does it handle instalment sales?", answer: "Yes. Each deal's payment plan tracks every instalment against the agreed dates, and the buyer's statement shows the balance." },
      { question: "Is accounting included?", answer: "Yes. Buyer payments, commission payouts and advocate payments go straight into your accounts at no extra cost." },
    ],
  },

  "car-wash-management": {
    key: "car_wash",
    title: "Car Wash Management",
    heroHeadline: "Run the queue, pay your team fairly, and keep customers coming back.",
    heroSubhead: "Record every car by number plate, work out each washer's commission correctly, and reward loyal customers automatically.",
    metaDescription: "Car wash management system: jobs by number plate, M-Pesa payments, staff commissions, loyalty rewards and branch reports.",
    problems: [
      { title: "No record of who washed which car", description: "Commission arguments because nothing ties a job to the person who did it." },
      { title: "Loyalty cards on paper", description: "Cards get lost or faked, and you can't see which customers keep coming back." },
      { title: "Many branches, no full picture", description: "Each branch keeps its cash, jobs and expenses in a separate book." },
    ],
    featureGroups: [
      {
        title: "Jobs and the queue",
        items: ["Jobs recorded by number plate and service", "A live board of cars being washed", "Each job linked to the staff who did it"],
      },
      {
        title: "Payments and customers",
        items: ["M-Pesa, cash and other payments per job", "Customer credit and opening balances", "Every customer's wash history"],
      },
      {
        title: "Staff commissions",
        items: ["Commission rules per service or staff role", "Commission payouts that take off staff savings and damages", "Staff savings and damages on record"],
      },
      {
        title: "Loyalty and branches",
        items: ["Stamp-based loyalty with automatic rewards", "Run many branches with reports for each", "Service, staff and expense reports per branch"],
      },
      {
        title: "Accounts",
        items: ["A cashbook for each branch, linked to your accounts", "Deposits and expenses recorded in the right place"],
      },
    ],
    workflow: [
      { title: "Log the car", description: "Open a job with the number plate, the service and the staff doing it." },
      { title: "Take payment", description: "Record M-Pesa or cash and the receipt is issued for the job." },
      { title: "Loyalty updates itself", description: "The customer gets a stamp. When they reach your target, the reward applies and they get an SMS." },
      { title: "Pay commissions", description: "Milik works out what each staff member earned from their jobs, minus any savings or damages." },
    ],
    connectedModules: ["financial_accounting"],
    faqs: [
      { question: "Can I run more than one branch?", answer: "Yes. Each branch has its own cashbook, staff and reports, and you see the whole business together." },
      { question: "How does the loyalty program work?", answer: "Customers are tracked by number plate. They get a stamp for each wash, and when they reach your target the reward applies automatically and they get an SMS." },
      { question: "How are commissions worked out?", answer: "Using the rules you set, by service, by staff role or both. They apply to every finished job, and savings or damages come off at payout." },
      { question: "Is accounting included?", answer: "Yes. Payments, expenses and commission payouts go straight into your accounts at no extra cost." },
    ],
  },

  "hr-payroll": {
    key: "human_resources",
    title: "HR & Payroll",
    heroHeadline: "Staff records, leave, payroll and appraisals in one system.",
    heroSubhead: "Run payroll with statutory deductions done for you, let staff see their own payslips and leave, and review performance with clear targets.",
    metaDescription: "HR and payroll software: staff records, leave, payroll with statutory deductions, payslips, self-service and appraisals.",
    problems: [
      { title: "Payroll rebuilt in a spreadsheet every month", description: "Deductions worked out by hand, with a real risk of a mistake on someone's payslip." },
      { title: "Leave tracked loosely", description: "Nobody is sure who is on leave, how many days they have left, or whether a request was approved." },
      { title: "Staff keep asking HR for basics", description: "Payslips, leave balances and letters requested one at a time." },
    ],
    featureGroups: [
      {
        title: "Staff records",
        items: ["Full staff profiles with work history", "Attendance tracking", "Letters (offer, confirmation and more) from templates"],
      },
      {
        title: "Leave",
        items: ["Your own leave types and rules", "Leave requests with approval", "Leave days left for every employee"],
      },
      {
        title: "Payroll",
        items: ["Monthly payroll with a full payroll register", "Statutory deductions worked out automatically", "A payslip for every employee, every month", "P9 and statutory returns reports"],
      },
      {
        title: "Appraisals and reports",
        items: ["Appraisals based on clear targets", "Headcount, payroll, leave and attendance reports"],
      },
      {
        title: "Staff self-service",
        items: ["Staff log in to see their payslips, leave, attendance and letters", "Staff apply for leave and take part in appraisals from their own login"],
      },
    ],
    workflow: [
      { title: "Add your staff", description: "Enter each employee once, with their pay terms and leave days." },
      { title: "Run payroll", description: "Process the month with deductions done for you and a full payroll register." },
      { title: "Payslips are ready", description: "Every employee can see their payslip from their own login." },
      { title: "Review performance", description: "Run appraisals against clear targets and compare month to month." },
    ],
    connectedModules: ["financial_accounting"],
    faqs: [
      { question: "Are statutory deductions worked out automatically?", answer: "Yes. Every payroll run works them out for you, and the P9 and statutory returns reports are ready." },
      { question: "Can staff see their payslips without asking HR?", answer: "Yes. Each employee gets their own login for payslips, leave, attendance and letters." },
      { question: "How does leave approval work?", answer: "Staff apply for leave, a manager approves it in Milik, and the leave balance updates on its own." },
      { question: "Is accounting included?", answer: "Yes. Every payroll run goes straight into your accounts at no extra cost." },
    ],
  },

  "inventory-pos": {
    key: "inventory_pos",
    title: "Inventory & POS",
    heroHeadline: "Know what's in stock and sell it at the till, in real time.",
    heroSubhead: "Track stock in every location, order from suppliers, and close each till shift knowing exactly what was sold.",
    metaDescription: "Inventory and POS software: stock control, purchase orders, suppliers, point of sale and till closing.",
    problems: [
      { title: "Stock counts never match the shelf", description: "No record of what came in and went out, so the only way to know is to count." },
      { title: "Orders and stock don't talk", description: "No link between what you ordered, what arrived and what is on the shelf." },
      { title: "Closing the till takes too long", description: "Cash, M-Pesa and card sales from a shift added up by hand." },
    ],
    featureGroups: [
      {
        title: "Stock",
        items: ["Products by category and location", "Every stock movement, transfer and adjustment recorded", "Stock value and low-stock reports"],
      },
      {
        title: "Buying",
        items: ["Suppliers with their purchase history", "Purchase orders tracked from order to delivery"],
      },
      {
        title: "Point of sale",
        items: ["A till screen for fast sales", "Till shifts opened and closed with a cash check", "Find any sale by receipt, product or customer"],
      },
      {
        title: "Setup",
        items: ["Your own tax rates, units and payment methods"],
      },
    ],
    workflow: [
      { title: "Add products", description: "List your products with categories, units and opening stock per location." },
      { title: "Order and receive", description: "Order from suppliers. When stock arrives, levels update on their own." },
      { title: "Sell at the till", description: "Open a till shift, sell from live stock, and close the shift with a cash check." },
      { title: "Check stock any time", description: "Stock value and low-stock reports are always up to date." },
    ],
    connectedModules: ["financial_accounting"],
    faqs: [
      { question: "Can I manage stock in more than one location?", answer: "Yes. Stock is tracked per location, and moving stock between locations is recorded too." },
      { question: "How does the till work?", answer: "Each cashier opens a till shift, sells from live stock, and closes the shift by checking the cash against what was sold." },
      { question: "Can I track orders from suppliers?", answer: "Yes. Every purchase order is tracked per supplier from order to delivery." },
      { question: "Is accounting included?", answer: "Yes. Purchases, sales and stock changes go straight into your accounts at no extra cost." },
    ],
  },

  "financial-accounting": {
    key: "financial_accounting",
    title: "Financial Accounting",
    heroHeadline: "Proper accounts, built into every Milik app.",
    heroSubhead: "Every invoice, receipt, payroll and sale goes into your accounts the moment it happens, so your profit and loss and balance sheet are always ready.",
    metaDescription: "Accounting built into Milik: chart of accounts, profit and loss, balance sheet, bank reconciliation, VAT and withholding tax reports.",
    included: true,
    problems: [
      { title: "Accounts done later, separately", description: "Work recorded in one place, then typed again into accounting software at month end, and the two never agree." },
      { title: "Matching the bank statement by hand", description: "Ticking off bank lines one by one against your records." },
      { title: "Reports take days", description: "Profit and loss and balance sheet put together only when someone asks." },
    ],
    featureGroups: [
      {
        title: "Your accounts",
        items: ["Full double-entry chart of accounts", "Journal entries when you need them", "Cost centres to see how each part performs", "Month and year-end closing"],
      },
      {
        title: "Spending and cash",
        items: ["Payment vouchers and expense requests with approval", "Petty cash and float", "Suppliers and what you owe them", "Bank reconciliation for any bank account"],
      },
      {
        title: "Assets and budgets",
        items: ["Fixed asset register with depreciation", "Budget against actual spending"],
      },
      {
        title: "Reports",
        items: ["Trial balance, profit and loss and balance sheet, always up to date", "Cash flow", "Who owes you and who you owe, by age", "A check that confirms your books balance", "Key financial ratios at a glance"],
      },
      {
        title: "Tax",
        items: ["VAT reports", "Withholding tax reports"],
      },
    ],
    workflow: [
      { title: "Everything records itself", description: "A rent receipt, a car wash payment, a payroll run or a plot instalment goes into your accounts as it happens." },
      { title: "Match the bank", description: "Tick off your bank statement against your records and keep a clear record of it." },
      { title: "Close the month", description: "Close each month so past figures stay locked once checked." },
      { title: "Get your reports", description: "Profit and loss, balance sheet and tax reports come from the same records, any day." },
    ],
    connectedModules: ["property_management", "car_wash", "human_resources", "inventory_pos", "property_sales"],
    faqs: [
      { question: "Do I pay extra for accounting?", answer: "No. Accounting comes with every Milik app. SMS, M-Pesa and bank transaction charges are billed by those providers, as with any business software." },
      { question: "Is it real accounting or just a list of payments?", answer: "Real double-entry accounting. Every entry has a matching debit and credit, which is why your profit and loss and balance sheet are always correct." },
      { question: "Can I check that my books balance?", answer: "Yes. Milik has a built-in check that confirms your books balance before you rely on any report." },
      { question: "Does it handle VAT and withholding tax?", answer: "Yes. VAT and withholding tax reports come from the same records as everything else." },
    ],
  },
};

export const PRODUCT_PAGE_SLUGS = Object.keys(PRODUCT_PAGES);
