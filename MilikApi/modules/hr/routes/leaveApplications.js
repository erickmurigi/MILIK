import express from 'express';
import mongoose from 'mongoose';
import { verifyUser, requireCompanyModule, requireCompanyPermission } from '../../../controllers/verifyToken.js';
import HRLeaveApplication from '../models/HRLeaveApplication.js';
import HRLeaveType from '../models/HRLeaveType.js';
import HREmployee from '../models/HREmployee.js';
import HRHoliday from '../models/HRHoliday.js';
import User from '../../../models/User.js';
import { enforceDifferentApprover } from '../../../utils/approvalControls.js';
import { resolveCompanyId, currentUserId, escapeRegex, parsePage, parseLimit, requireOid, toOid } from '../services/hrScope.js';
import { matchEmployeeIds } from '../services/hrSearch.js';
import { dayStart, dayEnd } from '../../../utils/dateFilters.js';

const router = express.Router();
router.use(verifyUser, requireCompanyModule('hr'));
const can = (action) => requireCompanyPermission('hrLeave', action, 'hr');

const POPULATE = [
  { path: 'employee',  select: 'surname otherNames employeeNumber department designation email' },
  { path: 'leaveType', select: 'name code isPaid' },
  { path: 'approvedBy', select: 'surname otherNames' },
  { path: 'rejectedBy', select: 'surname otherNames' },
];

