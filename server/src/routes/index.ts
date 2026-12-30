import { Router } from 'express';

import healthRoutes from '@/routes/health.routes.js';

const apiRouter = Router();

apiRouter.use(healthRoutes);

export default apiRouter;
