import type { Request, Response } from 'express';

import { type DbPingResult, pingDb } from '@/config/db.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import { sendSuccess } from '@/utils/apiResponse.js';

export type ReadinessChecker = () => Promise<Pick<DbPingResult, 'ok'>>;

export function getLiveness(_req: Request, res: Response): void {
  sendSuccess(res, {
    status: 'ok',
    service: 'law-firm-erp-api',
    timestamp: new Date().toISOString(),
  });
}

export function createReadinessHandler(checkReadiness: ReadinessChecker = () => pingDb()) {
  return async (req: Request, res: Response): Promise<void> => {
    const result = await checkReadiness();
    if (result.ok) {
      sendSuccess(res, {
        status: 'ready',
        service: 'law-firm-erp-api',
        checks: { database: 'up' },
        timestamp: new Date().toISOString(),
      });
      return;
    }

    res.status(503).json({
      success: false,
      error: {
        code: ERROR_CODES.INTERNAL_ERROR,
        message: 'Service dependencies are not ready',
        retryable: true,
      },
      requestId: req.requestId ?? '',
    });
  };
}
