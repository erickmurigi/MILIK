// Website config: contacts, URLs and the app registry. Product/solution copy is the
// verified content in ../marketing/content, plus moreProducts.js for the newer apps.
import { PRODUCT_PAGES } from "../marketing/content/productPages";
import { SOLUTION_PAGES } from "../marketing/content/solutionPages";
import { MORE_PRODUCT_PAGES } from "./moreProducts";

export const SITE_URL = "https://milikproperty.com";
export const API_BASE = String(import.meta.env.VITE_API_URL || "/api").replace(/\/$/, "");
export const LISTINGS_URL = import.meta.env.VITE_LISTINGS_URL || "https://miliklisting.vercel.app";
// Main number first; the second line is shown beside it wherever the site lists phone numbers.
export const PHONE_DISPLAY = "0790 607 640";
export const PHONE_TEL = "+254790607640";
export const PHONE2_DISPLAY = "0141 455 841";
export const PHONE2_TEL = "+254141455841";
export const WHATSAPP_URL = "https://wa.me/254790607640?text=Hello%20Milik%2C%20I%27d%20like%20a%20demo.";
export const PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=com.milik.mobile";
// Apps with screens in the Android app
export const ON_MOBILE = ["property_management", "property_sales", "car_wash", "human_resources", "inventory_pos", "financial_accounting"];
export const EMAIL = "miliksystem@gmail.com";
export const COMPANY = "Milik Software Limited";
// Ad and visitor measurement (src/site/tracking.js), from the build server's .env. Each one left empty is
// simply not used, so the site works the same until the accounts exist. Nothing loads before the visitor allows it.
const env = (key) => String(import.meta.env[key] || "").trim();
export const TRACKING = {
  ga: env("VITE_GA_ID"), // Google Analytics, G-XXXXXXX
  ads: env("VITE_GOOGLE_ADS_ID"), // Google Ads, AW-XXXXXXX
  adsLabel: env("VITE_GOOGLE_ADS_LEAD_LABEL"), // the demo-request conversion's label
  meta: env("VITE_META_PIXEL_ID"), // Meta (Facebook / Instagram) pixel
};

export const PAGES = { ...PRODUCT_PAGES, ...MORE_PRODUCT_PAGES };
export { SOLUTION_PAGES };

// App grid order. `slug` = /products/<slug> (unchanged live URLs); `seo` = the search phrase the page targets.
export const APPS = [
  { slug: "property-management", key: "property_management", glyph: "home", name: "Property Management", short: "Rent, payments, landlord statements", seo: "Property management software" },
  { slug: "property-land-sales", key: "property_sales", glyph: "plot", name: "Property & Land Sales", short: "Plots, offers, instalments, commissions", seo: "Land and plot sales software" },
  { slug: "car-wash-management", key: "car_wash", glyph: "car", name: "Car Wash", short: "Jobs by plate, commissions, loyalty", seo: "Car wash management system" },
  { slug: "hr-payroll", key: "human_resources", glyph: "hr", name: "HR & Payroll", short: "Payroll, leave, payslips, appraisals", seo: "HR and payroll software" },
  { slug: "inventory-pos", key: "inventory_pos", glyph: "box", name: "Inventory & POS", short: "Stock, purchase orders, till sessions", seo: "Inventory and POS system" },
  { slug: "financial-accounting", key: "financial_accounting", glyph: "book", name: "Accounting", short: "Proper accounts, in every app", seo: "Accounting built into every Milik app", included: true },
  { slug: "client-billing", key: "client_billing", glyph: "doc", name: "Client Billing", short: "Contracts, recurring invoices, eTIMS", seo: "Recurring invoicing software" },
  { slug: "rental-listings", key: "listings", glyph: "pin", name: "Listings", short: "Vacant units on the web, free", seo: "Free rental listings for Milik landlords", included: true },
];
export const appByKey = Object.fromEntries(APPS.map((a) => [a.key, a]));
export const appBySlug = Object.fromEntries(APPS.map((a) => [a.slug, a]));
export const REQUESTABLE = APPS.filter((a) => !a.included);
export const SOLUTIONS = Object.entries(SOLUTION_PAGES).map(([slug, p]) => ({ slug, title: p.title }));
