import { describe, expect, it } from 'vitest';

import {
  DEFAULT_BCRYPT_ROUNDS,
  hashPassword,
  PASSWORD_POLICY_RULES,
  validatePasswordStrength,
  verifyPassword,
  verifyPasswordAgainstDummy,
} from '@/utils/password.js';

describe('password hashing and strength policy utilities', () => {
  it('enforces length, 72-byte UTF-8 bcrypt ceiling, and character-class rules', () => {
    expect(DEFAULT_BCRYPT_ROUNDS).toBe(12);
    expect(PASSWORD_POLICY_RULES.maxUtf8Bytes).toBe(72);

    const weakShort = validatePasswordStrength('Ab1!');
    expect(weakShort.valid).toBe(false);
    expect(weakShort.violations.some((v) => v.includes('at least 10'))).toBe(true);

    const missingUpper = validatePasswordStrength('lowercase1!');
    expect(missingUpper.valid).toBe(false);
    expect(missingUpper.violations.some((v) => v.includes('uppercase'))).toBe(true);

    const missingLower = validatePasswordStrength('UPPERCASE1!');
    expect(missingLower.valid).toBe(false);
    expect(missingLower.violations.some((v) => v.includes('lowercase'))).toBe(true);

    const missingDigit = validatePasswordStrength('NoDigitHere!!');
    expect(missingDigit.valid).toBe(false);
    expect(missingDigit.violations.some((v) => v.includes('digit'))).toBe(true);

    const missingSpecial = validatePasswordStrength('NoSpecial1234');
    expect(missingSpecial.valid).toBe(false);
    expect(missingSpecial.violations.some((v) => v.includes('special'))).toBe(true);

    const over72BytesAscii = 'Aa1!' + 'x'.repeat(69);
    expect(validatePasswordStrength(over72BytesAscii).valid).toBe(false);
    expect(validatePasswordStrength(over72BytesAscii).violations).toContain(
      'Must be at most 72 UTF-8 bytes',
    );

    const over72BytesMultibyte = 'Aa1!' + '₹'.repeat(24);
    expect(over72BytesMultibyte.length).toBeLessThan(72);
    expect(Buffer.byteLength(over72BytesMultibyte, 'utf8')).toBeGreaterThan(72);
    expect(validatePasswordStrength(over72BytesMultibyte).valid).toBe(false);

    expect(validatePasswordStrength('Strong#Pass2026')).toEqual({
      valid: true,
      violations: [],
    });
  });

  it('hashes and verifies passwords with bcryptjs and rejects >72-byte prefix matches', async () => {
    const base = 'Aa1!' + 'k'.repeat(68);
    expect(Buffer.byteLength(base, 'utf8')).toBe(72);

    const digest = await hashPassword(base, 4);
    expect(digest).toMatch(/^\$2[aby]\$04\$/);
    expect(await verifyPassword(base, digest)).toBe(true);
    expect(await verifyPassword(base + 'Z', digest)).toBe(false);
    expect(await verifyPassword('Wrong#Pass2026', digest)).toBe(false);
    expect(await verifyPassword('Strong#Pass2026', 'not-a-valid-hash')).toBe(false);

    await expect(hashPassword('weak')).rejects.toThrow(/Password does not meet security policy/);
    await expect(hashPassword('Strong#Pass2026', 4.5)).rejects.toThrow(/integer/);
  });

  it('executes constant-cost dummy verification safely for normal and oversized inputs', async () => {
    await expect(verifyPasswordAgainstDummy('Wrong#Pass2026')).resolves.toBeUndefined();
    await expect(verifyPasswordAgainstDummy('x'.repeat(120))).resolves.toBeUndefined();
  });
});
