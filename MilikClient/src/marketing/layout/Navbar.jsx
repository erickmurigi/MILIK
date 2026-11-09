import React from "react";
import { Link, useLocation } from "react-router-dom";
import { FaChevronDown } from "react-icons/fa";
import { PRODUCTS } from "../content/products";
import { SOLUTION_PAGES } from "../content/solutionPages";

// Anchor-based for the in-page sections — Products/Solutions below link to
// real pages. On a non-home page, hash links route back through "/" first.
const ANCHOR_LINKS = [
  { label: "Pricing", href: "#pricing" },
  { label: "How it works", href: "#how-it-works" },
  { label: "FAQ", href: "#faq" },
];

const SOLUTIONS = Object.entries(SOLUTION_PAGES).map(([slug, s]) => ({ slug, title: s.title }));

/** Click-to-open dropdown (not hover-only, per accessibility guidance) used
 * for both Products and Solutions in the desktop nav. */
function NavDropdown({ label, children }) {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef(null);

  React.useEffect(() => {
    if (!open) return undefined;
    const onClick = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex items-center gap-1.5 text-sm font-semibold text-slate-600 transition hover:text-[#0B3B2E]"
      >
        {label}
        <FaChevronDown className={`text-[10px] transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="absolute left-1/2 top-full z-50 mt-3 w-72 -translate-x-1/2 border border-slate-200 bg-white p-2 shadow-xl">
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

export default function Navbar({ onOpenDemo }) {
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const onHome = location.pathname === "/";
  const linkHref = (hash) => (onHome ? hash : `/${hash}`);

  return (
    <nav className="sticky top-0 z-50 border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6 lg:px-8">
        <Link to="/" className="relative inline-flex items-center">
          <img src="/milik-logo-trim.png" alt="Milik System — One Platform. Every Business." className="h-8 w-auto object-contain" style={{ maxWidth: "140px" }} />
          <span className="milik-live-dot ml-2 h-2 w-2 rounded-full bg-[#18a06f]" title="System live" />
        </Link>

        <div className="hidden items-center gap-7 md:flex">
          <NavDropdown label="Products">
            {(close) => (
              <div className="grid gap-0.5">
                {PRODUCTS.map((p) => (
                  <Link key={p.key} to={p.href} onClick={close} className="px-3 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 hover:text-[#0B3B2E]">
                    {p.title}
                  </Link>
                ))}
              </div>
            )}
          </NavDropdown>
          <NavDropdown label="Solutions">
            {(close) => (
              <div className="grid gap-0.5">
                {SOLUTIONS.map((s) => (
                  <Link key={s.slug} to={`/solutions/${s.slug}`} onClick={close} className="px-3 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 hover:text-[#0B3B2E]">
                    {s.title}
                  </Link>
                ))}
              </div>
            )}
          </NavDropdown>
          {ANCHOR_LINKS.map((l) => (
            <a key={l.href} href={linkHref(l.href)} className="text-sm font-semibold text-slate-600 transition hover:text-[#0B3B2E]">
              {l.label}
            </a>
          ))}
          <Link to="/login" className="border border-[#0B3B2E] px-4 py-2 text-sm font-bold text-[#0B3B2E] transition hover:bg-[#0B3B2E] hover:text-white">
            Sign in
          </Link>
          <button
            type="button"
            onClick={() => onOpenDemo?.()}
            className="border border-[#FF8C00] bg-[#FF8C00] px-4 py-2 text-sm font-bold text-white transition hover:bg-[#e67e00]"
          >
            Book a Demo
          </button>
        </div>

        <button
          type="button"
          onClick={() => setMobileMenuOpen((o) => !o)}
          className="flex h-9 w-9 items-center justify-center border border-slate-300 bg-white text-slate-700 md:hidden"
          aria-label="Toggle menu"
          aria-expanded={mobileMenuOpen}
        >
          {mobileMenuOpen
            ? <svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M1 1l14 14M15 1L1 15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
            : <svg width="16" height="16" viewBox="0 0 16 16" fill="none"><rect y="2" width="16" height="2" fill="currentColor" /><rect y="7" width="16" height="2" fill="currentColor" /><rect y="12" width="16" height="2" fill="currentColor" /></svg>}
        </button>
      </div>

      {mobileMenuOpen && (
        <div className="max-h-[75vh] overflow-y-auto border-t border-slate-200 bg-white px-4 pb-4 md:hidden">
          <div className="flex flex-col gap-1 pt-3">
            <p className="px-3 pt-2 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">Products</p>
            {PRODUCTS.map((p) => (
              <Link key={p.key} to={p.href} onClick={() => setMobileMenuOpen(false)} className="px-3 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 hover:text-[#0B3B2E]">
                {p.title}
              </Link>
            ))}
            <p className="px-3 pt-3 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">Solutions</p>
            {SOLUTIONS.map((s) => (
              <Link key={s.slug} to={`/solutions/${s.slug}`} onClick={() => setMobileMenuOpen(false)} className="px-3 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 hover:text-[#0B3B2E]">
                {s.title}
              </Link>
            ))}
            <div className="mt-1 h-px bg-slate-100" />
            {ANCHOR_LINKS.map((l) => (
              <a
                key={l.href}
                href={linkHref(l.href)}
                onClick={() => setMobileMenuOpen(false)}
                className="px-3 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 hover:text-[#0B3B2E]"
              >
                {l.label}
              </a>
            ))}
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                onClick={() => { setMobileMenuOpen(false); onOpenDemo?.(); }}
                className="flex-1 border border-[#FF8C00] bg-[#FF8C00] px-4 py-2.5 text-sm font-bold text-white"
              >
                Book a Demo
              </button>
              <Link
                to="/login"
                onClick={() => setMobileMenuOpen(false)}
                className="flex-1 border border-[#0B3B2E] px-4 py-2.5 text-center text-sm font-bold text-[#0B3B2E]"
              >
                Sign in
              </Link>
            </div>
          </div>
        </div>
      )}
    </nav>
  );
}
