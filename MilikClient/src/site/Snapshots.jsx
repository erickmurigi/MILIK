// Property management, drawn in HTML: what a payment, a landlord statement and the arrears list look like
// in Milik. Made-up sample names and figures (never a real client's records), labelled as samples on the
// page. HTML instead of screenshots: sharp on every screen, readable by Google, and almost no weight.

const kes = (n) => n.toLocaleString("en-KE");

const STATEMENT = {
  rent: 412000,
  commissionRate: 8,
  repairs: 6500,
};
const commission = Math.round(STATEMENT.rent * STATEMENT.commissionRate / 100);
const payout = STATEMENT.rent - commission - STATEMENT.repairs;

const ARREARS = [
  { tenant: "Unit A3 · Peter K.", owed: 18000, days: "12 days" },
  { tenant: "Unit C1 · Mary W.", owed: 32500, days: "41 days" },
  { tenant: "Unit B6 · John O.", owed: 9000, days: "5 days" },
];

export function PropertySnapshots() {
  return (
    <div className="snaps">
      <figure className="snap">
        <figcaption>M-Pesa payment, matched on its own</figcaption>
        <div className="snapBody">
          <div className="snapRow"><span>Paybill payment</span><b className="mono">KES 25,000</b></div>
          <div className="snapRow sub"><span>From 0712 *** 345 · 8:14 am</span></div>
          <div className="snapArrow" aria-hidden="true" />
          <div className="snapRow"><span>Unit B4 · Jane W. · January rent</span><b className="ok">Paid</b></div>
          <div className="snapRow sub"><span>Receipt sent to tenant by SMS</span><b className="ok">✓</b></div>
        </div>
      </figure>

      <figure className="snap">
        <figcaption>Landlord statement · January</figcaption>
        <div className="snapBody">
          <div className="snapRow"><span>Rent collected</span><b className="mono">{kes(STATEMENT.rent)}</b></div>
          <div className="snapRow"><span>Management fee ({STATEMENT.commissionRate}%)</span><b className="mono">-{kes(commission)}</b></div>
          <div className="snapRow"><span>Repairs · Block B plumbing</span><b className="mono">-{kes(STATEMENT.repairs)}</b></div>
          <div className="snapRow total"><span>Paid to landlord</span><b className="mono">{kes(payout)}</b></div>
          <div className="snapStamp">Reconciled</div>
        </div>
      </figure>

      <figure className="snap">
        <figcaption>Arrears · who owes, and for how long</figcaption>
        <div className="snapBody">
          {ARREARS.map((a) => (
            <div key={a.tenant} className="snapRow"><span>{a.tenant}<small>{a.days} overdue</small></span><b className="mono">{kes(a.owed)}</b></div>
          ))}
          <div className="snapRow sub"><span>Reminder SMS sent to 3 tenants</span><b className="ok">✓</b></div>
        </div>
      </figure>
    </div>
  );
}
