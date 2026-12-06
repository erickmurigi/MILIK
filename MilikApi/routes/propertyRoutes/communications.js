import express from 'express';
import mongoose from 'mongoose';
import SmsLog from '../../models/SmsLog.js';
import { verifyUser, requireCompanyPermission } from '../../controllers/verifyToken.js';
import {
  getCommunicationTemplates,
  deleteSmsLogController,
  getSmsLogsController,
  resendSmsLogController,
  getEmailLogsController,
  exportSmsLogsController,
  exportEmailLogsController,
  previewCommunicationController,
  sendCommunicationController,
  sendTestSmsController,
  sendTestEmailController,
  sendManualMessageController,
  getCommunicationJobStatusController,
} from '../../controllers/propertyController/communications.js';

const router = express.Router();
// Preview/send/job-status cover both SMS and email from one endpoint, keyed by req.body/query.channel —
// resolve the right resource ('sms' vs 'email') per request instead of hardcoding one.
const canCommunicate = (action) => (req, res, next) => {
  const channel = String(req.body?.channel || req.query?.channel || 'sms').toLowerCase() === 'email' ? 'email' : 'sms';
  return requireCompanyPermission(channel, action, null)(req, res, next);
};
const canSms = (action) => requireCompanyPermission('sms', action, null);
const canEmail = (action) => requireCompanyPermission('email', action, null);
// GET /sms-logs?channel=email lists email logs, so the channel asked for decides the permission.
const canLogsOf = (action) => (req, res, next) => (
  String(req.query?.channel || '').toLowerCase() === 'email' ? canEmail(action) : canSms(action)
)(req, res, next);
// /sms-logs/:id serves both channels: an email entry needs the email permission.
const canLogEntry = (action) => async (req, res, next) => {
  try {
    const { id } = req.params;
    const log = mongoose.Types.ObjectId.isValid(id) ? await SmsLog.findById(id).select('channel').lean() : null;
    return (log?.channel === 'email' ? canEmail(action) : canSms(action))(req, res, next);
  } catch (error) {
    return next(error);
  }
};

router.get('/templates', verifyUser, canCommunicate('view'), getCommunicationTemplates);
router.post('/preview', verifyUser, canCommunicate('view'), previewCommunicationController);
router.post('/send', verifyUser, canCommunicate('send'), sendCommunicationController);
router.get('/jobs/:jobId', verifyUser, canCommunicate('view'), getCommunicationJobStatusController);
router.get('/sms-logs', verifyUser, canLogsOf('view'), getSmsLogsController);
router.get('/sms-logs/export', verifyUser, canSms('view'), exportSmsLogsController);
router.delete('/sms-logs/:id', verifyUser, canLogEntry('manage'), deleteSmsLogController);
router.post('/sms-logs/:id/resend', verifyUser, canSms('send'), resendSmsLogController);
router.post('/test-sms', verifyUser, canSms('manage'), sendTestSmsController);
router.post('/send-manual', verifyUser, canCommunicate('send'), sendManualMessageController);
router.get('/email-logs', verifyUser, canEmail('view'), getEmailLogsController);
router.get('/email-logs/export', verifyUser, canEmail('view'), exportEmailLogsController);
router.post('/test-email', verifyUser, canEmail('manage'), sendTestEmailController);

export default router;
