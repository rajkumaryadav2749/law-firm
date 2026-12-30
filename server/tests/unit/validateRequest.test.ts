import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { errorHandler } from '@/middlewares/errorHandler.js';
import { requestContextMiddleware } from '@/middlewares/requestContext.js';
import { validateRequest } from '@/middlewares/validateRequest.js';
import {
  dateOnlySchema,
  findForbiddenClientBodyFields,
  FORBIDDEN_CLIENT_BODY_FIELDS,
  moneyStringSchema,
  nonEmptyTrimmedString,
  nonNegativeMoneyStringSchema,
  objectIdHexSchema,
  strictDtoObject,
  timeOfDaySchema,
} from '@/validations/common.validation.js';

function createValidationTestApp() {
  const app = express();
  app.use(requestContextMiddleware);
  app.use(express.json());

  const paramsSchema = z.object({ id: objectIdHexSchema }).strict();
  const querySchema = z
    .object({
      hearingDate: dateOnlySchema,
      startTime: timeOfDaySchema.optional(),
    })
    .strict();
  const bodySchema = strictDtoObject({
    title: nonEmptyTrimmedString(80),
    amount: nonNegativeMoneyStringSchema,
    password: z.string().min(12).optional(),
  });

  app.post(
    '/items/:id',
    validateRequest({ params: paramsSchema, query: querySchema, body: bodySchema }),
    (req, res) => {
      res.status(200).json({
        success: true,
        validated: req.validated,
        rawQueryUntouched: req.query,
      });
    },
  );

  app.use(errorHandler);
  return app;
}

describe('validateRequest & common validation primitives', () => {
  it('validates params, query, and body onto req.validated without mutating Express 5 req.query', async () => {
    const app = createValidationTestApp();
    const validId = '507f1f77bcf86cd799439011';

    const res = await request(app)
      .post(`/items/${validId}?hearingDate=2026-04-01&startTime=10:30`)
      .send({ title: '  Writ Petition  ', amount: '12500.50' });

    expect(res.status).toBe(200);
    expect(res.body.validated).toEqual({
      params: { id: validId },
      query: { hearingDate: '2026-04-01', startTime: '10:30' },
      body: { title: 'Writ Petition', amount: '12500.50' },
    });
  });

  it('rejects mass-assignment fields like firmId and createdBy via strictDtoObject', async () => {
    const app = createValidationTestApp();
    const validId = '507f1f77bcf86cd799439011';

    const res = await request(app).post(`/items/${validId}?hearingDate=2026-04-01`).send({
      title: 'Appeal',
      amount: '500.00',
      firmId: 'attacker-firm-id',
      createdBy: 'spoofed-user',
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(res.body)).not.toContain('attacker-firm-id');
    expect(JSON.stringify(res.body)).not.toContain('spoofed-user');

    expect(FORBIDDEN_CLIENT_BODY_FIELDS).toEqual([
      'firmId',
      'createdBy',
      'approvedBy',
      'authzVersion',
    ]);
    expect(findForbiddenClientBodyFields({ firmId: 'x', ok: true, authzVersion: 2 })).toEqual([
      'firmId',
      'authzVersion',
    ]);
  });

  it('rejects invalid ObjectId, impossible date (2026-02-30), bad time, bad money, and never echoes secrets', async () => {
    const app = createValidationTestApp();
    const fakeSecret = 'WeakPw!';

    const res = await request(app)
      .post('/items/not-an-oid?hearingDate=2026-02-30&startTime=25:00')
      .send({ title: 'Test', amount: '12.345', password: fakeSecret });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.length).toBeGreaterThanOrEqual(4);
    expect(JSON.stringify(res.body)).not.toContain(fakeSecret);
    expect(JSON.stringify(res.body)).not.toContain('12.345');

    expect(moneyStringSchema.safeParse('-10.50').success).toBe(true);
    expect(nonNegativeMoneyStringSchema.safeParse('-10.50').success).toBe(false);
    expect(dateOnlySchema.safeParse('2024-02-29').success).toBe(true);
    expect(dateOnlySchema.safeParse('2025-02-29').success).toBe(false);
    expect(timeOfDaySchema.safeParse('00:00').success).toBe(true);
    expect(timeOfDaySchema.safeParse('23:59').success).toBe(true);
  });
});
