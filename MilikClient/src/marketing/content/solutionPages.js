// Content for every /solutions/:slug page. Each one speaks to one kind of
// customer using only capabilities already listed in productPages.js.
// Plain words, short sentences, no long dashes.

export const SOLUTION_PAGES = {
  "property-managers": {
    title: "For Property Managers",
    heroHeadline: "Every property you manage, in one login. Not one spreadsheet per landlord.",
    heroSubhead: "Send tenant invoices, collect rent by M-Pesa or bank, and give every landlord a clean statement without a separate file for each.",
    metaDescription: "Milik for property managers: run many properties and landlords from one system, with automatic invoices, M-Pesa and bank rent collection and landlord statements.",
    painPoints: [
      "Each landlord's properties in a different spreadsheet, with no view of your whole portfolio.",
      "Hours every month matching M-Pesa and bank payments to unpaid rent.",
      "Every landlord's statement looks different because there's no standard.",
    ],
    whyMilik: [
      "One system for every property and landlord you manage, and your staff each get their own login.",
      "M-Pesa and bank payments find the right tenant invoice on their own.",
      "The same clear statement for every landlord, with your fee worked out the same way every time.",
      "Repairs and inspections tracked per unit, so nothing depends on memory.",
    ],
    relevantProducts: ["property-management", "financial-accounting"],
    // ── Ad landing page (Solution.jsx shows these sections when present) ──
    landing: {
      app: "property_management", // ticked on the demo form
      heroHeadline: "Month-end without the chaos. Rent matched, landlords paid, statements ready.",
      heroSubhead: "Milik matches every M-Pesa and bank payment to the right tenant, follows up arrears, and gives each landlord a clear statement. Your team stops living in spreadsheets.",
      heroPoints: ["M-Pesa and bank payments matched for you", "One statement layout for every landlord", "Built for agencies managing many landlords"],
      problemsTitle: "Sound familiar?",
      problemsLead: "These are the problems property managers tell us about most. Each one has a fix in Milik.",
      problems: [
        {
          pain: "“We spend days matching M-Pesa payments to tenants.”",
          fix: "Payments to your paybill or bank account find the right tenant invoice on their own, and the tenant gets a receipt straight away. Equity, KCB and Co-op Bank are already connected.",
        },
        {
          pain: "“Landlords keep calling to ask for their statements.”",
          fix: "Each landlord's statement is built from your daily records: rent collected, expenses, your commission and their payout, in the same clear layout every month. Landlords can also see theirs on the Milik landlord portal.",
        },
        {
          pain: "“Arrears pile up and nobody follows up in time.”",
          fix: "See who owes what and for how long, send SMS or email reminders to many tenants at once, and add late penalties by your own rules.",
        },
        {
          pain: "“We hold deposits, but can't say exactly whose and how much.”",
          fix: "Every deposit is recorded per tenant, with who holds it, you or the landlord, and what is refunded or used when the tenant moves out.",
        },
        {
          pain: "“Rental income tax time is a scramble.”",
          fix: "Milik's MRI report shows each landlord's rent received for the month, so the figures are ready when you file.",
        },
        {
          pain: "“Everyone has their own spreadsheet, and mistakes show up weeks later.”",
          fix: "One system for the whole team. Each person has their own login and permissions, every change is kept in the audit log, and proper accounts underneath keep the books balanced.",
        },
      ],
      snapshotsTitle: "See it working",
      snapshotsLead: "What your team and your landlords see every day. Sample figures.",
      proofQuote: "great-lansba", // a quote from src/site/proof.js
      switchTitle: "Switching is easier than you think",
      switchLead: "Most of the moving work is ours, not yours.",
      switchSteps: [
        { title: "We bring your records in", text: "Send us your tenants and balances in any spreadsheet. We load your landlords, properties, units, tenants and what each one owes." },
        { title: "We connect your payments", text: "Your M-Pesa paybill and bank account are connected, so payments start matching from the first day." },
        { title: "We train your team", text: "Each person learns the part they use, and we stay close while you settle in." },
      ],
      faqs: [
        { question: "How long does it take to move to Milik?", answer: "Most of the work is done by us: we load your properties, tenants and balances and connect your payments. At your demo we agree a go-live date that suits you." },
        { question: "We only manage a few units. Is Milik for us?", answer: "Yes. Property Management is priced by the number of units you manage, so a small portfolio pays a small amount, and you can grow without changing systems." },
        { question: "Can I see it before I decide?", answer: "Yes. Book a free demo and we show you Milik on a setup like yours, with your kind of properties and landlords. There is no commitment." },
        { question: "Can landlords see their own statements?", answer: "Yes. You can share each statement as a PDF, and landlords can see theirs on the Milik landlord portal." },
        { question: "Is there a phone app?", answer: "Yes. The Milik app for Android is free on Google Play. Your team can record collections, check tenants, deposits and units, and see reports from their phone." },
        { question: "Is our data safe?", answer: "Each company's records are kept separate, every user has their own login with only the permissions you give them, and every change is recorded in the audit log." },
        { question: "Can I manage properties for many landlords in one account?", answer: "Yes, as many landlords and properties as you have. Each landlord gets their own statement, fee deduction and payout record." },
        { question: "How much of rent collection is automatic?", answer: "Invoices go out on time, M-Pesa and bank payments are matched to the right invoice, and the receipt is sent as soon as the money lands." },
      ],
      closingTitle: "See your month-end done in minutes.",
      closingText: "Book a free demo. We'll show you Milik working on properties and landlords like yours.",
    },
    faqs: [
      { question: "Can I manage properties for many landlords in one account?", answer: "Yes, as many landlords and properties as you have. Each landlord gets their own statement, fee deduction and payout record." },
      { question: "How much of rent collection is automatic?", answer: "Invoices go out on time, M-Pesa and bank payments are matched to the right invoice, and the receipt is sent as soon as the money lands." },
    ],
  },

  landlords: {
    title: "For Landlords",
    heroHeadline: "See what your property earned and what's due to you, without chasing anyone.",
    heroSubhead: "A clear statement showing rent collected, deductions and your payout, made from the same records your property manager uses every day.",
    metaDescription: "Milik for landlords: rent collection you can follow and a clear statement for every property, made from real payment records.",
    painPoints: [
      "Taking your manager's word for what was collected, with no way to check.",
      "Statements put together by hand that arrive late or with mistakes.",
      "Not knowing about arrears or empty units until someone tells you.",
    ],
    whyMilik: [
      "Your statement comes from the same records your manager works in, not a summary typed separately.",
      "Rent collected, the management fee and your payout worked out the same way every month.",
      "You see arrears and how much rent was collected, not just a final figure.",
      "Empty units can be listed on Milik Listings at no extra cost, so they fill faster.",
    ],
    relevantProducts: ["property-management", "financial-accounting"],
    faqs: [
      { question: "Do I get my own login?", answer: "Milik is run by your property manager, who can share your statement straight from the system. Ask them about landlord access." },
      { question: "How is the management fee worked out?", answer: "At the rate you agreed with your property manager, applied automatically to the rent collected that month." },
    ],
  },

  "real-estate": {
    title: "For Real Estate & Land Sales Businesses",
    heroHeadline: "From first enquiry to a fully paid, documented sale.",
    heroSubhead: "Follow up every buyer, run instalment plans, and pay agents and advocates correctly, all from the sale record itself.",
    metaDescription: "Milik for real estate and land sales: buyer follow-up, instalment plans, sale documents and agent commissions.",
    painPoints: [
      "Buyers followed up when someone remembers, with no shared record of what was said.",
      "Instalments tracked on paper, so it's hard to see who is falling behind.",
      "Agent and advocate payouts worked out by hand for every sale.",
    ],
    whyMilik: [
      "Clear steps from enquiry to offer to deal, with every follow-up recorded.",
      "Instalment plans with a running statement for each buyer, always up to date.",
      "Agent, agency and advocate commissions worked out per deal, with a printable statement.",
      "Sales, cash flow and enquiry-to-sale reports across every project.",
    ],
    relevantProducts: ["property-land-sales", "financial-accounting"],
    faqs: [
      { question: "Can I manage several projects at once?", answer: "Yes. Each project has its own plots or units, buyers and payment plans, and the reports cover your whole business." },
      { question: "Does it handle instalment sales?", answer: "Yes. Each deal's payment plan tracks every instalment against the agreed dates and shows on the buyer's statement." },
    ],
  },

  "car-wash-businesses": {
    title: "For Car Wash Businesses",
    heroHeadline: "One branch or ten. Know who washed which car and what they're owed.",
    heroSubhead: "Record jobs by number plate, pay staff commissions fairly, and keep customers coming back with rewards that run themselves.",
    metaDescription: "Milik for car wash businesses: jobs by number plate, staff commissions, customer loyalty and reports for every branch.",
    painPoints: [
      "No record of which staff member washed which car, so commissions turn into arguments.",
      "Loyalty cards on paper that get lost or faked.",
      "Many branches and no full picture of cash, jobs or expenses.",
    ],
    whyMilik: [
      "Every job recorded with the number plate, service and staff, so commissions are never a guess.",
      "Stamp-based loyalty that rewards customers automatically when they reach your target.",
      "A cashbook and reports for each branch, plus one view of the whole business.",
      "Commission payouts that take off staff savings and damages automatically.",
    ],
    relevantProducts: ["car-wash-management", "financial-accounting"],
    faqs: [
      { question: "Can I run several branches?", answer: "Yes. Each branch has its own cashbook, staff and reports, all under one business account." },
      { question: "How are commissions worked out?", answer: "Using the rules you set, applied to every finished job, with savings and damages taken off at payout." },
    ],
  },

  "growing-businesses": {
    title: "For Growing Businesses",
    heroHeadline: "Start with what hurts most. Add more without starting over.",
    heroSubhead: "Take one Milik app today, whether property, car wash, HR, stock or plot sales. Each comes with proper accounts built in, so adding another never means redoing your books.",
    metaDescription: "Milik for growing businesses: start with one app and add more as you grow, all on one set of accounts.",
    painPoints: [
      "Outgrowing spreadsheets but not wanting five separate tools to replace them.",
      "Needing proper accounts without running a separate accounting system.",
      "Worrying that a second business line means starting again on a new system.",
    ],
    whyMilik: [
      "Switch on only the app you need today: Property Management, Car Wash, HR, Inventory & POS or Property Sales.",
      "Every app comes with full accounting built in, so there's no separate bookkeeping to keep up.",
      "Add another app later with the same login and the same accounts. Nothing to move.",
      "Every staff member sees only what their job needs, as your team grows.",
    ],
    relevantProducts: ["property-management", "car-wash-management", "hr-payroll", "inventory-pos", "property-land-sales", "financial-accounting"],
    faqs: [
      { question: "Can I start with just one app?", answer: "Yes. Each app works on its own. Take what you need now and add more later." },
      { question: "Does a second app mean a second accounting system?", answer: "No. Every app records into the same accounts, so your reports stay in one place." },
    ],
  },
};

export const SOLUTION_PAGE_SLUGS = Object.keys(SOLUTION_PAGES);
