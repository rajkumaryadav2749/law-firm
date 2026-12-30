import mongoose, { Schema } from 'mongoose';
import { describe, expect, it } from 'vitest';

import {
  applyStandardSchemaOptions,
  assertTenantScopedFilter,
  createAuditFields,
  createDateOnlyField,
  createDecimal128Field,
  createOptimisticVersionField,
  createSoftDeleteFields,
  createTenantField,
  isValidObjectIdHex,
  toObjectId,
} from '@/utils/mongooseConventions.js';

function createProbeModel(modelName: string) {
  const feeLineSchema = new Schema({
    activityDate: createDateOnlyField({ required: true }),
    counselPayableAmount: createDecimal128Field({ required: true, min: '0.00' }),
    clientBillableAmount: createDecimal128Field({ required: true, min: '0.00' }),
  });

  const probeSchema = new Schema(
    {
      firmId: createTenantField(),
      ...createAuditFields(),
      ...createSoftDeleteFields(),
      version: createOptimisticVersionField(),
      hearingDate: createDateOnlyField({ required: true }),
      totalAmount: createDecimal128Field({ required: true, min: '0.00', max: '100000.00' }),
      counselFeeLines: [feeLineSchema],
    },
    { timestamps: true },
  );

  applyStandardSchemaOptions(probeSchema, {
    dateOnlyFields: ['hearingDate', 'counselFeeLines.activityDate'],
    decimalScale: 2,
  });

  return mongoose.models[modelName] ?? mongoose.model(modelName, probeSchema);
}

describe('Mongoose document conventions & tenant filter guard', () => {
  it('enforces strict 24-hex ObjectId checks and rejects 12-byte arbitrary strings', () => {
    const valid = '507f1f77bcf86cd799439011';
    expect(isValidObjectIdHex(valid)).toBe(true);
    expect(isValidObjectIdHex('123456789012')).toBe(false);
    expect(toObjectId(valid).toHexString()).toBe(valid);
    expect(() => toObjectId('123456789012', 'firmId')).toThrow(/Invalid firmId/);
  });

  it('validates fields and serializes Decimal128 & date-only fields cleanly in toJSON()', () => {
    const ProbeModel = createProbeModel('__ConventionProbeValid');
    const firmId = new mongoose.Types.ObjectId('507f1f77bcf86cd799439011');
    const actorId = new mongoose.Types.ObjectId('507f1f77bcf86cd799439012');

    const doc = new ProbeModel({
      firmId,
      createdBy: actorId,
      hearingDate: '2026-04-01',
      totalAmount: '15000.5',
      createdAt: new Date('2026-03-31T18:30:00.000Z'),
      updatedAt: new Date('2026-03-31T18:30:00.000Z'),
      counselFeeLines: [
        {
          activityDate: '2026-04-01',
          counselPayableAmount: '5000.00',
          clientBillableAmount: '7500.25',
        },
      ],
    });

    expect(doc.validateSync()).toBeUndefined();
    const json = doc.toJSON() as Record<string, unknown>;
    expect(json.__v).toBeUndefined();
    expect(json.hearingDate).toBe('2026-04-01');
    expect(json.totalAmount).toBe('15000.50');
    expect(json.createdAt).toBe('2026-03-31T18:30:00.000Z');
    expect(JSON.stringify(json)).not.toContain('$numberDecimal');

    const feeLines = json.counselFeeLines as Array<Record<string, unknown>>;
    expect(feeLines[0]?.activityDate).toBe('2026-04-01');
    expect(feeLines[0]?.counselPayableAmount).toBe('5000.00');
    expect(feeLines[0]?.clientBillableAmount).toBe('7500.25');
  });

  it('rejects non-midnight timestamps, below-min Decimal128, and raw JS numbers', () => {
    const ProbeModel = createProbeModel('__ConventionProbeInvalid');
    const firmId = new mongoose.Types.ObjectId('507f1f77bcf86cd799439011');
    const actorId = new mongoose.Types.ObjectId('507f1f77bcf86cd799439012');

    const badDateDoc = new ProbeModel({
      firmId,
      createdBy: actorId,
      hearingDate: new Date('2026-04-01T05:30:00.000Z'),
      totalAmount: '-5.00',
      counselFeeLines: [],
    });
    const validationError = badDateDoc.validateSync();
    expect(validationError).toBeDefined();
    expect(validationError?.errors.hearingDate).toBeDefined();
    expect(validationError?.errors.totalAmount).toBeDefined();

    const rawNumberDoc = new ProbeModel({
      firmId,
      createdBy: actorId,
      hearingDate: '2026-04-01',
      totalAmount: 100.5,
      counselFeeLines: [],
    });
    const numberErr = rawNumberDoc.validateSync();
    const totalAmountErr = numberErr?.errors.totalAmount as { reason?: Error } | undefined;
    expect(totalAmountErr).toBeDefined();
    expect(totalAmountErr?.reason?.message ?? numberErr?.errors.totalAmount?.message).toContain(
      'JS number is prohibited',
    );
  });

  it('enforces firmId scope via assertTenantScopedFilter', () => {
    const firmA = new mongoose.Types.ObjectId('507f1f77bcf86cd799439011');
    const firmB = new mongoose.Types.ObjectId('507f1f77bcf86cd799439022');

    expect(() => assertTenantScopedFilter({ firmId: firmA }, firmA)).not.toThrow();
    expect(() => assertTenantScopedFilter({ firmId: firmA.toHexString() }, firmA)).not.toThrow();
    expect(() => assertTenantScopedFilter({}, firmA)).toThrow(/missing server-derived firmId/);
    expect(() => assertTenantScopedFilter({ firmId: firmB }, firmA)).toThrow(/mismatch/);
  });
});
