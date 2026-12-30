import { compare, hash } from 'bcryptjs';

import { AppError } from '@/utils/appError.js';

export const DEFAULT_BCRYPT_ROUNDS = 12 as const;
const MIN_BCRYPT_ROUNDS = 4;
const MAX_BCRYPT_ROUNDS = 15;

export const PASSWORD_POLICY_RULES = {
  minLength: 10,
  maxLength: 128,
  maxUtf8Bytes: 72,
  requireUppercase: true,
  requireLowercase: true,
  requireDigit: true,
  requireSpecial: true,
} as const;

/**
 * Valid precomputed cost-12 bcrypt hash of an unguessable dummy sentinel string.
 * Used when verifying logins for missing/locked accounts so timing stays uniform
 * with zero module-load CPU cost.
 */
const DUMMY_BCRYPT_HASH = '$2b$12$edKGcpwpKObiHVgQWB4emujrFmiNS1VG6fuQ7ayZ5DTVYHDVZj7zO';
const DUMMY_SAFE_INPUT = 'dummy-timing-sentinel-over-72-bytes';

const BCRYPT_HASH_PATTERN = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;

export interface PasswordStrengthResult {
  valid: boolean;
  violations: string[];
}

function resolveBcryptRounds(rounds?: number): number {
  if (rounds === undefined) {
    return DEFAULT_BCRYPT_ROUNDS;
  }
  if (!Number.isInteger(rounds)) {
    throw AppError.validationError('bcrypt rounds must be an integer');
  }
  return Math.max(MIN_BCRYPT_ROUNDS, Math.min(MAX_BCRYPT_ROUNDS, rounds));
}

/**
 * Validates password strength rules including bcrypt's hard 72-byte UTF-8 input
 * ceiling to eliminate silent suffix truncation ambiguity and DoS vectors.
 */
export function validatePasswordStrength(password: string): PasswordStrengthResult {
  const violations: string[] = [];

  if (typeof password !== 'string') {
    return { valid: false, violations: ['Password must be a string'] };
  }

  if (password.length < PASSWORD_POLICY_RULES.minLength) {
    violations.push(`Must be at least ${PASSWORD_POLICY_RULES.minLength} characters long`);
  }
  if (password.length > PASSWORD_POLICY_RULES.maxLength) {
    violations.push(`Must be at most ${PASSWORD_POLICY_RULES.maxLength} characters long`);
  }
  if (Buffer.byteLength(password, 'utf8') > PASSWORD_POLICY_RULES.maxUtf8Bytes) {
    violations.push(`Must be at most ${PASSWORD_POLICY_RULES.maxUtf8Bytes} UTF-8 bytes`);
  }
  if (PASSWORD_POLICY_RULES.requireUppercase && !/[A-Z]/.test(password)) {
    violations.push('Must contain at least one uppercase letter');
  }
  if (PASSWORD_POLICY_RULES.requireLowercase && !/[a-z]/.test(password)) {
    violations.push('Must contain at least one lowercase letter');
  }
  if (PASSWORD_POLICY_RULES.requireDigit && !/\d/.test(password)) {
    violations.push('Must contain at least one digit');
  }
  if (PASSWORD_POLICY_RULES.requireSpecial && !/[^A-Za-z0-9\s]/.test(password)) {
    violations.push('Must contain at least one special character');
  }

  return { valid: violations.length === 0, violations };
}

/**
 * Validates password strength and hashes using `bcryptjs` (default 12 rounds).
 */
export async function hashPassword(
  plainPassword: string,
  rounds: number = DEFAULT_BCRYPT_ROUNDS,
): Promise<string> {
  const check = validatePasswordStrength(plainPassword);
  if (!check.valid) {
    throw AppError.validationError(
      'Password does not meet security policy requirements',
      check.violations.map((issue) => ({ field: 'password', issue })),
    );
  }
  return hash(plainPassword, resolveBcryptRounds(rounds));
}

/**
 * Safely verifies a plaintext password against a stored bcrypt hash without
 * allowing >72-byte truncation matches or leaking format exceptions.
 */
export async function verifyPassword(
  plainPassword: string,
  passwordHash: string,
): Promise<boolean> {
  if (typeof plainPassword !== 'string' || typeof passwordHash !== 'string') {
    return false;
  }
  if (
    plainPassword.length === 0 ||
    Buffer.byteLength(plainPassword, 'utf8') > PASSWORD_POLICY_RULES.maxUtf8Bytes
  ) {
    return false;
  }
  if (!BCRYPT_HASH_PATTERN.test(passwordHash)) {
    return false;
  }
  return compare(plainPassword, passwordHash);
}

/**
 * Executes a real cost-12 `bcryptjs.compare` against a fixed dummy hash so
 * missing-account and locked-account login paths incur uniform CPU work.
 */
export async function verifyPasswordAgainstDummy(plainPassword: string): Promise<void> {
  const safeCandidate =
    typeof plainPassword === 'string' &&
    plainPassword.length > 0 &&
    Buffer.byteLength(plainPassword, 'utf8') <= PASSWORD_POLICY_RULES.maxUtf8Bytes
      ? plainPassword
      : DUMMY_SAFE_INPUT;
  await compare(safeCandidate, DUMMY_BCRYPT_HASH);
}
