import mongoose from 'mongoose';
import { createError } from '../../utils/error.js';
import { hasCompanyActionPermission } from '../../utils/permissionControl.js';
import { resolveBusinessId } from '../../utils/requestContext.js';
import {
  getAvailableTemplates,
  getCommunicationPermissionTarget,
  getSmsLogs,
  exportSmsLogs,
  LOG_EXPORT_LIMIT,
  resendSmsLog,
  previewCommunication,
  toPublicCommunicationResult,
  sendCommunication,
  sendTestSms,
  sendTestEmail,
  sendManualMessage,
} from '../../services/communicationService.js';
import SmsLog from '../../models/SmsLog.js';
import Tenant from '../../models/Tenant.js';
import TenantInvoice from '../../models/TenantInvoice.js';
import RentPayment from '../../models/RentPayment.js';
import MeterReading from '../../models/MeterReading.js';
import ProcessedStatement from '../../models/ProcessedStatement.js';
import PaymentVoucher from '../../models/PaymentVoucher.js';
import { parsePagination } from '../../utils/pagination.js';
import { enqueueJob, registerJob, jobStatusHandler } from '../../services/jobQueue.js';
import { filterRecordIdsInScope } from '../../utils/propertyScope.js';

// Property-level access: a user limited to selected properties only messages tenants/landlords (and
// documents) on those properties — anything else in recordIds is dropped before preview/send.
const PMS_RECIPIENT_MODELS = {
  tenant_bulk: Tenant,
  landlord_bulk: 'landlord',
  processed_statement: ProcessedStatement,
  management_fee_invoice: ProcessedStatement,
  receipt: RentPayment,
  invoice: TenantInvoice,
  penalty_invoice: TenantInvoice,
  meter_reading: MeterReading,
  landlord_payment: PaymentVoucher,
};
const scopeRecipientIds = async (req, contextType, recordIds) => {
  const Model = PMS_RECIPIENT_MODELS[contextType];
  return Model ? filterRecordIdsInScope(req, Model, recordIds) : recordIds;
};

// Bulk sends run as a background job. attempts: 1 and no re-run on stall: a retry would re-send to
// recipients who already got the message. Per-recipient outcomes land in the communication logs.
const BULK_SEND_JOB = 'communications.bulkSend';
registerJob(BULK_SEND_JOB, async (args) => {
  const result = await sendCommunication(args);
  return { summary: result?.summary ?? null };
}, { attempts: 1, rerunOnStall: false, concurrency: 2 });


// Per preview/send. Background jobs run one send at a time per worker, so this bounds a job's length.
export const maxRecipientsPerSend = () => Number(process.env.COMMS_MAX_RECIPIENTS_PER_SEND) || 2000;
const assertRecipientCap = (recordIds) => {
  const max = maxRecipientsPerSend();
  if (recordIds.length > max) {
    throw createError(400, `Up to ${max.toLocaleString('en-US')} recipients per send — split it into smaller groups.`);
  }
};

const ensurePermission = ({ req, businessId, contextType, action = 'view' }) => {
  const target = getCommunicationPermissionTarget(contextType);
  if (!target) {
    throw createError(400, 'Unsupported communication context.');
  }

  const allowed = hasCompanyActionPermission({
    user: req.user,
    company: businessId,
    moduleKey: target.moduleKey,
    resource: target.resource,
    action,
  });

  if (!allowed) {
    throw createError(403, `Permission denied for ${target.resource}.${action}`);
  }

  return target;
};

export const getCommunicationTemplates = async (req, res, next) => {
  try {
    const businessId = resolveBusinessId(req);
    const contextType = String(req.query?.contextType || '').trim();

    if (!businessId) {
      return next(createError(400, 'Business is required for communication templates.'));
    }
    if (!contextType) {
      return next(createError(400, 'Communication context is required.'));
    }

    ensurePermission({ req, businessId, contextType, action: 'view' });
    const result = await getAvailableTemplates({ businessId, contextType });
    return res.status(200).json(result);
  } catch (error) {
    return next(error);
  }
};

