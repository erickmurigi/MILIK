import express from 'express';
import { verifyUser, requireCompanyModule, requireCompanyPermission } from '../../../controllers/verifyToken.js';
import HRPayrollPeriod from '../models/HRPayrollPeriod.js';
import HRPayslip from '../models/HRPayslip.js';
import HREmployee from '../models/HREmployee.js';
import { resolveCompanyId, currentUserId, parsePage, parseLimit } from '../services/hrScope.js';
import { computeStatutory, cfgFromDoc } from '../services/hrStatutory.js';
import HRStatutoryConfig from '../models/HRStatutoryConfig.js';
import { postPayrollGLJournals, resolvePayrollAccounts, reversePayrollGLJournals } from '../services/hrPayrollGLService.js';
import { isSystemAdminUser } from '../../../utils/permissionControl.js';
import { logAuditEvent } from '../../../utils/auditLogger.js';
import { enforceDifferentApprover } from '../../../utils/approvalControls.js';
import {
  payrollChargesByEmployee, addShortageDeductions, postPayrollShortageRecoveries, reversePayrollShortageRecoveries,
} from '../../inventory/services/tillShortages.js';

// Till shortages charged to staff and set to come off salary: cleared against the deduction once the run
// is approved (inventory services/tillShortages.js). Never fails the approval: problems are reported.
const recoverTillShortages = async (period, companyId, userId) => {
  try {
    const { otherDeductionsPayable } = await resolvePayrollAccounts(companyId);
    const { problems } = await postPayrollShortageRecoveries({ period, companyId, userId, deductionsAccount: otherDeductionsPayable });
    return problems.length ? ` Till shortages not cleared: ${problems.join('; ')}` : '';
  } catch (err) {
    return ` Till shortages not cleared: ${err.message}`;
  }
};

const router = express.Router();
router.use(verifyUser, requireCompanyModule('hr'));
const can = (action) => requireCompanyPermission('hrPayroll', action, 'hr');

// ── Helper ───────────────────────────────────────────────────────────────────
function buildPayslip(emp, periodId, companyId, userId, cfg) {
  const basic = Math.max(0, Number(emp.basicSalary) || 0);

  const components = emp.salaryComponents || [];

  // Pass 1: resolve fixed allowances + percentage-of-basic allowances
  const allowances = components
    .filter((c) => c.type === 'Allowance')
    .map((c) => ({
      name: c.name,
      amount: c.isPercentage && c.percentageBase !== 'Gross'
        ? Math.round((basic * Number(c.amount)) / 100)
        : c.isPercentage ? null  // percentage-of-gross: resolved in pass 2
        : Math.round(Number(c.amount)),
      _raw: Number(c.amount),
      _pctGross: c.isPercentage && c.percentageBase === 'Gross',
    }));

  // Preliminary gross from non-pending allowances (for resolving % of gross)
  const grossPrelim = basic + allowances.reduce((s, a) => s + (a.amount ?? 0), 0);

  const allowancesResolved = allowances.map(({ name, amount, _raw, _pctGross }) => ({
    name,
    amount: _pctGross ? Math.round((grossPrelim * _raw) / 100) : amount,
  }));

  const gross = basic + allowancesResolved.reduce((s, a) => s + a.amount, 0);

  const { paye, nhif, nssf, ahl } = computeStatutory(gross, cfg);

  const otherDeductions = components
    .filter((c) => c.type === 'Deduction')
    .map((c) => ({
      name: c.name,
      amount: c.isPercentage
        ? Math.round(((c.percentageBase === 'Basic' ? basic : gross) * Number(c.amount)) / 100)
        : Math.round(Number(c.amount)),
    }));

  const totalDeductions = paye + nhif + nssf + ahl + otherDeductions.reduce((s, d) => s + d.amount, 0);
  const netSalary = Math.max(0, gross - totalDeductions);

  return {
    company: companyId,
    payrollPeriod: periodId,
    employee: emp._id,
    snapshot: {
      name: `${emp.surname} ${emp.otherNames}`,
      employeeNumber: emp.employeeNumber || '',
      department: emp.department?.name || '',
      designation: emp.designation?.name || '',
      kraPin: emp.kraPin || '',
      nhifNo: emp.nhifNo || '',
      nssfNo: emp.nssfNo || '',
      paymentMethod: emp.paymentMethod || '',
      bankName: emp.bankName || '',
      bankAccountNumber: emp.bankAccountNumber || '',
      bankBranch: emp.bankBranch || '',
      mpesaNumber: emp.mpesaNumber || '',
    },
    basicSalary: basic,
    allowances: allowancesResolved,
    grossSalary: gross,
    paye,
    nhif,
    nssf,
    ahl,
    otherDeductions,
    totalDeductions,
    netSalary,
    status: 'Draft',
    createdBy: userId,
  };
}

