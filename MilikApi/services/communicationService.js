import axios from 'axios';
import Company from '../models/Company.js';
import CarWashCustomer from '../modules/carwash/models/CarWashCustomer.js';
import HREmployee from '../modules/hr/models/HREmployee.js';
import SaleBuyer from '../modules/propertySale/models/SaleBuyer.js';
import SaleAgent from '../modules/propertySale/models/SaleAgent.js';
import InvSupplier from '../modules/inventory/models/InvSupplier.js';
import Landlord from '../models/Landlord.js';
import { generateStatementPdf, loadStatementsForPdf } from './statementPdfService.js';
import { generateInvoicePdf, loadInvoicesForPdf } from './invoicePdfService.js';
import { generateReceiptPdf, loadReceiptsForPdf } from './receiptPdfService.js';
import { generateManagementFeeInvoicePdf } from './managementFeeInvoicePdfService.js';
import { COMPANY_PRINT_FIELDS } from '../utils/printCompanyFields.js';
import MeterReading from '../models/MeterReading.js';
import ProcessedStatement from '../models/ProcessedStatement.js';
import Property from '../models/Property.js';
import RentPayment from '../models/RentPayment.js';
import SmsLog from '../models/SmsLog.js';
import Tenant from '../models/Tenant.js';
import TenantInvoice from '../models/TenantInvoice.js';
import Unit from '../models/Unit.js';
import {
  buildEmailProfileStatus,
  buildSmsProfileStatus,
  getPrimaryEmailProfile,
  getPrimarySmsProfile,
  getRawEmailProfiles,
  getRawSmsProfiles,
  mergeEmailTemplatesWithDefaults,
  mergeSmsTemplatesWithDefaults,
} from '../utils/companyModules.js';
import {
  buildCompanyInternalCopyRecipients,
  buildCompanySmtpTransporter,
  decryptStoredSecret,
  isEmailEnabled,
  resolveCompanyMailSender,
} from '../utils/smtpMailer.js';
import { round2 } from '../utils/math.js';
import { statementTypeOf } from './statementType.js';

const normalizeText = (value = '') => String(value || '').trim();
const safeLower = (value = '') => normalizeText(value).toLowerCase();
const toPlainObject = (value = {}) => (value?.toObject ? value.toObject() : value || {});
const unique = (values = []) => Array.from(new Set((Array.isArray(values) ? values : [values]).map((item) => String(item || '').trim()).filter(Boolean)));

