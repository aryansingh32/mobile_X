import { Router } from 'express';
import { authenticate } from '../middlewares/authMiddleware';
import { getAffiliateProducts, getAffiliateBanners, trackAffiliateClick, getMyAffiliatePurchases } from '../controllers/affiliateController';

const router = Router();

router.get('/products', authenticate, getAffiliateProducts);
router.get('/banners', authenticate, getAffiliateBanners);
router.get('/purchases', authenticate, getMyAffiliatePurchases);
router.post('/click', authenticate, trackAffiliateClick);

export default router;
