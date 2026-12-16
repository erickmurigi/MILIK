import { useLocation } from "react-router-dom";
import Link from "./Link";
import { APPS } from "./config";
import { AppIcon } from "./Brand";
import logo from "./img/logo.webp";

export default function Header() {
  // Re-keying the menus on navigation closes any open <details>.
  const { pathname } = useLocation();
  return (
    <header className="hdr">
      <div className="hdrIn">
        <Link href="/" className="brand" aria-label="Milik home">
          <img src={logo} alt="Milik System. Own every part of your business." width={560} height={120} />
        </Link>
        <nav className="nav" aria-label="Main">
          <details className="appsMenu" key={`apps-${pathname}`}>
            <summary>Apps</summary>
            <div className="appsPanel">
              {APPS.map((a) => (
                <Link key={a.slug} href={`/products/${a.slug}`} className="appsItem">
                  <AppIcon glyph={a.glyph} size={34} />
                  <span><b>{a.name}</b><small>{a.short}</small></span>
                </Link>
              ))}
            </div>
          </details>
          <Link href="/#solutions">Solutions</Link>
          <Link href="/pricing">Pricing</Link>
          <Link href="/guides">Guides</Link>
          <Link href="/contact">Contact</Link>
        </nav>
        <div className="hdrCta">
          <Link href="/login" className="signin">Sign in</Link>
          <Link href="/contact" className="btn">Book a demo</Link>
        </div>
        <details className="burger" key={`menu-${pathname}`}>
          <summary aria-label="Menu"><span /><span /><span /></summary>
          <div className="burgerPanel">
            {APPS.map((a) => (
              <Link key={a.slug} href={`/products/${a.slug}`}>{a.name}</Link>
            ))}
            <hr />
            <Link href="/#solutions">Solutions</Link>
            <Link href="/pricing">Pricing</Link>
            <Link href="/guides">Guides</Link>
            <Link href="/contact">Contact</Link>
            <Link href="/login">Sign in</Link>
            <Link href="/contact" className="btn">Book a demo</Link>
          </div>
        </details>
      </div>
    </header>
  );
}
