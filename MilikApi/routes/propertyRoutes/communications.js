import express from 'express';
import { verifyUser, requireCompanyPermission } from '../../controllers/verifyToken.js';
import {
  getCommunicationTemplates,
  deleteSmsLogController,
  getSmsLogsController,
  resendSmsLogController,
  getEmailLogsController,
  previewCommunicationController,
  sendCommunicationController,
  sendTestSmsController,
  sendTestEmailController,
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

router.get('/templates', verifyUser, canCommunicate('view'), getCommunicationTemplates);
router.post('/preview', verifyUser, canCommunicate('view'), previewCommunicationController);
router.post('/send', verifyUser, canCommunicate('send'), sendCommunicationController);
router.get('/jobs/:jobId', verifyUser, canCommunicate('view'), getCommunicationJobStatusController);
router.get('/sms-logs', verifyUser, canSms('view'), getSmsLogsController);
router.delete('/sms-logs/:id', verifyUser, canSms('manage'), deleteSmsLogController);
router.post('/sms-logs/:id/resend', verifyUser, canSms('send'), resendSmsLogController);
router.post('/test-sms', verifyUser, canSms('manage'), sendTestSmsController);
router.get('/email-logs', verifyUser, canEmail('view'), getEmailLogsController);
router.post('/test-email', verifyUser, canEmail('manage'), sendTestEmailController);

export default router;
