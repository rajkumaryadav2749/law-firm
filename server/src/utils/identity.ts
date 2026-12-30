import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import { AppError } from '@/utils/appError.js';

const FIRM_CODE_PATTERN = /^[A-Z0-9_-]{2,20}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MOBILE_NORMALIZED_PATTERN = /^\+?\d{10,15}$/;
const HEX_PATTERN = /^[0-9a-fA-F]+$/;

export interface DetectedLoginIdentifier {
  kind: 'email' | 'mobile';
  normalized: string;
}

export interface GeneratedOpaqueToken {
  rawToken: string;
  tokenHash: string;
}

/**
 * Normalizes a firm code (`trim + uppercase`) and validates `^[A-Z0-9_-]{2,20}$`.
 */
export function normalizeFirmCode(firmCode: string): string {
  const normalized = firmCode.trim().toUpperCase();
  if (!FIRM_CODE_PATTERN.test(normalized)) {
    throw AppError.validationError(
      'Invalid firmCode: must be 2-20 characters using A-Z, 0-9, underscore, or hyphen',
    );
  }
  return normalized;
}

/**
 * Normalizes an email address (`trim + lowercase`) and checks basic structure.
 */
export function normalizeEmail(email: string): string {
  const normalized = email.trim().toLowerCase();
  if (normalized.length > 254 || !EMAIL_PATTERN.test(normalized)) {
    throw AppError.validationError('Invalid email address');
  }
  return normalized;
}

/**
 * Normalizes a mobile number by stripping whitespace, hyphens, and parentheses,
 * preserving an optional leading `+` (10-15 digits total).
 */
export function normalizeMobile(mobile: string): string {
  const normalized = mobile.trim().replace(/[\s()-]+/g, '');
  if (!MOBILE_NORMALIZED_PATTERN.test(normalized)) {
    throw AppError.validationError(
      'Invalid mobile number: expected 10 to 15 digits with optional leading +',
    );
  }
  return normalized;
}

/**
 * Classifies a login identifier as either `email` or `mobile` and returns its
 * normalized lookup value.
 */
export function detectLoginIdentifierType(identifier: string): DetectedLoginIdentifier {
  const trimmed = identifier.trim();
  if (!trimmed) {
    throw AppError.validationError('Login identifier is required');
  }
  if (trimmed.includes('@')) {
    return { kind: 'email', normalized: normalizeEmail(trimmed) };
  }
  return { kind: 'mobile', normalized: normalizeMobile(trimmed) };
}

/**
 * Computes the lowercase SHA-256 hex digest of an opaque token. Only the hash
 * is ever persisted in MongoDB.
 */
export function hashOpaqueToken(rawToken: string): string {
  if (typeof rawToken !== 'string' || rawToken.trim().length === 0) {
    throw AppError.validationError('Token must be a non-empty string');
  }
  return createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

/**
 * Generates a cryptographically strong opaque token (base64url) paired with its
 * SHA-256 hex hash for safe database storage.
 */
export function generateOpaqueToken(bytes = 32): GeneratedOpaqueToken {
  if (!Number.isInteger(bytes) || bytes < 16 || bytes > 128) {
    throw AppError.validationError('Opaque token length must be an integer between 16 and 128');
  }
  const rawToken = randomBytes(bytes).toString('base64url');
  return {
    rawToken,
    tokenHash: hashOpaqueToken(rawToken),
  };
}

/**
 * Constant-time comparison for equal-length hex digests. Returns `false` safely
 * on length mismatches or non-hex inputs without throwing.
 */
export function constantTimeHexEqual(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') {
    return false;
  }
  if (a.length === 0 || a.length !== b.length || a.length % 2 !== 0) {
    return false;
  }
  if (!HEX_PATTERN.test(a) || !HEX_PATTERN.test(b)) {
    return false;
  }
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}
