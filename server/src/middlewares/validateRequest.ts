import type { NextFunction, Request, Response } from 'express';
import { ZodError, type ZodType } from 'zod';

import type { ValidatedRequestParts } from '@/types/express.js';

export interface ValidateRequestSchemas {
  params?: ZodType;
  query?: ZodType;
  body?: ZodType;
}

/**
 * Validates `req.params`, `req.query`, and `req.body` against Zod schemas.
 *
 * Express 5 exposes `req.query` as a read-only getter, so validated outputs are
 * ALWAYS attached cleanly onto `req.validated` instead of mutating `req.query`.
 * Object DTO schemas should use `.strict()` (or `strictDtoObject`) to reject
 * mass-assignment fields like `firmId` or `createdBy`.
 *
 * On failure, passes a `ZodError` to `next()` for canonical `400 VALIDATION_ERROR`
 * formatting without echoing raw submitted values or secrets.
 */
export function validateRequest(schemas: ValidateRequestSchemas) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const validated: ValidatedRequestParts = { ...(req.validated ?? {}) };
    const collectedIssues: ZodError['issues'] = [];

    if (schemas.params) {
      const result = schemas.params.safeParse(req.params);
      if (!result.success) {
        collectedIssues.push(...result.error.issues);
      } else {
        validated.params = result.data;
      }
    }

    if (schemas.query) {
      const result = schemas.query.safeParse(req.query);
      if (!result.success) {
        collectedIssues.push(...result.error.issues);
      } else {
        validated.query = result.data;
      }
    }

    if (schemas.body) {
      const result = schemas.body.safeParse(req.body);
      if (!result.success) {
        collectedIssues.push(...result.error.issues);
      } else {
        validated.body = result.data;
      }
    }

    if (collectedIssues.length > 0) {
      next(new ZodError(collectedIssues));
      return;
    }

    req.validated = validated;
    next();
  };
}
