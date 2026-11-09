import {
  FaBuilding,
  FaCar,
  FaHandshake,
  FaUsers,
  FaWarehouse,
  FaBook,
} from "react-icons/fa";

// Single source for the product ecosystem — used by the homepage's module
// grid, the pricing grid, the footer's module links, and resolved by
// productPages.js's `connectedModules` to render related-product cards. Keys
// here match the product pages' own data `key` field one-to-one.
//
// Financial Accounting is listed here too (brief requires six equally-weighted
// products, each with its own page) but has no `price`/pricing-grid presence —
// it isn't a separately purchasable module, it ships included with every
// module above, so it's excluded from the pricing grid and from the
// demo-request module picker (see REQUESTABLE_PRODUCTS below).
export const PRODUCTS = [
  {
    key: "property_management",
    icon: FaBuilding,
    title: "Property Management",
    description: "Tenant billing, M-Pesa rent collection, landlord statements and full financial reporting.",
    href: "/products/property-management",
    price: "From KES 3,500",
    priceMeta: "/ month",
    priceNote: "Tiered by rental unit count — talk to us for your bracket",
    featured: true,
    cta: "Request a Free Demo",
  },
  {
    key: "car_wash",
    icon: FaCar,
    title: "Car Wash",
    description: "Job tracking, vehicle plates, staff commissions and a loyalty program that runs itself.",
    href: "/products/car-wash-management",
    price: "Tailored pricing",
    priceNote: "Priced per business",
    cta: "Request quote",
  },
  {
    key: "human_resources",
    icon: FaUsers,
    title: "Human Resources",
    description: "Employee records, leave approvals, payroll runs and KPI appraisals, in one place.",
    href: "/products/hr-payroll",
    price: "Tailored pricing",
    priceNote: "Priced per business",
    cta: "Request quote",
  },
  {
    key: "inventory_pos",
    icon: FaWarehouse,
    title: "Inventory & POS",
    description: "Stock levels, purchase orders, supplier tracking and till reconciliation at point of sale.",
    href: "/products/inventory-pos",
    price: "Tailored pricing",
    priceNote: "Priced per business",
    cta: "Request quote",
  },
  {
    key: "property_sales",
    icon: FaHandshake,
    title: "Property & Land Sales",
    description: "Listings, buyers, deal pipeline and agent commissions, tracked start to close.",
    href: "/products/property-land-sales",
    price: "Tailored pricing",
    priceNote: "Priced per business",
    cta: "Request quote",
  },
  {
    key: "financial_accounting",
    icon: FaBook,
    title: "Financial Accounting",
    description: "Double-entry accounting, Chart of Accounts, Trial Balance, Income Statement and Balance Sheet — included with every module above.",
    href: "/products/financial-accounting",
    included: true,
  },
];

// The subset the demo-request modal lets a prospect pick from — must match
// MilikApi/routes/trial.js's VALID_MODULES exactly.
export const REQUESTABLE_PRODUCTS = PRODUCTS.filter((p) => !p.included);
