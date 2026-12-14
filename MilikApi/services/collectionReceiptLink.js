// Keeps M-Pesa / Co-op / KCB collection rows (and Equity payment links) in step with the receipt they were recorded as.
//
// Reversing a receipt means "this receipt was wrong", not "the money never arrived": the money is
// still in the paybill or bank account. So the collection row goes back to the unmatched queue
// (tenant and receipt cleared) where it can be assigned to the right tenant and receipted again.
// The row keeps a history note, and noAutoMatch stops the M-Pesa list from snapping it straight
// back to the tenant its account reference points at (usually the wrong one that caused the reversal).
//
// Cancelling the reversal links the row back, provided it is still open (not re-receipted meanwhile).
//
// ADDING A NEW BANK (ABSA, NCBA…): copy coopB2BCollections.js. Receipt only via createAutoReceipt,
// add the model to COLLECTION_MODELS below and to createPayment's collectionId linking, use
// services/collectionAudit.js on assign/ignore/restore, redactSecrets on stored payloads (and add
// the model to scripts/scrubPaymentPayloadSecrets.js), resolveBusinessId for the business id.
import MpesaCollection from "../models/MpesaCollection.js";
import CoopCollection from "../models/CoopCollection.js";
import KcbCollection from "../models/KcbCollection.js";
import EquityPaymentLink from "../models/EquityPaymentLink.js";

const COLLECTION_MODELS = [
  ["M-Pesa", MpesaCollection],
  ["Co-op", CoopCollection],
  ["KCB", KcbCollection],
];

const OPEN_STATUSES = ["unmatched", "matched_tenant"];

/** Also used when an unposted receipt is deleted (action "receipt_deleted").
 * Returns how many collection rows were released (0 when the receipt didn't come from one). */
export const releaseCollectionsForReversedReceipt = async ({ business, receipt, reversedBy = null, reason = "", action = "receipt_reversed" }) => {
  if (!business || !receipt?._id) return 0;
  const note = {
    action,
    receiptId: receipt._id,
    receiptNumber: receipt.receiptNumber || receipt.referenceNumber || "",
    tenant: receipt.tenant || null,
    by: reversedBy || null,
    reason: String(reason || ""),
    at: new Date(),
  };

  const results = await Promise.all(
    COLLECTION_MODELS.map(([label, Model]) =>
      Model.updateMany(
        { business, matchedReceipt: receipt._id },
        {
          $set: {
            matchingStatus: "unmatched",
            tenant: null,
            matchedReceipt: null,
            "metadata.noAutoMatch": true,
            "metadata.autoReceiptSkipReason": "",
          },
          $push: { "metadata.releaseHistory": note },
        }
      ).catch((err) => {
        console.error("[collectionReceiptLink] %s release failed receipt=%s: %s", label, receipt._id, err.message);
        return null;
      })
    )
  );
  // Equity payment links are created for a known tenant and their status ("paid") describes the
  // money, not the receipt — so only the receipt link is cleared; the payment can be receipted again.
  const equity = await EquityPaymentLink.updateMany(
    { business, matchedReceipt: receipt._id },
    { $set: { matchedReceipt: null }, $push: { "metadata.releaseHistory": note } }
  ).catch((err) => {
    console.error("[collectionReceiptLink] Equity release failed receipt=%s: %s", receipt._id, err.message);
    return null;
  });
  return results.reduce((sum, r) => sum + (r?.modifiedCount || 0), 0) + (equity?.modifiedCount || 0);
};

/** Re-links rows released by this receipt's reversal, if they are still open. */
export const relinkCollectionsForRestoredReceipt = async ({ business, receipt, restoredBy = null }) => {
  if (!business || !receipt?._id) return 0;
  const note = {
    action: "reversal_cancelled",
    receiptId: receipt._id,
    receiptNumber: receipt.receiptNumber || receipt.referenceNumber || "",
    by: restoredBy || null,
    at: new Date(),
  };

  const results = await Promise.all(
    COLLECTION_MODELS.map(([label, Model]) =>
      Model.updateMany(
        {
          business,
          matchedReceipt: null,
          matchingStatus: { $in: OPEN_STATUSES },
          "metadata.releaseHistory.receiptId": receipt._id,
        },
        {
          $set: { matchingStatus: "captured", matchedReceipt: receipt._id, tenant: receipt.tenant || null },
          $push: { "metadata.releaseHistory": note },
        }
      ).catch((err) => {
        console.error("[collectionReceiptLink] %s relink failed receipt=%s: %s", label, receipt._id, err.message);
        return null;
      })
    )
  );
  const equity = await EquityPaymentLink.updateMany(
    { business, matchedReceipt: null, "metadata.releaseHistory.receiptId": receipt._id },
    { $set: { matchedReceipt: receipt._id }, $push: { "metadata.releaseHistory": note } }
  ).catch((err) => {
    console.error("[collectionReceiptLink] Equity relink failed receipt=%s: %s", receipt._id, err.message);
    return null;
  });
  return results.reduce((sum, r) => sum + (r?.modifiedCount || 0), 0) + (equity?.modifiedCount || 0);
};

/** Rows released from a reversed receipt are only ever matched to a tenant by a person. */
export const autoMatchAllowed = (row) => !row?.metadata?.noAutoMatch;
