import type { Request, Response } from 'express';

export function getLiveness(_req: Request, res: Response): void {
  res.status(200).json({
    success: true,
    data: {
      status: 'ok',
      service: 'law-firm-erp-api',
      timestamp: new Date().toISOString(),
    },
  });
}
