import {
  assertValidJobSecurityContext,
  type JobActorType,
  type JobSecurityContext,
} from '@/config/queue.js';

import { assertValidDateOnly } from './clock.js';

export const SYNTHETIC_TEST_LABEL = 'SYNTHETIC_TEST_ONLY' as const;

const MONEY_STRING_PATTERN = /^(-?)(\d+)(?:\.(\d{1,2}))?$/;
const DEFAULT_FIRM_CODES = ['FA', 'FB', 'FC'] as const;

let sequenceCounter = 0;

function nextSequence(): number {
  sequenceCounter += 1;
  return sequenceCounter;
}

/**
 * Resets the deterministic sequence counter for tests that need reproducible IDs.
 */
export function resetFactorySequence(): void {
  sequenceCounter = 0;
}

/**
 * Generates a deterministic, collision-safe 24-character lowercase hex ObjectId string.
 */
export function createObjectIdHex(): string {
  return nextSequence().toString(16).padStart(24, '0');
}

export interface TestFirmFixture {
  id: string;
  dataLabel: typeof SYNTHETIC_TEST_LABEL;
  firmCode: string;
  shortCode: string;
  legalName: string;
  displayName: string;
  status: 'pending' | 'active' | 'suspended' | 'archived';
  timezone: 'Asia/Kolkata';
  currency: 'INR';
  financialYearStartMonth: 4;
  privacyFlags: {
    allowGroupFinanceSummary: boolean;
  };
  approvalFlags: {
    expense: boolean;
    counselFeeOverride: boolean;
    invoiceFinalization: boolean;
    financialAdjustment: boolean;
    creditNote: boolean;
  };
}

/**
 * Creates a synthetic firm fixture aligned with Pre-P012 locked defaults:
 * `allowGroupFinanceSummary: false`, expense approval `false`, other 4 approvals `true`.
 */
export function createTestFirm(overrides: Partial<TestFirmFixture> = {}): TestFirmFixture {
  const seq = nextSequence();
  const defaultCode = DEFAULT_FIRM_CODES[seq - 1] ?? `F${String(seq).padStart(2, '0')}`;
  const firmCode = overrides.firmCode ?? defaultCode;

  return {
    id: overrides.id ?? seq.toString(16).padStart(24, '0'),
    dataLabel: SYNTHETIC_TEST_LABEL,
    firmCode,
    shortCode: overrides.shortCode ?? firmCode,
    legalName: overrides.legalName ?? `Synthetic Chambers ${firmCode} LLP`,
    displayName: overrides.displayName ?? `Synthetic Chambers ${firmCode}`,
    status: overrides.status ?? 'active',
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    financialYearStartMonth: 4,
    privacyFlags: {
      allowGroupFinanceSummary: overrides.privacyFlags?.allowGroupFinanceSummary ?? false,
    },
    approvalFlags: {
      expense: overrides.approvalFlags?.expense ?? false,
      counselFeeOverride: overrides.approvalFlags?.counselFeeOverride ?? true,
      invoiceFinalization: overrides.approvalFlags?.invoiceFinalization ?? true,
      financialAdjustment: overrides.approvalFlags?.financialAdjustment ?? true,
      creditNote: overrides.approvalFlags?.creditNote ?? true,
    },
  };
}

/**
 * Creates a validated `JobSecurityContext` matching the unified `login_sessions` invariant:
 * - `platformAdmin` -> `firmId` is strictly `null`
 * - `firmUser`      -> `firmId` is strictly a non-empty string
 */
export function createTestActorContext(
  actorType: JobActorType,
  overrides: Partial<Omit<JobSecurityContext, 'actorType'>> = {},
): JobSecurityContext {
  const seq = nextSequence();
  const resolvedFirmId =
    actorType === 'platformAdmin'
      ? overrides.firmId === undefined
        ? null
        : overrides.firmId
      : overrides.firmId === undefined
        ? createObjectIdHex()
        : overrides.firmId;

  const ctx: JobSecurityContext = {
    actorType,
    actorId: overrides.actorId ?? createObjectIdHex(),
    firmId: resolvedFirmId,
    authzVersionSnapshot: overrides.authzVersionSnapshot ?? 1,
    requestId: overrides.requestId ?? `req-test-${String(seq).padStart(4, '0')}`,
  };

  assertValidJobSecurityContext(ctx);
  return ctx;
}

