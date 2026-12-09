import { Router } from 'express';
import { createAlert, deleteAlert, getMyAlerts, updateAlert } from '../controllers/alertController';
import { protect } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { createAlertBody, updateAlertBody } from '../validation/schemas';

const router = Router();

// Wanted alerts belong to a logged-in user.
router.use(protect);

router.get('/', getMyAlerts);
router.post('/', validateBody(createAlertBody), createAlert);
router.patch('/:id', validateBody(updateAlertBody), updateAlert);
router.delete('/:id', deleteAlert);

export default router;