function sumPayslips(slips) {
  return slips.reduce(
    (acc, p) => ({
      employeeCount:        acc.employeeCount + 1,
      totalBasic:           acc.totalBasic + p.basicSalary,
      totalGross:           acc.totalGross + p.grossSalary,
      totalPAYE:            acc.totalPAYE + p.paye,
      totalNHIF:            acc.totalNHIF + p.nhif,
      totalNSSF:            acc.totalNSSF + p.nssf,
      totalAHL:             acc.totalAHL + p.ahl,
      totalOtherDeductions: acc.totalOtherDeductions + (p.otherDeductions || []).reduce((s, d) => s + d.amount, 0),
      totalDeductions:      acc.totalDeductions + p.totalDeductions,
      totalNet:             acc.totalNet + p.netSalary,
    }),
    { employeeCount: 0, totalBasic: 0, totalGross: 0, totalPAYE: 0, totalNHIF: 0, totalNSSF: 0, totalAHL: 0, totalOtherDeductions: 0, totalDeductions: 0, totalNet: 0 }
  );
}

// ── Payroll Periods ───────────────────────────────────────────────────────────

// GET /api/hr/payroll/periods
router.get('/periods', verifyUser, can('view'), async (req, res) => {
  try {
    const companyId = resolveCompanyId(req);
    const { page, limit, year, status } = req.query;
    const safePage  = parsePage(page);
    const safeLimit = parseLimit(limit, 20);

    const filter = { company: companyId };
    if (year)   filter.year   = Number(year);
    if (status) filter.status = status;

    const [periods, total] = await Promise.all([
      HRPayrollPeriod.find(filter)
        .sort({ year: -1, month: -1 })
        .skip((safePage - 1) * safeLimit)
        .limit(safeLimit)
        .lean(),
      HRPayrollPeriod.countDocuments(filter),
    ]);

    res.json({ periods, total, totalPages: Math.ceil(total / safeLimit), currentPage: safePage });
  } catch (err) {
    res.status(err.status || 500).json({ message: err.message });
  }
});

// POST /api/hr/payroll/periods — no separate "create" grant for this resource; creating a period is
// part of the same "Run payroll" capability as actually running it.
router.post('/periods', verifyUser, can('run'), async (req, res) => {
  try {
    const companyId = resolveCompanyId(req);
    const { month, year, notes } = req.body;

    if (!month || !year) return res.status(400).json({ message: 'Month and year are required' });
    if (month < 1 || month > 12) return res.status(400).json({ message: 'Invalid month' });

    const existing = await HRPayrollPeriod.findOne({ company: companyId, month, year }).lean();
    if (existing) return res.status(409).json({ message: `Payroll period for this month already exists (${existing.label})` });

    const period = new HRPayrollPeriod({ company: companyId, month, year, notes, createdBy: currentUserId(req) });
    await period.save();
    res.status(201).json(period);
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ message: 'Payroll period already exists for this month' });
    res.status(err.status || 500).json({ message: err.message });
  }
});

// GET /api/hr/payroll/periods/:id
router.get('/periods/:id', verifyUser, can('view'), async (req, res) => {
  try {
    const companyId = resolveCompanyId(req);
    const period = await HRPayrollPeriod.findOne({ _id: req.params.id, company: companyId }).lean();
    if (!period) return res.status(404).json({ message: 'Payroll period not found' });
    res.json(period);
  } catch (err) {
    res.status(err.status || 500).json({ message: err.message });
  }
});

