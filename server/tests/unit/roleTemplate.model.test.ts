import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';

import { COLLECTIONS } from '@/constants/collections.js';
import { createEmptyPermissionMatrix } from '@/constants/permissions.js';
import { RoleTemplateModel } from '@/models/access/roleTemplate.model.js';

const FORBIDDEN_TRACKING_PATHS = ['ip', 'ipAddress', 'userAgent', 'deviceId'];

describe('RoleTemplateModel schema & index parity (017.2)', () => {
  it('binds to role_templates, enforces immutable firmId, unique compound indexes, and zero IP/device fields', () => {
    expect(RoleTemplateModel.collection.name).toBe(COLLECTIONS.ROLE_TEMPLATES);

    const firmIdPath = RoleTemplateModel.schema.path('firmId');
    expect(firmIdPath.options.required).toBe(true);
    expect(firmIdPath.options.immutable).toBe(true);

    const indexes = RoleTemplateModel.schema.indexes();
    const indexByName = new Map(indexes.map(([keys, opts]) => [opts.name, { keys, opts }]));

    expect(indexByName.get('uq_role_templates_firm_name')).toEqual({
      keys: { firmId: 1, name: 1 },
      opts: expect.objectContaining({ unique: true }),
    });
    expect(indexByName.get('uq_role_templates_firm_normalized_name')).toEqual({
      keys: { firmId: 1, normalizedName: 1 },
      opts: expect.objectContaining({ unique: true }),
    });
    expect(indexByName.get('idx_role_templates_firm_active')).toEqual({
      keys: { firmId: 1, isActive: 1 },
      opts: expect.objectContaining({ name: 'idx_role_templates_firm_active' }),
    });

    for (const trackingField of FORBIDDEN_TRACKING_PATHS) {
      expect(RoleTemplateModel.schema.path(trackingField)).toBeUndefined();
    }
  });

  it('normalizes name/normalizedName, defaults least-privilege fieldVisibilityDefaults, and validates 16x6 matrix', async () => {
    const validDoc = new RoleTemplateModel({
      firmId: new Types.ObjectId(),
      name: '  Litigation Lead  ',
      targetUserType: 'user',
      permissions: createEmptyPermissionMatrix(),
    });

    await validDoc.validate();
    expect(validDoc.name).toBe('Litigation Lead');
    expect(validDoc.normalizedName).toBe('litigation lead');
    expect(validDoc.isActive).toBe(true);
    expect(validDoc.isSystemDefault).toBe(false);
    expect(validDoc.fieldVisibilityDefaults.canViewInternalSynopsis).toBe(false);
    expect(validDoc.fieldVisibilityDefaults.canViewBillingTotals).toBe(false);
    expect(validDoc.fieldVisibilityDefaults.canViewProjectProfitLoss).toBe(false);
    expect(validDoc.fieldVisibilityDefaults.canViewCounselFees).toBe(false);
    expect(validDoc.fieldVisibilityDefaults.canViewTaxAndBankDetails).toBe(false);
    expect(validDoc.fieldVisibilityDefaults.canViewAuditDiffs).toBe(false);

    // Reject N/A cell set to true
    const tampered = createEmptyPermissionMatrix();
    tampered.REPORTS_LEDGERS.ADD = true;
    const badDoc = new RoleTemplateModel({
      firmId: new Types.ObjectId(),
      name: 'Tampered Role',
      targetUserType: 'user',
      permissions: tampered,
    });

    await expect(badDoc.validate()).rejects.toThrow(/not applicable/i);
  });

  it('rejects missing firmId and invalid targetUserType', async () => {
    const missingFirm = new RoleTemplateModel({
      name: 'Orphan Role',
      permissions: createEmptyPermissionMatrix(),
    });
    await expect(missingFirm.validate()).rejects.toThrow(/firmId/i);

    const badUserType = new RoleTemplateModel({
      firmId: new Types.ObjectId(),
      name: 'Bad Role',
      targetUserType: 'superAdmin',
      permissions: createEmptyPermissionMatrix(),
    });
    await expect(badUserType.validate()).rejects.toThrow(/targetUserType/i);
  });
});
