import type { Response } from 'express';

export interface SuccessEnvelope<TData, TMeta = Record<string, unknown>> {
  success: true;
  data: TData;
  meta?: TMeta;
  requestId: string;
}

/**
 * Emits the standardized REST `/api/v1` success envelope (docs/06 Sec. C.1),
 * automatically attaching the request correlation identifier.
 */
export function sendSuccess<TData, TMeta = Record<string, unknown>>(
  res: Response,
  data: TData,
  statusCode = 200,
  meta?: TMeta,
): Response {
  const requestId = res.req?.requestId ?? '';
  const body: SuccessEnvelope<TData, TMeta> = {
    success: true,
    data,
    ...(meta !== undefined ? { meta } : {}),
    requestId,
  };
  return res.status(statusCode).json(body);
}
