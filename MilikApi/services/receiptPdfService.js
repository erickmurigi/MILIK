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

  // Build allocation rows from allocationSummary
  const alloc = receipt.allocationSummary || {};
  const allocRows = [
    { label: 'Rent', amount: Number(alloc.rent || 0) },
    { label: 'Utilities', amount: Number(alloc.utility || 0) },
    { label: 'Security Deposit', amount: Number(alloc.deposit || 0) },
    { label: 'Late Penalty', amount: Number(alloc.latePenalty || 0) },
    { label: 'Debit Note', amount: Number(alloc.debitNote || 0) },
    { label: 'Other Charges', amount: Number(alloc.other || 0) },
    { label: 'Unapplied / Advance', amount: Number(alloc.unapplied || 0) },
  ].filter((r) => r.amount > 0);
  const rows = allocRows.length > 0
    ? allocRows.map((r) => ({ label: r.label, sub: '', amount: formatMoney(r.amount) }))
    : [{ label: humanizeSnake(receipt.paymentType || 'Payment'), sub: receipt.description || '', amount: formatMoney(amount) }];

  const preparedBy = receipt.confirmedBy?.name || '';
  const companyName = company.companyName || company.name || 'the company';

  const html = documentPageHtml({
    company: supplier,
    docType: 'Receipt',
    docNumber: receipt.receiptNumber || receipt.referenceNumber || '',
    status: confirmed ? { label: 'Confirmed', tone: 'success' } : { label: 'Pending confirmation', tone: 'warning' },
    watermark: confirmed ? 'PAID' : '',
    meta: [
      ['Date', formatDate(receipt.receiptDate || receipt.paymentDate || receipt.createdAt)],
      ['Method', humanizeSnake(receipt.paymentMethod || 'Payment')],
      ...(receipt.referenceNumber ? [['Reference', receipt.referenceNumber]] : []),
    ],
    parties: [
      {
        heading: 'Received from',
        name: tenant.name || '',
        lines: [tenant.tenantCode ? `Tenant code: ${tenant.tenantCode}` : '', tenant.phone || ''],
      },
      {
        heading: 'Property',
        name: property.propertyName || '',
        lines: [landlord?.landlordName ? `Landlord: ${landlord.landlordName}` : '', unitNumber ? `Unit: ${unitNumber}` : ''],
      },
    ],
    details: { heading: 'Payment', rows: [['Cashbook', receipt.cashbook || ''], ['Status', confirmed ? 'Confirmed' : 'Pending confirmation']] },
    table: {
      columns: [
        { label: 'Applied to', value: (r) => r.label, sub: (r) => r.sub },
        { label: `Amount (${currency})`, align: 'right', value: (r) => r.amount },
      ],
      rows,
    },
    totals: [{ label: 'Total received', value: money(amount), hero: true }],
    amountWords: { amount, currency },
    notes: [
      confirmed
        ? { heading: 'Payment confirmed', text: `This receipt confirms that the payment of ${money(amount)} was received by ${companyName}. Please keep it as proof of payment.` }
        : { heading: 'Pending confirmation', text: `This payment is awaiting confirmation by ${companyName}. Please keep this document until you receive the confirmed receipt.` },
    ],
    signatures: [{ label: 'Received by', name: preparedBy }],
    stamp: true,
    footerNote: 'Thank you for your payment.',
  });

  return renderHtmlToPdf(html, 'Receipt PDF');
};