// Compute working days between two dates (excl. Sat/Sun and the company's active public holidays).
// A non-recurring holiday only excludes its exact date; a recurring one excludes that month/day in
// any year, so a holiday saved once keeps applying on future years without re-entering it.
const workingDays = async (start, end, companyId) => {
  const holidays = await HRHoliday.find({ company: companyId, isActive: true }).select('date recurringYearly').lean();
  const exactDates = new Set();
  const recurringDates = new Set();
  for (const h of holidays) {
    const d = new Date(h.date);
    if (h.recurringYearly) recurringDates.add(`${d.getUTCMonth()}-${d.getUTCDate()}`);
    else exactDates.add(`${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}`);
  }

  let count = 0;
  const cur = new Date(start);
  const last = new Date(end);
  while (cur <= last) {
    const day = cur.getUTCDay();
    const isHoliday = exactDates.has(`${cur.getUTCFullYear()}-${cur.getUTCMonth()}-${cur.getUTCDate()}`)
      || recurringDates.has(`${cur.getUTCMonth()}-${cur.getUTCDate()}`);
    if (day !== 0 && day !== 6 && !isHoliday) count++;
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return count || 1;
};

// GET /api/hr/leave-applications/stats
router.get('/stats', verifyUser, can('view'), async (req, res) => {
  try {
    const companyId = resolveCompanyId(req);
    const yearStart = new Date(new Date().getFullYear(), 0, 1);

    const [statusCounts, pending] = await Promise.all([
      HRLeaveApplication.aggregate([
        { $match: { company: new mongoose.Types.ObjectId(companyId), createdAt: { $gte: yearStart } } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      HRLeaveApplication.find({ company: companyId, status: 'Pending' })
        .sort({ createdAt: 1 })
        .limit(10)
        .populate(POPULATE)
        .lean(),
    ]);

    const byStatus = Object.fromEntries(statusCounts.map((s) => [s._id, s.count]));
    res.json({ byStatus, pending });
  } catch (err) {
    res.status(err.status || 500).json({ message: err.message });
  }
});

// GET /api/hr/leave-applications
router.get('/', verifyUser, can('view'), async (req, res) => {
  try {
    const companyId = resolveCompanyId(req);
    const { employee, leaveType, status, search, from, to, page, limit } = req.query;
    const safePage  = parsePage(page);
    const safeLimit = parseLimit(limit);

    const query = { company: companyId };
    if (employee)  query.employee  = employee;
    if (leaveType) query.leaveType = leaveType;
    if (status && status !== 'all') query.status = status;
    // leave that overlaps the chosen East Africa days (starts before the range ends, ends after it starts)
    if (to) query.startDate = { $lt: dayEnd(to) };
    if (from) query.endDate = { $gte: dayStart(from) };
    // search = the employee's name / number / phone / department
    const matchedIds = search ? await matchEmployeeIds(companyId, search) : null;
    if (matchedIds) {
      query.employee = employee
        ? { $in: matchedIds.filter((id) => String(id) === String(employee)) }
        : { $in: matchedIds };
    }

    const [applications, total] = await Promise.all([
      HRLeaveApplication.find(query)
        .populate(POPULATE)
        .sort({ createdAt: -1 })
        .skip((safePage - 1) * safeLimit)
        .limit(safeLimit)
        .lean(),
      HRLeaveApplication.countDocuments(query),
    ]);

    res.json({ applications, total, totalPages: Math.ceil(total / safeLimit), currentPage: safePage });
  } catch (err) {
    res.status(err.status || 500).json({ message: err.message });
  }
});

// GET /api/hr/leave-applications/:id
router.get('/:id', verifyUser, can('view'), async (req, res) => {
  try {
    requireOid(req.params.id, 'application ID');
    const companyId = resolveCompanyId(req);
    const app = await HRLeaveApplication.findOne({ _id: req.params.id, company: companyId })
      .populate(POPULATE).lean();
    if (!app) return res.status(404).json({ message: 'Leave application not found' });
    res.json(app);
  } catch (err) {
    res.status(err.status || 500).json({ message: err.message });
  }
});

// POST /api/hr/leave-applications
router.post('/', verifyUser, can('create'), async (req, res) => {
  try {
    const companyId = resolveCompanyId(req);
    const { employee, leaveType, startDate, endDate, reason } = req.body;

    if (!employee)  return res.status(400).json({ message: 'Employee is required' });
    if (!leaveType) return res.status(400).json({ message: 'Leave type is required' });
    if (!startDate) return res.status(400).json({ message: 'Start date is required' });
    if (!endDate)   return res.status(400).json({ message: 'End date is required' });
    if (!toOid(employee))  return res.status(400).json({ message: 'Invalid employee ID' });
    if (!toOid(leaveType)) return res.status(400).json({ message: 'Invalid leave type ID' });

    const start = new Date(startDate);
    const end   = new Date(endDate);
    if (end < start) return res.status(400).json({ message: 'End date must be on or after start date' });

    const [emp, lt] = await Promise.all([
      HREmployee.findOne({ _id: employee, company: companyId }).lean(),
      HRLeaveType.findOne({ _id: leaveType, company: companyId, isActive: true }).lean(),
    ]);
    if (!emp) return res.status(404).json({ message: 'Employee not found' });
    if (!lt)  return res.status(404).json({ message: 'Leave type not found or inactive' });

    // Check for overlapping approved/pending applications
    const overlap = await HRLeaveApplication.findOne({
      company: companyId,
      employee,
      status: { $in: ['Pending', 'Approved'] },
      $or: [
        { startDate: { $lte: end }, endDate: { $gte: start } },
      ],
    }).lean();
    if (overlap) return res.status(400).json({ message: 'Employee already has an overlapping leave application for this period' });

    const days = await workingDays(start, end, companyId);
    const application = new HRLeaveApplication({
      company: companyId,
      employee,
      leaveType,
      startDate: start,
      endDate: end,
      days,
      reason: reason?.trim() || '',
      status: lt.requiresApproval ? 'Pending' : 'Approved',
      createdBy: currentUserId(req),
    });

    await application.save();
    await application.populate(POPULATE);
    res.status(201).json(application);
  } catch (err) {
    res.status(err.status || 500).json({ message: err.message });
  }
});

// PATCH /api/hr/leave-applications/:id/approve
router.patch('/:id/approve', verifyUser, can('approve'), async (req, res) => {
  try {
    requireOid(req.params.id, 'application ID');
    const companyId = resolveCompanyId(req);
    const app = await HRLeaveApplication.findOne({ _id: req.params.id, company: companyId });
    if (!app) return res.status(404).json({ message: 'Application not found' });
    if (app.status !== 'Pending') return res.status(400).json({ message: `Cannot approve a ${app.status} application` });

    // Nobody approves their own leave. Employees have no user link, so the match is by email.
    const approverId = currentUserId(req);
    const [approver, employee] = await Promise.all([
      approverId ? User.findById(approverId).select('email').lean() : null,
      HREmployee.findOne({ _id: app.employee, company: companyId }).select('email surname otherNames').lean(),
    ]);
    const selfApproval = await enforceDifferentApprover({
      req,
      companyId,
      approverId,
      approverEmail: approver?.email,
      preparerEmails: [employee?.email],
      documentLabel: 'leave application',
      message: 'This is your own leave application, so a different person must approve it.',
      targetType: 'HRLeaveApplication',
      targetId: app._id,
      targetName: [employee?.surname, employee?.otherNames].filter(Boolean).join(' '),
    });

    app.status        = 'Approved';
    app.approvedAt    = new Date();
    app.approvalNotes = String(req.body.notes || '').trim();
    app.updatedBy     = approverId;
    await app.save();
    await selfApproval.record();
    await app.populate(POPULATE);
    res.json({ message: 'Leave approved', application: app });
  } catch (err) {
    res.status(err.status || 500).json({ message: err.message });
  }
});

// PATCH /api/hr/leave-applications/:id/reject
router.patch('/:id/reject', verifyUser, can('approve'), async (req, res) => {
  try {
    requireOid(req.params.id, 'application ID');
    const companyId = resolveCompanyId(req);
    const app = await HRLeaveApplication.findOne({ _id: req.params.id, company: companyId });
    if (!app) return res.status(404).json({ message: 'Application not found' });
    if (app.status !== 'Pending') return res.status(400).json({ message: `Cannot reject a ${app.status} application` });

    app.status          = 'Rejected';
    app.rejectedAt      = new Date();
    app.rejectionReason = String(req.body.reason || '').trim();
    app.updatedBy       = currentUserId(req);
    await app.save();
    await app.populate(POPULATE);
    res.json({ message: 'Leave rejected', application: app });
  } catch (err) {
    res.status(err.status || 500).json({ message: err.message });
  }
});

// PATCH /api/hr/leave-applications/:id/cancel — withdrawing your own pending/approved request is
// part of the same "Apply for leave" capability, not a separate grant
router.patch('/:id/cancel', verifyUser, can('create'), async (req, res) => {
  try {
    requireOid(req.params.id, 'application ID');
    const companyId = resolveCompanyId(req);
    const app = await HRLeaveApplication.findOne({ _id: req.params.id, company: companyId });
    if (!app) return res.status(404).json({ message: 'Application not found' });
    if (['Cancelled', 'Rejected'].includes(app.status)) {
      return res.status(400).json({ message: `Application is already ${app.status}` });
    }

    app.status       = 'Cancelled';
    app.cancelledAt  = new Date();
    app.cancelReason = String(req.body.reason || '').trim();
    app.updatedBy    = currentUserId(req);
    await app.save();
    res.json({ message: 'Leave cancelled', application: app });
  } catch (err) {
    res.status(err.status || 500).json({ message: err.message });
  }
});

// DELETE /api/hr/leave-applications/:id (draft/pending only) — same as cancel above
router.delete('/:id', verifyUser, can('create'), async (req, res) => {
  try {
    requireOid(req.params.id, 'application ID');
    const companyId = resolveCompanyId(req);
    const app = await HRLeaveApplication.findOne({ _id: req.params.id, company: companyId });
    if (!app) return res.status(404).json({ message: 'Application not found' });
    if (app.status === 'Approved') {
      return res.status(400).json({ message: 'Cannot delete an approved application. Cancel it first.' });
    }
    await app.deleteOne();
    res.json({ message: 'Application deleted' });
  } catch (err) {
    res.status(err.status || 500).json({ message: err.message });
  }
});

export default router;
