import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  getFirmSettings,
  listFirmNumberingCounters,
  listFirmSettingsAuditEvents,
  updateFirmApprovalFlags,
  updateFirmNumberingPrefixes,
  updateFirmPrivacyFlags,
  updateFirmProfileSettings,
} from '@/features/firm-settings/firmSettingsApi';
import { apiClient } from '@/lib/apiClient';

vi.mock('@/lib/apiClient', () => ({
  apiClient: {
    get: vi.fn(),
    patch: vi.fn(),
    post: vi.fn(),
  },
}));

const mockedGet = vi.mocked(apiClient.get);
const mockedPatch = vi.mocked(apiClient.patch);

const SAMPLE_SETTINGS = {
  id: '687000000000000000000010',
  firmId: '687000000000000000000001',
  officeAddress: null,
  contact: null,
  barRegistrationNo: null,
  pan: null,
  primaryGstin: null,
  bankAccount: null,
  logoDocumentId: null,
  letterheadDocumentId: null,
  invoiceTermsAndConditions: '',
  defaultInvoiceDueDays: 30,
  currency: 'INR' as const,
  timezone: 'Asia/Kolkata' as const,
  financialYearStartMonth: 4 as const,
  numberingPrefixes: {
    filePrefix: 'FA',
    invoicePrefix: 'INV',
    receiptPrefix: 'RCPT',
    creditNotePrefix: 'CN',
    counselPaymentPrefix: 'CPAY',
    journalPrefix: 'JRN',
    adjustmentPrefix: 'ADJ',
    sequencePadding: 3,
    separator: '/' as const,
  },
  expenseCategories: [],
  approvalFlags: {
    expense: false,
    counselFeeOverride: true,
    invoiceFinalization: true,
    financialAdjustment: true,
    creditNote: true,
  },
  scheduledApprovalChanges: {},
  lastPolicyChangeAt: null,
  privacyFlags: { allowGroupFinanceSummary: false },
  allowGroupFinanceSummaryUpdatedAt: null,
  allowGroupFinanceSummaryUpdatedBy: null,
  version: 1,
  updatedBy: null,
  createdAt: '2026-12-31T10:00:00.000Z',
  updatedAt: '2026-12-31T10:00:00.000Z',
};

describe('firmSettingsApi', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('calls GET /firm-settings, PATCH /, PATCH /numbering, and GET /numbering/counters cleanly', async () => {
    mockedGet.mockResolvedValueOnce({
      data: { success: true, requestId: 'req-1', data: { settings: SAMPLE_SETTINGS } },
    });
    const fetched = await getFirmSettings();
    expect(mockedGet).toHaveBeenCalledWith('/firm-settings');
    expect(fetched.settings.version).toBe(1);

    mockedPatch.mockResolvedValueOnce({
      data: {
        success: true,
        requestId: 'req-2',
        data: { settings: { ...SAMPLE_SETTINGS, version: 2 } },
      },
    });
    const profilePayload = { expectedVersion: 1, invoiceTermsAndConditions: 'Net 30' };
    const updatedProfile = await updateFirmProfileSettings(profilePayload);
    expect(mockedPatch).toHaveBeenCalledWith('/firm-settings', profilePayload);
    expect(updatedProfile.version).toBe(2);

    mockedPatch.mockResolvedValueOnce({
      data: {
        success: true,
        requestId: 'req-3',
        data: { settings: { ...SAMPLE_SETTINGS, version: 3 } },
      },
    });
    const prefixPayload = { expectedVersion: 2, numberingPrefixes: { invoicePrefix: 'FA-INV' } };
    const updatedPrefixes = await updateFirmNumberingPrefixes(prefixPayload);
    expect(mockedPatch).toHaveBeenCalledWith('/firm-settings/numbering', prefixPayload);
    expect(updatedPrefixes.version).toBe(3);

    mockedGet.mockResolvedValueOnce({
      data: {
        success: true,
        requestId: 'req-4',
        data: { financialYear: '2026-27', counters: [] },
      },
    });
    const counters = await listFirmNumberingCounters({ financialYear: '2026-27' });
    expect(mockedGet).toHaveBeenCalledWith('/firm-settings/numbering/counters', {
      params: { financialYear: '2026-27' },
    });
    expect(counters.financialYear).toBe('2026-27');

    mockedGet.mockResolvedValueOnce({
      data: {
        success: true,
        requestId: 'req-4b',
        data: { financialYear: '2026-27', counters: [] },
      },
    });
    await listFirmNumberingCounters();
    expect(mockedGet).toHaveBeenCalledWith('/firm-settings/numbering/counters', { params: {} });
  });

  it('calls PATCH /approvals, PATCH /privacy, and GET /audit-events (with meta fallback)', async () => {
    mockedPatch.mockResolvedValueOnce({
      data: {
        success: true,
        requestId: 'req-5',
        data: { settings: { ...SAMPLE_SETTINGS, version: 4 } },
      },
    });
    const approvalPayload = {
      expectedVersion: 3,
      approvalFlags: { expense: true },
      effectiveFrom: '2027-02-01',
      reason: 'Policy update',
    };
    const approvalRes = await updateFirmApprovalFlags(approvalPayload);
    expect(mockedPatch).toHaveBeenCalledWith('/firm-settings/approvals', approvalPayload);
    expect(approvalRes.settings.version).toBe(4);

    mockedPatch.mockResolvedValueOnce({
      data: {
        success: true,
        requestId: 'req-6',
        data: { settings: { ...SAMPLE_SETTINGS, version: 5 } },
      },
    });
    const privacyPayload = {
      expectedVersion: 4,
      privacyFlags: { allowGroupFinanceSummary: true },
      reason: 'Opt-in CFO summary',
    };
    const privacyRes = await updateFirmPrivacyFlags(privacyPayload);
    expect(mockedPatch).toHaveBeenCalledWith('/firm-settings/privacy', privacyPayload);
    expect(privacyRes.version).toBe(5);

    mockedGet.mockResolvedValueOnce({
      data: {
        success: true,
        requestId: 'req-7',
        data: { items: [{ id: 'ev-1' }] },
      },
    });
    const auditRes = await listFirmSettingsAuditEvents({ page: 1, limit: 10, sortOrder: 'desc' });
    expect(mockedGet).toHaveBeenCalledWith('/firm-settings/audit-events', {
      params: { page: 1, limit: 10, sortOrder: 'desc' },
    });
    expect(auditRes.meta).toMatchObject({ total: 1, totalPages: 1 });

    mockedGet.mockResolvedValueOnce({
      data: {
        success: true,
        requestId: 'req-8',
        data: { items: [] },
        meta: { page: 1, limit: 20, total: 0, totalPages: 0 },
      },
    });
    const emptyAudit = await listFirmSettingsAuditEvents();
    expect(emptyAudit.meta.total).toBe(0);
    expect(emptyAudit.requestId).toBe('req-8');
  });
});