export const previewCommunicationController = async (req, res, next) => {
  try {
    const businessId = resolveBusinessId(req);
    const contextType = String(req.body?.contextType || '').trim();
    const channel = String(req.body?.channel || '').trim().toLowerCase();
    const templateKey = String(req.body?.templateKey || '').trim();
    const profileId = String(req.body?.profileId || '').trim();
    const recordIds = await scopeRecipientIds(req, contextType, Array.isArray(req.body?.recordIds) ? req.body.recordIds : []);

    if (!businessId) {
      return next(createError(400, 'Business is required before previewing communication.'));
    }
    if (!contextType || !channel || !templateKey) {
      return next(createError(400, 'Context, channel and template are required before previewing communication.'));
    }

    ensurePermission({ req, businessId, contextType, action: 'view' });
    assertRecipientCap(recordIds);

    const customBody = String(req.body?.customBody || '').trim();
    const customSubject = String(req.body?.customSubject || '').trim();

    const result = await previewCommunication({
      businessId,
      contextType,
      channel,
      templateKey,
      recordIds,
      profileId,
      customBody,
      customSubject,
    });

    return res.status(200).json(toPublicCommunicationResult(result));
  } catch (error) {
    return next(error);
  }
};

// For bulk sends (> this threshold), respond 202 immediately and process in background.
// Small sends stay synchronous so the frontend gets instant results.
const BACKGROUND_THRESHOLD = 10;

export const sendCommunicationController = async (req, res, next) => {
  try {
    const businessId = resolveBusinessId(req);
    const contextType = String(req.body?.contextType || '').trim();
    const channel = String(req.body?.channel || '').trim().toLowerCase();
    const templateKey = String(req.body?.templateKey || '').trim();
    const profileId = String(req.body?.profileId || '').trim();
    const recordIds = await scopeRecipientIds(req, contextType, Array.isArray(req.body?.recordIds) ? req.body.recordIds : []);

    if (!businessId) {
      return next(createError(400, 'Business is required before sending communication.'));
    }
    if (!contextType || !channel || !templateKey) {
      return next(createError(400, 'Context, channel and template are required before sending communication.'));
    }

    ensurePermission({ req, businessId, contextType, action: 'send' });
    assertRecipientCap(recordIds);

    const customBody    = String(req.body?.customBody    || '').trim();
    const customSubject = String(req.body?.customSubject || '').trim();

    const args = { businessId, contextType, channel, templateKey, recordIds, profileId, customBody, customSubject };

    if (recordIds.length > BACKGROUND_THRESHOLD) {
      // Respond immediately — results land in the communication logs
      const jobId = await enqueueJob(BULK_SEND_JOB, args, { businessId });
      return res.status(202).json({
        queued: true,
        jobId,
        count: recordIds.length,
        message: `Sending ${channel.toUpperCase()} to ${recordIds.length} recipients in the background. Check the communication log for delivery status.`,
      });
    }

    const result = await sendCommunication(args);
    return res.status(200).json(result);
  } catch (error) {
    return next(error);
  }
};

// Filters shared by the SMS/email log list and its CSV export.
const readLogFilters = (req, channel) => {
  const q = req.query || {};
  const text = (key) => String(q[key] || '').trim() || undefined;
  return {
    channel: channel || text('channel'),
    contextType: text('contextType'),
    status: text('status'),
    search: text('search'),
    templateKey: text('templateKey'),
    from: text('from'),
    to: text('to'),
  };
};

const logsController = (channel) => async (req, res, next) => {
  try {
    const businessId = resolveBusinessId(req);
    if (!businessId) return next(createError(400, 'Business is required.'));
    const { page, limit } = parsePagination(req, { defaultLimit: 25, maxLimit: 100 });
    const filters = readLogFilters(req, channel);
    // no channel = both, but only for someone who may see email logs too (the route checked SMS)
    if (!filters.channel && !hasCompanyActionPermission({ user: req.user, company: businessId, resource: 'email', action: 'view' })) {
      filters.channel = 'sms';
    }
    const result = await getSmsLogs({ businessId, limit, page, ...filters });
    return res.status(200).json(result);
  } catch (error) {
    return next(error);
  }
};