// POST /api/hr/payroll/periods/:id/run  — calculate and create payslips
router.post('/periods/:id/run', verifyUser, can('run'), async (req, res) => {
  try {
    const companyId = resolveCompanyId(req);
    const userId    = currentUserId(req);
    const period = await HRPayrollPeriod.findOne({ _id: req.params.id, company: companyId });
    if (!period) return res.status(404).json({ message: 'Payroll period not found' });
    if (['Approved', 'Paid', 'Closed'].includes(period.status)) {
      return res.status(400).json({ message: `Cannot re-run a ${period.status} payroll period` });
    }

    period.status = 'Processing';
    await period.save();

    // Fetch statutory config and employees in parallel
    const [cfgDoc, employees] = await Promise.all([
      HRStatutoryConfig.findOne({ company: companyId }).lean(),
      HREmployee.find({ company: companyId, status: { $ne: 'Terminated' } })
        .populate('department', 'name')
        .populate('designation', 'name')
        .lean(),
    ]);
    const cfg = cfgFromDoc(cfgDoc);

    // Delete existing Draft payslips for this period
    await HRPayslip.deleteMany({ payrollPeriod: period._id, status: 'Draft' });

    // Build and insert payslips (with any till shortage the employee is paying back from salary)
    const shortages = await payrollChargesByEmployee(companyId, { periodId: period._id });
    const payslipDocs = employees.map((emp) => addShortageDeductions(buildPayslip(emp, period._id, companyId, userId, cfg), shortages.get(String(emp._id))));
    if (payslipDocs.length > 0) {
      await HRPayslip.insertMany(payslipDocs, { ordered: false });
    }

    // Compute totals from DB to account for any partial insertMany failures
    const inserted = await HRPayslip.find({ payrollPeriod: period._id, company: companyId }).lean();
    const totals = sumPayslips(inserted);
    Object.assign(period, totals, { status: 'Draft', updatedBy: userId });
    await period.save();

    res.json({ message: `Payroll run complete — ${payslipDocs.length} payslip(s) generated`, period });
  } catch (err) {
    res.status(err.status || 500).json({ message: err.message });
  }
});

// PATCH /api/hr/payroll/periods/:id/approve
router.patch('/periods/:id/approve', verifyUser, can('approve'), async (req, res) => {
  try {
    const companyId = resolveCompanyId(req);
    const userId    = currentUserId(req);
    const period = await HRPayrollPeriod.findOne({ _id: req.params.id, company: companyId });
    if (!period) return res.status(404).json({ message: 'Payroll period not found' });
    if (period.status !== 'Draft') return res.status(400).json({ message: `Period is ${period.status} — cannot approve` });
    if (period.employeeCount === 0) return res.status(400).json({ message: 'Run payroll first before approving' });

    // Whoever opened or ran/adjusted this period prepared it, so someone else must approve it.
    const selfApproval = await enforceDifferentApprover({
      req,
      companyId,
      approverId: userId,
      preparerIds: [period.createdBy, period.updatedBy],
      documentLabel: 'payroll',
      targetType: 'HRPayrollPeriod',
      targetId: period._id,
      targetName: period.label || '',
    });

    // Pre-validate GL accounts before committing the approval — fail early with a clear message
    try {
      await resolvePayrollAccounts(companyId);
    } catch (accountErr) {
      return res.status(400).json({
        message: `Cannot approve payroll — ${accountErr.message}`,
      });
    }

    period.status     = 'Approved';
    period.approvedBy = userId;
    period.approvedAt = new Date();
    period.updatedBy  = userId;
    await period.save();

    await HRPayslip.updateMany({ payrollPeriod: period._id, status: 'Draft' }, { $set: { status: 'Approved', updatedBy: userId } });

    // Post GL — accounts are confirmed to exist so failures here are DB-level errors
    try {
      const { entryCount, alreadyPosted } = await postPayrollGLJournals(period, companyId, userId);
      period.glPosted    = true;
      period.glPostedAt  = new Date();
      period.glError     = '';
      await period.save();
      const shortageNote = await recoverTillShortages(period, companyId, userId);
      const msg = (alreadyPosted
        ? `Payroll period approved (GL was already posted — ${entryCount} entries)`
        : `Payroll period approved and ${entryCount} GL entries posted`) + shortageNote;

      logAuditEvent({
        req, company: companyId, actor: { id: userId },
        action: 'hr.payroll.approve',
        category: 'hr',
        severity: 'critical',
        targetType: 'HRPayrollPeriod',
        targetId: period._id,
        targetName: period.label || String(period._id),
        message: `Approved payroll period ${period.label || period._id} — KES ${Number(period.totalNet || 0).toLocaleString()} net pay`,
        metadata: { employeeCount: period.employeeCount, totalNet: period.totalNet, totalGross: period.totalGross, selfApproved: selfApproval.selfApproved },
      });

      return res.json({ message: msg, period });
    } catch (glErr) {
      period.glPosted = false;
      period.glError  = glErr.message || 'GL posting failed';
      await period.save();
      await selfApproval.record(); // the approval stands even though GL failed — keep the self-approval on record
      return res.status(500).json({
        message: `Payroll approved but GL posting failed: ${glErr.message}. Use the resync endpoint to retry.`,
        glError: period.glError,
        period,
      });
    }
  } catch (err) {
    res.status(err.status || 500).json({ message: err.message });
  }
});

