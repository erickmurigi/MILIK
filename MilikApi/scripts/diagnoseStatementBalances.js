// READ-ONLY diagnostic. Never writes anything.
// Explains a landlord statement row's Bal B/F and Bal C/F for chosen units, against the tenant's own
// records, so "does this balance add up / is it right" has a definite answer.
//
// The statement's rule (landlordStatementService.js):
//   Bal C/F = Bal B/F + invoiced rent/utilities/tax this period − rent-ledger CASH received this period
//   Bal B/F = the tenant's Bal C/F on the last APPROVED statement (a frozen snapshot)
//   rent-ledger cash = the part of each receipt applied to rent/utilities + any unallocated part
//                      (deposits, lease fees, penalties and other charges are left out)
// The Paid columns are allocations recognised this period (they can include money paid earlier, e.g. a
// prepayment used up now), so they are NOT what C/F subtracts.
//
// For each unit this prints: the snapshot used as B/F, what the tenant's records say the rent-ledger
// opening balance was, the period's charges and receipts (with where each receipt went), the computed
// C/F, and the tenant's full balance (everything, incl. deposits and lease fees) for comparison.
//
// Usage:
//   node scripts/diagnoseStatementBalances.js --property=PRO011 --from=2026-11-16 --to=2026-12-09 --units=A1,A4,B4
//   (--property takes the property code or id; leave out --units for every unit)
import mongoose from "mongoose";
import dotenv from "dotenv";
import Property from "../models/Property.js";
import Unit from "../models/Unit.js";
import Tenant from "../models/Tenant.js";
import TenantInvoice from "../models/TenantInvoice.js";
import TenantInvoiceNote from "../models/TenantInvoiceNote.js";
import RentPayment from "../models/RentPayment.js";
import LandlordStatement from "../models/LandlordStatement.js";
import ProcessedStatement from "../models/ProcessedStatement.js";
import LandlordStatementTenantBalance from "../models/LandlordStatementTenantBalance.js";

dotenv.config();

const getArg = (name) => {
  const match = process.argv.find((a) => a.startsWith(`--${name}=`));
  return match ? match.slice(name.length + 3).trim() : "";
};
const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const f = (n) => r2(n).toLocaleString("en-KE", { minimumFractionDigits: 2 }).padStart(12);
const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : "-");
const RENT_LEDGER = new Set(["RENT_CHARGE", "UTILITY_CHARGE"]);
const bucketOf = (category, billItemKey = "") => {
  const c = String(category || "").toUpperCase();
  if (RENT_LEDGER.has(c)) return "rent/utilities";
  if (c === "DEPOSIT_CHARGE") return "deposit";
  if (["lease_fee", "lease_agreement_fee"].includes(String(billItemKey))) return "lease fee";
  if (c === "LATE_PENALTY_CHARGE") return "penalty";
  return "other charge";
};

