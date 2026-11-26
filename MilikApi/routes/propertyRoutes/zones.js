import express from 'express';
import { verifyUser, requireCompanyPermission } from '../../controllers/verifyToken.js';
import {
  getZones,
  getZone,
  createZone,
  updateZone,
  deleteZone,
  getEligibleOfficers,
  getZoneVacancyReport,
} from '../../controllers/propertyController/zones.js';

const router = express.Router();
const can = (action) => requireCompanyPermission('zones', action, 'propertyManagement');

// static paths before /:id
router.get('/officers',        verifyUser, can('view'), getEligibleOfficers);
router.get('/reports/vacancy', verifyUser, can('view'), getZoneVacancyReport);

router.get('/',        verifyUser, can('view'),   getZones);
router.get('/:id',     verifyUser, can('view'),   getZone);
router.post('/',       verifyUser, can('create'), createZone);
router.put('/:id',     verifyUser, can('update'), updateZone);
router.delete('/:id',  verifyUser, can('delete'), deleteZone);

export default router;
