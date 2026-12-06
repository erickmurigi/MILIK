// Product pages added with the 2026 site rebuild, same shape as productPages.js.
// Claims checked against MilikApi/modules/clients (contracts, billing runs, quotes,
// payment terms, notes, WHT, eTIMS OSCU) and MilikListings. Keep to what the app does.

export const MORE_PRODUCT_PAGES = {
  "client-billing": {
    key: "client_billing",
    title: "Client Billing",
    heroHeadline: "Contracts in, invoices out, every month, without a spreadsheet.",
    heroSubhead: "Put each client on a contract once. Milik raises the recurring invoices, applies their payment terms, follows up collections and keeps the books in step.",
    metaDescription: "Recurring invoicing and contract billing software: client contracts, automatic billing runs, quotes, payment terms, withholding tax and KRA eTIMS submission.",
    problems: [
      { title: "Recurring invoices are typed by hand", description: "Every month someone copies last month's invoices, changes the dates and hopes no client was missed or billed twice." },
      { title: "Contract changes get lost", description: "Price increases, added services and renewals live in email threads instead of on the contract that drives billing." },
      { title: "Nobody knows what is overdue", description: "Due dates differ per client, withholding tax certificates trickle in, and collections are chased from memory." },
    ],
    featureGroups: [
      { title: "Clients & contracts", items: ["Client records with their own payment terms", "Contracts with billing lines, frequency, billing day and annual escalation", "Amendments and renewals recorded on the contract, with history"] },
      { title: "Billing runs", items: ["Monthly billing runs, manual or automatic", "One invoice per client covering several contracts", "Due dates from contract, client or company payment terms"] },
      { title: "Quotes & documents", items: ["Quotes converted to a contract or an invoice in one step", "Branded invoice, quote and contract PDFs", "Credit and debit notes"] },
      { title: "Collections & tax", items: ["Receipts allocated against open invoices", "Withholding tax certificates tracked per receipt", "KRA eTIMS (OSCU) submission for invoices, using your own eTIMS credentials"] },
    ],
    workflow: [
      { title: "Sign the client up", description: "Create the client and their contract once: services, prices, how often to bill and when payment is due." },
      { title: "Billing runs itself", description: "On billing day Milik raises every invoice that is due, grouped per client, with the right due date." },
      { title: "Collect and allocate", description: "Payments are receipted against open invoices, with any withholding tax recorded against its certificate." },
      { title: "Books stay up to date", description: "Invoices, receipts and notes go into your accounts as they happen." },
    ],
    connectedModules: ["financial_accounting"],
    faqs: [
      { question: "Can one client have several contracts?", answer: "Yes. A billing run groups a client's due contracts into one invoice, and the due date follows the earliest applicable payment terms." },
      { question: "Can each client have different payment terms?", answer: "Yes. Set a company default, override it per client, and override again per contract: net days, end of month, or a fixed day of the month." },
      { question: "Does it submit invoices to KRA eTIMS?", answer: "Client Billing connects to KRA eTIMS (OSCU) with your business's own eTIMS credentials and tracks the submission status of every invoice." },
      { question: "Is accounting included?", answer: "Yes. Invoices, receipts and notes go straight into your accounts at no extra cost." },
    ],
  },

  "rental-listings": {
    key: "listings",
    title: "Listings",
    heroHeadline: "Your vacant units, on the web, the moment they fall vacant.",
    heroSubhead: "Milik Listings is a public property website fed straight from your Property Management workspace, so house hunters see what is really available.",
    metaDescription: "Free public rental listings for Milik property managers and landlords: vacant units published from your workspace to Milik Listings.",
    problems: [
      { title: "Listings go stale", description: "A unit is let, but the advert stays up for weeks and the phone keeps ringing." },
      { title: "Re-typing every vacancy", description: "The same unit details are typed into several listing sites by hand." },
      { title: "Calls without context", description: "Enquiries arrive with no record of which unit the caller saw." },
    ],
    featureGroups: [
      { title: "Publishing", items: ["Vacant units listed straight from Property Management", "Units on notice shown early with an available-from date", "Photos, rent, location and unit type on each listing", "A unit leaves the site once it is let"] },
      { title: "For owners", items: ["A list-your-property page for owners who are not yet clients", "Included with Property Management at no extra cost"] },
    ],
    workflow: [
      { title: "A unit falls vacant", description: "Vacancy tracking in Property Management knows the unit is free." },
      { title: "It is listed", description: "The unit appears on Milik Listings with its details and photos. A unit on notice can show early with its available-from date." },
      { title: "Let it", description: "Once a tenant moves in, the unit is no longer vacant and leaves the site." },
    ],
    connectedModules: ["property_management"],
    faqs: [
      { question: "Does Listings cost extra?", answer: "No. It is included with Property Management." },
      { question: "Where do the listings appear?", answer: "On the Milik Listings public website, which house hunters can browse without an account." },
    ],
  },
};
