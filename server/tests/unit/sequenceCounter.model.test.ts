import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';

import {
  PLATFORM_FINANCIAL_YEAR_KEY,
  SequenceCounterModel,
} from '@/models/documents-audit/sequenceCounter.model.js';
import { FOUNDATION_COLLECTION_SPECS } from '@/models/validators/collectionValidators.js';

const FIRM_A = new Types.ObjectId('683000000000000000000001');
const USER_A = new Types.ObjectId('683000000000000000000101');

async function expectValidationFailure(
  doc: InstanceType<typeof SequenceCounterModel>,
): Promise<Record<string, unknown>> {
  try {
    await doc.validate();
  } catch (err) {
    return (err as { errors?: Record<string, unknown> }).errors ?? {};
  }
  throw new Error('Expected Mongoose validation error but document validated cleanly');
}

describe('SequenceCounterModel schema, scope invariants, index parity & guards (019.2)', () => {
  it('matches 001 collectionValidators.ts required fields and unique compound index with zero OOS-16 fields', async () => {
    const schema = SequenceCounterModel.schema;

    for (const forbidden of ['ip', 'ipAddress', 'userAgent', 'deviceId']) {
      expect(schema.path(forbidden)).toBeUndefined();
    }

    const validatorSpec = FOUNDATION_COLLECTION_SPECS.find(
      (s) => s.collection === 'sequence_counters',
    );
    expect(validatorSpec).toBeDefined();
    expect((validatorSpec!.validator.$jsonSchema as { required: string[] }).required).toEqual([
      'scopeType',
      'firmId',
      'numberType',
      'financialYear',
      'currentValue',
    ]);

    const uq = schema.indexes().find(([, opts]) => opts.name === 'uq_sequence_counters_scope_key');
    expect(uq?.[0]).toEqual({ scopeType: 1, firmId: 1, numberType: 1, financialYear: 1 });
    expect(uq?.[1].unique).toBe(true);

    const validFirm = new SequenceCounterModel({
      scopeType: 'firm',
      firmId: FIRM_A,
      numberType: 'invoice',
      financialYear: '2026-27',
      prefix: 'FA-INV',
      currentValue: 1,
      padding: 3,
      separator: '/',
      reservedCancelledNumbers: [
        {
          formattedNumber: 'FA-INV/2026-27/001',
          sequenceValue: 1,
          cancelledAt: new Date('2026-12-31T08:00:00.000Z'),
          cancelledBy: USER_A,
          reason: 'Draft exposed before cancellation',
        },
      ],
    });
    await expect(validFirm.validate()).resolves.toBeUndefined();

    const validPlatform = new SequenceCounterModel({
      scopeType: 'platform',
      firmId: null,
      numberType: 'sharedClient',
      financialYear: PLATFORM_FINANCIAL_YEAR_KEY,
      prefix: 'SC',
      currentValue: 0,
      padding: 4,
      separator: '-',
    });
    await expect(validPlatform.validate()).resolves.toBeUndefined();
  });

  it('rejects firm/platform scope mismatches, cross-scope numberType pairing, invalid FY, and negative currentValue', async () => {
    const firmWithNullId = new SequenceCounterModel({
      scopeType: 'firm',
      firmId: null,
      numberType: 'invoice',
      financialYear: '2026-27',
      prefix: 'INV',
      currentValue: 0,
    });
    expect((await expectValidationFailure(firmWithNullId)).firmId).toBeDefined();

    const platformWithFirmId = new SequenceCounterModel({
      scopeType: 'platform',
      firmId: FIRM_A,
      numberType: 'sharedClient',
      financialYear: 'GLOBAL',
      prefix: 'SC',
      currentValue: 0,
    });
    expect((await expectValidationFailure(platformWithFirmId)).firmId).toBeDefined();

    const firmWithPlatformType = new SequenceCounterModel({
      scopeType: 'firm',
      firmId: FIRM_A,
      numberType: 'sharedClient',
      financialYear: '2026-27',
      prefix: 'SC',
      currentValue: 0,
    });
    expect((await expectValidationFailure(firmWithPlatformType)).numberType).toBeDefined();

    const platformWithFirmType = new SequenceCounterModel({
      scopeType: 'platform',
      firmId: null,
      numberType: 'invoice',
      financialYear: 'GLOBAL',
      prefix: 'INV',
      currentValue: 0,
    });
    expect((await expectValidationFailure(platformWithFirmType)).numberType).toBeDefined();

    const badFirmFy = new SequenceCounterModel({
      scopeType: 'firm',
      firmId: FIRM_A,
      numberType: 'file',
      financialYear: '2026-29',
      prefix: 'FA',
      currentValue: 0,
    });
    expect((await expectValidationFailure(badFirmFy)).financialYear).toBeDefined();

    const badPlatformFy = new SequenceCounterModel({
      scopeType: 'platform',
      firmId: null,
      numberType: 'sharedCase',
      financialYear: '2026-27',
      prefix: 'SCA',
      currentValue: 0,
    });
    expect((await expectValidationFailure(badPlatformFy)).financialYear).toBeDefined();

    const negativeVal = new SequenceCounterModel({
      scopeType: 'firm',
      firmId: FIRM_A,
      numberType: 'receipt',
      financialYear: '2026-27',
      prefix: 'RCPT',
      currentValue: -1,
    });
    expect((await expectValidationFailure(negativeVal)).currentValue).toBeDefined();
  });

  it('blocks negative $inc, direct currentValue mutations, and hard-delete operations via pre-hooks', async () => {
    await expect(
      SequenceCounterModel.findOneAndUpdate(
        { scopeType: 'firm', firmId: FIRM_A, numberType: 'invoice', financialYear: '2026-27' },
        { $inc: { currentValue: -1 } },
      ).exec(),
    ).rejects.toThrow(/never be decremented/i);

    await expect(
      SequenceCounterModel.updateOne(
        { scopeType: 'firm', firmId: FIRM_A, numberType: 'invoice', financialYear: '2026-27' },
        { $set: { currentValue: 0 } },
      ).exec(),
    ).rejects.toThrow(/directly mutated/i);

    await expect(
      SequenceCounterModel.updateOne(
        { scopeType: 'firm', firmId: FIRM_A, numberType: 'invoice', financialYear: '2026-27' },
        { currentValue: 0 },
      ).exec(),
    ).rejects.toThrow(/only increase via \$inc/i);

    await expect(
      SequenceCounterModel.deleteOne({ scopeType: 'firm', firmId: FIRM_A }).exec(),
    ).rejects.toThrow(/cannot be deleted/i);

    await expect(
      SequenceCounterModel.deleteMany({ scopeType: 'firm', firmId: FIRM_A }).exec(),
    ).rejects.toThrow(/cannot be deleted/i);

    await expect(
      SequenceCounterModel.findOneAndDelete({ scopeType: 'firm', firmId: FIRM_A }).exec(),
    ).rejects.toThrow(/cannot be deleted/i);
  });
});
