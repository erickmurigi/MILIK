import express from 'express';
import { verifyUser, requireCompanyModule, requireCompanyPermission } from '../../../controllers/verifyToken.js';
import HRHoliday from '../models/HRHoliday.js';
import { resolveCompanyId, currentUserId } from '../services/hrScope.js';

const router = express.Router();
router.use(verifyUser, requireCompanyModule('hr'));
const can = (action) => requireCompanyPermission('hrSetup', action, 'hr');

// GET /api/hr/holidays
router.get('/', verifyUser, can('view'), async (req, res) => {
  try {
    const companyId = resolveCompanyId(req);
    const { includeInactive, year } = req.query;

    const query = { company: companyId };
    if (!includeInactive) query.isActive = true;
    if (year) {
      const y = Number(year);
      query.date = { $gte: new Date(Date.UTC(y, 0, 1)), $lt: new Date(Date.UTC(y + 1, 0, 1)) };
    }

    const holidays = await HRHoliday.find(query).sort({ date: 1 }).lean();
    res.json(holidays);
  } catch (err) {
    res.status(err.status || 500).json({ message: err.message });
  }
});

// POST /api/hr/holidays
router.post('/', verifyUser, can('manage'), async (req, res) => {
  try {
    const companyId = resolveCompanyId(req);
    const { name, date } = req.body;
    if (!name?.trim()) return res.status(400).json({ message: 'Holiday name is required' });
    if (!date) return res.status(400).json({ message: 'Date is required' });

    const holiday = new HRHoliday({
      name: name.trim(),
      date: new Date(date),
      recurringYearly: req.body.recurringYearly === true,
      isActive: req.body.isActive !== false,
      company: companyId,
      createdBy: currentUserId(req),
    });
    await holiday.save();
    res.status(201).json(holiday);
  } catch (err) {
    res.status(err.status || 500).json({ message: err.message });
  }
});

// PUT /api/hr/holidays/:id
router.put('/:id', verifyUser, can('manage'), async (req, res) => {
  try {
    const companyId = resolveCompanyId(req);
    const holiday = await HRHoliday.findOne({ _id: req.params.id, company: companyId });
    if (!holiday) return res.status(404).json({ message: 'Holiday not found' });

    if (req.body.name !== undefined) holiday.name = String(req.body.name).trim();
    if (req.body.date !== undefined) holiday.date = new Date(req.body.date);
    if (req.body.recurringYearly !== undefined) holiday.recurringYearly = Boolean(req.body.recurringYearly);
    if (req.body.isActive !== undefined) holiday.isActive = Boolean(req.body.isActive);
    holiday.updatedBy = currentUserId(req);
    await holiday.save();
    res.json(holiday);
  } catch (err) {
    res.status(err.status || 500).json({ message: err.message });
  }
});

// DELETE /api/hr/holidays/:id
router.delete('/:id', verifyUser, can('manage'), async (req, res) => {
  try {
    const companyId = resolveCompanyId(req);
    const holiday = await HRHoliday.findOne({ _id: req.params.id, company: companyId });
    if (!holiday) return res.status(404).json({ message: 'Holiday not found' });
    await holiday.deleteOne();
    res.json({ message: 'Holiday deleted' });
  } catch (err) {
    res.status(err.status || 500).json({ message: err.message });
  }
});

export default router;
