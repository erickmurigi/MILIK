import TenantInvoice from '../models/TenantInvoice.js';
import Landlord from '../models/Landlord.js';
import Company from '../models/Company.js';
import { documentPageHtml, formatMoney } from '../utils/printKitCore.js';
import { COMPANY_PRINT_FIELDS } from '../utils/printCompanyFields.js';
import { renderHtmlToPdf } from '../utils/pdfRender.js';
import { tenantPaymentLines, PAYBILL_PRINT_FIELDS } from '../utils/printPayment.js';

// Rendered PDFs are cached by the shared renderer (utils/pdfRender.js) on the finished document's
// content, so a reprint is instant while any change to what is printed (tenant name, status,
// "Overdue", amounts, logo) always produces a fresh PDF. The old cache here was keyed on update times
// that missed tenant/unit/property edits and the date-driven "Overdue" label.

const formatCurrency = (value) =>
  new Intl.NumberFormat('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value || 0));

const formatDate = (value) => (value ? new Date(value).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '');

const esc = (value = '') =>
  String(value || '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

const categoryLabel = (category = '') => {
  const map = {
    RENT_CHARGE: 'Rent Charge',
    UTILITY_CHARGE: 'Utility Charge',
    DEPOSIT_CHARGE: 'Deposit',
    LATE_PENALTY_CHARGE: 'Late Penalty',
    OTHER_CHARGE: 'Other Charge',
  };
  return map[category] || category.replace(/_/g, ' ');
};

const STATUS_LABEL = { paid: 'Paid', partially_paid: 'Partially paid', pending: 'Pending', cancelled: 'Cancelled', reversed: 'Reversed' };
const STATUS_TONE = { paid: 'success', partially_paid: 'warning', pending: 'info', cancelled: 'neutral', reversed: 'danger' };



const withInvoicePrintRefs = (query) => query
  .populate('tenant', 'name email tenantCode phone')
  .populate('property', 'propertyName propertyCode address invoicePaymentTerms mpesaPaybill')
  .populate('unit', 'unitNumber name')
  .populate('business', `${COMPANY_PRINT_FIELDS} slogan invoicePaymentTerms ${PAYBILL_PRINT_FIELDS}`)
  .populate('landlord', 'landlordName taxPin postalAddress location phoneNumber email')
  .lean();

// One query for many invoices (bulk email attachments) — id → invoice, ready for generateInvoicePdf.
export const loadInvoicesForPdf = async (invoiceIds = [], businessId) => {
  const rows = await withInvoicePrintRefs(TenantInvoice.find({ _id: { $in: invoiceIds }, business: businessId }));
  return new Map(rows.map((row) => [String(row._id), row]));
};

export const generateInvoicePdf = async (invoiceId, businessId, { invoice: preloaded } = {}) => {
  const invoice = preloaded || await withInvoicePrintRefs(TenantInvoice.findOne({ _id: invoiceId, business: businessId }));

  if (!invoice) { const e = new Error('Invoice not found or access denied'); e.status = 404; throw e; }

  const company = invoice.business || {};
  // The landlord is the supplier on every rent and utility invoice, so the letterhead carries
  // the landlord's name, address and KRA PIN. The company (the managing agent) is only the
  // fallback when no landlord is linked to the invoice.
  const supplier = company;
  const tenant = invoice.tenant || {};
  const property = invoice.property || {};
  const unit = invoice.unit || {};
  const unitNumber = unit.unitNumber || unit.name || '';

  const tax = invoice.taxSnapshot || {};
  const isTaxable = Boolean(tax.isTaxable);
  const taxRate = Number(tax.taxRate || 0);
  const netAmount = Number(tax.netAmount || 0);
  const taxAmount = Number(tax.taxAmount || 0);
  const grossAmount = Number(tax.grossAmount || invoice.amount || 0);
  const displayAmount = isTaxable ? grossAmount : Number(invoice.amount || 0);
  const currency = company.baseCurrency || 'KES';

  const paymentTerms =
    property.invoicePaymentTerms ||
    company.invoicePaymentTerms ||
    'Please pay your invoice before the due date to avoid late penalties.';

  const now = new Date();
  const dueDate = invoice.dueDate ? new Date(invoice.dueDate) : null;
  const isOverdue = dueDate && dueDate < now && !['paid', 'cancelled', 'reversed'].includes(invoice.status);

  const statusLabel = isOverdue ? 'Overdue' : (STATUS_LABEL[invoice.status] || String(invoice.status || 'Issued'));
  const statusTone = isOverdue ? 'danger' : (STATUS_TONE[invoice.status] || 'neutral');
  const watermark = invoice.status === 'paid' ? 'PAID' : ['cancelled', 'reversed'].includes(invoice.status) ? 'VOID' : '';
  const money = (v) => `${currency} ${formatMoney(v)}`;

  // outstanding is kept up to date by allocations; null on old invoices = not tracked, so only the total is shown
  const hasOutstanding = invoice.outstanding !== null && invoice.outstanding !== undefined;
  const outstanding = hasOutstanding ? Math.max(0, Number(invoice.outstanding) || 0) : null;
  const paidSoFar = hasOutstanding ? Math.max(0, displayAmount - outstanding) : 0;
  const isVoid = ['cancelled', 'reversed'].includes(invoice.status);
  // open invoices show total / paid / balance; a paid or void one just shows its total
  const showBalance = hasOutstanding && !isVoid && invoice.status !== 'paid';
  const paymentLines = isVoid || invoice.status === 'paid' ? [] : tenantPaymentLines(company, tenant);

  const html = documentPageHtml({
    company: supplier,
    docType: 'Invoice',
    docNumber: invoice.invoiceNumber || '',
    status: { label: statusLabel, tone: statusTone },
    watermark,
    meta: [
      ['Invoice date', formatDate(invoice.invoiceDate) || '—'],
      ['Due date', formatDate(invoice.dueDate) || '—'],
    ],
    parties: [
      {
        heading: 'Billed to',
        name: tenant.name || '',
        lines: [tenant.phone || '', tenant.email || ''],
      },
      {
        heading: 'Property',
        name: property.propertyName ? `${property.propertyName}${property.propertyCode ? ` (${property.propertyCode})` : ''}` : '',
        lines: [unitNumber ? `Unit ${unitNumber}` : '', invoice.landlord?.landlordName ? `Landlord: ${invoice.landlord.landlordName}` : ''],
      },
    ],
    details: { heading: 'Account', rows: [['Tenant code', tenant.tenantCode || '—'], ['Charge type', categoryLabel(invoice.category)]] },
    table: {
      columns: [
        { label: 'Description', value: (r) => r.label, sub: (r) => r.sub },
        { label: `Amount (${currency})`, align: 'right', value: (r) => r.amount },
      ],
      rows: [
        { label: categoryLabel(invoice.category), sub: invoice.description || '', amount: formatMoney(isTaxable ? netAmount : displayAmount) },
        ...(isTaxable && taxAmount > 0 ? [{ label: `VAT / Tax (${taxRate}%)`, sub: '', amount: formatMoney(taxAmount) }] : []),
      ],
    },
    totals: [
      ...(isTaxable ? [{ label: 'Subtotal', value: money(netAmount) }, { label: `VAT / Tax (${taxRate}%)`, value: money(taxAmount) }] : []),
      ...(showBalance
        ? [
            { label: 'Invoice total', value: money(displayAmount), strong: true },
            { label: 'Paid to date', value: money(paidSoFar) },
            { label: `Balance due (${currency})`, value: formatMoney(outstanding), hero: true },
          ]
        : [{ label: invoice.status === 'paid' ? 'Total (paid)' : `Total due (${currency})`, value: isVoid ? money(displayAmount) : formatMoney(displayAmount), hero: true }]),
    ],
    // the words always spell out the big figure in the totals box
    amountWords: { amount: showBalance ? outstanding : displayAmount, currency },
    notes: [
      ...(paymentLines.length ? [{ heading: 'How to pay', items: paymentLines }] : []),
      { heading: 'Payment terms', text: paymentTerms },
    ],
    footerNote: 'Thank you for your business.',
  });

  return renderHtmlToPdf(html, 'Invoice PDF');
};
