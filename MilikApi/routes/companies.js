import express from 'express';
import { validateRequest } from '../utils/validateRequest.js';
import {
  createCompanySchema,
  testCompanyEmailProfileSchema,
  updateCompanySchema,
} from '../utils/validationSchemas.js';
import {
  createCompany,
  deleteCompany,
  getAccessibleCompanies,
  getAllCompanies,
  getCompany,
  testCompanyEmailProfile,
  toggleCompanyLock,
  updateCompany,
} from '../controllers/company.js';
import {
  downloadCompanyBackup,
  getCompanyResetPreview,
  getLatestCompanyReset,
  retryCompanyDataReset,
  startCompanyDataReset,
} from '../controllers/companyDataReset.js';
import { verifyUser, verifySuperAdmin } from '../controllers/verifyToken.js';
import { requireStepUp } from '../services/adminTwoFactorService.js';
import Company from '../models/Company.js';
import { logAuditEvent } from '../utils/auditLogger.js';

const router = express.Router();

// A backup is a full copy of a client's records, so it needs the authenticator and is audited.
// ?preflight=1 only answers the step-up check as JSON: the download itself is a blob, which the
// client's STEP_UP interceptor can't read, so the UI calls this first and then downloads.
const auditBackupDownload = (req, res, next) => {
  if (req.query.preflight) return res.json({ ok: true });
  res.once('finish', () => {
    if (res.statusCode !== 200) return;
    Company.findById(req.params.id).select('companyName').lean()
      .then((company) => logAuditEvent({
        req,
        company: req.params.id,
        action: 'company.backup_downloaded',
        category: 'company',
        severity: 'critical',
        targetType: 'Company',
        targetId: req.params.id,
        targetName: company?.companyName || '',
        message: `Downloaded a data backup of ${company?.companyName || 'the company'} (${String(req.query.scope || 'transactions')})`,
        metadata: { scope: String(req.query.scope || 'transactions') },
      }))
      .catch((err) => console.error('[companies] backup audit failed:', err?.message || err));
  });
  next();
};

router.get('/accessible', verifyUser, getAccessibleCompanies);
router.post('/', verifyUser, validateRequest(createCompanySchema), createCompany);
router.get('/', verifyUser, getAllCompanies);
router.post('/:id/email-profiles/test', verifyUser, validateRequest(testCompanyEmailProfileSchema), testCompanyEmailProfile);
router.get('/:id', verifyUser, getCompany);

// Setup checklist: mark Payments / Email-SMS as not needed (or needed again) for one company.
const SETUP_ITEMS = { payments: 'Payments', messaging: 'Email/SMS' };
router.patch('/:id/setup-not-needed', verifySuperAdmin, async (req, res, next) => {
  try {
    const $set = {};
    for (const key of Object.keys(SETUP_ITEMS)) {
      if (typeof req.body?.[key] === 'boolean') $set[`setupNotNeeded.${key}`] = req.body[key];
    }
    if (!Object.keys($set).length) return res.status(400).json({ message: 'Nothing to change' });
    // updateOne, not .save(): a partly-selected Company must never go through its validate normalizer
    const company = await Company.findByIdAndUpdate(req.params.id, { $set }, { new: true })
      .select('companyName setupNotNeeded').lean();
    if (!company) return res.status(404).json({ message: 'Company not found' });
    const changed = Object.entries($set).map(([path, on]) => `${SETUP_ITEMS[path.split('.')[1]]} ${on ? 'not needed' : 'needed'}`);
    await logAuditEvent({
      req,
      company: company._id,
      action: 'company.setup_checklist',
      category: 'company',
      severity: 'info',
      targetType: 'Company',
      targetId: company._id,
      targetName: company.companyName,
      message: `Setup checklist for ${company.companyName}: ${changed.join(', ')}`,
      metadata: { setupNotNeeded: company.setupNotNeeded },
    });
    res.json({ _id: company._id, setupNotNeeded: company.setupNotNeeded });
  } catch (err) {
    next(err);
  }
});
router.put('/:id', verifyUser, validateRequest(updateCompanySchema), updateCompany);
router.patch('/:id/toggle-lock', verifySuperAdmin, requireStepUp, toggleCompanyLock);
router.delete('/:id', verifySuperAdmin, requireStepUp, deleteCompany);
router.get('/:id/data-reset/preview', verifySuperAdmin, getCompanyResetPreview);
router.get('/:id/data-reset/backup', verifySuperAdmin, requireStepUp, auditBackupDownload, downloadCompanyBackup);
router.get('/:id/data-reset/latest', verifySuperAdmin, getLatestCompanyReset);
router.post('/:id/data-reset', verifySuperAdmin, requireStepUp, startCompanyDataReset);
router.post('/:id/data-reset/:jobId/retry', verifySuperAdmin, requireStepUp, retryCompanyDataReset);

export default router;
