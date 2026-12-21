import { useState } from "react";

// A project's "Buyers pay to" rule (getDeal's collectionRule) on payment forms — see
// SalePaymentCollectionFields.jsx; the server enforces the same in paymentsController.js.

// Applies the deal's rule once per chosen deal (adjusting state during render, not in an effect)
export function useCollectionRuleDefault(deal, setForm) {
  const [appliedFor, setAppliedFor] = useState(null);
  const dealId = deal?._id || null;
  if (dealId && dealId !== appliedFor) {
    setAppliedFor(dealId);
    const rule = deal.collectionRule;
    if (rule) {
      setForm((f) => ({
        ...f,
        collectionMethod: rule.method,
        advocate: rule.method === "advocate_trust" ? String(rule.advocate || "") : "",
        cashbook: rule.method === "advocate_trust" ? "" : f.cashbook,
        collectionOverrideReason: "",
      }));
    }
  }
}

export const differsFromRule = (form, rule) => Boolean(rule && form.collectionMethod !== rule.method);

// Client-side twin of the server check — returns a warning or null
export const collectionProblem = (form, rule) => {
  if (form.collectionMethod === "advocate_trust" && !form.advocate) return "Select which advocate collected this payment";
  if (differsFromRule(form, rule) && String(form.collectionOverrideReason || "").trim().length < 5) {
    return `${rule.projectName} is set up for buyers to pay ${rule.method === "advocate_trust" ? "the advocate" : "the company"} — give a reason for recording this one differently`;
  }
  return null;
};
