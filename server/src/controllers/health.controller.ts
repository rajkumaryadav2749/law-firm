import type { Request, Response } from 'express';

import { sendSuccess } from '@/utils/apiResponse.js';

export function getLiveness(_req: Request, res: Response): void {
  sendSuccess(res, {
    status: 'ok',
    service: 'law-firm-erp-api',
    timestamp: new Date().toISOString(),
  });
}