// PATCH /api/hr/payroll/periods/:id/resync-gl — retry GL posting for an approved period
router.patch('/periods/:id/resync-gl', verifyUser, can('approve'), async (req, res) => {
  try {
    const companyId = resolveCompanyId(req);
    const userId    = currentUserId(req);
    const period = await HRPayrollPeriod.findOne({ _id: req.params.id, company: companyId });
    if (!period) return res.status(404).json({ message: 'Payroll period not found' });
    if (!['Approved', 'Paid', 'Closed'].includes(period.status)) {
      return res.status(400).json({ message: 'Only approved, paid, or closed periods can resync GL' });
    }

    const { entryCount, alreadyPosted } = await postPayrollGLJournals(period, companyId, userId);
    period.glPosted   = true;
    period.glPostedAt = new Date();
    period.glError    = '';
    await period.save();
    const shortageNote = await recoverTillShortages(period, companyId, userId);

    const msg = (alreadyPosted
      ? `GL already posted — ${entryCount} entries found (no duplicates created)`
      : `GL resync complete — ${entryCount} entries posted`) + shortageNote;
    res.json({ message: msg, period });
  } catch (err) {
    res.status(err.status || 500).json({ message: err.message });
  }
});

// PATCH /api/hr/payroll/periods/:id/mark-paid
router.patch('/periods/:id/mark-paid', verifyUser, can('approve'), async (req, res) => {
  try {
    const companyId = resolveCompanyId(req);
    const userId    = currentUserId(req);
    const period = await HRPayrollPeriod.findOne({ _id: req.params.id, company: companyId });
    if (!period) return res.status(404).json({ message: 'Payroll period not found' });
    if (period.status !== 'Approved') return res.status(400).json({ message: 'Period must be Approved before marking as Paid' });

    const parsedPaidAt = req.body.paidAt ? new Date(req.body.paidAt) : null;
    if (parsedPaidAt && isNaN(parsedPaidAt.getTime())) {
      return res.status(400).json({ message: 'Invalid paidAt date' });
    }
    period.status    = 'Paid';
    period.paidAt    = parsedPaidAt || new Date();
    period.updatedBy = userId;
    await period.save();

    await HRPayslip.updateMany({ payrollPeriod: period._id, status: 'Approved' }, { $set: { status: 'Paid', updatedBy: userId } });

    logAuditEvent({
      req, company: companyId, actor: { id: userId },
      action: 'hr.payroll.mark_paid',
      category: 'hr',
      severity: 'critical',
      targetType: 'HRPayrollPeriod',
      targetId: period._id,
      targetName: period.label || String(period._id),
      message: `Marked payroll period ${period.label || period._id} as paid — KES ${Number(period.totalNet || 0).toLocaleString()}`,
      metadata: { employeeCount: period.employeeCount, totalNet: period.totalNet },
    });

    res.json({ message: 'Payroll marked as paid', period });
  } catch (err) {
    res.status(err.status || 500).json({ message: err.message });
  }
});

