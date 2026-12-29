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
    // ── Ad landing page: landlords who run their own buildings (the ones who buy Milik) ──
    landing: {
      app: "property_management",
      formHint: "e.g. 2 buildings, 40 units, a caretaker collects some rent",
      heroHeadline: "Know who has paid, who hasn't, and what your building really earned.",
      heroSubhead: "Milik matches every M-Pesa and bank payment to the right tenant, sends receipts and rent reminders for you, and shows what each building earned after repairs and bills.",
      heroPoints: ["Payments matched to tenants for you", "Receipts and rent reminders sent by SMS", "Every building in one place, on your phone too"],
      problemsTitle: "Sound familiar?",
      problemsLead: "What landlords who run their own buildings tell us. Each one has a fix in Milik.",
      problems: [
        {
          pain: "“I can't tell who has paid until I scroll through my M-Pesa messages.”",
          fix: "Payments to your paybill or bank account find the right tenant on their own, and the tenant gets a receipt straight away. You see who has paid and who hasn't at a glance.",
        },
        {
          pain: "“Tenants fall behind and I only notice months later.”",
          fix: "Milik shows who owes what and for how long. Send SMS or email reminders to many tenants at once, and add late penalties by your own rules.",
        },
        {
          pain: "“My caretaker collects some rent and I never know the real figure.”",
          fix: "Give your caretaker their own login with only the permissions you choose. Every payment they record gets a receipt, and every change is kept in the audit log with their name on it.",
        },
        {
          pain: "“I don't know what the building earned after repairs and bills.”",
          fix: "Each property's statement shows rent collected, expenses and what is left for you, month by month, from the same records you work in every day.",
        },
        {
          pain: "“When a tenant leaves, nobody agrees on what the deposit covers.”",
          fix: "Every deposit is recorded per tenant, and what is refunded or used for unpaid rent or damages is written down at move-out.",
        },
        {
          pain: "“Rental income tax time means adding up a year of M-Pesa statements.”",
          fix: "Milik's MRI report shows the rent you received each month, so the figures are ready when you file.",
        },
      ],
      snapshotsTitle: "See it working",
      snapshotsLead: "What you see every day. Sample figures.",
      switchTitle: "Getting started is simple",
      switchLead: "Most of the setting up is ours, not yours.",
      switchSteps: [
        { title: "We bring your records in", text: "Send us your tenants, rents and balances in any spreadsheet. We load your buildings, units and tenants and what each one owes." },
        { title: "We connect your payments", text: "Your M-Pesa paybill and bank account are connected, so payments start matching from the first day." },
        { title: "We show you and your caretaker", text: "We walk you through it, set up your caretaker's login, and stay close while you settle in." },
      ],
      faqs: [
        { question: "I only have one building. Is Milik for me?", answer: "Yes. Property Management is priced by the number of units, so a single building pays a small amount, and you can add more buildings later without changing systems." },
        { question: "An agent manages my property. Can I still use Milik?", answer: "Yes. If your agent runs Milik, they can give you a landlord portal login, where you sign in and see your own statements. If they don't use Milik yet, tell them about it." },
        { question: "Can my caretaker use it?", answer: "Yes. Your caretaker gets their own login with only the permissions you give, and can record payments from the Milik phone app." },
        { question: "Can I check everything from my phone?", answer: "Yes. The Milik app for Android is free on Google Play. See collections, tenants, arrears and reports wherever you are." },
        { question: "How do I move my existing records in?", answer: "Send us what you have, in any spreadsheet. We load your tenants and their balances for you, so you start with your real numbers, not an empty system." },
        { question: "Can I see it before I decide?", answer: "Yes. Book a free demo and we show you Milik on a setup like yours. There is no commitment." },
        { question: "Is my data safe?", answer: "Your records are kept separate from every other business, every user has their own login with only the permissions you give them, and every change is recorded in the audit log." },
      ],
      closingTitle: "See your buildings in one place.",
      closingText: "Book a free demo. We'll show you Milik working with buildings and tenants like yours.",
    },
    faqs: [
      { question: "Do I get my own login?", answer: "Yes. If your property manager runs Milik, they can give you a landlord portal login, where you sign in and see your own statements." },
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
    // ── Ad landing page ──
    landing: {
      app: "car_wash",
      formHint: "e.g. 2 branches, 12 washers, paybill already set up",
      heroHeadline: "Every car, every shilling, every washer's commission. Recorded.",
      heroSubhead: "Log each car by number plate, see M-Pesa payments arrive with an SMS to the customer, and pay your team from the jobs they actually did.",
      heroPoints: ["Jobs by number plate, linked to the washer", "M-Pesa payments with an instant SMS to the customer", "See every branch, even from your phone"],
      problemsTitle: "Sound familiar?",
      problemsLead: "What car wash owners tell us. Each one has a fix in Milik.",
      problems: [
        {
          pain: "“We write jobs in a book and count the money at night.”",
          fix: "Every car is logged with its number plate, service and washer, and every payment is recorded against its job. The day's sales are on screen as they happen.",
        },
        {
          pain: "“Washers argue about commission every payday.”",
          fix: "Set commission rules per service or role. Milik works out what each washer earned from their own jobs, and takes off savings and damages at payout.",
        },
        {
          pain: "“M-Pesa payments come in and nobody knows which car they were for.”",
          fix: "Every M-Pesa payment shows up in Milik as it arrives, and the customer gets an SMS straight away, so the money and the job always meet.",
        },
        {
          pain: "“Loyalty cards get lost, and regulars don't feel rewarded.”",
          fix: "Each wash adds a stamp on its own. When a customer reaches your target, the reward applies and they get an SMS.",
        },
        {
          pain: "“I can't see what is happening when I'm not at the shop.”",
          fix: "See the day's jobs, sales and each washer's earnings from the Milik phone app, and put the live queue display on a TV at the shop, so customers can see where their car is.",
        },
        {
          pain: "“With more than one branch, the books never add up.”",
          fix: "Each branch has its own cashbook, expenses and reports, and you see the whole business together, with proper accounts underneath.",
        },
      ],
      snapshotsTitle: "See it working",
      snapshotsLead: "What your cashier, your customers and you see every day. Sample figures.",
      proofQuote: "lex",
      proofTitle: "From a car wash owner using Milik",
      switchTitle: "Getting started is simple",
      switchLead: "Most of the setting up is ours, not yours.",
      switchSteps: [
        { title: "We set up your car wash", text: "Your services and prices, your staff and their commission rules, and every branch, ready before your first day." },
        { title: "We connect M-Pesa", text: "Your paybill or till is connected, so payments show up in Milik and customers get their SMS." },
        { title: "We train your team", text: "Cashiers learn to log jobs and take payments in minutes, and we stay close while you settle in." },
      ],
      faqs: [
        { question: "Can I run several branches?", answer: "Yes. Each branch has its own cashbook, staff and reports, all under one business account, and you see them together." },
        { question: "How are commissions worked out?", answer: "Using the rules you set per service or staff role, applied to every finished job, with savings and damages taken off at payout." },
        { question: "How does the loyalty program work?", answer: "Each wash adds a stamp automatically. When a customer reaches the number you choose, the reward applies on its own and they get an SMS." },
        { question: "Can I see the business from my phone?", answer: "Yes. The Milik app for Android is free on Google Play. Check jobs, payments and staff earnings wherever you are." },
        { question: "How is it priced?", answer: "A monthly subscription per business. Book a demo and we will quote for your number of branches." },
        { question: "Can I see it before I decide?", answer: "Yes. Book a free demo and we show you Milik set up like your car wash. There is no commitment." },
        { question: "Is my data safe?", answer: "Your records are kept separate from every other business, every staff member has their own login with only the permissions you give them, and every change is recorded in the audit log." },
      ],
      closingTitle: "See your car wash run itself.",
      closingText: "Book a free demo. We'll show you Milik set up with services, staff and branches like yours.",
    },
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