export interface TestSharedClientFixture {
  id: string;
  dataLabel: typeof SYNTHETIC_TEST_LABEL;
  sharedClientCode: string;
  clientType: 'individual' | 'corporate';
  clientName: string;
  phone: string;
  email: string;
  city: string;
  sharingConsent: boolean;
  privateOwnerFirmId: string | null;
}

/**
 * Creates a synthetic shared client fixture (`sharingConsent` defaults to `true`).
 */
export function createTestSharedClient(
  overrides: Partial<TestSharedClientFixture> = {},
): TestSharedClientFixture {
  const seq = nextSequence();
  const padded = String(seq).padStart(4, '0');

  return {
    id: overrides.id ?? seq.toString(16).padStart(24, '0'),
    dataLabel: SYNTHETIC_TEST_LABEL,
    sharedClientCode: overrides.sharedClientCode ?? `SC-${padded}`,
    clientType: overrides.clientType ?? 'individual',
    clientName: overrides.clientName ?? `Synthetic Client ${padded}`,
    phone: overrides.phone ?? `+91980001${padded}`,
    email: overrides.email ?? `client.${padded}@synth.example`,
    city: overrides.city ?? 'Delhi',
    sharingConsent: overrides.sharingConsent ?? true,
    privateOwnerFirmId: overrides.privateOwnerFirmId ?? null,
  };
}

export interface TestSharedCaseFixture {
  id: string;
  dataLabel: typeof SYNTHETIC_TEST_LABEL;
  sharedCaseCode: string;
  causeTitle: string;
  caseNumber: string | null;
  caseYear: number | null;
  filingDiaryNumber: string;
  diaryYear: number;
  isRestricted: boolean;
  creatorFirmId: string;
  authorizedFirmIds: string[];
}

/**
 * Creates a synthetic shared case fixture (`isRestricted` defaults to `false`;
 * supports pre-filing `caseNumber: null, caseYear: null`).
 */
export function createTestSharedCase(
  overrides: Partial<TestSharedCaseFixture> = {},
): TestSharedCaseFixture {
  const seq = nextSequence();
  const padded = String(seq).padStart(4, '0');

  return {
    id: overrides.id ?? seq.toString(16).padStart(24, '0'),
    dataLabel: SYNTHETIC_TEST_LABEL,
    sharedCaseCode: overrides.sharedCaseCode ?? `SCA-${padded}`,
    causeTitle: overrides.causeTitle ?? `Synthetic Party ${padded} v. Respondent (Test)`,
    caseNumber: overrides.caseNumber === undefined ? `CS(COMM) ${seq}/2026` : overrides.caseNumber,
    caseYear: overrides.caseYear === undefined ? 2026 : overrides.caseYear,
    filingDiaryNumber: overrides.filingDiaryNumber ?? `D-${padded}`,
    diaryYear: overrides.diaryYear ?? 2026,
    isRestricted: overrides.isRestricted ?? false,
    creatorFirmId: overrides.creatorFirmId ?? createObjectIdHex(),
    authorizedFirmIds: overrides.authorizedFirmIds ? [...overrides.authorizedFirmIds] : [],
  };
}

/**
 * Formats and validates an exact 2-decimal INR money string without JS floating-point math.
 */
export function createTestMoneyString(value = '1000.00'): string {
  if (typeof value !== 'string') {
    throw new Error(
      `Money helper strictly requires string input (never JS Number); received ${typeof value}`,
    );
  }
  const trimmed = value.trim();
  const match = MONEY_STRING_PATTERN.exec(trimmed);
  if (!match) {
    throw new Error(
      `Invalid money string "${value}": expected exact decimal string with up to 2 fraction digits`,
    );
  }

  const sign = match[1] ?? '';
  const integerPart = match[2] ?? '0';
  const fractionPart = (match[3] ?? '').padEnd(2, '0');
  const normalizedInt = integerPart.replace(/^0+(?=\d)/, '');
  const normalizedSign = normalizedInt === '0' && fractionPart === '00' ? '' : sign;
  return `${normalizedSign}${normalizedInt}.${fractionPart}`;
}

/**
 * Validates and returns a strict `YYYY-MM-DD` date-only fixture string.
 */
export function createTestDateOnly(value = '2026-04-01'): string {
  return assertValidDateOnly(value);
}
