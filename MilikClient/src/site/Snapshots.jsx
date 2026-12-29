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
// a landlord running the building themselves: no management fee, a water bill instead
const WATER_BILL = 14200;
const ownerNet = STATEMENT.rent - WATER_BILL - STATEMENT.repairs;

const ARREARS = [
  { tenant: "Unit A3 · Peter K.", owed: 18000, days: "12 days" },
  { tenant: "Unit C1 · Mary W.", owed: 32500, days: "41 days" },
  { tenant: "Unit B6 · John O.", owed: 9000, days: "5 days" },
];

// owner: the landlord runs the building themselves, so their statement has no management fee.
export function PropertySnapshots({ owner = false }) {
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
        <figcaption>{owner ? "Building statement · January" : "Landlord statement · January"}</figcaption>
        <div className="snapBody">
          <div className="snapRow"><span>Rent collected</span><b className="mono">{kes(STATEMENT.rent)}</b></div>
          {owner
            ? <div className="snapRow"><span>Water bill</span><b className="mono">-{kes(WATER_BILL)}</b></div>
            : <div className="snapRow"><span>Management fee ({STATEMENT.commissionRate}%)</span><b className="mono">-{kes(commission)}</b></div>}
          <div className="snapRow"><span>Repairs · Block B plumbing</span><b className="mono">-{kes(STATEMENT.repairs)}</b></div>
          <div className="snapRow total"><span>{owner ? "Left for you" : "Paid to landlord"}</span><b className="mono">{kes(owner ? ownerNet : payout)}</b></div>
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

// Car wash: a job by number plate, a washer's commission payout, and a regular's loyalty card.
const PAYOUT = { jobs: 46, earned: 9200, savings: 500, damages: 300 };
const STAMPS = { done: 9, target: 10 };

// The live queue display on a TV at the shop (pages/CarWash/CarWashQueueDisplay.jsx): the same four columns.
const QUEUE = [
  { key: "waiting", label: "Queue", plates: ["KDG 552M", "KCX 908T", "KBZ 311A"], numbered: true },
  { key: "washing", label: "Washing", plates: ["KDA 123X", "KCK 740P"] },
  { key: "drying", label: "Drying / Detailing", plates: ["KDE 219Q"] },
  { key: "ready", label: "Ready", plates: ["KCB 456Y", "KDB 077R"] },
];

function QueueDisplaySnapshot() {
  return (
    <figure className="queueSnap">
      <figcaption>Queue display · on a TV at your shop, so customers see where their car is</figcaption>
      <div className="queueScreen" aria-label="Sample queue display">
        <div className="queueTop"><span><small>Live queue</small> Westlands branch</span><b className="mono">10:42</b></div>
        <div className="queueCols">
          {QUEUE.map((col) => (
            <div key={col.key} className={`queueCol ${col.key}`}>
              <div className="queueHead"><i />{col.label}<span>{col.plates.length}</span></div>
              {col.plates.map((plate, i) => (
                <div key={plate} className="queueCar">{col.numbered ? <small>#{i + 1}</small> : null}{plate}</div>
              ))}
            </div>
          ))}
        </div>
        <div className="queueFoot">Powered by <b>Milik</b></div>
      </div>
    </figure>
  );
}

export function CarWashSnapshots() {
  return (
    <>
    <div className="snaps">
      <figure className="snap">
        <figcaption>Job · logged by number plate</figcaption>
        <div className="snapBody">
          <div className="snapRow"><span>KDA 123X<small>Full wash + vacuum · Washer: Brian</small></span><b className="mono">KES 800</b></div>
          <div className="snapArrow" aria-hidden="true" />
          <div className="snapRow"><span>M-Pesa payment received</span><b className="ok">Paid</b></div>
          <div className="snapRow sub"><span>Thank-you SMS sent to customer</span><b className="ok">✓</b></div>
        </div>
      </figure>

      <figure className="snap">
        <figcaption>Commission payout · Brian · this month</figcaption>
        <div className="snapBody">
          <div className="snapRow"><span>Earned from {PAYOUT.jobs} jobs</span><b className="mono">{kes(PAYOUT.earned)}</b></div>
          <div className="snapRow"><span>Savings, kept for him</span><b className="mono">-{kes(PAYOUT.savings)}</b></div>
          <div className="snapRow"><span>Damage · cracked side mirror</span><b className="mono">-{kes(PAYOUT.damages)}</b></div>
          <div className="snapRow total"><span>Paid to Brian</span><b className="mono">{kes(PAYOUT.earned - PAYOUT.savings - PAYOUT.damages)}</b></div>
        </div>
      </figure>

      <figure className="snap">
        <figcaption>Loyalty · KCB 456Y</figcaption>
        <div className="snapBody">
          <div className="snapRow"><span>Washes this round</span><b className="mono">{STAMPS.done} of {STAMPS.target}</b></div>
          <div className="stamps" role="img" aria-label={`${STAMPS.done} of ${STAMPS.target} stamps`}>
            {Array.from({ length: STAMPS.target }, (_, i) => <span key={i} className={i < STAMPS.done ? "on" : undefined} />)}
          </div>
          <div className="snapRow sub"><span>Next wash is free · SMS sent to customer</span><b className="ok">✓</b></div>
        </div>
      </figure>
    </div>
    <QueueDisplaySnapshot />
    </>
  );
}
