import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';

import { LoginSessionModel } from '@/models/documents-audit/loginSession.model.js';

const FAKE_TOKEN_HASH = 'a'.repeat(64);

describe('LoginSessionModel (unified login_sessions)', () => {
  it('accepts valid firmUser and platformAdmin sessions and strips refreshTokenHash on serialization', async () => {
    const firmId = new mongoose.Types.ObjectId();
    const actorId = new mongoose.Types.ObjectId();
    const now = new Date('2026-12-30T10:00:00.000Z');
    const idle = new Date(now.getTime() + 60 * 60 * 1000);
    const abs = new Date(now.getTime() + 24 * 60 * 60 * 1000);

    const firmSession = new LoginSessionModel({
      actorType: 'firmUser',
      actorId,
      firmId,
      familyId: 'family-firm-0001',
      refreshTokenHash: FAKE_TOKEN_HASH,
      lastActivityAt: now,
      idleExpiresAt: idle,
      expiresAt: abs,
    });
    await firmSession.validate();

    const firmJson = firmSession.toJSON() as unknown as Record<string, unknown>;
    const firmObj = firmSession.toObject() as unknown as Record<string, unknown>;
    expect('refreshTokenHash' in firmJson).toBe(false);
    expect('refreshTokenHash' in firmObj).toBe(false);

    const adminSession = new LoginSessionModel({
      actorType: 'platformAdmin',
      actorId,
      firmId: null,
      familyId: 'family-admin-0001',
      refreshTokenHash: FAKE_TOKEN_HASH,
      lastActivityAt: now,
      idleExpiresAt: idle,
      expiresAt: abs,
    });
    await adminSession.validate();
    expect(adminSession.firmId).toBeNull();
  });

  it('rejects platformAdmin with non-null firmId and firmUser with null firmId', async () => {
    const now = new Date('2026-12-30T10:00:00.000Z');
    const abs = new Date(now.getTime() + 24 * 60 * 60 * 1000);

    const badAdmin = new LoginSessionModel({
      actorType: 'platformAdmin',
      actorId: new mongoose.Types.ObjectId(),
      firmId: new mongoose.Types.ObjectId(),
      familyId: 'family-bad-admin',
      refreshTokenHash: FAKE_TOKEN_HASH,
      lastActivityAt: now,
      idleExpiresAt: abs,
      expiresAt: abs,
    });
    await expect(badAdmin.validate()).rejects.toThrow(
      /platformAdmin sessions must have firmId strictly set to null/,
    );

    const badFirmUser = new LoginSessionModel({
      actorType: 'firmUser',
      actorId: new mongoose.Types.ObjectId(),
      firmId: null,
      familyId: 'family-bad-firm',
      refreshTokenHash: FAKE_TOKEN_HASH,
      lastActivityAt: now,
      idleExpiresAt: abs,
      expiresAt: abs,
    });
    await expect(badFirmUser.validate()).rejects.toThrow(
      /firmUser sessions require a non-null firmId ObjectId/,
    );
  });

  it('contains zero IP address, user-agent, or device fingerprint fields (OOS-16)', () => {
    const paths = Object.keys(LoginSessionModel.schema.paths);
    for (const forbidden of ['ip', 'ipAddress', 'userAgent', 'device', 'deviceId', 'fingerprint']) {
      expect(paths).not.toContain(forbidden);
    }
  });
});