// PATCH /api/hr/payroll/periods/:id/reverse  — reverse an Approved or Paid period (admin only — the
// inline adminAccess/system-admin check below is a stricter, pre-existing guard kept as-is; the
// granular "reverse" permission is added on top of it, not instead of it)
router.patch('/periods/:id/reverse', verifyUser, can('reverse'), async (req, res) => {
  try {
    if (!req.user?.adminAccess && !isSystemAdminUser(req.user)) {
      return res.status(403).json({ message: 'Only administrators can reverse a payroll period' });
    }
    const companyId = resolveCompanyId(req);
    const userId    = currentUserId(req);
    const { reason } = req.body || {};

    const period = await HRPayrollPeriod.findOne({ _id: req.params.id, company: companyId });
    if (!period) return res.status(404).json({ message: 'Payroll period not found' });
    if (!['Approved', 'Paid'].includes(period.status)) {
      return res.status(400).json({ message: `Only Approved or Paid periods can be reversed (current status: ${period.status})` });
    }

    // Reverse GL entries first
    let glReversalResult = { reversedCount: 0 };
    if (period.glPosted) {
      try {
        glReversalResult = await reversePayrollGLJournals(period, companyId, userId);
        period.glReversed   = true;
        period.glReversedAt = new Date();
      } catch (glErr) {
        return res.status(500).json({ message: `GL reversal failed: ${glErr.message}. Period not reversed.` });
      }
    }

    // What the run took back on till shortages is owed again
    try {
      await reversePayrollShortageRecoveries({ period, companyId, userId });
    } catch (shortErr) {
      return res.status(500).json({ message: `Payroll GL reversed, but its till shortage deductions could not be undone: ${shortErr.message}. Try the reversal again.` });
    }

    // Reverse all payslips
    await HRPayslip.updateMany(
      { payrollPeriod: period._id, status: { $in: ['Approved', 'Paid'] } },
      { $set: { status: 'Reversed', updatedBy: userId } }
    );

    period.status         = 'Reversed';
    period.reversedBy     = userId;
    period.reversedAt     = new Date();
    period.reversalReason = reason || '';
    period.updatedBy      = userId;
    await period.save();

    logAuditEvent({
      req, company: companyId, actor: { id: userId },
      action: 'hr.payroll.reverse',
      category: 'hr',
      severity: 'critical',
      targetType: 'HRPayrollPeriod',
      targetId: period._id,
      targetName: period.label || String(period._id),
      message: `Reversed payroll period ${period.label || period._id}${reason ? `: ${reason}` : ''}`,
      metadata: { reversedGlEntries: glReversalResult.reversedCount, reason: reason || '' },
    });

    res.json({
      message: `Payroll period reversed. ${glReversalResult.reversedCount} GL entries reversed.`,
      period,
    });
  } catch (err) {
    res.status(err.status || 500).json({ message: err.message });
  }
});

// DELETE /api/hr/payroll/periods/:id  — only Draft periods; part of the "Run payroll" workflow
router.delete('/periods/:id', verifyUser, can('run'), async (req, res) => {
  try {
    const companyId = resolveCompanyId(req);
    const period = await HRPayrollPeriod.findOne({ _id: req.params.id, company: companyId });
    if (!period) return res.status(404).json({ message: 'Payroll period not found' });
    if (period.status !== 'Draft') return res.status(400).json({ message: 'Only Draft periods can be deleted' });

    await HRPayslip.deleteMany({ payrollPeriod: period._id });
    await period.deleteOne();
    res.json({ message: 'Payroll period deleted' });
  } catch (err) {
    res.status(err.status || 500).json({ message: err.message });
  }
});

// ── Payslips ──────────────────────────────────────────────────────────────────

// GET /api/hr/payroll/periods/:id/payslips
router.get('/periods/:id/payslips', verifyUser, can('view'), async (req, res) => {
  try {
    const companyId = resolveCompanyId(req);
    const period = await HRPayrollPeriod.findOne({ _id: req.params.id, company: companyId }).lean();
    if (!period) return res.status(404).json({ message: 'Payroll period not found' });

    const payslips = await HRPayslip.find({ payrollPeriod: req.params.id, company: companyId })
      .sort({ 'snapshot.name': 1 })
      .lean();

    res.json({ period, payslips });
  } catch (err) {
    res.status(err.status || 500).json({ message: err.message });
  }
});

// GET /api/hr/payroll/payslips/:id
router.get('/payslips/:id', verifyUser, can('view'), async (req, res) => {
  try {
    const companyId = resolveCompanyId(req);
    const payslip = await HRPayslip.findOne({ _id: req.params.id, company: companyId })
      .populate('payrollPeriod', 'label month year status')
      .populate('employee', 'surname otherNames employeeNumber email profilePicture')
      .lean();
    if (!payslip) return res.status(404).json({ message: 'Payslip not found' });
    res.json(payslip);
  } catch (err) {
    res.status(err.status || 500).json({ message: err.message });
  }
});

