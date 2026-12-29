// "How to pay" lines for tenant documents (invoices, statements, reminders). Built from the company's own payment set-up, so a
// printout only ever names a paybill that is actually live. The tenant code is the account number because that is what incoming
// M-Pesa / bank payments are matched on (mpesaCollections.findTenantMatch).

// Only the public numbers: never select keys, secrets or passwords for a printout.
export const PAYBILL_PRINT_FIELDS = [
  "paymentIntegration.mpesaPaybills.shortCode",
  "paymentIntegration.mpesaPaybills.enabled",
  "paymentIntegration.mpesaPaybills.isActive",
  "paymentIntegration.mpesaPaybill.shortCode",
  "paymentIntegration.mpesaPaybill.enabled",
  "paymentIntegration.coopB2BConfigs.paybillNumber",
  "paymentIntegration.coopB2BConfigs.enabled",
].join(" ");

export const tenantPaymentLines = (company = {}, tenant = {}) => {
  const account = tenant?.tenantCode || "";
  if (!account) return [];
  const integration = company?.paymentIntegration || {};
  const paybills = new Set();
  for (const p of integration.mpesaPaybills || []) if (p?.enabled && p?.shortCode) paybills.add(String(p.shortCode).trim());
  if (!paybills.size && integration.mpesaPaybill?.enabled && integration.mpesaPaybill?.shortCode) paybills.add(String(integration.mpesaPaybill.shortCode).trim());
  const lines = [...paybills].map((code) => `M-Pesa Paybill ${code} · Account ${account}`);
  for (const c of integration.coopB2BConfigs || []) {
    if (c?.enabled && c?.paybillNumber) lines.push(`Co-op Bank Paybill ${String(c.paybillNumber).trim()} · Account ${account}`);
  }
  return lines;
};
