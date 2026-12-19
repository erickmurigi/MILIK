import Link from "./Link";
import { Mark } from "./Brand";
import { PlayBadge } from "./Blocks";
import { APPS, SOLUTIONS, COMPANY, EMAIL, LISTINGS_URL, PHONE_DISPLAY, PHONE_TEL, PHONE2_DISPLAY, PHONE2_TEL, WHATSAPP_URL } from "./config";

export default function Footer() {
  return (
    <footer className="ftr">
      <div className="ftrIn">
        <div className="ftrBrand">
          <Mark className="ftrMark" onDark title="Milik" />
          <p className="ftrTag">Own <em>every part</em> of your business.</p>
          <p>Property, sales, car wash, payroll, stock and billing on one set of books.</p>
          <PlayBadge />
        </div>
        <div>
          <h2>Apps</h2>
          <ul>{APPS.map((a) => <li key={a.slug}><Link href={`/products/${a.slug}`}>{a.name}</Link></li>)}</ul>
        </div>
        <div>
          <h2>Solutions</h2>
          <ul>{SOLUTIONS.map((s) => <li key={s.slug}><Link href={`/solutions/${s.slug}`}>{s.title}</Link></li>)}</ul>
        </div>
        <div>
          <h2>Milik</h2>
          <ul>
            <li><Link href="/pricing">Pricing</Link></li>
            <li><Link href="/guides">Guides</Link></li>
            <li><Link href="/contact">Book a demo</Link></li>
            <li><Link href="/login">Sign in</Link></li>
            <li><a href={LISTINGS_URL}>Milik Listings</a></li>
            <li><Link href="/privacy">Privacy policy</Link></li>
          </ul>
        </div>
        <div>
          <h2>Talk to us</h2>
          <ul>
            <li><a href={WHATSAPP_URL}>WhatsApp {PHONE_DISPLAY}</a></li>
            <li><a href={`tel:${PHONE_TEL}`}>Call {PHONE_DISPLAY}</a></li>
            <li><a href={`tel:${PHONE2_TEL}`}>Call {PHONE2_DISPLAY}</a></li>
            <li><a href={`mailto:${EMAIL}`}>{EMAIL}</a></li>
          </ul>
        </div>
      </div>
      <p className="ftrBase">© {new Date().getFullYear()} {COMPANY}. M-Pesa is a trademark of Safaricom PLC. Google Play and the Google Play logo are trademarks of Google LLC.</p>
    </footer>
  );
}
