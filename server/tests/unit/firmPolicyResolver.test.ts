import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';

import {
  createDefaultApprovalFlags,
  createDefaultPrivacyFlags,
  type ScheduledApprovalChanges,
} from '@/models/platform/firmSettings.model.js';
import { AppError } from '@/utils/appError.js';
import { getCurrentIstDateOnly } from '@/utils/dateOnly.js';
import {
  assertHistoricalRecordUnaffectedByPolicyChange,
  evaluateSuperAdminFinanceSummaryAccess,
  HISTORICAL_IMMUTABLE_RECORD_STATUSES,
  isApprovalRequiredForNewRecord,
  resolveEffectiveApprovalFlags,
  validatePolicyEffectiveFromDate,
} from '@/utils/firmPolicyResolver.js';

describe('firmPolicyResolver (019.3)', () => {
  const actorId = new Types.ObjectId('683000000000000000000101');
  const todayIst = '2026-12-31';

  describe('validatePolicyEffectiveFromDate', () => {
    it('accepts today IST and future dates up to 365 days ahead', () => {
      expect(validatePolicyEffectiveFromDate('2026-12-31', todayIst)).toBe('2026-12-31');
      expect(validatePolicyEffectiveFromDate('2027-01-01', todayIst)).toBe('2027-01-01');
      expect(validatePolicyEffectiveFromDate('2027-12-31', todayIst)).toBe('2027-12-31');
    });

    it('rejects backdated effectiveFrom dates and dates beyond 365 days', () => {
      expect(() => validatePolicyEffectiveFromDate('2026-12-30', todayIst)).toThrowError(AppError);
      expect(() => validatePolicyEffectiveFromDate('2028-01-01', todayIst)).toThrowError(AppError);
      try {
        validatePolicyEffectiveFromDate('2026-12-30', todayIst);
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).statusCode).toBe(400);
        expect((err as AppError).message).toMatch(/prospectively/i);
      }
    });

    it('rejects malformed or impossible calendar dates', () => {
      expect(() => validatePolicyEffectiveFromDate('2026-02-30', todayIst)).toThrowError(AppError);
      expect(() => validatePolicyEffectiveFromDate('31-12-2026', todayIst)).toThrowError(AppError);
      expect(() => validatePolicyEffectiveFromDate('2026-12-31', 'invalid-ref')).toThrowError(
        AppError,
      );
    });
  });

  describe('resolveEffectiveApprovalFlags & isApprovalRequiredForNewRecord', () => {
    it('returns canonical C22-05 defaults and *RequiresApproval aliases', () => {
      const resolved = resolveEffectiveApprovalFlags(
        { approvalFlags: createDefaultApprovalFlags() },
        todayIst,
      );

      expect(resolved.asOfDateOnly).toBe(todayIst);
      expect(resolved.flags).toEqual({
        expense: false,
        counselFeeOverride: true,
        invoiceFinalization: true,
        financialAdjustment: true,
        creditNote: true,
      });
      expect(resolved.aliases).toEqual({
        expenseRequiresApproval: false,
        counselFeeOverrideRequiresApproval: true,
        invoiceFinalizationRequiresApproval: true,
        financialAdjustmentRequiresApproval: true,
        creditNoteRequiresApproval: true,
      });
      expect(Object.isFrozen(resolved)).toBe(true);
      expect(Object.isFrozen(resolved.flags)).toBe(true);
      expect(Object.isFrozen(resolved.aliases)).toBe(true);
    });

    it('applies scheduled approval changes strictly on or after effectiveFrom (Asia/Kolkata zero-shift)', () => {
      const scheduledApprovalChanges: ScheduledApprovalChanges = {
        expense: {
          targetValue: true,
          effectiveFrom: '2027-01-15',
          scheduledAt: new Date('2026-12-31T12:00:00.000Z'),
          scheduledBy: actorId,
          reason: 'Adopt expense approval policy from mid-January',
        },
        creditNote: {
          targetValue: false,
          effectiveFrom: '2027-02-01',
          scheduledAt: new Date('2026-12-31T12:00:00.000Z'),
          scheduledBy: actorId,
          reason: 'Relax credit note approval starting February',
        },
      };

      const settings = {
        approvalFlags: createDefaultApprovalFlags(),
        scheduledApprovalChanges,
      };

      expect(isApprovalRequiredForNewRecord(settings, 'expense', '2027-01-14')).toBe(false);
      expect(isApprovalRequiredForNewRecord(settings, 'expense', '2027-01-15')).toBe(true);
      expect(isApprovalRequiredForNewRecord(settings, 'expense', '2027-01-20')).toBe(true);
      expect(isApprovalRequiredForNewRecord(settings, 'creditNote', '2027-01-31')).toBe(true);
      expect(isApprovalRequiredForNewRecord(settings, 'creditNote', '2027-02-01')).toBe(false);

      // 2027-01-14T19:00:00Z is already 2027-01-15 00:30 IST in Asia/Kolkata
      const istRolledDate = getCurrentIstDateOnly(new Date('2027-01-14T19:00:00.000Z'));
      expect(istRolledDate).toBe('2027-01-15');
      expect(isApprovalRequiredForNewRecord(settings, 'expense', istRolledDate)).toBe(true);
    });
  });

  describe('assertHistoricalRecordUnaffectedByPolicyChange', () => {
    it('confirms all completed historical statuses remain unaffected by policy toggles', () => {
      for (const status of HISTORICAL_IMMUTABLE_RECORD_STATUSES) {
        expect(assertHistoricalRecordUnaffectedByPolicyChange(status)).toEqual({
          unaffected: true,
          recordStatus: status,
        });
      }
    });

    it('rejects mutable in-flight statuses so callers evaluate prospective policy instead', () => {
      expect(() => assertHistoricalRecordUnaffectedByPolicyChange('draft')).toThrowError(AppError);
      expect(() => assertHistoricalRecordUnaffectedByPolicyChange('pendingApproval')).toThrowError(
        AppError,
      );
    });
  });

  describe('evaluateSuperAdminFinanceSummaryAccess (TEN-008 / TEN-009 / RC-06)', () => {
    it('denies access by default and when privacyFlags is missing', () => {
      expect(
        evaluateSuperAdminFinanceSummaryAccess({
          firmStatus: 'active',
          privacyFlags: createDefaultPrivacyFlags(),
        }),
      ).toEqual({
        allowed: false,
        reason: 'FIRM_OPTED_OUT',
        summaryScope: 'none',
        underlyingDetailsAccessible: false,
      });

      expect(
        evaluateSuperAdminFinanceSummaryAccess({
          firmStatus: 'active',
          privacyFlags: null,
        }),
      ).toEqual({
        allowed: false,
        reason: 'FIRM_OPTED_OUT',
        summaryScope: 'none',
        underlyingDetailsAccessible: false,
      });
    });

    it('grants aggregatedSummaryOnly when active firm explicitly opts in, never underlying details', () => {
      expect(
        evaluateSuperAdminFinanceSummaryAccess({
          firmStatus: 'active',
          privacyFlags: { allowGroupFinanceSummary: true },
        }),
      ).toEqual({
        allowed: true,
        reason: 'EXPLICIT_FIRM_OPT_IN',
        summaryScope: 'aggregatedSummaryOnly',
        underlyingDetailsAccessible: false,
      });
    });

    it('denies access for suspended, archived, or pending firms even if opted in', () => {
      for (const status of ['suspended', 'archived', 'pending'] as const) {
        expect(
          evaluateSuperAdminFinanceSummaryAccess({
            firmStatus: status,
            privacyFlags: { allowGroupFinanceSummary: true },
          }),
        ).toEqual({
          allowed: false,
          reason: 'FIRM_NOT_ACTIVE',
          summaryScope: 'none',
          underlyingDetailsAccessible: false,
        });
      }
    });
  });
});
