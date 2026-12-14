// Masks bank credentials stored inside raw payment notifications (fixed 14 Dec 2026).
//
// Co-op Bank sends header.connectionPassword on every notification, and the whole notification was
// saved as-is on the payment record (and shown on the Co-op Collections page). New notifications are
// now masked before saving (utils/redactSecrets.js); this cleans the records saved before that.
// Only the credential fields change — amounts, references, tenants and receipts are untouched.
//
// Usage (preview writes nothing):
//   node scripts/scrubPaymentPayloadSecrets.js
//   node scripts/scrubPaymentPayloadSecrets.js --apply
import mongoose from "mongoose";
import dotenv from "dotenv";
import CoopCollection from "../models/CoopCollection.js";
import KcbCollection from "../models/KcbCollection.js";
import MpesaCollection from "../models/MpesaCollection.js";
import EquityPaymentLink from "../models/EquityPaymentLink.js";
import { redactSecrets } from "../utils/redactSecrets.js";

dotenv.config();
const APPLY = process.argv.includes("--apply");

const TARGETS = [
  ["Co-op collections", CoopCollection, ["rawPayload"]],
  ["KCB collections", KcbCollection, ["rawPayload"]],
  ["M-Pesa collections", MpesaCollection, ["rawPayload"]],
  ["Equity payment links", EquityPaymentLink, ["rawIpnPayload", "rawCreateResponse"]],
];

async function main() {
  await mongoose.connect(process.env.MONGO_URL || process.env.MONGODB_URL);
  console.log(`${APPLY ? "APPLYING" : "PREVIEW (nothing is written)"}\n`);

  let total = 0;
  for (const [label, Model, fields] of TARGETS) {
    const query = { $or: fields.map((f) => ({ [f]: { $ne: null } })) };
    const cursor = Model.find(query).select(fields.join(" ")).lean().cursor();
    const ops = [];
    for await (const doc of cursor) {
      const $set = {};
      for (const f of fields) {
        if (doc[f] == null) continue;
        const masked = redactSecrets(doc[f]);
        if (JSON.stringify(masked) !== JSON.stringify(doc[f])) $set[f] = masked;
      }
      if (Object.keys($set).length) ops.push({ updateOne: { filter: { _id: doc._id }, update: { $set } } });
    }
    console.log(`${label}: ${ops.length} record(s) hold a credential`);
    total += ops.length;
    if (APPLY && ops.length) {
      for (let i = 0; i < ops.length; i += 500) await Model.bulkWrite(ops.slice(i, i + 500), { ordered: false });
    }
  }

  console.log(`\n${total} record(s) ${APPLY ? "masked" : "would be masked — run again with --apply"}`);
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