const formatCurrency = (value, currency = 'KES') => {
  const amount = Number(value || 0);
  return `${currency} ${amount.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

const formatDate = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-KE', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
};

const formatDateTime = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('en-KE', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const escapeHtml = (value = '') =>
  String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const SMS_ALLOWED_TEMPLATE_KEYS = {
  landlord_bulk: ['landlord_notice_sms', 'landlord_statement_ready', 'landlord_payment_sms'],
  // receipt_sms_tenant/invoice_sms_tenant/penalty_notice_sms/meter_usage_notification_sms each
  // need a specific record's data (amount, receiptNumber, etc.) that a bare tenant pick here can
  // never supply — they belong only to their own per-record contexts below ('receipt', 'invoice',
  // 'penalty_invoice', 'meter_reading'). Listing them here produced a broken, all-placeholders-
  // missing preview whenever someone picked one from the generic tenant bulk-SMS screen.
  tenant_bulk: ['tenant_notice_sms', 'overdue_reminder_tenant'],
  carwash_customer_bulk: ['carwash_notice_sms'],
  hr_employee_bulk:      ['hr_employee_notice_sms'],
  sale_buyer_bulk:       ['sale_buyer_notice_sms'],
  sale_agent_bulk:       ['sale_agent_notice_sms'],
  inv_supplier_bulk:     ['inv_supplier_notice_sms'],
  processed_statement: ['landlord_statement_ready'],
  receipt: ['receipt_sms_tenant'],
  invoice: ['invoice_sms_tenant'],
  meter_reading: ['meter_usage_notification_sms'],
  penalty_invoice: ['penalty_notice_sms'],
  landlord_payment: ['landlord_payment_sms'],
  management_fee_invoice: ['management_fee_invoice_sms'],
};

// Email template bodies/subjects now live in companyModules.js (EMAIL_TEMPLATE_DEFINITIONS),
// per-company customizable the same way SMS templates are — see mergeEmailTemplatesWithDefaults.

const EMAIL_ALLOWED_TEMPLATE_KEYS = {
  tenant_bulk: ['tenant_notice_email', 'overdue_reminder_email'],
  landlord_bulk: ['landlord_notice_email'],
  hr_employee_bulk: ['hr_employee_notice_email'],
  sale_buyer_bulk: ['sale_buyer_notice_email'],
  sale_agent_bulk: ['sale_agent_notice_email'],
  inv_supplier_bulk: ['inv_supplier_notice_email'],
  processed_statement: ['landlord_statement_ready_email'],
  receipt: ['receipt_email_tenant'],
  invoice: ['invoice_email_tenant'],
  meter_reading: ['meter_usage_notification_email'],
  penalty_invoice: ['penalty_notice_email'],
  landlord_payment: ['landlord_payment_email'],
  management_fee_invoice: ['management_fee_invoice_email'],
};

const CONTEXT_PERMISSION_MAP = {
  landlord_bulk: { resource: 'landlords', moduleKey: 'propertyManagement' },
  tenant_bulk: { resource: 'tenants', moduleKey: 'propertyManagement' },
  carwash_customer_bulk: { resource: 'carwashCustomers', moduleKey: 'carwash' },
  hr_employee_bulk:      { resource: 'hrEmployees',      moduleKey: 'hr' },
  sale_buyer_bulk:       { resource: 'saleBuyers',       moduleKey: 'propertySale' },
  sale_agent_bulk:       { resource: 'saleAgents',       moduleKey: 'propertySale' },
  inv_supplier_bulk:     { resource: 'invSuppliers',     moduleKey: 'inventory' },
  processed_statement: { resource: 'processedStatements', moduleKey: 'propertyManagement' },
  receipt: { resource: 'receipts', moduleKey: 'propertyManagement' },
  invoice: { resource: 'tenantInvoices', moduleKey: 'propertyManagement' },
  meter_reading: { resource: 'meterReadings', moduleKey: 'propertyManagement' },
  penalty_invoice: { resource: 'latePenalties', moduleKey: 'propertyManagement' },
  landlord_payment: { resource: 'landlordPayments', moduleKey: 'propertyManagement' },
  management_fee_invoice: { resource: 'processedStatements', moduleKey: 'propertyManagement' },
};

const normalizePhoneNumber = (value = '', defaultCountryCode = '+254') => {
  // When multiple numbers are stored (e.g. "0724383809/072057558"), SMS only the first
  const raw = String(value || '').split(/[\/,]/)[0].trim();
  if (!raw) return '';
  const compact = raw.replace(/\s+/g, '').replace(/[^\d+]/g, '');
  if (!compact) return '';
  if (compact.startsWith('+')) return `+${compact.slice(1).replace(/\D/g, '')}`;
  if (compact.startsWith('00')) return `+${compact.slice(2).replace(/\D/g, '')}`;
  if (compact.startsWith('0')) {
    const country = String(defaultCountryCode || '+254').replace(/[^\d]/g, '');
    return `+${country}${compact.slice(1).replace(/\D/g, '')}`;
  }
  if (compact.startsWith('254')) return `+${compact}`;
  const country = String(defaultCountryCode || '+254').replace(/[^\d]/g, '');
  return `+${country}${compact.replace(/\D/g, '')}`;
};

const buildEmailHtml = ({ companyName = 'MILIK', subject = '', body = '' }) => {
  const bodyHtml = String(body || '')
    .split('\n')
    .map((line) => `<p style="margin:0 0 12px;">${escapeHtml(line) || '&nbsp;'}</p>`)
    .join('');

  return `
    <div style="font-family: Arial, sans-serif; background:#f8fafc; padding:24px; color:#0f172a;">
      <div style="max-width:720px; margin:0 auto; background:#ffffff; border:1px solid #e2e8f0; border-radius:18px; overflow:hidden;">
        <div style="background:#0B3B2E; color:#ffffff; padding:18px 24px;">
          <div style="font-size:18px; font-weight:700;">${escapeHtml(companyName)}</div>
          <div style="font-size:13px; opacity:0.9; margin-top:4px;">${escapeHtml(subject)}</div>
        </div>
        <div style="padding:24px; line-height:1.6; font-size:14px;">
          ${bodyHtml}
        </div>
      </div>
    </div>
  `;
};

const getTenantDisplayName = (tenant = {}) => tenant?.name || tenant?.tenantName || 'Tenant';
const getLandlordDisplayName = (landlord = {}) => landlord?.landlordName || landlord?.name || 'Landlord';
const getPropertyName = (property = {}) => property?.propertyName || property?.name || '';
const getUnitNumber = (unit = {}) => unit?.unitNumber || unit?.name || '';

const humanizeSnake = (value = '') =>
  String(value || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

const formatPaymentType = (value = '') => {
  const map = { rent: 'Rent', deposit: 'Deposit', utility: 'Utility', late_fee: 'Late Fee', other: 'Other' };
  return map[String(value || '').toLowerCase()] || humanizeSnake(value);
};

const formatInvoiceCategory = (value = '') => {
  const label = String(value || '').replace(/_CHARGE$/, '').replace(/_/g, ' ');
  return label ? `${label.replace(/\b\w/g, (c) => c.toUpperCase())} Charge` : '';
};

const resolveTenantOverdueAmount = (tenant = {}) => {
  const balance = Number(tenant?.balance || 0);
  const status = safeLower(tenant?.status || 'active');
  if (status !== 'overdue') return 0;
  return Math.max(balance, 0);
};

const buildCommonPayload = ({ company = {}, channel = 'sms' }) => ({
  companyName: company?.companyName || company?.name || 'MILIK',
  companyEmail: company?.email || '',
  companyPhone: company?.phoneNo || '',
  currencyCode: company?.baseCurrency || 'KES',
  channel,
});

const buildLandlordBulkPayload = ({ landlord, company, channel }) => ({
  ...buildCommonPayload({ company, channel }),
  recipientName: getLandlordDisplayName(landlord),
  landlordName: getLandlordDisplayName(landlord),
  landlordCode: landlord?.landlordCode || '',
  landlordType: landlord?.landlordType || '',
  taxPin: landlord?.taxPin || '',
  email: landlord?.email || '',
  landlordEmail: landlord?.email || '',
  phoneNumber: landlord?.phoneNumber || '',
  propertyName: '',
  statementPeriod: '',
  statementDate: '',
  amount: '',
  paymentDate: '',
  referenceNumber: '',
});

const buildTenantBulkPayload = ({ tenant, property, unit, company, channel }) => ({
  ...buildCommonPayload({ company, channel }),
  recipientName: getTenantDisplayName(tenant),
  tenantName: getTenantDisplayName(tenant),
  tenantCode: tenant?.tenantCode || '',
  propertyName: getPropertyName(property),
  unitNumber: getUnitNumber(unit),
  overdueAmount: formatCurrency(resolveTenantOverdueAmount(tenant), company?.baseCurrency || 'KES'),
  rent: formatCurrency(tenant?.rent || 0, company?.baseCurrency || 'KES'),
  balance: formatCurrency(Math.abs(Number(tenant?.balance || 0)), company?.baseCurrency || 'KES'),
  depositAmount: formatCurrency(tenant?.depositAmount || 0, company?.baseCurrency || 'KES'),
  moveInDate: formatDate(tenant?.moveInDate),
  leaseType: humanizeSnake(tenant?.leaseType || ''),
  tenantStatus: humanizeSnake(tenant?.status || ''),
  idNumber: tenant?.idNumber || '',
  email: tenant?.email || '',
  phoneNumber: tenant?.phone || '',
});

const buildProcessedStatementPayload = ({ statement, company, channel }) => ({
  ...buildCommonPayload({ company, channel }),
  recipientName: getLandlordDisplayName(statement?.landlord),
  landlordName: getLandlordDisplayName(statement?.landlord),
  landlordCode: statement?.landlord?.landlordCode || '',
  propertyName: getPropertyName(statement?.property),
  statementPeriod: `${formatDate(statement?.periodStart)} to ${formatDate(statement?.periodEnd)}`,
  statementDate: formatDate(statement?.closedAt || statement?.createdAt),
  statementNumber: statement?.sourceStatementNumber || String(statement?._id || ''),
  statementType: statementTypeOf(statement) === 'final' ? 'Final' : 'Provisional',
  netAmountDue: formatCurrency(statement?.netAmountDue || 0, company?.baseCurrency || 'KES'),
  amount: formatCurrency(statement?.netAmountDue || 0, company?.baseCurrency || 'KES'),
  totalRentInvoiced: formatCurrency(statement?.totalRentInvoiced || 0, company?.baseCurrency || 'KES'),
  totalRentReceived: formatCurrency(statement?.totalRentReceived || 0, company?.baseCurrency || 'KES'),
  commissionAmount: formatCurrency(statement?.commissionAmount || 0, company?.baseCurrency || 'KES'),
  commissionPercentage: `${round2(statement?.commissionPercentage || 0)}%`,
  commissionVatLine: (() => {
    const vat = round2(statement?.commissionTaxAmount || 0);
    if (vat <= 0) return '';
    const rate = round2(statement?.commissionTaxRate || 0);
    const currency = company?.baseCurrency || 'KES';
    const label = rate > 0 ? `VAT on Commission (${rate}%)` : 'VAT on Commission';
    return `\n${label}: ${formatCurrency(vat, currency)}`;
  })(),
  totalExpensesLine: (() => {
    const exp = round2(statement?.totalExpenses || 0);
    if (exp <= 0) return '';
    return `\nTotal Expenses: ${formatCurrency(exp, company?.baseCurrency || 'KES')}`;
  })(),
  totalExpenses: formatCurrency(statement?.totalExpenses || 0, company?.baseCurrency || 'KES'),
  netAfterExpenses: formatCurrency(statement?.netAfterExpenses || 0, company?.baseCurrency || 'KES'),
});

const buildReceiptPayload = ({ receipt, tenant, property, unit, company, channel }) => {
  const currency = company?.baseCurrency || 'KES';
  const bal = Number(tenant?.balance || 0);
  return {
    ...buildCommonPayload({ company, channel }),
    recipientName: getTenantDisplayName(tenant),
    tenantName: getTenantDisplayName(tenant),
    tenantCode: tenant?.tenantCode || '',
    propertyName: getPropertyName(property),
    unitNumber: getUnitNumber(unit),
    amount: formatCurrency(receipt?.amount || 0, currency),
    receiptNumber: receipt?.receiptNumber || '',
    paymentDate: formatDate(receipt?.paymentDate || receipt?.createdAt),
    paymentMethod: humanizeSnake(receipt?.paymentMethod || receipt?.method || ''),
    paymentType: formatPaymentType(receipt?.paymentType || ''),
    dueDate: formatDate(receipt?.dueDate),
    bankingDate: formatDate(receipt?.bankingDate),
    referenceNumber: receipt?.referenceNumber || receipt?.reference || receipt?.transactionId || receipt?.mpesaReceiptNumber || '',
    description: normalizeText(receipt?.description || ''),
    // Raw magnitude (for templates that just want the number) plus a ready-to-drop-in clause that
    // correctly distinguishes still-owing from in-credit/fully-paid — a bare {balance} number
    // would be ambiguous/misleading for the latter two cases in an automatic payment-confirmation SMS.
    balance: formatCurrency(Math.abs(bal), currency),
    balanceLine:
      bal > 0 ? `Balance due: ${formatCurrency(bal, currency)}.`
      : bal < 0 ? `You are in credit: ${formatCurrency(Math.abs(bal), currency)}.`
      : `Balance: ${formatCurrency(0, currency)} (fully paid).`,
    email: tenant?.email || '',
    phoneNumber: tenant?.phone || '',
  };
};

const buildInvoicePayload = ({ invoice, tenant, property, unit, company, channel }) => ({
  ...buildCommonPayload({ company, channel }),
  recipientName: getTenantDisplayName(tenant),
  tenantName: getTenantDisplayName(tenant),
  tenantCode: tenant?.tenantCode || '',
  propertyName: getPropertyName(property),
  unitNumber: getUnitNumber(unit),
  invoiceNumber: invoice?.invoiceNumber || '',
  category: formatInvoiceCategory(invoice?.category || ''),
  amountDue: formatCurrency(invoice?.netAmount ?? invoice?.adjustedAmount ?? invoice?.amount ?? 0, company?.baseCurrency || 'KES'),
  dueDate: formatDate(invoice?.dueDate),
  invoiceDate: formatDate(invoice?.invoiceDate || invoice?.createdAt),
  invoiceStatus: humanizeSnake(invoice?.status || ''),
  description: normalizeText(invoice?.description || ''),
  rentAmount: formatCurrency(tenant?.rent || 0, company?.baseCurrency || 'KES'),
  sourceInvoiceNumber: invoice?.metadata?.penaltySourceInvoiceNumber || invoice?.sourceInvoiceNumber || '',
  particulars: (() => {
    const meta = invoice?.metadata || {};
    const currency = company?.baseCurrency || 'KES';
    if (meta.billItemKey === 'rent_utility:combined' && Array.isArray(meta.utilityBreakdown) && meta.utilityBreakdown.length > 0) {
      const rentAmt = (invoice?.amount ?? 0) - (meta.utilityAmount ?? 0);
      const lines = rentAmt > 0 ? [`Rent: ${formatCurrency(rentAmt, currency)}`] : [];
      meta.utilityBreakdown.forEach((item) => {
        if (item?.label && item?.amount > 0) lines.push(`${item.label}: ${formatCurrency(item.amount, currency)}`);
      });
      return lines.join(' | ');
    }
    return normalizeText(invoice?.description || '');
  })(),
  email: tenant?.email || '',
  phoneNumber: tenant?.phone || '',
});

const buildMeterReadingPayload = ({ reading, tenant, property, unit, company, channel }) => ({
  ...buildCommonPayload({ company, channel }),
  recipientName: getTenantDisplayName(tenant),
  tenantName: getTenantDisplayName(tenant),
  tenantCode: tenant?.tenantCode || '',
  propertyName: getPropertyName(property),
  unitNumber: getUnitNumber(unit),
  utilityType: reading?.utilityType || '',
  meterNumber: reading?.meterNumber || '',
  billingPeriod: reading?.billingPeriod || '',
  readingDate: formatDate(reading?.readingDate),
  previousReading: Number(reading?.previousReading || 0).toLocaleString('en-KE'),
  currentReading: Number(reading?.currentReading || 0).toLocaleString('en-KE'),
  unitsConsumed: Number(reading?.unitsConsumed || 0).toLocaleString('en-KE'),
  rate: formatCurrency(reading?.rate || 0, company?.baseCurrency || 'KES'),
  amount: formatCurrency(reading?.amount || 0, company?.baseCurrency || 'KES'),
  email: tenant?.email || '',
  phoneNumber: tenant?.phone || '',
});

const buildLandlordPaymentPayload = ({ statement, company, channel }) => ({
  ...buildCommonPayload({ company, channel }),
  recipientName: getLandlordDisplayName(statement?.landlord),
  landlordName: getLandlordDisplayName(statement?.landlord),
  landlordCode: statement?.landlord?.landlordCode || '',
  propertyName: getPropertyName(statement?.property),
  statementPeriod: `${formatDate(statement?.periodStart)} to ${formatDate(statement?.periodEnd)}`,
  statementNumber: statement?.sourceStatementNumber || String(statement?._id || ''),
  amount: formatCurrency(statement?.amountPaid || statement?.netAmountDue || 0, company?.baseCurrency || 'KES'),
  paymentDate: formatDate(statement?.paidDate || statement?.updatedAt || statement?.closedAt),
  referenceNumber: statement?.paymentReference || '',
});

const buildManagementFeeInvoicePayload = ({ statement, company, channel }) => {
  const commissionNet = Number(statement?.commissionAmount || 0);
  const commissionTax = Number(statement?.commissionTaxAmount || 0);
  const commissionGross = Number(statement?.commissionGrossAmount || commissionNet + commissionTax);
  const taxRate = Number(statement?.commissionTaxRate || 0);
  const currency = company?.baseCurrency || 'KES';

  const displayTaxRate =
    taxRate > 0
      ? taxRate
      : commissionNet > 0
      ? Math.round((commissionTax / commissionNet) * 100)
      : null;

  const vatLine =
    commissionTax > 0
      ? `VAT${displayTaxRate ? ` (${displayTaxRate}%)` : ''}: ${formatCurrency(commissionTax, currency)}\n`
      : '';

  return {
    ...buildCommonPayload({ company, channel }),
    recipientName: getLandlordDisplayName(statement?.landlord),
    landlordName: getLandlordDisplayName(statement?.landlord),
    landlordCode: statement?.landlord?.landlordCode || '',
    propertyName: getPropertyName(statement?.property),
    billingPeriod: `${formatDate(statement?.periodStart)} to ${formatDate(statement?.periodEnd)}`,
    invoiceNumber: statement?.managementFeeInvoiceNumber || '',
    statementNumber: statement?.sourceStatementNumber || String(statement?._id || ''),
    commissionAmount: formatCurrency(commissionNet, currency),
    vatLine,
    totalDue: formatCurrency(commissionGross, currency),
    email: statement?.landlord?.email || '',
    phoneNumber: statement?.landlord?.phoneNumber || '',
  };
};

const renderTemplateString = (template = '', payload = {}) => {
  const missing = [];
  const rendered = String(template || '').replace(/\{([a-zA-Z0-9_]+)\}/g, (_match, key) => {
    const rawValue = payload[key];
    if (rawValue === undefined || rawValue === null) {
      missing.push(key);
      return '—';
    }
    return String(rawValue);
  });

  return {
    rendered,
    missingPlaceholders: unique(missing),
  };
};

const resolveRelevantSmsTemplates = (company = {}, contextType = '') => {
  const allowedKeys = new Set(SMS_ALLOWED_TEMPLATE_KEYS[contextType] || []);
  const smsProfiles = getRawSmsProfiles(company?.communication || {});
  return mergeSmsTemplatesWithDefaults(company?.communication?.smsTemplates || [], smsProfiles)
    .filter((template) => allowedKeys.has(String(template?.key || '')))
    .map((template) => ({
      ...template,
      channel: 'sms',
      isConfigured: Boolean(template?.enabled),
    }));
};

const resolveRelevantEmailTemplates = (company = {}, contextType = '') => {
  const allowedKeys = new Set(EMAIL_ALLOWED_TEMPLATE_KEYS[contextType] || []);
  const emailProfiles = getRawEmailProfiles(company?.communication || {});
  return mergeEmailTemplatesWithDefaults(company?.communication?.emailTemplates || [], emailProfiles)
    .filter((template) => allowedKeys.has(String(template?.key || '')))
    .map((template) => ({
      ...template,
      body: template.messageBody,
      channel: 'email',
      isConfigured: Boolean(template?.enabled),
    }));
};

export const getCommunicationPermissionTarget = (contextType = '') => CONTEXT_PERMISSION_MAP[contextType] || null;

export const getAvailableTemplates = async ({ businessId, contextType = '' }) => {
  const company = await Company.findById(businessId)
    .select('companyName name email phoneNo baseCurrency modules communication')
    .lean();

  if (!company) {
    const error = new Error('Company not found for communications.');
    error.statusCode = 404;
    throw error;
  }

  const emailProfiles = getRawEmailProfiles(company.communication || {});
  const smsProfiles = getRawSmsProfiles(company.communication || {});
  const primaryEmailProfile = getPrimaryEmailProfile(emailProfiles, company?.communication?.defaultEmailProfileId || null);
  const primarySmsProfile = getPrimarySmsProfile(smsProfiles, company?.communication?.defaultSmsProfileId || null);

  return {
    company: toPublicCompany(company),
    contextType,
    channels: {
      sms: {
        profileStatus: primarySmsProfile
          ? buildSmsProfileStatus({ ...primarySmsProfile, hasApiKey: Boolean(primarySmsProfile?.apiKeyEncrypted) })
          : null,
        templates: resolveRelevantSmsTemplates(company, contextType),
      },
      email: {
        profileStatus: primaryEmailProfile
          ? buildEmailProfileStatus({ ...primaryEmailProfile, hasPassword: Boolean(primaryEmailProfile?.passwordEncrypted) })
          : null,
        templates: resolveRelevantEmailTemplates(company, contextType),
      },
    },
  };
};

const ensureCompany = async (businessId) => {
  const company = await Company.findById(businessId)
    .select('companyName name email phoneNo baseCurrency communication modules')
    .lean();

  if (!company) {
    const error = new Error('Company not found for communications.');
    error.statusCode = 404;
    throw error;
  }

  return company;
};

const loadTenantRecords = async (ids = [], businessId, company = null) => {
  const rows = await Tenant.find({ _id: { $in: ids }, business: businessId })
    .populate({ path: 'unit', select: 'unitNumber property', populate: { path: 'property', select: 'propertyName smsExemptions emailExemptions' } })
    .lean();

  return rows.map((tenant) => ({
    recordId: String(tenant._id),
    payload: buildTenantBulkPayload({
      tenant,
      property: tenant?.unit?.property,
      unit: tenant?.unit,
      company,
      channel: 'sms',
    }),
    recipientName: getTenantDisplayName(tenant),
    recipientPhone: tenant?.phone || '',
    recipientEmail: tenant?.email || '',
    tenant,
    property: tenant?.unit?.property || null,
    unit: tenant?.unit || null,
  }));
};

const loadLandlordRecords = async (ids = [], businessId, company = null) => {
  const rows = await Landlord.find({ _id: { $in: ids }, company: businessId }).lean();
  return rows.map((landlord) => ({
    recordId: String(landlord._id),
    payload: buildLandlordBulkPayload({ landlord, company, channel: 'sms' }),
    recipientName: getLandlordDisplayName(landlord),
    recipientPhone: landlord?.phoneNumber || '',
    recipientEmail: landlord?.email || '',
    landlord,
  }));
};

const loadCarWashCustomerRecords = async (ids = [], businessId) => {
  const rows = await CarWashCustomer.find({ _id: { $in: ids }, business: businessId }).lean();
  return rows.map((customer) => ({
    recordId: String(customer._id),
    payload: { customerName: customer.name || 'Customer' },
    recipientName: customer.name || 'Customer',
    recipientPhone: customer.phone || '',
    recipientEmail: '',
    customer,
  }));
};

const loadHREmployeeRecords = async (ids = [], businessId) => {
  const rows = await HREmployee.find({ _id: { $in: ids }, company: businessId }).lean();
  return rows.map((emp) => {
    const employeeName = [emp.name, emp.surname].filter(Boolean).join(' ') || 'Employee';
    return {
      recordId: String(emp._id),
      payload: { employeeName },
      recipientName: employeeName,
      recipientPhone: emp.phoneNumber || '',
      recipientEmail: emp.email || '',
      employee: emp,
    };
  });
};

const loadSaleBuyerRecords = async (ids = [], businessId) => {
  const rows = await SaleBuyer.find({ _id: { $in: ids }, business: businessId }).lean();
  return rows.map((buyer) => ({
    recordId: String(buyer._id),
    payload: { buyerName: buyer.fullName || 'Buyer' },
    recipientName: buyer.fullName || 'Buyer',
    recipientPhone: buyer.phone || '',
    recipientEmail: buyer.email || '',
    buyer,
  }));
};

const loadSaleAgentRecords = async (ids = [], businessId) => {
  const rows = await SaleAgent.find({ _id: { $in: ids }, business: businessId }).lean();
  return rows.map((agent) => ({
    recordId: String(agent._id),
    payload: { agentName: agent.fullName || 'Agent' },
    recipientName: agent.fullName || 'Agent',
    recipientPhone: agent.phone || '',
    recipientEmail: agent.email || '',
    agent,
  }));
};

const loadInvSupplierRecords = async (ids = [], businessId) => {
  const rows = await InvSupplier.find({ _id: { $in: ids }, business: businessId }).lean();
  return rows.map((supplier) => ({
    recordId: String(supplier._id),
    payload: { supplierName: supplier.name || 'Supplier' },
    recipientName: supplier.name || 'Supplier',
    recipientPhone: supplier.phone || '',
    recipientEmail: supplier.email || '',
    supplier,
  }));
};

const loadProcessedStatementRecords = async (ids = [], businessId, company = null) => {
  const rows = await ProcessedStatement.find({ _id: { $in: ids }, business: businessId })
    .populate('landlord', 'landlordName email phoneNumber landlordCode')
    .populate('property', 'propertyName propertyCode')
    .lean();

  return rows.map((statement) => ({
    recordId: String(statement._id),
    payload: buildProcessedStatementPayload({ statement, company, channel: 'sms' }),
    recipientName: getLandlordDisplayName(statement?.landlord),
    recipientPhone: statement?.landlord?.phoneNumber || '',
    recipientEmail: statement?.landlord?.email || '',
    statement,
  }));
};

const loadReceiptRecords = async (ids = [], businessId, company = null) => {
  const rows = await RentPayment.find({ _id: { $in: ids }, business: businessId })
    .populate('tenant', 'name email phone tenantCode balance')
    .populate({ path: 'unit', select: 'unitNumber property', populate: { path: 'property', select: 'propertyName propertyCode smsExemptions emailExemptions' } })
    .lean();

  return rows.map((receipt) => ({
    recordId: String(receipt._id),
    payload: buildReceiptPayload({
      receipt,
      tenant: receipt?.tenant,
      property: receipt?.unit?.property,
      unit: receipt?.unit,
      company,
      channel: 'sms',
    }),
    recipientName: getTenantDisplayName(receipt?.tenant),
    recipientPhone: receipt?.tenant?.phone || '',
    recipientEmail: receipt?.tenant?.email || '',
    receipt,
    property: receipt?.unit?.property || null,
  }));
};

const loadInvoiceRecords = async (ids = [], businessId, company = null) => {
  const rows = await TenantInvoice.find({ _id: { $in: ids }, business: businessId })
    .populate('tenant', 'name email phone tenantCode rent')
    .populate('property', 'propertyName propertyCode smsExemptions emailExemptions')
    .populate('unit', 'unitNumber')
    .lean();

  return rows.map((invoice) => ({
    recordId: String(invoice._id),
    payload: buildInvoicePayload({
      invoice,
      tenant: invoice?.tenant,
      property: invoice?.property,
      unit: invoice?.unit,
      company,
      channel: 'sms',
    }),
    recipientName: getTenantDisplayName(invoice?.tenant),
    recipientPhone: invoice?.tenant?.phone || '',
    recipientEmail: invoice?.tenant?.email || '',
    invoice,
    property: invoice?.property || null,
  }));
};

const loadMeterReadingRecords = async (ids = [], businessId, company = null) => {
  const rows = await MeterReading.find({ _id: { $in: ids }, business: businessId })
    .populate('tenant', 'name email phone tenantCode')
    .populate('property', 'propertyName propertyCode smsExemptions emailExemptions')
    .populate('unit', 'unitNumber')
    .lean();

  return rows.map((reading) => ({
    recordId: String(reading._id),
    payload: buildMeterReadingPayload({
      reading,
      tenant: reading?.tenant,
      property: reading?.property,
      unit: reading?.unit,
      company,
      channel: 'sms',
    }),
    recipientName: getTenantDisplayName(reading?.tenant),
    recipientPhone: reading?.tenant?.phone || '',
    recipientEmail: reading?.tenant?.email || '',
    reading,
    property: reading?.property || null,
  }));
};

const loadLandlordPaymentRecords = async (ids = [], businessId, company = null) => {
  const rows = await ProcessedStatement.find({ _id: { $in: ids }, business: businessId })
    .populate('landlord', 'landlordName email phoneNumber landlordCode')
    .populate('property', 'propertyName propertyCode')
    .lean();

  return rows.map((statement) => ({
    recordId: String(statement._id),
    payload: buildLandlordPaymentPayload({ statement, company, channel: 'sms' }),
    recipientName: getLandlordDisplayName(statement?.landlord),
    recipientPhone: statement?.landlord?.phoneNumber || '',
    recipientEmail: statement?.landlord?.email || '',
    statement,
  }));
};

const loadManagementFeeInvoiceRecords = async (ids = [], businessId, company = null) => {
  const rows = await ProcessedStatement.find({ _id: { $in: ids }, business: businessId, commissionGrossAmount: { $gt: 0 } })
    .populate('landlord', 'landlordName email phoneNumber landlordCode')
    .populate('property', 'propertyName propertyCode')
    .lean();

  return rows.map((statement) => ({
    recordId: String(statement._id),
    payload: buildManagementFeeInvoicePayload({ statement, company, channel: 'email' }),
    recipientName: getLandlordDisplayName(statement?.landlord),
    recipientPhone: statement?.landlord?.phoneNumber || '',
    recipientEmail: statement?.landlord?.email || '',
    statement,
  }));
};

const CONTEXT_LOADERS = {
  landlord_bulk: loadLandlordRecords,
  tenant_bulk: loadTenantRecords,
  carwash_customer_bulk: loadCarWashCustomerRecords,
  hr_employee_bulk:      loadHREmployeeRecords,
  sale_buyer_bulk:       loadSaleBuyerRecords,
  sale_agent_bulk:       loadSaleAgentRecords,
  inv_supplier_bulk:     loadInvSupplierRecords,
  processed_statement: loadProcessedStatementRecords,
  receipt: loadReceiptRecords,
  invoice: loadInvoiceRecords,
  meter_reading: loadMeterReadingRecords,
  penalty_invoice: loadInvoiceRecords,
  landlord_payment: loadLandlordPaymentRecords,
  management_fee_invoice: loadManagementFeeInvoiceRecords,
};

const resolveChannelTemplate = ({ company, contextType, channel, templateKey }) => {
  if (channel === 'sms') {
    const template = resolveRelevantSmsTemplates(company, contextType).find((item) => item.key === templateKey);
    if (!template) {
      const error = new Error('SMS template not found or not allowed in this page context.');
      error.statusCode = 404;
      throw error;
    }
    return template;
  }

  const template = resolveRelevantEmailTemplates(company, contextType).find((item) => item.key === templateKey);
  if (!template) {
    const error = new Error('Email template not found or not allowed in this page context.');
    error.statusCode = 404;
    throw error;
  }
  return template;
};

const resolveSmsProfile = ({ company, template, requestedProfileId = '' }) => {
  const profiles = getRawSmsProfiles(company.communication || {});
  const requestedId = normalizeText(requestedProfileId || template?.profileId || '');
  const selected = requestedId
    ? profiles.find((profile) => String(profile?._id || '') === requestedId)
    : getPrimarySmsProfile(profiles, company?.communication?.defaultSmsProfileId || null);

  if (!selected) return { profile: null, status: null };
  return {
    profile: selected,
    status: buildSmsProfileStatus({ ...selected, hasApiKey: Boolean(selected?.apiKeyEncrypted) }),
  };
};

const resolveEmailProfile = ({ company, requestedProfileId = '' }) => {
  const profiles = getRawEmailProfiles(company.communication || {});
  const requestedId = normalizeText(requestedProfileId || '');
  const selected = requestedId
    ? profiles.find((profile) => String(profile?._id || '') === requestedId)
    : getPrimaryEmailProfile(profiles, company?.communication?.defaultEmailProfileId || null);

  if (!selected) return { profile: null, status: null };
  return {
    profile: selected,
    status: buildEmailProfileStatus({ ...selected, hasPassword: Boolean(selected?.passwordEncrypted) }),
  };
};

const isCompanyEmailEnabled = (company) => company?.communication?.emailEnabled !== false;

// Maps a communication contextType to the exemption flag key on smsExemptions/emailExemptions
const CONTEXT_EXEMPTION_KEY = {
  tenant_bulk:     'general',
  receipt:         'receipt',
  invoice:         'invoice',
  penalty_invoice: 'invoice',
  meter_reading:   'general',
  balance:         'balance',
};

const isPropertyExempt = (property, channel, contextType) => {
  if (!property) return false;
  const exemptions = channel === 'sms' ? property.smsExemptions : property.emailExemptions;
  if (!exemptions) return false;
  if (exemptions.all) return true;
  const key = CONTEXT_EXEMPTION_KEY[contextType];
  return key ? Boolean(exemptions[key]) : false;
};

const buildRecordPreview = ({ company, channel, contextType, template, record, profileStatus }) => {
  const payload = {
    ...record.payload,
    ...buildCommonPayload({ company, channel }),
  };

  const bodyRendered = renderTemplateString(template?.messageBody || template?.body || '', payload);
  const subjectRendered = channel === 'email' ? renderTemplateString(template?.subject || '', payload) : { rendered: '', missingPlaceholders: [] };
  const missing = unique([...(bodyRendered.missingPlaceholders || []), ...(subjectRendered.missingPlaceholders || [])]);

  const normalizedPhone = normalizePhoneNumber(record?.recipientPhone || payload.phoneNumber || '', profileStatus?.profile?.defaultCountryCode || '+254');
  const normalizedEmail = normalizeText(record?.recipientEmail || payload.email || '').toLowerCase();

  let canSend = true;
  let reason = '';

  if (missing.length > 0) {
    canSend = false;
    reason = `Missing data: ${missing.join(', ')}`;
  }

  if (channel === 'sms' && !normalizedPhone) {
    canSend = false;
    reason = reason || 'Recipient phone number is missing.';
  }

  if (channel === 'email' && !normalizedEmail) {
    canSend = false;
    reason = reason || 'Recipient email address is missing.';
  }

  if (canSend && isPropertyExempt(record.property || null, channel, contextType)) {
    canSend = false;
    reason = `Property is exempt from ${channel === 'sms' ? 'SMS' : 'email'} communications of this type.`;
  }

  return {
    recordId: record.recordId,
    recipientName: record.recipientName,
    recipientPhone: normalizedPhone,
    recipientEmail: normalizedEmail,
    subject: subjectRendered.rendered,
    body: bodyRendered.rendered,
    htmlBody: channel === 'email' ? buildEmailHtml({ companyName: payload.companyName, subject: subjectRendered.rendered, body: bodyRendered.rendered }) : '',
    missingPlaceholders: missing,
    canSend,
    reason,
    payload,
  };
};

// What a browser may see of a preview/send result. The company document carries every SMS/email
// profile's (encrypted) API keys and SMTP passwords, and each preview's raw `payload` is internal.
const toPublicCompany = (company) => (company
  ? { _id: company._id, companyName: company.companyName || '', baseCurrency: company.baseCurrency || '' }
  : null);
export const toPublicCommunicationResult = (result) => (result ? {
  ...result,
  company: toPublicCompany(result.company),
  ...(Array.isArray(result.previews) ? { previews: result.previews.map(({ payload, ...item }) => item) } : {}),
} : result);

export const previewCommunication = async ({ businessId, contextType, channel, templateKey, recordIds = [], profileId = '', customBody = '', customSubject = '' }) => {
  const loader = CONTEXT_LOADERS[contextType];
  if (!loader) {
    const error = new Error('Unsupported communication context.');
    error.statusCode = 400;
    throw error;
  }

  const normalizedIds = unique(recordIds);
  if (normalizedIds.length === 0) {
    const error = new Error('Select at least one record before previewing communication.');
    error.statusCode = 400;
    throw error;
  }

  const company = await ensureCompany(businessId);
  const template = resolveChannelTemplate({ company, contextType, channel, templateKey });
  const effectiveTemplate = {
    ...template,
    ...(normalizeText(customBody)    ? { messageBody: customBody, body: customBody } : {}),
    ...(normalizeText(customSubject) ? { subject: customSubject } : {}),
  };
  const loaded = await loader(normalizedIds, businessId, company);
  const previews = [];

  const profileResolution = channel === 'sms'
    ? resolveSmsProfile({ company, template, requestedProfileId: profileId })
    : resolveEmailProfile({ company, requestedProfileId: profileId });

  const profile = profileResolution.profile;
  const profileStatus = profileResolution.status;
  const sendingAvailable = channel === 'sms'
    ? Boolean(profile && profileStatus?.isConfigured && profile?.enabled)
    : Boolean(profile && profileStatus?.isConfigured && profile?.enabled);

  for (const record of loaded) {
    previews.push(buildRecordPreview({
      company,
      channel,
      contextType,
      template: effectiveTemplate,
      record,
      profileStatus: { ...profileStatus, profile },
    }));
  }

  const summary = {
    totalRecipients: previews.length,
    sendableCount: previews.filter((item) => item.canSend).length,
    blockedCount: previews.filter((item) => !item.canSend).length,
  };

  return {
    company,
    contextType,
    channel,
    template: {
      key: template.key,
      name: template.name,
      description: template.description,
      subject: template.subject || '',
      messageBody: template.messageBody || template.body || '',
    },
    senderProfile: profile
      ? {
          _id: String(profile?._id || ''),
          name: profile?.name || '',
          enabled: Boolean(profile?.enabled),
          status: profileStatus?.code || '',
          statusLabel: profileStatus?.label || '',
          statusReason: profileStatus?.reason || '',
          sendingAvailable,
        }
      : null,
    previews,
    summary,
  };
};

const sendSmsViaCustomHttp = async ({ profile, to, body }) => {
  const callbackUrl = normalizeText(profile?.callbackUrl);
  if (!callbackUrl) {
    throw new Error('Custom HTTP SMS profile is missing a callback URL.');
  }

  const apiKey = decryptStoredSecret(profile?.apiKeyEncrypted || '');
  const apiSecret = decryptStoredSecret(profile?.apiSecretEncrypted || '');
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  if (apiSecret) headers['X-Api-Secret'] = apiSecret;

  const response = await axios.post(callbackUrl, {
    to,
    message: body,
    senderId: profile?.senderId || '',
    username: profile?.accountUsername || '',
  }, { headers, timeout: 30000 });

  const data = response?.data || {};
  return {
    messageId: String(data.messageId || data.message_id || data.id || ''),
    status: String(data.status || 'dispatched'),
    cost: '',
  };
};

const sendSmsViaAfricasTalking = async ({ profile, to, body }) => {
  const apiKey = decryptStoredSecret(profile?.apiKeyEncrypted || '');
  if (!apiKey) {
    throw new Error("Africa's Talking API key is missing for this SMS profile.");
  }
  if (!profile?.accountUsername) {
    throw new Error("Africa's Talking username is missing for this SMS profile.");
  }

  const baseUrl = profile?.useSandbox
    ? 'https://api.sandbox.africastalking.com/version1/messaging'
    : 'https://api.africastalking.com/version1/messaging';

  const params = new URLSearchParams();
  params.append('username', profile.accountUsername);
  params.append('to', to);
  params.append('message', body);
  if (profile?.senderId) params.append('from', profile.senderId);

  const response = await axios.post(baseUrl, params.toString(), {
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
      apiKey,
    },
    timeout: 30000,
  });

  const smsData = response?.data?.SMSMessageData;
  if (!smsData) {
    throw new Error(`Africa's Talking: unexpected response — ${JSON.stringify(response?.data || {})}`);
  }

  const recipients = smsData.Recipients || [];
  if (!recipients.length) {
    // AT puts a human-readable reason in smsData.Message when no recipients are processed
    const reason = smsData.Message || 'No recipients processed';
    throw new Error(`Africa's Talking: ${reason}`);
  }

  const first = recipients[0];
  const atStatus = String(first.status || '');
  if (atStatus.toLowerCase() !== 'success') {
    throw new Error(`Africa's Talking: message rejected — ${atStatus || 'unknown status'}`);
  }

  return {
    messageId: String(first.messageId || ''),
    status: atStatus,
    cost: String(first.cost || ''),
  };
};

