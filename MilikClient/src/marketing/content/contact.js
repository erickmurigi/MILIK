// Shared, verified contact details for the marketing site — single source
// so Navbar/Footer/every page stay in sync instead of each hardcoding its
// own copy of the phone/email/WhatsApp link.
export const PHONE_DISPLAY = "0790 607 640";
export const PHONE_TEL = "+254790607640";
export const PHONE2_DISPLAY = "0141 455 841";
export const PHONE2_TEL = "+254141455841";
export const WHATSAPP_URL = "https://wa.me/254790607640?text=Hello%20Milik,%20I%27d%20like%20to%20know%20more.";
export const EMAIL = "miliksystem@gmail.com";

// The standalone Milik Listings site (separate deployable) — linked from
// the homepage's Listings cross-promo section.
export const LISTINGS_SITE_URL = import.meta.env.VITE_LISTINGS_URL || "https://miliklisting.vercel.app";