// PATCH /api/hr/payroll/payslips/:id/adjust  — manually add bonuses / penalty deductions
router.patch('/payslips/:id/adjust', verifyUser, can('run'), async (req, res) => {
  try {
    const companyId = resolveCompanyId(req);
    const userId    = currentUserId(req);

    const payslip = await HRPayslip.findOne({ _id: req.params.id, company: companyId });
    if (!payslip) return res.status(404).json({ message: 'Payslip not found' });
    if (payslip.status !== 'Draft') {
      return res.status(400).json({ message: `Cannot adjust a ${payslip.status} payslip — only Draft payslips can be adjusted` });
    }

    const { adjustmentAllowances = [], adjustmentDeductions = [], adjustmentNote = '' } = req.body;

    // Validate each row
    const parseLines = (lines, label) => lines.map((l, i) => {
      const name   = String(l.name  || '').trim();
      const amount = Math.round(Number(l.amount) || 0);
      if (!name)    throw Object.assign(new Error(`${label} row ${i + 1}: name is required`),    { status: 400 });
      if (amount < 0) throw Object.assign(new Error(`${label} row ${i + 1}: amount cannot be negative`), { status: 400 });
      return { name, amount };
    });

    const adjAllowances  = parseLines(adjustmentAllowances, 'Allowance');
    const adjDeductions  = parseLines(adjustmentDeductions,  'Deduction');

    // Recompute based on original computed values + new adjustments
    const adjAllowTotal = adjAllowances.reduce((s, r) => s + r.amount, 0);
    const adjDedTotal   = adjDeductions.reduce((s,  r) => s + r.amount, 0);

    // Effective gross = original computed gross + adjustment allowances
    const effectiveGross = payslip.grossSalary + adjAllowTotal;

    // Recalculate statutory on new gross
    const cfgDoc = await HRStatutoryConfig.findOne({ company: companyId }).lean();
    const cfg    = cfgFromDoc(cfgDoc);
    const { paye, nhif, nssf, ahl } = computeStatutory(effectiveGross, cfg);

    const baseDedTotal   = payslip.otherDeductions.reduce((s, d) => s + d.amount, 0);
    const totalDeductions = paye + nhif + nssf + ahl + baseDedTotal + adjDedTotal;
    const netSalary       = Math.max(0, effectiveGross - totalDeductions);

    // Persist
    payslip.adjustmentAllowances = adjAllowances;
    payslip.adjustmentDeductions = adjDeductions;
    payslip.adjustmentNote       = String(adjustmentNote).trim();
    payslip.paye             = paye;
    payslip.nhif             = nhif;
    payslip.nssf             = nssf;
    payslip.ahl              = ahl;
    payslip.totalDeductions  = totalDeductions;
    payslip.netSalary        = netSalary;
    payslip.updatedBy        = userId;
    await payslip.save();

    // Recompute period totals from all payslips for this period
    const allSlips = await HRPayslip.find({ payrollPeriod: payslip.payrollPeriod, company: companyId }).lean();
    const totals   = allSlips.reduce(
      (acc, p) => {
        const effGross = p.grossSalary + (p.adjustmentAllowances || []).reduce((s, a) => s + a.amount, 0);
        return {
          employeeCount:        acc.employeeCount + 1,
          totalBasic:           acc.totalBasic    + p.basicSalary,
          totalGross:           acc.totalGross    + effGross,
          totalPAYE:            acc.totalPAYE     + p.paye,
          totalNHIF:            acc.totalNHIF     + p.nhif,
          totalNSSF:            acc.totalNSSF     + p.nssf,
          totalAHL:             acc.totalAHL      + p.ahl,
          totalOtherDeductions: acc.totalOtherDeductions + (p.otherDeductions || []).reduce((s, d) => s + d.amount, 0) + (p.adjustmentDeductions || []).reduce((s, d) => s + d.amount, 0),
          totalDeductions:      acc.totalDeductions + p.totalDeductions,
          totalNet:             acc.totalNet      + p.netSalary,
        };
      },
      { employeeCount: 0, totalBasic: 0, totalGross: 0, totalPAYE: 0, totalNHIF: 0, totalNSSF: 0, totalAHL: 0, totalOtherDeductions: 0, totalDeductions: 0, totalNet: 0 }
    );

    await HRPayrollPeriod.updateOne({ _id: payslip.payrollPeriod }, { $set: { ...totals, updatedBy: userId } });

    res.json({ message: 'Payslip adjusted', payslip });
  } catch (err) {
    res.status(err.status || 500).json({ message: err.message });
  }
});

export default router;
