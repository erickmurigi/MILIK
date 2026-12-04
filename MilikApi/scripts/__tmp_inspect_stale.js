import "dotenv/config";
import mongoose from "mongoose";
await mongoose.connect(process.env.MONGO_URL, { serverSelectionTimeoutMS: 30000 });
const db = mongoose.connection.db;
const readingsCol = db.collection("meterreadings");
const tenantsCol = db.collection("tenants");
const companiesCol = db.collection("companies");

const companies = await companiesCol.find({ companyName: { $in: ["HECTOR WET POINT", "INVESTAHUB PROPERTIES LIMITED", "GREAT LANSBA REALTORS"] } }).toArray();

for (const c of companies) {
  console.log(`\n=== ${c.companyName} ===`);
  const readings = await readingsCol.find({ business: c._id, status: "draft" }).project({ tenant: 1, unitsConsumed: 1, rate: 1, amount: 1, readingDate: 1, utilityType: 1 }).toArray();
  for (const r of readings.slice(0, 5)) {
    const tenant = r.tenant ? await tenantsCol.findOne({ _id: r.tenant }, { projection: { name: 1, status: 1 } }) : null;
    console.log(`  reading ${r.readingDate.toISOString().slice(0,10)} ${r.utilityType} units=${r.unitsConsumed} rate=${r.rate} amount=${r.amount} tenant=${tenant?.name || "?"} tenantStatus=${tenant?.status || "?"}`);
  }
  if (readings.length > 5) console.log(`  ... and ${readings.length - 5} more`);
}
await mongoose.disconnect();