// Africa's Talking "Send to Hashed/Masked Number" — uses the /bulk endpoint.
// maskedNumber = the hashed MSISDN from Safaricom's C2B callback when the real
// phone is withheld. AT routes the message to the payer's Safaricom number
// without us ever knowing the real digits.
// Requires JSON body with phoneNumbers: [] + maskedNumber + telco per AT spec.
const sendSmsViaAfricasTalkingMasked = async ({ profile, maskedNumber, body }) => {
  const apiKey = decryptStoredSecret(profile?.apiKeyEncrypted || '');
  if (!apiKey) throw new Error("Africa's Talking API key is missing for masked SMS.");
  if (!profile?.accountUsername) throw new Error("Africa's Talking username is missing for masked SMS.");

  const baseUrl = profile?.useSandbox
    ? 'https://api.sandbox.africastalking.com/version1/messaging/bulk'
    : 'https://api.africastalking.com/version1/messaging/bulk';

  const payload = {
    username:     profile.accountUsername,
    message:      body,
    maskedNumber,
    telco:        'Safaricom',
    phoneNumbers: [],
  };
  if (profile?.senderId) payload.senderId = profile.senderId;

  const response = await axios.post(baseUrl, payload, {
    headers: {
      'Content-Type': 'application/json',
      Accept:         'application/json',
      apiKey,
    },
    timeout: 30000,
  });

  if (process.env.AT_SMS_DEBUG === 'true') console.log('[AT Masked SMS] Raw response:', JSON.stringify(response.data, null, 2));

  const smsData = response?.data?.SMSMessageData;
  if (!smsData) throw new Error(`Africa's Talking masked bulk: unexpected response — ${JSON.stringify(response?.data || {})}`);

  const first = (smsData.Recipients || [])[0];
  return {
    messageId: String(first?.messageId || ''),
    status: String(first?.status || smsData.Message || 'dispatched'),
    cost: String(first?.cost || ''),
  };
};

