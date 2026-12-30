import { describe, expect, it } from 'vitest';

import {
  constantTimeHexEqual,
  detectLoginIdentifierType,
  generateOpaqueToken,
  hashOpaqueToken,
  normalizeEmail,
  normalizeFirmCode,
  normalizeMobile,
} from '@/utils/identity.js';

describe('identity normalization and opaque token utilities', () => {
  it('normalizes valid firm codes and rejects invalid patterns', () => {
    expect(normalizeFirmCode('  fa_01-del  ')).toBe('FA_01-DEL');
    expect(normalizeFirmCode('fb')).toBe('FB');
    expect(() => normalizeFirmCode('a')).toThrow(/Invalid firmCode/);
    expect(() => normalizeFirmCode('bad code!')).toThrow(/Invalid firmCode/);
    expect(() => normalizeFirmCode('A'.repeat(21))).toThrow(/Invalid firmCode/);
  });

  it('normalizes email and mobile identifiers and detects login identifier kind', () => {
    expect(normalizeEmail('  Adv.Meera@Chambers.IN ')).toBe('adv.meera@chambers.in');
    expect(() => normalizeEmail('not-an-email')).toThrow(/Invalid email/);

    expect(normalizeMobile(' +91 (98765)-43210 ')).toBe('+919876543210');
    expect(normalizeMobile('98765 43210')).toBe('9876543210');
    expect(() => normalizeMobile('12345')).toThrow(/Invalid mobile/);
    expect(() => normalizeMobile('98765abc10')).toThrow(/Invalid mobile/);

    expect(detectLoginIdentifierType(' User@Firm.In ')).toEqual({
      kind: 'email',
      normalized: 'user@firm.in',
    });
    expect(detectLoginIdentifierType('+91 98765-43210')).toEqual({
      kind: 'mobile',
      normalized: '+919876543210',
    });
    expect(() => detectLoginIdentifierType('   ')).toThrow(/Login identifier is required/);
  });

  it('generates opaque base64url tokens with deterministic SHA-256 digests', () => {
    const first = generateOpaqueToken(32);
    const second = generateOpaqueToken(32);

    expect(first.rawToken.length).toBeGreaterThanOrEqual(40);
    expect(first.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(first.tokenHash).toBe(hashOpaqueToken(first.rawToken));
    expect(first.rawToken).not.toBe(second.rawToken);
    expect(first.tokenHash).not.toBe(second.tokenHash);

    expect(() => generateOpaqueToken(8)).toThrow(/Opaque token length/);
    expect(() => hashOpaqueToken('   ')).toThrow(/non-empty/);
  });

  it('compares hex digests in constant time and fails closed on invalid input', () => {
    const hashA = hashOpaqueToken('alpha-token');
    const hashB = hashOpaqueToken('beta-token');

    expect(constantTimeHexEqual(hashA, hashA)).toBe(true);
    expect(constantTimeHexEqual(hashA, hashA.toUpperCase())).toBe(true);
    expect(constantTimeHexEqual(hashA, hashB)).toBe(false);
    expect(constantTimeHexEqual(hashA, hashA.slice(0, -2))).toBe(false);
    expect(constantTimeHexEqual('abc', 'abc')).toBe(false);
    expect(constantTimeHexEqual('zzzz', 'zzzz')).toBe(false);
  });
});