const csvCell = (value) => {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

const exportController = (channel) => async (req, res, next) => {
  try {
    const businessId = resolveBusinessId(req);
    if (!businessId) return next(createError(400, 'Business is required.'));
    const filters = readLogFilters(req, channel);
    const rows = await exportSmsLogs({ businessId, ...filters });
    const isEmail = filters.channel === 'email';
    const header = ['Sent at', 'Recipient', isEmail ? 'Email' : 'Phone', ...(isEmail ? ['Subject'] : []), 'Message', 'Type', 'Status', 'Error', 'Provider', 'Cost', 'Message ID'];
    const lines = rows.map((log) => [
      new Date(log.sentAt || log.createdAt).toISOString().replace('T', ' ').slice(0, 19),
      log.recipientName, log.to, ...(isEmail ? [log.subject] : []), log.body, log.templateKey, log.status, log.error,
      log.profileName || log.provider, log.costLabel, log.providerMessageId,
    ].map(csvCell).join(','));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${isEmail ? 'email' : 'sms'}-log-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.setHeader('X-Export-Truncated', rows.length >= LOG_EXPORT_LIMIT ? '1' : '0');
    // the byte-order mark makes Excel read the file as UTF-8
    return res.status(200).send(`﻿${[header.join(','), ...lines].join('\r\n')}`);
  } catch (error) {
    return next(error);
  }
};

export const getSmsLogsController = logsController(null);
export const exportSmsLogsController = exportController('sms');
export const exportEmailLogsController = exportController('email');

export const deleteSmsLogController = async (req, res, next) => {
  try {
    const businessId = resolveBusinessId(req);
    if (!businessId) return next(createError(400, 'Business is required.'));

    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return next(createError(400, 'Invalid log ID.'));

    const log = await SmsLog.findOne({ _id: id, business: businessId }).lean();
    if (!log) return next(createError(404, 'SMS log not found.'));

    if (log.status === 'sent' && !log.isTest) {
      return next(createError(400, 'Sent messages cannot be deleted — they form part of the communication audit trail.'));
    }

    await SmsLog.deleteOne({ _id: id });
    return res.status(200).json({ success: true, message: 'Log entry deleted.' });
  } catch (error) {
    return next(error);
  }
};

export const resendSmsLogController = async (req, res, next) => {
  try {
    const businessId = resolveBusinessId(req);
    if (!businessId) return next(createError(400, 'Business is required.'));

    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return next(createError(400, 'Invalid log ID.'));

    await resendSmsLog({ businessId, logId: id });
    return res.status(200).json({ success: true, message: 'SMS resent successfully.' });
  } catch (error) {
    return next(createError(error.status || 500, error.message || 'Failed to resend SMS.'));
  }
};

export const sendTestSmsController = async (req, res, next) => {
  try {
    const businessId = resolveBusinessId(req);
    if (!businessId) return next(createError(400, 'Business is required.'));

    const phone = String(req.body?.phone || '').trim();
    const message = String(req.body?.message || '').trim();
    const profileId = String(req.body?.profileId || '').trim();

    if (!phone) return next(createError(400, 'A phone number is required for the test SMS.'));

    const result = await sendTestSms({ businessId, phone, message, profileId });
    return res.status(200).json(result);
  } catch (error) {
    return next(error);
  }
};

export const sendTestEmailController = async (req, res, next) => {
  try {
    const businessId = resolveBusinessId(req);
    if (!businessId) return next(createError(400, 'Business is required.'));

    const email   = String(req.body?.email   || '').trim();
    const subject = String(req.body?.subject || '').trim();
    const body    = String(req.body?.body    || '').trim();

    if (!email)   return next(createError(400, 'An email address is required.'));
    if (!subject) return next(createError(400, 'A subject is required.'));

    const result = await sendTestEmail({ businessId, email, subject, body });
    return res.status(200).json(result);
  } catch (error) {
    return next(error);
  }
};

export const getEmailLogsController = logsController('email');

// POST /communications/send-manual — one hand-typed SMS/email from the compose panel; logged as a real send.
export const sendManualMessageController = async (req, res, next) => {
  try {
    const businessId = resolveBusinessId(req);
    if (!businessId) return next(createError(400, 'Business is required.'));
    const channel = String(req.body?.channel || '').trim().toLowerCase();
    const result = await sendManualMessage({
      businessId,
      channel,
      to: String(req.body?.to || '').trim(),
      subject: String(req.body?.subject || ''),
      body: String(req.body?.body || ''),
    });
    return res.status(200).json(result);
  } catch (error) {
    return next(error);
  }
};

// GET /communications/jobs/:jobId — status of a background job enqueued for the caller's business.
export const getCommunicationJobStatusController = jobStatusHandler(resolveBusinessId);
