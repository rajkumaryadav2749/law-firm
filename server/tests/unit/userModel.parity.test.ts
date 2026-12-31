import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';

import { ACCOUNT_STATUSES, USER_TYPES } from '@/constants/enums.js';
import { UserModel } from '@/models/access/user.model.js';

const FAKE_HASH = '$2b$04$edKGcpwpKObiHVgQWB4emujrFmiNS1VG6fuQ7ayZ5DTVYHDVZj7zO';
const FORBIDDEN_TRACKING_FIELDS = ['ip', 'ipAddress', 'userAgent', 'deviceId'];

describe('UserModel schema & index parity (AUTH-01, L-07, OOS-16)', () => {
  it('enforces required immutable firmId, canonical enums, and single non-array roleTemplateId', () => {
    const firmIdPath = UserModel.schema.path('firmId') as {
      options: { required?: boolean; immutable?: boolean };
    };
    expect(firmIdPath.options.required).toBe(true);
    expect(firmIdPath.options.immutable).toBe(true);

    const userTypePath = UserModel.schema.path('userType') as {
      options: { enum?: string[]; required?: boolean };
    };
    expect(userTypePath.options.required).toBe(true);
    expect(userTypePath.options.enum).toEqual([...USER_TYPES]);

    const statusPath = UserModel.schema.path('status') as {
      options: { enum?: string[]; required?: boolean };
    };
    expect(statusPath.options.required).toBe(true);
    expect(statusPath.options.enum).toEqual([...ACCOUNT_STATUSES]);

    const roleTemplatePath = UserModel.schema.path('roleTemplateId') as {
      instance?: string;
      options: { required?: boolean };
    };
    expect(roleTemplatePath.instance).toBe('ObjectId');
    expect(roleTemplatePath.options.required).toBe(true);

    expect(UserModel.schema.path('permissionOverrides')).toBeDefined();
    expect(UserModel.schema.path('fieldVisibility')).toBeDefined();
    expect(UserModel.schema.path('assignedProjectIdsCache')).toBeDefined();
    expect(UserModel.schema.path('mustResetPassword')).toBeDefined();
    expect(UserModel.schema.path('lastLoginAt')).toBeDefined();
    expect(UserModel.schema.path('authzVersion')).toBeDefined();

    for (const secretPath of ['passwordHash', 'resetTokenHash', 'inviteTokenHash'] as const) {
      const schemaPath = UserModel.schema.path(secretPath) as { options: { select?: boolean } };
      expect(schemaPath.options.select).toBe(false);
    }

    for (const trackingField of FORBIDDEN_TRACKING_FIELDS) {
      expect(UserModel.schema.path(trackingField)).toBeUndefined();
    }
  });

  it('enforces firm-scoped partial unique indexes and zero global unique indexes on email/mobile (L-07)', () => {
    const indexes = UserModel.schema.indexes();

    const emailUq = indexes.find(
      ([, opts]) => (opts as { name?: string }).name === 'uq_users_firm_normalized_email',
    );
    expect(emailUq).toBeDefined();
    expect(emailUq?.[0]).toEqual({ firmId: 1, normalizedEmail: 1 });
    expect((emailUq?.[1] as { unique?: boolean }).unique).toBe(true);
    expect(
      (emailUq?.[1] as { partialFilterExpression?: Record<string, unknown> })
        .partialFilterExpression,
    ).toEqual({ normalizedEmail: { $type: 'string' } });

    const mobileUq = indexes.find(
      ([, opts]) => (opts as { name?: string }).name === 'uq_users_firm_normalized_mobile',
    );
    expect(mobileUq).toBeDefined();
    expect(mobileUq?.[0]).toEqual({ firmId: 1, normalizedMobile: 1 });
    expect((mobileUq?.[1] as { unique?: boolean }).unique).toBe(true);
    expect(
      (mobileUq?.[1] as { partialFilterExpression?: Record<string, unknown> })
        .partialFilterExpression,
    ).toEqual({ normalizedMobile: { $type: 'string' } });

    const globalUniqueOnIdentity = indexes.filter(([keys, opts]) => {
      if ((opts as { unique?: boolean }).unique !== true) return false;
      const keyNames = Object.keys(keys);
      return (
        !keyNames.includes('firmId') &&
        keyNames.some((k) => ['email', 'normalizedEmail', 'mobile', 'normalizedMobile'].includes(k))
      );
    });
    expect(globalUniqueOnIdentity).toEqual([]);
  });

  it('validates email-or-mobile-required and strips secret hashes on toJSON/toObject', async () => {
    const firmId = new mongoose.Types.ObjectId();
    const roleTemplateId = new mongoose.Types.ObjectId();

    const user = new UserModel({
      firmId,
      userType: 'firmAdmin',
      fullName: 'Anita Desai',
      email: 'anita@firm.in',
      normalizedEmail: 'anita@firm.in',
      passwordHash: FAKE_HASH,
      roleTemplateId,
      resetTokenHash: 'a'.repeat(64),
      inviteTokenHash: 'b'.repeat(64),
    });
    await user.validate();

    const json = user.toJSON() as unknown as Record<string, unknown>;
    const obj = user.toObject() as unknown as Record<string, unknown>;
    for (const secretKey of ['passwordHash', 'resetTokenHash', 'inviteTokenHash']) {
      expect(secretKey in json).toBe(false);
      expect(secretKey in obj).toBe(false);
    }

    const emptyIdUser = new UserModel({
      firmId,
      userType: 'staff',
      fullName: 'Empty Identity',
      passwordHash: FAKE_HASH,
      roleTemplateId,
    });
    await expect(emptyIdUser.validate()).rejects.toThrow(
      /At least one of normalizedEmail or normalizedMobile is required/,
    );
  });
});
