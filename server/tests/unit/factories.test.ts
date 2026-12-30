import { beforeEach, describe, expect, it } from 'vitest';

import {
  createObjectIdHex,
  createTestActorContext,
  createTestDateOnly,
  createTestFirm,
  createTestMoneyString,
  createTestSharedCase,
  createTestSharedClient,
  resetFactorySequence,
  SYNTHETIC_TEST_LABEL,
} from '../helpers/factories.js';

describe('synthetic test data factories', () => {
  beforeEach(() => {
    resetFactorySequence();
  });

  it('generates unique 24-hex ObjectId strings', () => {
    const first = createObjectIdHex();
    const second = createObjectIdHex();

    expect(first).toMatch(/^[0-9a-f]{24}$/);
    expect(second).toMatch(/^[0-9a-f]{24}$/);
    expect(first).not.toBe(second);
  });

  it('creates synthetic firms with locked Pre-P012 privacy and approval defaults', () => {
    const firmA = createTestFirm();
    const firmB = createTestFirm();
    const firmC = createTestFirm();

    expect(firmA.firmCode).toBe('FA');
    expect(firmB.firmCode).toBe('FB');
    expect(firmC.firmCode).toBe('FC');
    expect(firmA.dataLabel).toBe(SYNTHETIC_TEST_LABEL);
    expect(firmA.privacyFlags.allowGroupFinanceSummary).toBe(false);
    expect(firmA.approvalFlags).toEqual({
      expense: false,
      counselFeeOverride: true,
      invoiceFinalization: true,
      financialAdjustment: true,
      creditNote: true,
    });
  });

  it('enforces unified login_sessions actor invariants on actor contexts', () => {
    const platformCtx = createTestActorContext('platformAdmin');
    expect(platformCtx.actorType).toBe('platformAdmin');
    expect(platformCtx.firmId).toBeNull();

    const firmCtx = createTestActorContext('firmUser');
    expect(firmCtx.actorType).toBe('firmUser');
    expect(firmCtx.firmId).toMatch(/^[0-9a-f]{24}$/);

    expect(() => createTestActorContext('platformAdmin', { firmId: 'firm-a' })).toThrow(
      /firmId: null/,
    );
    expect(() => createTestActorContext('firmUser', { firmId: null })).toThrow(/non-null firmId/);
  });

  it('creates synthetic shared clients and cases without real PII', () => {
    const defaultClient = createTestSharedClient();
    const optOutClient = createTestSharedClient({ sharingConsent: false });

    expect(defaultClient.dataLabel).toBe(SYNTHETIC_TEST_LABEL);
    expect(defaultClient.sharingConsent).toBe(true);
    expect(defaultClient.email.endsWith('@synth.example')).toBe(true);
    expect(optOutClient.sharingConsent).toBe(false);

    const openCase = createTestSharedCase();
    const preFilingRestricted = createTestSharedCase({
      caseNumber: null,
      caseYear: null,
      isRestricted: true,
    });

    expect(openCase.dataLabel).toBe(SYNTHETIC_TEST_LABEL);
    expect(openCase.isRestricted).toBe(false);
    expect(openCase.caseNumber).toBeTruthy();
    expect(preFilingRestricted.caseNumber).toBeNull();
    expect(preFilingRestricted.caseYear).toBeNull();
    expect(preFilingRestricted.isRestricted).toBe(true);
  });

  it('validates exact string money values and strict date-only strings', () => {
    expect(createTestMoneyString('1000')).toBe('1000.00');
    expect(createTestMoneyString('0025.5')).toBe('25.50');
    expect(createTestMoneyString('-0.00')).toBe('0.00');
    expect(createTestMoneyString('-42.1')).toBe('-42.10');
    expect(() => createTestMoneyString('10.123')).toThrow(/Invalid money string/);
    expect(() => createTestMoneyString('abc')).toThrow(/Invalid money string/);
    expect(() => createTestMoneyString(100 as unknown as string)).toThrow(/never JS Number/);

    expect(createTestDateOnly('2026-04-01')).toBe('2026-04-01');
    expect(() => createTestDateOnly('2026-04-01T10:00:00Z')).toThrow(/YYYY-MM-DD/);
  });
});
