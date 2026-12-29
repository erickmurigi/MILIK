import RentPayment from '../models/RentPayment.js';
import Unit from '../models/Unit.js';
import Property from '../models/Property.js';
import Landlord from '../models/Landlord.js';
import Company from '../models/Company.js';
import { documentPageHtml, formatMoney } from '../utils/printKitCore.js';
import { COMPANY_PRINT_FIELDS } from '../utils/printCompanyFields.js';
import { renderHtmlToPdf } from '../utils/pdfRender.js';

// Rendered PDFs are cached by the shared renderer (utils/pdfRender.js) on the finished document's
// content, so a reprint is instant while any change to what is printed (tenant name, status,
// "Overdue", amounts, logo) always produces a fresh PDF. The old cache here was keyed on update times
// that missed tenant/unit/property edits and the date-driven "Overdue" label.

const formatCurrency = (value) =>
  new Intl.NumberFormat('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value || 0));

const formatDate = (value) =>
  value ? new Date(value).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '-';

const esc = (value = '') =>
  String(value || '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

const humanizeSnake = (s = '') =>
  String(s).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());



// A receipt belongs to a unit's property; the property's primary landlord is the supplier.
const resolvePrimaryLandlordId = async (unitId) => {
  if (!unitId) return null;
  const unit = await Unit.findById(unitId).select('property').lean();
  if (!unit?.property) return null;
  const property = await Property.findById(unit.property).select('landlords').lean();
  const list = Array.isArray(property?.landlords) ? property.landlords : [];
  return (list.find((l) => l.isPrimary) || list[0])?.landlordId || null;
};

const LANDLORD_PRINT_FIELDS = 'landlordName taxPin postalAddress location phoneNumber email';
const withReceiptPrintRefs = (query) => query
  .populate('tenant', 'name email tenantCode phone')
  .populate({ path: 'unit', select: 'unitNumber name property', populate: { path: 'property', select: 'propertyName propertyCode address landlords' } })
  .populate('business', COMPANY_PRINT_FIELDS)
  .lean();
const primaryLandlordIdOf = (landlords) => (landlords.find((l) => l.isPrimary) || landlords[0])?.landlordId || null;

// Two queries for many receipts (bulk email attachments): the receipts, then all their landlords.
// id → { receipt, landlord }, ready for generateReceiptPdf.
export const loadReceiptsForPdf = async (receiptIds = [], businessId) => {
  const receipts = await withReceiptPrintRefs(RentPayment.find({ _id: { $in: receiptIds }, business: businessId }));
  const landlordIdOf = (r) => {
    const list = r.unit?.property?.landlords;
    return Array.isArray(list) ? primaryLandlordIdOf(list) : undefined;
  };
  const landlordIds = [...new Set(receipts.map(landlordIdOf).filter(Boolean).map(String))];
  const landlords = landlordIds.length
    ? await Landlord.find({ _id: { $in: landlordIds } }).select(LANDLORD_PRINT_FIELDS).lean()
    : [];
  const landlordMap = new Map(landlords.map((l) => [String(l._id), l]));
  return new Map(receipts.map((r) => {
    const id = landlordIdOf(r);
    // undefined = property not loaded: generateReceiptPdf resolves it itself, as before
    const landlord = id === undefined ? undefined : (id ? landlordMap.get(String(id)) || null : null);
    return [String(r._id), { receipt: r, landlord }];
  }));
};

export const generateReceiptPdf = async (receiptId, businessId, { receipt: preloaded, landlord: preloadedLandlord } = {}) => {
  const receipt = preloaded || await withReceiptPrintRefs(RentPayment.findOne({ _id: receiptId, business: businessId }));

  if (!receipt) { const e = new Error('Receipt not found or access denied'); e.status = 404; throw e; }

  // Normalise field names so the rest of the service works unchanged
  receipt.property = receipt.unit?.property || {};
  receipt.receiptDate = receipt.paymentDate || receipt.createdAt;

  const company = receipt.business || {};
  // The landlord is the supplier, so the letterhead carries the landlord's name, address and KRA
  // PIN. The company (the managing agent) is only the fallback when no landlord is linked.
  // The property (with its landlords) is already loaded above — no extra unit → property trips.
  let landlord = preloadedLandlord;
  if (landlord === undefined) {
    const loadedLandlords = Array.isArray(receipt.property?.landlords) ? receipt.property.landlords : null;
    const landlordId = loadedLandlords
      ? primaryLandlordIdOf(loadedLandlords)
      : await resolvePrimaryLandlordId(receipt.unit?._id || receipt.unit);
    landlord = landlordId ? await Landlord.findById(landlordId).select(LANDLORD_PRINT_FIELDS).lean() : null;
  }
  const supplier = company;
  const tenant = receipt.tenant || {};
  const property = receipt.property || {};
  const unit = receipt.unit || {};
  const unitNumber = unit.unitNumber || unit.name || '';
  const currency = company.baseCurrency || 'KES';
  const money = (v) => `${currency} ${formatMoney(v)}`;

  const amount = Number(receipt.amount || 0);
  const confirmed = Boolean(receipt.isConfirmed);

  // One line per invoice the payment cleared: what was due before, what this receipt paid, what is left.
  const CATEGORY = { RENT_CHARGE: 'Rent', UTILITY_CHARGE: 'Utility', DEPOSIT_CHARGE: 'Deposit', LATE_PENALTY_CHARGE: 'Late penalty', OTHER_CHARGE: 'Other charge', DEBIT_NOTE: 'Debit note' };
  const forLabel = (a) => {
    if (a.isPrepayment) return 'Advance';
    if (a.utilityType) return humanizeSnake(a.utilityType);
    return CATEGORY[a.category] || humanizeSnake(a.priorityGroup || a.category || '') || '—';
  };
  const allocations = (Array.isArray(receipt.allocations) ? receipt.allocations : []).filter((a) => Number(a?.appliedAmount || 0) !== 0);
  const alloc = receipt.allocationSummary || {};
  const unapplied = Number(alloc.unapplied || 0);
  const rows = allocations.length
    ? allocations.map((a) => ({
        ref: a.isPrepayment ? 'Advance payment' : (a.invoiceNumber || 'Invoice'),
        sub: a.isPrepayment ? (a.prepaymentLabel || '') : (a.description || ''),
        kind: forLabel(a),
        before: a.isPrepayment ? '—' : formatMoney(a.beforeOutstanding),
        paid: formatMoney(Math.abs(Number(a.appliedAmount || 0))),
        after: a.isPrepayment ? '—' : formatMoney(a.afterOutstanding),
      }))
    : [
        ['Rent', alloc.rent], ['Utilities', alloc.utility], ['Deposit', alloc.deposit], ['Late penalty', alloc.latePenalty],
        ['Debit note', alloc.debitNote], ['Other charges', alloc.other],
      ].filter(([, v]) => Number(v) > 0).map(([label, v]) => ({ ref: label, sub: '', kind: '', before: '—', paid: formatMoney(v), after: '—' }));
  if (!rows.length) rows.push({ ref: humanizeSnake(receipt.paymentType || 'Payment'), sub: receipt.description || '', kind: '', before: '—', paid: formatMoney(amount), after: '—' });

  const preparedBy = receipt.confirmedBy?.name || '';
  const companyName = company.companyName || company.name || 'the company';
  const METHOD = { mpesa: 'M-Pesa', m_pesa: 'M-Pesa', bank_transfer: 'Bank transfer', bank: 'Bank', cheque: 'Cheque', cash: 'Cash', card: 'Card' };
  const method = METHOD[String(receipt.paymentMethod || '').toLowerCase()] || humanizeSnake(receipt.paymentMethod || 'Payment');

  const html = documentPageHtml({
    company: supplier,
    docType: 'Receipt',
    docNumber: receipt.receiptNumber || receipt.referenceNumber || '',
    status: confirmed ? { label: 'Paid', tone: 'success' } : { label: 'Pending confirmation', tone: 'warning' },
    watermark: confirmed ? 'PAID' : '',
    meta: [
      ['Date', formatDate(receipt.receiptDate || receipt.paymentDate || receipt.createdAt)],
      ['Paid by', method],
      ...(receipt.referenceNumber && receipt.referenceNumber !== receipt.receiptNumber ? [['Transaction ref.', receipt.referenceNumber]] : []),
    ],
    parties: [
      { heading: 'Received from', name: tenant.name || '', lines: [tenant.phone || '', tenant.email || ''] },
      {
        heading: 'Property',
        name: property.propertyName || '',
        lines: [unitNumber ? `Unit ${unitNumber}` : '', landlord?.landlordName ? `Landlord: ${landlord.landlordName}` : ''],
      },
    ],
    details: { heading: 'Account', rows: [['Tenant code', tenant.tenantCode || '—']] },
    table: {
      columns: [
        { label: '#', value: (r, i) => i + 1 },
        { label: 'Applied to', value: (r) => r.ref, sub: (r) => r.sub },
        { label: 'For', value: (r) => r.kind, narrow: true },
        { label: 'Was due', align: 'right', value: (r) => r.before },
        { label: `Paid (${currency})`, align: 'right', value: (r) => r.paid },
        { label: 'Balance left', align: 'right', value: (r) => r.after },
      ],
      rows,
    },
    totals: [
      ...(unapplied > 0 ? [{ label: 'Held as credit / advance', value: money(unapplied) }] : []),
      { label: `Amount received (${currency})`, value: formatMoney(amount), hero: true },
    ],
    amountWords: { amount, currency },
    notes: [
      confirmed
        ? { heading: 'Payment confirmed', text: `Received with thanks by ${companyName}. Please keep this receipt as proof of payment.` }
        : { heading: 'Pending confirmation', text: `This payment is awaiting confirmation by ${companyName}. Keep this document until you receive the confirmed receipt.` },
      ...(receipt.description && allocations.length ? [{ heading: 'Notes', text: receipt.description }] : []),
    ],
    signatures: [{ label: 'Received by', name: preparedBy }],
    stamp: true,
    footerNote: 'Thank you for your payment.',
  });

  return renderHtmlToPdf(html, 'Receipt PDF');
};