async function main() {
  const propertyArg = getArg("property");
  const from = new Date(`${getArg("from")}T00:00:00`);
  const to = new Date(`${getArg("to")}T23:59:59.999`);
  if (!propertyArg || Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    throw new Error("Usage: --property=<code|id> --from=YYYY-MM-DD --to=YYYY-MM-DD [--units=A1,B4]");
  }
  const unitFilter = getArg("units").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  await mongoose.connect(process.env.MONGO_URL || process.env.MONGODB_URL);

  const property = mongoose.Types.ObjectId.isValid(propertyArg)
    ? await Property.findById(propertyArg).lean()
    : await Property.findOne({ propertyCode: propertyArg }).lean();
  if (!property) throw new Error(`Property ${propertyArg} not found`);
  const business = property.business;

  // the same source the statement uses: the last PROCESSED statement before this period, and the
  // approved statement it was processed from
  const processed = await ProcessedStatement.find({ business, property: property._id, status: { $ne: "reversed" } })
    .select("cutoffAt closedAt periodEnd sourceStatement").lean();
  const cursorOf = (p) => new Date(p.cutoffAt || p.closedAt || p.periodEnd || 0);
  const lastProcessed = processed.filter((p) => cursorOf(p) < from).sort((a, b) => cursorOf(b) - cursorOf(a))[0];
  const lastApproved = lastProcessed?.sourceStatement
    ? await LandlordStatement.findById(lastProcessed.sourceStatement).select("_id periodStart periodEnd statementNumber approvedAt").lean()
    : null;
  const snapshots = lastApproved ? await LandlordStatementTenantBalance.find({ statement: lastApproved._id }).select("tenantKey tenant unit balanceCF").lean() : [];
  console.log(`Property ${property.propertyCode || ""} ${property.propertyName || ""} · period ${day(from)} → ${day(to)}   [diagnostic v3]`);
  console.log(lastApproved
    ? `B/F comes from approved statement ${lastApproved.statementNumber || lastApproved._id} (${day(lastApproved.periodStart)} → ${day(lastApproved.periodEnd)})`
    : "No earlier approved statement — B/F is worked out from all history");
  console.log("");

  let units = await Unit.find({ property: property._id }).select("_id unitNumber").lean();
  if (unitFilter.length) units = units.filter((u) => unitFilter.includes(String(u.unitNumber || "").toLowerCase()));

  for (const unit of units.sort((a, b) => String(a.unitNumber).localeCompare(String(b.unitNumber), undefined, { numeric: true }))) {
    const [invoices, notes, receipts] = await Promise.all([
      TenantInvoice.find({ business, unit: unit._id, status: { $nin: ["cancelled", "reversed"] } }).select("tenant invoiceNumber category amount invoiceDate bookingDate metadata").lean(),
      TenantInvoiceNote.find({ business, unit: unit._id, status: { $ne: "reversed" } }).select("tenant noteNumber noteType category amount noteDate metadata").lean(),
      RentPayment.find({ business, unit: unit._id, isConfirmed: true, isCancelled: { $ne: true }, isReversed: { $ne: true }, reversalOf: null, ledgerType: "receipts" })
        .select("tenant receiptNumber amount paymentType paymentDate bookingDate confirmedAt recordDate paidDirectToLandlord landlordStatement allocations allocationSummary").lean(),
    ]);
    const tenantIds = [...new Set([...invoices, ...notes, ...receipts].map((d) => String(d.tenant)))];
    if (!tenantIds.length) continue;
    const tenants = await Tenant.find({ _id: { $in: tenantIds } }).select("name tenantCode").lean();

    for (const tenant of tenants) {
      const mine = (d) => String(d.tenant) === String(tenant._id);
      const charges = [
        ...invoices.filter(mine).map((i) => ({ ref: i.invoiceNumber, date: i.bookingDate || i.invoiceDate, amount: Number(i.amount || 0), bucket: bucketOf(i.category, i.metadata?.billItemKey), id: String(i._id) })),
        ...notes.filter(mine).map((n) => ({ ref: n.noteNumber, date: n.noteDate, amount: (n.noteType === "CREDIT_NOTE" ? -1 : 1) * Math.abs(Number(n.amount || 0)), bucket: bucketOf(n.category, n.metadata?.billItemKey), id: String(n._id) })),
      ];
      const chargeBucket = new Map(charges.map((c) => [c.id, c.bucket]));
      // what every allocated invoice/note is NOW (live, cancelled, reversed or gone)
      const targetState = new Map(charges.map((c) => [c.id, "live"]));
      if (process.argv.includes("--receipts")) {
        const ids = [...new Set(receipts.filter(mine).flatMap((p) => (p.allocations || []).map((a) => String(a?.invoice || "")).filter(Boolean)))]
          .filter((id) => !targetState.has(id) && mongoose.Types.ObjectId.isValid(id));
        if (ids.length) {
          const [deadInv, deadNotes] = await Promise.all([
            TenantInvoice.find({ _id: { $in: ids } }).select("status").lean(),
            TenantInvoiceNote.find({ _id: { $in: ids } }).select("status").lean(),
          ]);
          [...deadInv, ...deadNotes].forEach((d) => targetState.set(String(d._id), String(d.status || "inactive").toUpperCase()));
        }
      }
      const pays = receipts.filter(mine).map((p) => {
        const split = {};
        let applied = 0;
        for (const a of p.allocations || []) {
          if (!a?.invoice) continue;
          const b = chargeBucket.get(String(a.invoice)) || bucketOf(a.category);
          split[b] = r2((split[b] || 0) + Number(a.appliedAmount || 0));
          applied += Number(a.appliedAmount || 0);
        }
        const unapplied = r2(Number(p.amount || 0) - applied);
        if (unapplied > 0.009) split.unallocated = unapplied;
        const rentLedgerCash = r2((split["rent/utilities"] || 0) + (split.unallocated || 0));
        return { ref: p.receiptNumber, date: p.bookingDate || p.paymentDate, amount: Number(p.amount || 0), split, rentLedgerCash, raw: p };
      });

      const before = (d) => new Date(d) < from;
      const inPeriod = (d) => new Date(d) >= from && new Date(d) <= to;
      const sum = (rows, pick) => r2(rows.reduce((s, x) => s + pick(x), 0));
      const rentCharges = charges.filter((c) => c.bucket === "rent/utilities");
      const openingLedger = r2(sum(rentCharges.filter((c) => before(c.date)), (c) => c.amount) - sum(pays.filter((p) => before(p.date)), (p) => p.rentLedgerCash));
      const invoicedInPeriod = sum(rentCharges.filter((c) => inPeriod(c.date)), (c) => c.amount);
      const cashInPeriod = sum(pays.filter((p) => inPeriod(p.date)), (p) => p.rentLedgerCash);
      const snapshot = snapshots.find((s) => String(s.tenant || "") === String(tenant._id) && String(s.unit || "") === String(unit._id))
        || snapshots.find((s) => String(s.tenantKey || "").includes(String(tenant._id)));
      const bf = snapshot ? r2(snapshot.balanceCF) : openingLedger;
      const fullBalanceAtEnd = r2(sum(charges.filter((c) => new Date(c.date) <= to), (c) => c.amount) - sum(pays.filter((p) => new Date(p.date) <= to), (p) => p.amount));

      console.log(`═══ ${unit.unitNumber} · ${tenant.name} (${tenant.tenantCode || ""})`);
      console.log(`  Bal B/F on statement ${f(bf)}   ${snapshot ? "(frozen from the last approved statement)" : "(no snapshot — from history)"}`);
      console.log(`  Tenant records say   ${f(openingLedger)}   rent/utilities owed at ${day(from)} (minus unallocated cash)${snapshot && Math.abs(bf - openingLedger) > 0.009 ? `   ⚠ differs by ${r2(bf - openingLedger)}` : ""}`);
      console.log(`  + invoiced in period ${f(invoicedInPeriod)}`);
      rentCharges.filter((c) => inPeriod(c.date)).forEach((c) => console.log(`      ${day(c.date)} ${String(c.ref).padEnd(10)} ${f(c.amount)}`));
      console.log(`  − rent-ledger cash   ${f(cashInPeriod)}`);
      pays.filter((p) => inPeriod(p.date)).forEach((p) => console.log(`      ${day(p.date)} ${String(p.ref).padEnd(10)} ${f(p.amount)}  → ${Object.entries(p.split).map(([k, v]) => `${k} ${r2(v)}`).join(", ")}`));
      console.log(`  = Bal C/F            ${f(bf + invoicedInPeriod - cashInPeriod)}   (with the tenant-records opening: ${r2(openingLedger + invoicedInPeriod - cashInPeriod)})`);
      const others = {};
      charges.filter((c) => c.bucket !== "rent/utilities" && new Date(c.date) <= to).forEach((c) => { others[c.bucket] = r2((others[c.bucket] || 0) + c.amount); });
      pays.filter((p) => new Date(p.date) <= to).forEach((p) => Object.entries(p.split).forEach(([k, v]) => { if (k !== "rent/utilities" && k !== "unallocated") others[k] = r2((others[k] || 0) - v); }));
      if (process.argv.includes("--receipts")) {
        const appliedTo = new Map();
        pays.forEach((p) => (p.raw.allocations || []).forEach((a) => { if (a?.invoice) appliedTo.set(String(a.invoice), r2((appliedTo.get(String(a.invoice)) || 0) + Number(a.appliedAmount || 0))); }));
        console.log("  Every bill (date · amount · total allocated to it):");
        charges.slice().sort((a, b) => new Date(a.date) - new Date(b.date)).forEach((c) => {
          const got = appliedTo.get(c.id) || 0;
          console.log(`      ${day(c.date)} ${String(c.ref).padEnd(10)} ${c.bucket.padEnd(15)} bill ${f(c.amount)}  allocated ${f(got)}${got > c.amount + 0.009 ? "   ⚠ OVER-ALLOCATED" : ""}`);
        });
        console.log("  Every receipt (type · paid / booked / confirmed / recorded · where it went):");
        pays.forEach((p) => {
          const r = p.raw;
          const typeNote = ["rent", "utility", "deposit"].includes(r.paymentType) ? "" : "   ⚠ type the statement does not count as rent/utility cash";
          for (const a of r.allocations || []) {
            if (!a?.invoice) continue;
            const state = targetState.get(String(a.invoice)) || "DELETED (no longer exists)";
            const target = charges.find((c) => c.id === String(a.invoice));
            console.log(`        · ${f(a.appliedAmount)} → ${String(a.invoiceNumber || a.invoice).padEnd(10)} ${target ? `${day(target.date)} ${target.bucket} (bill ${r2(target.amount)})` : ""}  [${a.priorityGroup || a.category || "-"}]${state === "live" ? "" : `   ⚠ ${state}`}`);
          }
          console.log(`      ${String(p.ref).padEnd(10)} ${f(p.amount)}  ${String(r.paymentType || "?").padEnd(8)} paid ${day(r.paymentDate)} / booked ${day(r.bookingDate)} / confirmed ${day(r.confirmedAt)} / recorded ${day(r.recordDate)}${r.paidDirectToLandlord ? " · direct to landlord" : ""}  → ${Object.entries(p.split).map(([k, v]) => `${k} ${r2(v)}`).join(", ")}${typeNote}`);
        });
      }
      console.log(`  Tenant's full balance at ${day(to)} ${f(fullBalanceAtEnd)}   (${fullBalanceAtEnd >= 0 ? "owing" : "credit"}; incl. ${Object.entries(others).filter(([, v]) => Math.abs(v) > 0.009).map(([k, v]) => `${k} ${v}`).join(", ") || "nothing outside rent/utilities"})`);
      console.log("");
    }
  }
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err?.message || err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