const sendSmsViaTwilio = async ({ profile, to, body }) => {
  const accountSid = normalizeText(profile?.accountUsername);
  const authToken = decryptStoredSecret(profile?.apiKeyEncrypted || '');
  const from = normalizeText(profile?.senderId);

  if (!accountSid || !authToken || !from) {
    throw new Error('Twilio SMS profile is incomplete. Save the account SID, auth token and sender number first.');
  }

  const params = new URLSearchParams();
  params.append('To', to);
  params.append('From', from);
  params.append('Body', body);

  const response = await axios.post(
    `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`,
    params.toString(),
    {
      auth: { username: accountSid, password: authToken },
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      timeout: 30000,
    }
  );

  const data = response?.data || {};
  return {
    messageId: String(data.sid || ''),
    status: String(data.status || ''),
    cost: '',
  };
};

const sendSmsViaMtech = async ({ profile, to, body }) => {
  const apiKey = decryptStoredSecret(profile?.apiKeyEncrypted || '');
  if (!apiKey) {
    throw new Error('MTech API key is missing for this SMS profile.');
  }

  const senderId = normalizeText(profile?.senderId);
  if (!senderId) {
    throw new Error('MTech Sender ID is missing for this SMS profile.');
  }

  // MTech API endpoint must be set explicitly in the profile's Endpoint URL field.
  // Different MTech accounts may use different base URLs — there is no single universal default.
  const endpoint = normalizeText(profile?.callbackUrl);
  if (!endpoint) {
    throw new Error('MTech endpoint URL is required. Enter your MTech API endpoint in the SMS profile Endpoint URL field (e.g. https://your-mtech-url/api/sms/send).');
  }

  const username = normalizeText(profile?.accountUsername);
  const apiSecret = decryptStoredSecret(profile?.apiSecretEncrypted || '');

  // MTech API implementations vary — cover all common authentication patterns:
  // 1. Bearer token in Authorization header (most common for REST APIs)
  // 2. apiKey in JSON body
  // 3. username + password in JSON body (some MTech setups use this)
  const headers = {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${apiKey}`,
    'apiKey': apiKey,
  };

  const requestBody = {
    apiKey,
    senderId,
    sender: senderId,
    mobile: to,
    mobileNumber: to,
    message: body,
  };

  if (username) {
    requestBody.username = username;
    // Some MTech setups authenticate with username + apiKey-as-password
    requestBody.password = apiSecret || apiKey;
  }

  const response = await axios.post(endpoint, requestBody, {
    headers,
    timeout: 30000,
  });

  const data = response?.data || {};

  // Surface explicit failure responses from MTech
  if (data.success === false || safeLower(String(data.status || '')) === 'failed') {
    const errMsg = data.description || data.message || data.error || data.errorMessage || 'MTech SMS rejected.';
    throw new Error(errMsg);
  }

  return {
    messageId: String(data.messageId || data.message_id || data.id || data.msgId || ''),
    status: String(data.status || (data.success ? 'success' : 'dispatched')),
    cost: String(data.cost || data.balance || ''),
  };
};

const dispatchSms = async ({ profile, to, body }) => {
  const provider = safeLower(profile?.provider || 'generic');
  if (provider === 'africas_talking') return sendSmsViaAfricasTalking({ profile, to, body });
  if (provider === 'twilio') return sendSmsViaTwilio({ profile, to, body });
  if (provider === 'mtech') return sendSmsViaMtech({ profile, to, body });
  if (provider === 'custom_http' || normalizeText(profile?.callbackUrl)) {
    return sendSmsViaCustomHttp({ profile, to, body });
  }
  throw new Error('The selected SMS provider is not configured for live dispatch yet.');
};

const EMAIL_OFF_MESSAGE = 'Email sending is turned off';

const dispatchEmail = async ({ profile, to, subject, text, html, attachments }) => {
  if (!isEmailEnabled()) throw new Error(EMAIL_OFF_MESSAGE);
  const transporter = buildCompanySmtpTransporter(profile);
  await transporter.sendMail({
    from: resolveCompanyMailSender(profile),
    to,
    subject,
    text,
    html,
    replyTo: profile?.replyTo || undefined,
    ...(attachments?.length ? { attachments } : {}),
    ...buildCompanyInternalCopyRecipients(profile),
  });
};

// Concurrency limit for parallel sends — keeps SMTP server happy
const SEND_BATCH_SIZE = 8;
// Puppeteer is memory-heavy; cap simultaneous PDF renders
const PDF_BATCH_SIZE = 4;
// Per-send timeout (ms) — prevents one slow connection blocking a batch
const SEND_TIMEOUT_MS = 25_000;

// Runs fn over items in serial batches of `size`, accumulating allSettled results.
const batchedSettled = async (items, fn, size) => {
  for (let i = 0; i < items.length; i += size) {
    await Promise.allSettled(items.slice(i, i + size).map(fn));
  }
};

const withTimeout = (promise, ms, label) =>
  Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`Send timed out after ${ms}ms (${label})`)), ms)),
  ]);

const buildLogEntry = ({ businessId, channel, contextType, templateKey, preview, profile, item, status, providerResult = {}, error = '', blocked = false }) => ({
  business: businessId,
  channel,
  contextType,
  templateKey,
  templateName: preview.template?.name || '',
  profileName: profile?.name || '',
  provider: profile?.provider || '',
  to: channel === 'sms' ? item.recipientPhone : item.recipientEmail,
  recipientName: item.recipientName,
  body: item.body,
  subject: item.subject || '',
  status,
  error,
  providerMessageId: providerResult.messageId || '',
  providerStatus: providerResult.status || '',
  costLabel: providerResult.cost || '',
  recordId: item.recordId,
  blocked, // never attempted (blocked / no address / duplicate): Resend must not send it
});

// Pre-generate all PDFs in parallel before the send loop so each email
// doesn't block waiting for its own Puppeteer render.
const preBuildAttachments = async ({ contextType, items, businessId }) => {
  const cache = new Map();
  const sendableIds = items.filter((i) => i.canSend).map((i) => i.recordId);
  if (!sendableIds.length) return cache;

  if (contextType === 'processed_statement') {
    const statements = await ProcessedStatement.find({ _id: { $in: sendableIds }, business: businessId })
      .select('sourceStatement property periodStart')
      .populate('property', 'propertyCode propertyName')
      .lean();
    const stmtMap = new Map(statements.map((s) => [String(s._id), s]));
    const sourceIds = unique(statements.map((s) => s.sourceStatement));
    const sourceMap = sourceIds.length ? await loadStatementsForPdf(sourceIds, businessId) : new Map();

    await batchedSettled(sendableIds, async (id) => {
      const ps = stmtMap.get(String(id));
      const sourceStatementId = String(ps?.sourceStatement || '');
      if (!sourceStatementId) return;
      const source = sourceMap.get(sourceStatementId);
      if (!source) return; // generateStatementPdf would 404 on it
      try {
        const pdfBuffer = await generateStatementPdf(sourceStatementId, businessId, { statement: source });
        const propertyCode = ps?.property?.propertyCode || 'STMT';
        const periodLabel = ps?.periodStart
          ? new Date(ps.periodStart).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }).replace(' ', '-')
          : 'statement';
        cache.set(String(id), [{ filename: `Statement-${propertyCode}-${periodLabel}.pdf`, content: pdfBuffer, contentType: 'application/pdf' }]);
      } catch { /* best-effort */ }
    }, PDF_BATCH_SIZE);
  }

  if (contextType === 'invoice' || contextType === 'penalty_invoice') {
    const itemMap = new Map(items.map((i) => [i.recordId, i]));
    const invoiceMap = await loadInvoicesForPdf(sendableIds, businessId);
    await batchedSettled(sendableIds, async (id) => {
      const invoice = invoiceMap.get(String(id));
      if (!invoice) return;
      try {
        const pdfBuffer = await generateInvoicePdf(id, businessId, { invoice });
        const invoiceNum = itemMap.get(id)?.payload?.invoiceNumber || String(id);
        cache.set(String(id), [{ filename: `Invoice-${invoiceNum}.pdf`, content: pdfBuffer, contentType: 'application/pdf' }]);
      } catch { /* best-effort */ }
    }, PDF_BATCH_SIZE);
  }

  if (contextType === 'receipt') {
    const itemMap = new Map(items.map((i) => [i.recordId, i]));
    const receiptMap = await loadReceiptsForPdf(sendableIds, businessId);
    await batchedSettled(sendableIds, async (id) => {
      const loaded = receiptMap.get(String(id));
      if (!loaded) return;
      try {
        const pdfBuffer = await generateReceiptPdf(id, businessId, loaded);
        const receiptNum = itemMap.get(id)?.payload?.receiptNumber || String(id);
        cache.set(String(id), [{ filename: `Receipt-${receiptNum}.pdf`, content: pdfBuffer, contentType: 'application/pdf' }]);
      } catch { /* best-effort */ }
    }, PDF_BATCH_SIZE);
  }

  if (contextType === 'management_fee_invoice') {
    const statements = await ProcessedStatement.find({ _id: { $in: sendableIds }, business: businessId })
      .populate('landlord', 'landlordName email phoneNumber landlordCode')
      .populate('property', 'propertyName propertyCode commissionPaymentMode')
      .populate('business', COMPANY_PRINT_FIELDS)
      .lean();
    const stmtMap = new Map(statements.map((s) => [String(s._id), s]));

    await batchedSettled(sendableIds, async (id) => {
      const statement = stmtMap.get(String(id));
      if (!statement) return;
      try {
        const pdfBuffer = await generateManagementFeeInvoicePdf(statement);
        const invoiceNo = statement.managementFeeInvoiceNumber || String(id);
        cache.set(String(id), [{ filename: `ManagementFee-${invoiceNo}.pdf`, content: pdfBuffer, contentType: 'application/pdf' }]);
      } catch { /* best-effort */ }
    }, PDF_BATCH_SIZE);
  }

  return cache;
};

export const sendCommunication = async ({ businessId, contextType, channel, templateKey, recordIds = [], profileId = '', customBody = '', customSubject = '' }) => {
  const preview = await previewCommunication({ businessId, contextType, channel, templateKey, recordIds, profileId, customBody, customSubject });
  const results = [];
  const company = preview.company;
  const emailOffReason = channel !== 'email' ? ''
    : !isCompanyEmailEnabled(company) ? `${EMAIL_OFF_MESSAGE} for this company`
      : !isEmailEnabled() ? EMAIL_OFF_MESSAGE : '';

  if (emailOffReason || !preview.senderProfile?.sendingAvailable) {
    const statusReason = emailOffReason || preview.senderProfile?.statusReason || `No active ${channel.toUpperCase()} profile is available for this company.`;
    const failResults = preview.previews.map((item) => ({
      recordId: item.recordId,
      recipientName: item.recipientName,
      status: 'failed',
      messageId: '',
      cost: '',
      message: statusReason,
    }));

    await SmsLog.insertMany(preview.previews.map((item) => ({
      business: businessId,
      channel,
      contextType,
      templateKey,
      templateName: preview.template?.name || '',
      profileName: preview.senderProfile?.name || '',
      provider: preview.senderProfile?.provider || '',
      to: channel === 'sms' ? (item.recipientPhone || '') : (item.recipientEmail || ''),
      recipientName: item.recipientName,
      body: item.body || '',
      subject: item.subject || '',
      status: 'failed',
      error: statusReason,
      recordId: item.recordId,
    }))).catch((err) => console.error('[comms] saving send logs failed:', err?.message || err));

    return {
      ...toPublicCommunicationResult(preview),
      summary: { ...preview.summary, sentCount: 0, failedCount: preview.previews.length },
      results: failResults,
    };
  }

  const template = resolveChannelTemplate({ company, contextType, channel, templateKey });
  const profileResolution = channel === 'sms'
    ? resolveSmsProfile({ company, template, requestedProfileId: profileId })
    : resolveEmailProfile({ company, requestedProfileId: profileId });
  const profile = profileResolution.profile;

  // Pre-generate all PDFs in parallel before entering the send loop
  const attachmentCache = channel === 'email'
    ? await preBuildAttachments({ contextType, items: preview.previews, businessId })
    : new Map();

  // Bulk contexts send one message per contact regardless of how many records they have.
  // Per-record contexts (invoice, receipt, etc.) intentionally send one message per record
  // even if the same tenant appears multiple times — each message has unique content.
  const BULK_CONTEXTS = new Set(['tenant_bulk', 'landlord_bulk']);
  const deduplicateByAddress = BULK_CONTEXTS.has(contextType);
  const seenAddresses = new Set();

  // Process in parallel batches to avoid sequential SMTP delays
  const sendable = preview.previews;
  const pendingLogs = [];

  for (let i = 0; i < sendable.length; i += SEND_BATCH_SIZE) {
    const batch = sendable.slice(i, i + SEND_BATCH_SIZE);

    await Promise.allSettled(batch.map(async (item) => {
      if (!item.canSend) {
        results.push({ recordId: item.recordId, recipientName: item.recipientName, status: 'failed', messageId: '', cost: '', message: item.reason || 'Not sendable.' });
        pendingLogs.push(buildLogEntry({ businessId, channel, contextType, templateKey, preview, profile, item, status: 'failed', error: item.reason || 'Blocked', blocked: true }));
        return;
      }

      const dest = channel === 'sms' ? (item.recipientPhone || '') : (item.recipientEmail || '');
      if (!dest || (deduplicateByAddress && seenAddresses.has(dest))) {
        results.push({ recordId: item.recordId, recipientName: item.recipientName, status: 'failed', messageId: '', cost: '', message: !dest ? 'No recipient address.' : 'Duplicate recipient — skipped.' });
        pendingLogs.push(buildLogEntry({ businessId, channel, contextType, templateKey, preview, profile, item, status: 'failed', error: !dest ? 'No address' : 'Duplicate', blocked: true }));
        return;
      }
      if (deduplicateByAddress) seenAddresses.add(dest);

      try {
        let providerResult = { messageId: '', status: '', cost: '' };

        if (channel === 'sms') {
          providerResult = (await withTimeout(
            dispatchSms({ profile, to: item.recipientPhone, body: item.body }),
            SEND_TIMEOUT_MS,
            item.recipientName
          )) || {};
        } else {
          await withTimeout(
            dispatchEmail({
              profile,
              to: item.recipientEmail,
              subject: item.subject,
              text: item.body,
              html: item.htmlBody,
              attachments: attachmentCache.get(String(item.recordId)) || [],
            }),
            SEND_TIMEOUT_MS,
            item.recipientEmail
          );
        }

        pendingLogs.push(buildLogEntry({ businessId, channel, contextType, templateKey, preview, profile, item, status: 'sent', providerResult }));
        results.push({ recordId: item.recordId, recipientName: item.recipientName, status: 'sent', messageId: providerResult.messageId || '', cost: providerResult.cost || '', message: `${channel.toUpperCase()} sent.` });
      } catch (error) {
        const errMsg = error?.response?.data?.message || error?.message || `Failed to send ${channel.toUpperCase()}.`;
        pendingLogs.push(buildLogEntry({ businessId, channel, contextType, templateKey, preview, profile, item, status: 'failed', error: errMsg }));
        results.push({ recordId: item.recordId, recipientName: item.recipientName, status: 'failed', messageId: '', cost: '', message: errMsg });
      }
    }));
    // saved per batch: if the server restarts mid-job, what already went out is still on record
    // (otherwise a re-send would message those people twice)
    if (pendingLogs.length) {
      await SmsLog.insertMany(pendingLogs.splice(0), { ordered: false })
        .catch((err) => console.error('[comms] saving send logs failed:', err?.message || err));
    }
  }

  const sentCount = results.filter((r) => r.status === 'sent').length;

  return {
    ...toPublicCommunicationResult(preview),
    summary: {
      ...preview.summary,
      sentCount,
      failedCount: results.length - sentCount,
    },
    results,
  };
};

/**
 * Send a one-off SMS to a specific phone number using the company's default SMS profile.
 * Used by modules that compose their own message bodies (e.g. loyalty, alerts).
 */
// contextType + recordId (optional) tie the log to a record, for the "SMS sent" tag on lists.
export const sendAdHocSms = async ({ businessId, phone, body, templateKey = 'adhoc', recipientName = '', contextType = '', recordId = '' } = {}) => {
  if (!phone || !body) return null;
  try {
    const company = await ensureCompany(businessId);
    const profiles = getRawSmsProfiles(company.communication || {});
    const profile = getPrimarySmsProfile(profiles, company.communication?.defaultSmsProfileId || null);
    if (!profile?.enabled) return null;

    const result = await dispatchSms({ profile, to: phone, body });

    await SmsLog.create({
      business: businessId,
      channel: 'sms',
      templateKey,
      to: phone,
      recipientName,
      contextType,
      recordId: recordId ? String(recordId) : '',
      body,
      status: 'sent', // the provider accepted it (it didn't throw); some providers return no id
      providerMessageId: result?.messageId || '',
      providerStatus: result?.status || '',
      costLabel: result?.cost || '',
      provider: profile?.provider || 'generic',
      sentAt: new Date(),
    }).catch(() => {});

    return result;
  } catch (err) {
    console.error('[SMS] sendAdHocSms failed phone=%s template=%s: %s', phone, templateKey, err?.message || err);
    SmsLog.create({
      business: businessId,
      channel: 'sms',
      templateKey,
      to: phone,
      recipientName,
      contextType,
      recordId: recordId ? String(recordId) : '',
      body,
      status: 'failed',
      error: String(err?.message || 'Unknown error').slice(0, 500),
      provider: 'unknown',
      sentAt: new Date(),
    }).catch(() => {});
    return null;
  }
};

/**
 * Send an SMS to a masked/hashed M-Pesa number via Africa's Talking bulk endpoint.
 * Only works when the default SMS profile is Africa's Talking.
 * maskedNumber = raw hashed MSISDN string from Safaricom C2B callback.
 */
export const sendAdHocSmsToMasked = async ({ businessId, maskedNumber, body, templateKey = 'adhoc_masked', recipientName = '' } = {}) => {
  if (!maskedNumber || !body) return null;
  try {
    const company = await ensureCompany(businessId);
    const profiles = getRawSmsProfiles(company.communication || {});
    const profile = getPrimarySmsProfile(profiles, company.communication?.defaultSmsProfileId || null);
    if (!profile?.enabled || safeLower(profile?.provider) !== 'africas_talking') return null;

    const result = await sendSmsViaAfricasTalkingMasked({ profile, maskedNumber, body });

    await SmsLog.create({
      business: businessId,
      channel: 'sms',
      templateKey,
      to: `masked:${maskedNumber}`,
      recipientName,
      body,
      status: 'sent', // 'dispatched' isn't a log status, so these logs used to fail to save
      providerMessageId: result?.messageId || '',
      providerStatus: result?.status || '',
      costLabel: result?.cost || '',
      provider: 'africas_talking',
      sentAt: new Date(),
    }).catch(() => {});

    return result;
  } catch (err) {
    console.error('[SMS] sendAdHocSmsToMasked failed maskedNumber=%s template=%s: %s', maskedNumber, templateKey, err?.message || err);
    if (err?.response?.data) console.error('[SMS] AT error body:', JSON.stringify(err.response.data, null, 2));
    SmsLog.create({
      business: businessId,
      channel: 'sms',
      templateKey,
      to: `masked:${maskedNumber}`,
      recipientName,
      body,
      status: 'failed',
      error: String(err?.message || 'Unknown error').slice(0, 500),
      provider: 'africas_talking',
      sentAt: new Date(),
    }).catch(() => {});
    return null;
  }
};

const NOT_RESENDABLE_ERRORS = ['Duplicate', 'No address', 'Blocked'];

export const resendSmsLog = async ({ businessId, logId }) => {
  const company = await ensureCompany(businessId);
  const profiles = getRawSmsProfiles(company.communication || {});

  // Claim it atomically (failed → pending): a second click or another user finds nothing to claim.
  // Only real SMS send failures qualify — not emails, and not messages that were never attempted
  // (blocked by missing data, no number, or a duplicate recipient that already got its copy).
  const log = await SmsLog.findOneAndUpdate(
    { _id: logId, business: businessId, channel: 'sms', status: 'failed', blocked: { $ne: true }, error: { $nin: NOT_RESENDABLE_ERRORS } },
    { $set: { status: 'pending' } },
    { new: true }
  );
  if (!log) {
    const exists = await SmsLog.exists({ _id: logId, business: businessId });
    if (!exists) throw Object.assign(new Error('SMS log not found.'), { status: 404 });
    throw Object.assign(new Error('Only SMS messages that failed to send can be resent.'), { status: 400 });
  }

  // the profile it was first sent with, if it still exists; otherwise the default
  const profile = profiles.find((p) => p?.enabled && log.profileName && p.name === log.profileName)
    || getPrimarySmsProfile(profiles, company.communication?.defaultSmsProfileId || null);
  if (!profile?.enabled) {
    await SmsLog.updateOne({ _id: log._id }, { $set: { status: 'failed' } });
    throw Object.assign(new Error('No active SMS profile configured.'), { status: 400 });
  }

  try {
    const isMasked = String(log.to || '').startsWith('masked:');
    const result = isMasked
      ? await sendSmsViaAfricasTalkingMasked({ profile, maskedNumber: String(log.to).slice('masked:'.length), body: log.body })
      : await dispatchSms({ profile, to: log.to, body: log.body });

    await SmsLog.updateOne(
      { _id: log._id },
      { $set: { status: 'sent', providerMessageId: result?.messageId || '', providerStatus: result?.status || '',
        costLabel: result?.cost || '', profileName: profile.name || log.profileName, provider: profile?.provider || log.provider, error: '', sentAt: new Date() } }
    );
  } catch (err) {
    await SmsLog.updateOne({ _id: log._id }, { $set: { status: 'failed', error: String(err?.message || 'Resend failed').slice(0, 500) } });
    throw err;
  }

  return { success: true };
};

// Shared by the log list and its CSV export. `typeBase` leaves out the type and status so the
// type dropdown and status counts can show every option for the other filters.
const buildLogFilters = ({ businessId, channel, contextType, status, search, templateKey, from, to }) => {
  const typeBase = { business: businessId };
  if (channel)     typeBase.channel     = channel;
  if (contextType) typeBase.contextType = contextType;
  const fromDate = from ? new Date(`${String(from).slice(0, 10)}T00:00:00.000Z`) : null;
  const toDate   = to ? new Date(`${String(to).slice(0, 10)}T23:59:59.999Z`) : null;
  if ((fromDate && !Number.isNaN(fromDate.getTime())) || (toDate && !Number.isNaN(toDate.getTime()))) {
    typeBase.sentAt = {};
    if (fromDate && !Number.isNaN(fromDate.getTime())) typeBase.sentAt.$gte = fromDate;
    if (toDate && !Number.isNaN(toDate.getTime())) typeBase.sentAt.$lte = toDate;
  }
  if (search) {
    const re = new RegExp(String(search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    typeBase.$or = ['to', 'recipientName', 'subject', 'body', 'templateKey', 'profileName', 'provider', 'contextType'].map((field) => ({ [field]: re }));
  }
  const countBase = templateKey ? { ...typeBase, templateKey } : typeBase;
  const filter = status ? { ...countBase, status } : countBase;
  return { typeBase, countBase, filter };
};

export const getSmsLogs = async ({ businessId, limit = 25, page = 1, channel, contextType, status, search, templateKey, from, to } = {}) => {
  const safeLimit = Math.min(Math.max(Number(limit || 25), 1), 100);
  const safePage  = Math.max(Number(page || 1), 1);
  const skip      = (safePage - 1) * safeLimit;
  const { typeBase, countBase, filter } = buildLogFilters({ businessId, channel, contextType, status, search, templateKey, from, to });

  // status counts follow every filter except the status itself; the type list ignores the type too
  const [logs, total, byStatus, byType] = await Promise.all([
    SmsLog.find(filter).sort({ sentAt: -1, createdAt: -1 }).skip(skip).limit(safeLimit).lean(),
    SmsLog.countDocuments(filter),
    SmsLog.aggregate([{ $match: countBase }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
    SmsLog.aggregate([{ $match: typeBase }, { $group: { _id: '$templateKey', n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 100 }]),
  ]);
  const countOf = (key) => byStatus.find((row) => row._id === key)?.n || 0;
  const [sentCount, failedCount, pendingCount] = ['sent', 'failed', 'pending'].map(countOf);
  const allCount = byStatus.reduce((sum, row) => sum + row.n, 0);

  return {
    logs,
    pagination: { page: safePage, limit: safeLimit, total, pages: Math.max(Math.ceil(total / safeLimit), 1) },
    counts: { all: allCount, sent: sentCount, failed: failedCount, pending: pendingCount },
    types: byType.filter((row) => row._id).map((row) => ({ key: row._id, count: row.n })),
  };
};

export const LOG_EXPORT_LIMIT = 5000;

/** Every log matching the list's filters (newest first, capped), for the CSV export. */
export const exportSmsLogs = async (filters = {}) => {
  const { filter } = buildLogFilters(filters);
  return SmsLog.find(filter)
    .sort({ sentAt: -1, createdAt: -1 })
    .limit(LOG_EXPORT_LIMIT)
    .select('sentAt createdAt channel recipientName to subject body templateKey status error provider profileName costLabel providerMessageId')
    .lean();
};

export const sendTestSms = async ({ businessId, phone, message, profileId = '' } = {}) => {
  const company = await ensureCompany(businessId);
  const profiles = getRawSmsProfiles(company.communication || {});
  const selectedProfile = normalizeText(profileId)
    ? profiles.find((p) => String(p._id) === normalizeText(profileId))
    : getPrimarySmsProfile(profiles, company.communication?.defaultSmsProfileId || null);

  if (!selectedProfile) {
    const error = new Error('No SMS profile configured for this company. Add one in Settings → Communications.');
    error.statusCode = 400;
    throw error;
  }

  const profileStatus = buildSmsProfileStatus({ ...selectedProfile, hasApiKey: Boolean(selectedProfile?.apiKeyEncrypted) });
  if (!profileStatus?.isConfigured || !selectedProfile?.enabled) {
    const error = new Error(profileStatus?.reason || 'SMS profile is not fully configured or is disabled.');
    error.statusCode = 400;
    throw error;
  }

  const normalizedPhone = normalizePhoneNumber(normalizeText(phone), selectedProfile.defaultCountryCode || '+254');
  if (!normalizedPhone) {
    const error = new Error('A valid phone number is required for the test SMS.');
    error.statusCode = 400;
    throw error;
  }

  const testBody = String(message || 'This is a test SMS from Milik PMS. If you received this, your SMS profile is working correctly.').slice(0, 320);
  let providerResult = { messageId: '', status: '', cost: '' };
  let sendStatus = 'sent';
  let sendError = '';

  try {
    providerResult = (await dispatchSms({ profile: selectedProfile, to: normalizedPhone, body: testBody })) || {};
  } catch (err) {
    sendStatus = 'failed';
    sendError = err?.response?.data?.message || err?.message || 'Dispatch failed.';
  }

  await SmsLog.create({
    business: businessId,
    channel: 'sms',
    contextType: 'test',
    templateKey: 'test',
    templateName: 'Test SMS',
    profileName: selectedProfile.name || '',
    provider: selectedProfile.provider || '',
    to: normalizedPhone,
    recipientName: 'Test Recipient',
    body: testBody,
    status: sendStatus,
    providerMessageId: providerResult.messageId || '',
    providerStatus: providerResult.status || '',
    costLabel: providerResult.cost || '',
    error: sendError,
    isTest: true,
  }).catch(() => {});

  if (sendStatus === 'failed') {
    const error = new Error(sendError || 'Test SMS dispatch failed.');
    error.statusCode = 502;
    throw error;
  }

  return {
    success: true,
    to: normalizedPhone,
    messageId: providerResult.messageId || '',
    providerStatus: providerResult.status || '',
    cost: providerResult.cost || '',
    provider: selectedProfile.provider || '',
  };
};

export const sendAdHocEmail = async ({ businessId, to, subject, html, text, bodyText } = {}) => {
  if (!to || !subject || (!html && !text && !bodyText)) return null;
  try {
    const company = await ensureCompany(businessId);
    if (!isCompanyEmailEnabled(company)) return { success: false, skipped: true };
    if (!isEmailEnabled()) return { success: false, skipped: true };
    const profiles = getRawEmailProfiles(company.communication || {});
    const profile  = getPrimaryEmailProfile(profiles, company.communication?.defaultEmailProfileId || null);
    if (!profile?.enabled) throw new Error("No active email profile configured");
    const resolvedHtml = bodyText
      ? buildEmailHtml({ companyName: company.companyName || company.name || 'MILIK', subject, body: bodyText })
      : html;
    await dispatchEmail({ profile, to, subject, html: resolvedHtml, text: text || bodyText });
    SmsLog.create({
      business: businessId,
      channel: 'email',
      templateKey: 'ad_hoc_email',
      to,
      subject: subject || '',
      body: (bodyText || text || html || '').slice(0, 1000),
      status: 'sent',
      sentAt: new Date(),
    }).catch(() => {});
    return { success: true };
  } catch (err) {
    console.error("[Email] sendAdHocEmail failed to=%s subject=%s: %s", to, subject, err?.message || err);
    SmsLog.create({
      business: businessId,
      channel: 'email',
      templateKey: 'ad_hoc_email',
      to,
      subject: subject || '',
      body: (bodyText || text || html || '').slice(0, 1000),
      status: 'failed',
      error: String(err?.message || err).slice(0, 500),
      sentAt: new Date(),
    }).catch(() => {});
    throw err;
  }
};

export const sendTestEmail = async ({ businessId, email, subject, body } = {}) => {
  const company = await ensureCompany(businessId);

  if (!isCompanyEmailEnabled(company)) {
    const error = new Error('Email sending is currently disabled for this company.');
    error.statusCode = 503;
    throw error;
  }

  const profiles = getRawEmailProfiles(company.communication || {});
  const profile  = getPrimaryEmailProfile(profiles, company.communication?.defaultEmailProfileId || null);

  if (!profile?.enabled) {
    const error = new Error('No active email profile configured. Add one in Settings → Communications.');
    error.statusCode = 400;
    throw error;
  }

  const testSubject = String(subject || 'Test Email from Milik PMS').slice(0, 500);
  const testBody    = String(body    || 'This is a test email from Milik PMS. If you received this, your email profile is working correctly.').slice(0, 5000);

  let sendStatus = 'sent';
  let sendError  = '';

  try {
    await dispatchEmail({ profile, to: email, subject: testSubject, text: testBody, html: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#334155">${testBody.replace(/\n/g, '<br>')}</div>` });
  } catch (err) {
    sendStatus = 'failed';
    sendError  = err?.message || 'Dispatch failed.';
  }

  await SmsLog.create({
    business:      businessId,
    channel:       'email',
    contextType:   'test',
    templateKey:   'test',
    templateName:  'Test Email',
    profileName:   profile.name || '',
    provider:      profile.provider || 'smtp',
    to:            email,
    recipientName: 'Test Recipient',
    subject:       testSubject,
    body:          testBody,
    status:        sendStatus,
    error:         sendError,
    isTest:        true,
  }).catch(() => {});

  if (sendStatus === 'failed') {
    const error = new Error(sendError || 'Test email dispatch failed.');
    error.statusCode = 502;
    throw error;
  }

  return { success: true, to: email };
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// A message typed by hand in the Communications compose panel, to one phone number or email address.
// Logged like any other send (not a test), so it stays on the audit trail once it has gone out.
export const sendManualMessage = async ({ businessId, channel, to, subject = '', body } = {}) => {
  const isSms = channel === 'sms';
  const badRequest = (message) => Object.assign(new Error(message), { statusCode: 400, status: 400 });
  if (!isSms && channel !== 'email') throw badRequest('Channel must be sms or email.');
  const text = String(body || '').trim().slice(0, 5000);
  const cleanSubject = normalizeText(subject).slice(0, 500);
  if (!text) throw badRequest('A message is required.');
  if (!isSms && !cleanSubject) throw badRequest('A subject is required.');

  const company = await ensureCompany(businessId);
  const { profile, status: profileStatus } = isSms ? resolveSmsProfile({ company }) : resolveEmailProfile({ company });
  const dest = isSms
    ? normalizePhoneNumber(normalizeText(to), profile?.defaultCountryCode || '+254')
    : safeLower(to);
  if (isSms && !dest) throw badRequest('A valid phone number is required.');
  if (!isSms && !EMAIL_PATTERN.test(dest)) throw badRequest('A valid email address is required.');

  let error = !isSms && !isCompanyEmailEnabled(company) ? `${EMAIL_OFF_MESSAGE} for this company`
    : !isSms && !isEmailEnabled() ? EMAIL_OFF_MESSAGE
      : !profile || !profile.enabled || !profileStatus?.isConfigured
        ? profileStatus?.reason || `No active ${isSms ? 'SMS' : 'email'} profile is set up. Add one in Settings → Communications.`
        : '';
  let providerResult = {};
  if (!error) {
    try {
      providerResult = isSms
        ? (await withTimeout(dispatchSms({ profile, to: dest, body: text }), SEND_TIMEOUT_MS, dest)) || {}
        : (await withTimeout(dispatchEmail({
          profile, to: dest, subject: cleanSubject, text,
          html: buildEmailHtml({ companyName: company.companyName || company.name || 'MILIK', subject: cleanSubject, body: text }),
        }), SEND_TIMEOUT_MS, dest)) || {};
    } catch (err) {
      error = err?.response?.data?.message || err?.message || `Failed to send ${isSms ? 'SMS' : 'email'}.`;
    }
  }

  const status = error ? 'failed' : 'sent';
  await SmsLog.create({
    business: businessId,
    channel,
    contextType: 'manual',
    templateKey: 'manual',
    templateName: 'Manual message',
    profileName: profile?.name || '',
    provider: profile?.provider || (isSms ? '' : 'smtp'),
    to: dest,
    body: text,
    subject: isSms ? '' : cleanSubject,
    status,
    error: String(error).slice(0, 500),
    providerMessageId: providerResult.messageId || '',
    providerStatus: providerResult.status || '',
    costLabel: providerResult.cost || '',
    isTest: false,
  }).catch((err) => console.error('[comms] saving manual send log failed:', err?.message || err));

  const sent = status === 'sent' ? 1 : 0;
  return {
    channel,
    summary: { totalRecipients: 1, sendableCount: 1, blockedCount: 0, sentCount: sent, failedCount: 1 - sent },
    results: [{
      recordId: '', recipientName: dest, status,
      messageId: providerResult.messageId || '', cost: providerResult.cost || '',
      message: error || `${isSms ? 'SMS' : 'Email'} sent.`,
    }],
  };
};
