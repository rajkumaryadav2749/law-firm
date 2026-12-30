import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';

import { FIRM_STATUSES } from '@/constants/enums.js';
import { UserModel } from '@/models/access/user.model.js';
import { PlatformAdminModel } from '@/models/platform/platformAdmin.model.js';
import { PlatformFirmModel } from '@/models/platform/platformFirm.model.js';

const FAKE_HASH = '$2b$04$edKGcpwpKObiHVgQWB4emujrFmiNS1VG6fuQ7ayZ5DTVYHDVZj7zO';
const FAKE_TOKEN_HASH = 'a'.repeat(64);

describe('auth identity Mongoose models', () => {
  it('validates PlatformFirmModel with canonical FIRM_STATUSES including archived', async () => {
    for (const status of FIRM_STATUSES) {
      const firm = new PlatformFirmModel({
        firmCode: 'fa01',
        shortCode: 'fa',
        legalName: 'Verma & Associates LLP',
        displayName: 'Verma Associates',
        status,
      });
      await firm.validate();
      expect(firm.firmCode).toBe('FA01');
      expect(firm.shortCode).toBe('FA');
    }

    const badFirm = new PlatformFirmModel({
      firmCode: 'FA01',
      shortCode: 'FA',
      legalName: 'Verma & Associates LLP',
      displayName: 'Verma Associates',
      status: 'closed',
    });
    await expect(badFirm.validate()).rejects.toThrow();
  });

  it('omits firmId from PlatformAdminModel schema and strips secrets from toJSON/toObject', async () => {
    expect(PlatformAdminModel.schema.path('firmId')).toBeUndefined();

    const admin = new PlatformAdminModel({
      adminName: 'Root Platform Admin',
      email: 'admin@platform.example',
      normalizedEmail: 'ADMIN@PLATFORM.EXAMPLE',
      passwordHash: FAKE_HASH,
      resetTokenHash: FAKE_TOKEN_HASH,
      inviteTokenHash: FAKE_TOKEN_HASH,
    });
    await admin.validate();

    expect(admin.normalizedEmail).toBe('admin@platform.example');
    expect(admin.mfaEnabled).toBe(true);
    expect(admin.platformPermissions.manageFirms).toBe(false);

    const json = admin.toJSON() as unknown as Record<string, unknown>;
    const obj = admin.toObject() as unknown as Record<string, unknown>;
    for (const secretKey of ['passwordHash', 'resetTokenHash', 'inviteTokenHash']) {
      expect(secretKey in json).toBe(false);
      expect(secretKey in obj).toBe(false);
    }
    expect('firmId' in json).toBe(false);
  });

  it('validates UserModel tenant/role/identifier rules and strips secret hashes on serialization', async () => {
    const firmId = new mongoose.Types.ObjectId();
    const roleTemplateId = new mongoose.Types.ObjectId();

    const emailUser = new UserModel({
      firmId,
      userType: 'user',
      fullName: 'Meera Sharma',
      email: 'meera@chambers.in',
      normalizedEmail: 'meera@chambers.in',
      passwordHash: FAKE_HASH,
      roleTemplateId,
      resetTokenHash: FAKE_TOKEN_HASH,
      inviteTokenHash: FAKE_TOKEN_HASH,
    });
    await emailUser.validate();

    const json = emailUser.toJSON() as unknown as Record<string, unknown>;
    const obj = emailUser.toObject() as unknown as Record<string, unknown>;
    for (const secretKey of ['passwordHash', 'resetTokenHash', 'inviteTokenHash']) {
      expect(secretKey in json).toBe(false);
      expect(secretKey in obj).toBe(false);
    }
    expect(emailUser.fieldVisibility.canViewInternalSynopsis).toBe(false);
    expect(emailUser.fieldVisibility.canViewCounselFees).toBe(false);

    const mobileOnlyUser = new UserModel({
      firmId,
      userType: 'staff',
      fullName: 'Ramesh Clerk',
      mobile: '+91-9876543210',
      normalizedMobile: '+919876543210',
      passwordHash: FAKE_HASH,
      roleTemplateId,
    });
    await mobileOnlyUser.validate();

    const noIdentifierUser = new UserModel({
      firmId,
      userType: 'user',
      fullName: 'No Contact',
      passwordHash: FAKE_HASH,
      roleTemplateId,
    });
    await expect(noIdentifierUser.validate()).rejects.toThrow(
      /At least one of normalizedEmail or normalizedMobile is required/,
    );

    const missingFirmUser = new UserModel({
      userType: 'user',
      fullName: 'Missing Tenant',
      normalizedEmail: 'x@y.in',
      passwordHash: FAKE_HASH,
      roleTemplateId,
    });
    await expect(missingFirmUser.validate()).rejects.toThrow();
  });
});
