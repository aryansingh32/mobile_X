import { Router } from 'express';
import { getShorts, getTrendingShorts, reportWatchTime } from '../controllers/shortsController';

const router = Router();

router.get('/', getShorts);
router.get('/trending', getTrendingShorts);
// authenticate is applied at the mount in index.ts for every /api/shorts route.
router.post('/watch', reportWatchTime);

export default router;
