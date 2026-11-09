// Content for every /solutions/:slug page — each one reframes the real
// product capabilities (defined in productPages.js) toward a specific
// audience's concerns. No new capabilities are introduced here that aren't
// already verified in productPages.js.

export const SOLUTION_PAGES = {
  "property-managers": {
    title: "For Property Managers",
    heroHeadline: "Manage every property you run from one login — not one spreadsheet per client.",
    heroSubhead: "Bill tenants, collect rent by M-Pesa, and hand each property owner a clean statement, without juggling a separate file for every portfolio.",
    metaDescription: "Milik for property managers — manage multiple properties and landlords from one platform with automated billing, M-Pesa collection and owner statements.",
    painPoints: [
      "Running several landlords' properties out of separate spreadsheets, with no shared view across your whole portfolio.",
      "Spending hours each month reconciling M-Pesa payments against outstanding rent.",
      "Producing a different-looking statement for each landlord because there's no standard format.",
    ],
    whyMilik: [
      "One workspace for every property and landlord you manage, with role-based access if you have staff.",
      "M-Pesa payments match to the right tenant invoice automatically, so collections reconcile themselves.",
      "A consistent landlord remittance statement for every owner, with your management fee calculated the same way every time.",
      "Maintenance and inspection tracking per unit, so nothing depends on memory.",
    ],
    relevantProducts: ["property-management", "financial-accounting"],
    faqs: [
      { question: "Can I manage properties for multiple landlords in one account?", answer: "Yes — there's no limit on landlords or properties. Each one gets its own statement, management fee deduction and remittance record." },
      { question: "How much of the collection process is automatic?", answer: "Rent and utility invoices are raised on schedule, M-Pesa payments are matched to the right invoice, and a receipt is generated automatically once a payment is confirmed." },
    ],
  },

  landlords: {
    title: "For Landlords",
    heroHeadline: "See exactly what your property earned — and what's due to you — without asking your manager for a spreadsheet.",
    heroSubhead: "A remittance statement that calculates collections, deductions and the amount due automatically, from the same records your property manager uses day to day.",
    metaDescription: "Milik for landlords — automatic rent collection tracking and a clear remittance statement for every property, calculated from real transaction data.",
    painPoints: [
      "Taking your property manager's word for what was collected, with no independent way to check it.",
      "Waiting on a statement that's manually compiled and can arrive late or with errors.",
      "No visibility into arrears or vacant units until someone tells you.",
    ],
    whyMilik: [
      "A landlord remittance statement generated from the same ledger your property manager posts to — not a separate manual summary.",
      "Collections, management fee deductions and the amount due to you calculated consistently, period after period.",
      "Arrears and collection-rate visibility, not just a final total.",
      "Your vacant units can be listed publicly through Milik Listings at no extra cost, so they get found faster.",
    ],
    relevantProducts: ["property-management", "financial-accounting"],
    faqs: [
      { question: "Do I get my own login, or do I rely on my property manager?", answer: "Milik is run by your property manager, who can provide you with your statement directly from the same system — ask them about landlord access for your account." },
      { question: "How is my management fee calculated?", answer: "Per the rate agreed with your property manager, applied automatically on your remittance statement against collections for the period." },
    ],
  },

  "real-estate": {
    title: "For Real Estate & Land Sales Businesses",
    heroHeadline: "Take a sale from first enquiry to a fully paid, documented deal.",
    heroSubhead: "Track leads, manage instalment payment plans, and pay agents and advocates correctly — all from the same record as the sale itself.",
    metaDescription: "Milik for real estate and land sales businesses — buyer CRM, instalment payment plans, deal documentation and agent commission management.",
    painPoints: [
      "Leads followed up inconsistently because there's no shared record of who said what to a prospect.",
      "Instalment plans tracked on paper, making it hard to spot who's falling behind.",
      "Agent and advocate payouts calculated by hand for every closed deal.",
    ],
    whyMilik: [
      "A defined pipeline from lead to offer to deal, with follow-up activities tracked per prospect.",
      "Instalment payment plans with a running buyer statement, so a payment position is always current.",
      "Agent, agency and advocate commissions calculated automatically per deal, with a printable statement.",
      "Sales, cash flow and conversion-funnel reporting across every project.",
    ],
    relevantProducts: ["property-land-sales", "financial-accounting"],
    faqs: [
      { question: "Can I manage multiple projects or sites at once?", answer: "Yes — each project holds its own plots or units, buyers and payment plans, while reporting rolls up across your whole business." },
      { question: "Does it handle instalment sales?", answer: "Yes — a deal's payment plan tracks every instalment against the agreed schedule, reflected on the buyer's own statement." },
    ],
  },

  "car-wash-businesses": {
    title: "For Car Wash Businesses",
    heroHeadline: "Run one branch or ten, and know exactly who did which job and what they're owed.",
    heroSubhead: "Track jobs by vehicle plate, split staff commissions fairly, and keep customers coming back with a loyalty program that runs itself.",
    metaDescription: "Milik for car wash businesses — job tracking, staff commissions, customer loyalty and multi-branch reporting for Kenyan car wash operators.",
    painPoints: [
      "No reliable record of which staff member handled which vehicle, leading to commission disputes.",
      "Loyalty tracked on a paper card that gets lost or forged.",
      "Multiple branches with no combined view of cash, jobs or expenses.",
    ],
    whyMilik: [
      "Every job logged against a vehicle plate, service and the staff assigned, so commissions aren't a guess.",
      "A stamp-based loyalty program that rewards customers automatically once they hit your threshold.",
      "Multi-branch support with branch-level cashbooks and reporting that still roll up to one business view.",
      "Commission payout runs that account for staff savings and recorded damages automatically.",
    ],
    relevantProducts: ["car-wash-management", "financial-accounting"],
    faqs: [
      { question: "Can I run this across multiple branches?", answer: "Yes — branches are tracked separately with their own cashbook, staff and reports, while still sitting under one business account." },
      { question: "How are staff commissions worked out?", answer: "Per the commission rules you configure, applied automatically to each completed job, net of savings and any recorded damages at payout." },
    ],
  },

  "growing-businesses": {
    title: "For Growing Businesses",
    heroHeadline: "Start with the one problem that hurts most. Add more without starting over.",
    heroSubhead: "Each Milik module runs independently — property, car wash, HR, inventory or property sales — and every one comes with a real accounting layer underneath, so adding a second module never means rebuilding your books.",
    metaDescription: "Milik for growing Kenyan businesses — start with one business module and add more as you scale, all on one accounting backbone.",
    painPoints: [
      "Outgrowing a spreadsheet-based process but not wanting to buy five separate tools to replace it.",
      "Needing proper financial reporting but not wanting to run a separate accounting system alongside operations.",
      "Worrying that scaling to a second business line means starting from scratch on a new platform.",
    ],
    whyMilik: [
      "Activate the one module your business needs today — Property Management, Car Wash, HR, Inventory & POS or Property Sales.",
      "Every module ships with a full accounting layer already built in, so there's no separate bookkeeping system to maintain.",
      "Add another module later without migrating data between systems — it's the same login, the same Chart of Accounts.",
      "Role-based access, so your team sees exactly what their role needs as you grow and bring on more staff.",
    ],
    relevantProducts: ["property-management", "car-wash-management", "hr-payroll", "inventory-pos", "property-land-sales", "financial-accounting"],
    faqs: [
      { question: "Can I start with just one module?", answer: "Yes — each module activates independently. Take what your business needs now and add more later." },
      { question: "Does adding a second module mean a second accounting system?", answer: "No — every module posts to the same Chart of Accounts, so your financial reports stay unified as you add modules." },
    ],
  },
};

export const SOLUTION_PAGE_SLUGS = Object.keys(SOLUTION_PAGES);
