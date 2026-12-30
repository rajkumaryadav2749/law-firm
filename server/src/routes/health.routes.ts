import { Router } from 'express';

import {
  createReadinessHandler,
  getLiveness,
  type ReadinessChecker,
} from '@/controllers/health.controller.js';

export interface CreateHealthRouterOptions {
  checkReadiness?: ReadinessChecker;
}

export function createHealthRouter(options: CreateHealthRouterOptions = {}): Router {
  const router = Router();

  router.get('/health/live', getLiveness);
  router.get('/health/ready', createReadinessHandler(options.checkReadiness));

  return router;
}

const defaultHealthRouter = createHealthRouter();

export default defaultHealthRouter;
