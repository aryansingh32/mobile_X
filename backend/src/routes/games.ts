import { Router } from 'express';
import { listGames } from '../controllers/gamesController';
import { cacheMiddleware } from '../middlewares/cacheMiddleware';

const router = Router();

// Signed like every app request; the catalog itself isn't user-specific.
router.get('/', cacheMiddleware(60), listGames);

export default router;
