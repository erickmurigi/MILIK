import React from "react";
import { Link } from "react-router-dom";
import { FaPhoneAlt, FaWhatsapp } from "react-icons/fa";
import { PRODUCTS } from "../content/products";
import { SOLUTION_PAGES } from "../content/solutionPages";
import { PHONE_DISPLAY, PHONE_TEL, WHATSAPP_URL, EMAIL } from "../content/contact";

const SOLUTIONS = Object.entries(SOLUTION_PAGES).map(([slug, s]) => ({ slug, title: s.title }));

export default function Footer({ onOpenDemo }) {
  return (
    <footer className="border-t border-slate-200 bg-[#0B3B2E] text-white">
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
        <div className="grid gap-10 lg:grid-cols-[1.2fr_1fr_1fr_1fr_1fr]">
          <div>
            <div className="flex items-center gap-3">
              <img src="/milik-icon-white.png" alt="Milik" className="h-10 w-10 object-contain" width="40" height="40" />
              <div>
                <p className="font-extrabold text-white">Milik Business Suite</p>
                <p className="text-[10px] uppercase tracking-[0.2em] text-white/50">Property · Car Wash · HR · Inventory</p>
              </div>
            </div>
            <p className="mt-4 max-w-xs text-sm leading-7 text-white/60">
              One platform for property, car wash, HR, inventory and property sales — with a full accounting layer built into every module.
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              <a href={`tel:${PHONE_TEL}`} className="inline-flex items-center gap-2 border border-white/25 px-3.5 py-2 text-xs font-bold text-white/80 transition hover:border-white hover:text-white">
                <FaPhoneAlt className="text-[10px]" /> {PHONE_DISPLAY}
              </a>
              <a href={`mailto:${EMAIL}`} className="inline-flex items-center gap-2 border border-white/25 px-3.5 py-2 text-xs font-bold text-white/80 transition hover:border-white hover:text-white">
                Email us
              </a>
            </div>
          </div>

          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-white/40">Products</p>
            <ul className="mt-4 space-y-3">
              {PRODUCTS.map((p) => (
                <li key={p.key}>
                  <Link to={p.href} className="text-sm font-semibold text-white/65 transition hover:text-white">{p.title}</Link>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-white/40">Solutions</p>
            <ul className="mt-4 space-y-3">
              {SOLUTIONS.map((s) => (
                <li key={s.slug}>
                  <Link to={`/solutions/${s.slug}`} className="text-sm font-semibold text-white/65 transition hover:text-white">{s.title}</Link>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-white/40">Platform</p>
            <ul className="mt-4 space-y-3">
              <li><a href="/#pricing" className="text-sm font-semibold text-white/65 transition hover:text-white">Pricing</a></li>
              <li><a href="/#how-it-works" className="text-sm font-semibold text-white/65 transition hover:text-white">How it works</a></li>
              <li><a href="/#faq" className="text-sm font-semibold text-white/65 transition hover:text-white">FAQ</a></li>
              <li>
                <button type="button" onClick={() => onOpenDemo?.()} className="text-left text-sm font-semibold text-white/65 transition hover:text-white">
                  Book a Demo
                </button>
              </li>
              <li><Link to="/login" className="text-sm font-semibold text-white/65 transition hover:text-white">Sign In</Link></li>
              <li><Link to="/privacy" className="text-sm font-semibold text-white/65 transition hover:text-white">Privacy Policy</Link></li>
            </ul>
          </div>

          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-white/40">Contact</p>
            <ul className="mt-4 space-y-3 text-sm font-semibold text-white/65">
              <li>Nairobi, Kenya</li>
              <li><a href={`tel:${PHONE_TEL}`} className="transition hover:text-white">{PHONE_DISPLAY}</a></li>
              <li><a href={`mailto:${EMAIL}`} className="transition hover:text-white">{EMAIL}</a></li>
              <li>
                <a href={WHATSAPP_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 transition hover:text-white">
                  <FaWhatsapp /> WhatsApp us
                </a>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-10 flex flex-col items-start gap-3 border-t border-white/10 pt-6 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-white/40">© {new Date().getFullYear()} Milik Business Suite. All rights reserved.</p>
          <p className="text-xs text-white/40">Property · Car Wash · HR · Inventory · Sales</p>
        </div>
      </div>
    </footer>
  );
}
