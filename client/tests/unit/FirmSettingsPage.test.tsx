import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  type FirmSettingsDto,
  getFirmSettings,
  listFirmNumberingCounters,
  listFirmSettingsAuditEvents,
  updateFirmApprovalFlags,
  updateFirmNumberingPrefixes,
  updateFirmPrivacyFlags,
  updateFirmProfileSettings,
} from '@/features/firm-settings/firmSettingsApi';
import {
  formatSampleSequenceNumber,
  getCurrentIstDateOnly,
  isValidDateOnlyString,
  isValidFinancialYearString,
} from '@/features/firm-settings/firmSettingsSchemas';
import { FirmSettingsPage } from '@/features/firm-settings/pages/FirmSettingsPage';
import { ApiClientError } from '@/lib/apiClient';
import { AppRoutes } from '@/routes/AppRoutes';
import { useAuthStore } from '@/store/authStore';
import { useUiStore } from '@/store/uiStore';

vi.mock('@/features/firm-settings/firmSettingsApi', () => ({
  getFirmSettings: vi.fn(),
  updateFirmProfileSettings: vi.fn(),
  updateFirmNumberingPrefixes: vi.fn(),
  listFirmNumberingCounters: vi.fn(),
  updateFirmApprovalFlags: vi.fn(),
  updateFirmPrivacyFlags: vi.fn(),
  listFirmSettingsAuditEvents: vi.fn(),
}));

const mockedGetSettings = vi.mocked(getFirmSettings);
const mockedUpdateProfile = vi.mocked(updateFirmProfileSettings);
const mockedUpdatePrefixes = vi.mocked(updateFirmNumberingPrefixes);
const mockedListCounters = vi.mocked(listFirmNumberingCounters);
const mockedUpdateApprovals = vi.mocked(updateFirmApprovalFlags);
const mockedUpdatePrivacy = vi.mocked(updateFirmPrivacyFlags);
const mockedListAudits = vi.mocked(listFirmSettingsAuditEvents);

function makeSettings(overrides: Partial<FirmSettingsDto> = {}): FirmSettingsDto {
  return {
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
    invoiceTermsAndConditions: 'Net 30 days',
    defaultInvoiceDueDays: 30,
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    financialYearStartMonth: 4,
    numberingPrefixes: {
      filePrefix: 'FA',
      invoicePrefix: 'INV',
      receiptPrefix: 'RCPT',
      creditNotePrefix: 'CN',
      counselPaymentPrefix: 'CPAY',
      journalPrefix: 'JRN',
      adjustmentPrefix: 'ADJ',
      sequencePadding: 3,
      separator: '/',
    },
    expenseCategories: [
      { code: 'XEROX', label: 'Xerox', isSystemDefault: true, isActive: true },
      { code: 'PRINTING', label: 'Printing', isSystemDefault: true, isActive: true },
    ],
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
    ...overrides,
  };
}

function renderSettingsPage() {
  return render(
    <MemoryRouter initialEntries={['/firm/settings']}>
      <FirmSettingsPage />
    </MemoryRouter>,
  );
}

describe('FirmSettingsPage (/firm/settings)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.getState().resetAuthState();
    useUiStore.getState().resetUiState();
  });

  it('covers schema date/FY/preview helpers cleanly', () => {
    expect(isValidDateOnlyString('2027-02-01')).toBe(true);
    expect(isValidDateOnlyString('2027-02-30')).toBe(false);
    expect(isValidDateOnlyString('bad')).toBe(false);
    expect(isValidFinancialYearString('2026-27')).toBe(true);
    expect(isValidFinancialYearString('2026-29')).toBe(false);
    expect(isValidFinancialYearString('bad')).toBe(false);
    expect(getCurrentIstDateOnly(new Date('2026-12-31T19:00:00.000Z'))).toBe('2027-01-01');
    expect(
      formatSampleSequenceNumber({
        prefix: 'fa-inv',
        financialYear: '2026-27',
        padding: 3,
        separator: '/',
      }),
    ).toBe('FA-INV/2026-27/001');
  });

  it('renders loading skeleton, 403 permission denied, and error + requestId + Retry states', async () => {
    let resolveLoad: ((v: { settings: FirmSettingsDto }) => void) | undefined;
    mockedGetSettings.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveLoad = resolve;
        }),
    );
    const firstRender = renderSettingsPage();
    expect(screen.getByLabelText('Loading firm settings')).toBeInTheDocument();
    resolveLoad?.({ settings: makeSettings() });
    expect(await screen.findByText(/Currency: INR/i)).toBeInTheDocument();
    firstRender.unmount();

    mockedGetSettings.mockRejectedValueOnce(
      new ApiClientError({
        code: 'FORBIDDEN',
        status: 403,
        message: 'Forbidden',
        requestId: 'req-403',
      }),
    );
    const { unmount } = renderSettingsPage();
    expect(await screen.findByText('Permission Denied')).toBeInTheDocument();
    expect(screen.getByText(/req-403/)).toBeInTheDocument();
    unmount();

    mockedGetSettings.mockRejectedValueOnce(
      new ApiClientError({
        code: 'INTERNAL_ERROR',
        status: 500,
        message: 'Database unavailable',
        requestId: 'req-500',
      }),
    );
    const user = userEvent.setup();
    renderSettingsPage();
    expect(await screen.findByText('Unable to load firm settings')).toBeInTheDocument();
    expect(screen.getByText(/req-500/)).toBeInTheDocument();

    mockedGetSettings.mockResolvedValueOnce({ settings: makeSettings() });
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText(/Currency: INR/i)).toBeInTheDocument();
  });

  it(
    'supports Profile/Tax/Bank validations (PAN-GSTIN mismatch, OOS-11 single bank, category rules), save, and 409 recovery',
    { timeout: 15000 },
    async () => {
      const user = userEvent.setup();
      mockedGetSettings.mockResolvedValue({ settings: makeSettings() });

      renderSettingsPage();
      expect(await screen.findByText(/Currency: INR/i)).toBeInTheDocument();
      expect(screen.getByText(/Timezone: Asia\/Kolkata/i)).toBeInTheDocument();
      expect(screen.getByText(/April – March/i)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Add.*Bank Account/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Add.*GSTIN/i })).not.toBeInTheDocument();

      // PAN-in-GSTIN mismatch blocks submission
      await user.type(screen.getByLabelText('Firm PAN'), 'ABCDE1234F');
      await user.type(screen.getByLabelText('Primary GSTIN'), '27ZZZZZ9999Z1Z5');
      await user.click(screen.getByRole('button', { name: 'Save Profile Settings' }));
      expect(
        await screen.findByText(/PAN embedded in primary GSTIN .* must match firm PAN/i),
      ).toBeInTheDocument();

      // Fix GSTIN, add address/contact/bank & custom category, test category guards
      await user.clear(screen.getByLabelText('Primary GSTIN'));
      await user.type(screen.getByLabelText('Primary GSTIN'), '27ABCDE1234F1Z5');

      await user.click(screen.getByLabelText('Configure Office Address'));
      await user.type(screen.getByLabelText('Address Line 1'), '101 Fort');
      await user.type(screen.getByLabelText('City'), 'Mumbai');
      await user.type(screen.getByLabelText('State'), 'Maharashtra');
      await user.type(screen.getByLabelText('GST State Code (2 digits)'), '27');
      await user.type(screen.getByLabelText('Pincode'), '400001');

      await user.click(screen.getByLabelText('Configure Firm Contact Details'));
      await user.type(screen.getByLabelText('Email'), 'office@firm-a.in');

      await user.click(screen.getByLabelText('Enable primary bank account details'));
      await user.type(screen.getByLabelText('Account Holder Name'), 'Firm A LLP');
      await user.type(screen.getByLabelText('Bank Name'), 'HDFC Bank');
      await user.type(screen.getByLabelText('Account Number'), '123456789012');
      await user.type(screen.getByLabelText('IFSC Code'), 'HDFC0001234');

      // Add invalid then valid custom category
      await user.type(screen.getByLabelText('Custom Category Code'), 'bad code!');
      await user.click(screen.getByRole('button', { name: 'Add Category' }));
      expect(await screen.findByText(/uppercase alphanumeric or underscore/i)).toBeInTheDocument();

      await user.clear(screen.getByLabelText('Custom Category Code'));
      await user.type(screen.getByLabelText('Custom Category Code'), 'TRAVEL_LOCAL');
      await user.type(screen.getByLabelText('Custom Category Label'), 'Local Travel');
      await user.click(screen.getByRole('button', { name: 'Add Category' }));
      expect(screen.getByText('Local Travel')).toBeInTheDocument();

      // Duplicate category code rejected
      await user.type(screen.getByLabelText('Custom Category Code'), 'TRAVEL_LOCAL');
      await user.type(screen.getByLabelText('Custom Category Label'), 'Other Travel');
      await user.click(screen.getByRole('button', { name: 'Add Category' }));
      expect(await screen.findByText(/already exists/i)).toBeInTheDocument();

      // Cannot deactivate last active category
      await user.click(screen.getByLabelText('Active status for Xerox'));
      await user.click(screen.getByLabelText('Active status for Printing'));
      await user.click(screen.getByLabelText('Active status for Local Travel'));
      expect(
        await screen.findByText('At least one expense category must remain active.'),
      ).toBeInTheDocument();

      // Successful PATCH /firm-settings
      const saved = makeSettings({ version: 2 });
      mockedUpdateProfile.mockResolvedValueOnce(saved);
      await user.click(screen.getByRole('button', { name: 'Save Profile Settings' }));
      expect(await screen.findByText('Firm profile settings saved (v2).')).toBeInTheDocument();
      expect(mockedUpdateProfile).toHaveBeenCalledWith(
        expect.objectContaining({
          expectedVersion: 1,
          pan: 'ABCDE1234F',
          primaryGstin: '27ABCDE1234F1Z5',
        }),
      );

      // 409 conflict banner + Reload Latest Settings recovery
      mockedUpdateProfile.mockRejectedValueOnce(
        new ApiClientError({
          code: 'CONFLICT_STALE_VERSION',
          status: 409,
          message: 'Stale version',
          requestId: 'req-409',
        }),
      );
      await user.click(screen.getByRole('button', { name: 'Save Profile Settings' }));
      expect(await screen.findByText(/CONFLICT_STALE_VERSION/)).toBeInTheDocument();
      expect(screen.getByText(/req-409/)).toBeInTheDocument();

      mockedGetSettings.mockResolvedValueOnce({ settings: makeSettings({ version: 3 }) });
      await user.click(screen.getByRole('button', { name: 'Reload Latest Settings' }));
      expect(await screen.findByText('Settings Version: v3')).toBeInTheDocument();
    },
  );

  it('supports Numbering prefixes, duplicate validation, FY counters table, Approvals/Privacy, and Audit Trail tabs', async () => {
    const user = userEvent.setup();
    const initial = makeSettings({
      scheduledApprovalChanges: {
        creditNote: {
          targetValue: false,
          effectiveFrom: '2027-02-01',
          scheduledAt: '2026-12-31T10:00:00.000Z',
          scheduledBy: '687000000000000000000101',
          reason: 'Upcoming transition',
        },
      },
      allowGroupFinanceSummaryUpdatedAt: '2026-12-31T10:00:00.000Z',
    });

    mockedGetSettings.mockResolvedValue({ settings: initial });
    mockedListCounters.mockResolvedValue({
      financialYear: '2026-27',
      counters: [
        {
          numberType: 'invoice',
          financialYear: '2026-27',
          prefix: 'INV',
          padding: 3,
          separator: '/',
          currentValue: 4,
          nextSequenceValue: 5,
          nextFormattedPreview: 'INV/2026-27/005',
          reservedCancelledCount: 1,
        },
      ],
    });
    mockedListAudits.mockResolvedValue({
      items: [
        {
          id: 'ev-1',
          firmId: initial.firmId,
          actorType: 'firmUser',
          actorUserId: 'u-1',
          actorRole: 'firmAdmin',
          action: 'firm_settings.privacy_flags_updated',
          targetType: 'firm_settings',
          targetId: initial.id,
          summary: 'Updated privacy',
          before: { version: 1 },
          after: { version: 2, reason: 'Monthly CFO review' },
          requestId: 'req-a1',
          createdAt: '2026-12-31T10:05:00.000Z',
        },
        {
          id: 'ev-2',
          firmId: initial.firmId,
          actorType: 'firmUser',
          actorUserId: 'u-1',
          actorRole: 'firmAdmin',
          action: 'firm_settings.profile_updated',
          targetType: 'firm_settings',
          targetId: initial.id,
          summary: 'Updated profile',
          requestId: 'req-a2',
          createdAt: '2026-12-31T10:00:00.000Z',
        },
      ],
      meta: { page: 1, limit: 10, total: 2, totalPages: 1 },
      requestId: 'req-audit',
    });

    renderSettingsPage();
    expect(await screen.findByText(/Currency: INR/i)).toBeInTheDocument();

    // --- Tab 2: Numbering & Prefixes ---
    await user.click(screen.getByRole('tab', { name: 'Numbering & Prefixes' }));
    expect(await screen.findByText('INV/2026-27/005')).toBeInTheDocument();
    expect(screen.getByText(/Reserved Cancelled Numbers/i)).toBeInTheDocument();

    // Invalid FY validation
    const fyInput = screen.getByLabelText('Financial Year (YYYY-YY)');
    await user.clear(fyInput);
    await user.type(fyInput, '2026-99');
    await user.click(screen.getByRole('button', { name: 'Apply FY' }));
    expect(await screen.findByText(/valid consecutive FY/i)).toBeInTheDocument();

    // Duplicate prefix validation error
    const invoicePrefixInput = screen.getByLabelText('Client Invoice Prefix');
    await user.clear(invoicePrefixInput);
    await user.type(invoicePrefixInput, 'FA');
    await user.click(screen.getByRole('button', { name: 'Save Numbering Prefixes' }));
    expect(await screen.findByText(/duplicates Project File/i)).toBeInTheDocument();

    // Valid prefix save
    await user.clear(invoicePrefixInput);
    await user.type(invoicePrefixInput, 'FA-INV');
    mockedUpdatePrefixes.mockResolvedValueOnce({
      ...initial,
      version: 2,
      numberingPrefixes: { ...initial.numberingPrefixes, invoicePrefix: 'FA-INV' },
    });
    await user.click(screen.getByRole('button', { name: 'Save Numbering Prefixes' }));
    expect(await screen.findByText('Numbering prefixes saved (v2).')).toBeInTheDocument();

    // --- Tab 3: Approvals & Privacy ---
    await user.click(screen.getByRole('tab', { name: 'Approvals & Privacy' }));
    expect(screen.getAllByText('Default OFF')).toHaveLength(2);
    expect(screen.getAllByText('Default ON')).toHaveLength(4);
    expect(screen.getByTestId('scheduled-badge-creditNote')).toHaveTextContent(
      'Scheduled: OFF effective 2027-02-01',
    );

    // Past date & short reason validation
    await user.type(screen.getByLabelText(/Prospective Effective Date/i), '2020-01-01');
    await user.type(screen.getByLabelText('Governance Reason (Required)'), 'No');
    await user.click(screen.getByRole('button', { name: 'Save Approval Controls' }));
    expect(await screen.findByText(/Effective date cannot be in the past/i)).toBeInTheDocument();
    expect(screen.getByText('Reason must be at least 3 characters')).toBeInTheDocument();

    // Valid approval save
    await user.clear(screen.getByLabelText(/Prospective Effective Date/i));
    await user.type(screen.getByLabelText(/Prospective Effective Date/i), '2028-02-01');
    await user.clear(screen.getByLabelText('Governance Reason (Required)'));
    await user.type(screen.getByLabelText('Governance Reason (Required)'), 'Future FY rollout');
    await user.click(screen.getByLabelText('Expense Approval'));
    mockedUpdateApprovals.mockResolvedValueOnce({
      settings: { ...initial, version: 3 },
    });
    await user.click(screen.getByRole('button', { name: 'Save Approval Controls' }));
    expect(
      await screen.findByText(/Approval policy saved effective 2028-02-01 \(v3\)/i),
    ).toBeInTheDocument();

    // Privacy save
    await user.click(screen.getByLabelText('Allow Group Finance Summary'));
    await user.type(screen.getByLabelText('Privacy Change Reason (Required)'), 'CFO opt-in');
    mockedUpdatePrivacy.mockResolvedValueOnce({
      ...initial,
      version: 4,
      privacyFlags: { allowGroupFinanceSummary: true },
    });
    await user.click(screen.getByRole('button', { name: 'Save Privacy Setting' }));
    expect(await screen.findByText('Privacy setting updated (v4).')).toBeInTheDocument();

    // --- Tab 4: Audit Trail ---
    await user.click(screen.getByRole('tab', { name: 'Audit Trail' }));
    expect(await screen.findByText('firm_settings.privacy_flags_updated')).toBeInTheDocument();
    expect(screen.getByText('Monthly CFO review')).toBeInTheDocument();
    expect(screen.getByText('v1 → v2')).toBeInTheDocument();
    expect(screen.getByText('Restricted (diff visibility off)')).toBeInTheDocument();
    const auditTable = screen.getByRole('table');
    expect(within(auditTable).queryByText(/IP Address|User Agent|Device/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(mockedListAudits).toHaveBeenCalledTimes(2));
  });

  it(
    'covers error, 409, empty, pagination, valid FY filter, and Dismiss branches across all tabs',
    { timeout: 15000 },
    async () => {
      const user = userEvent.setup();
      const base = makeSettings({
        officeAddress: {
          line1: '101 Fort',
          line2: 'Floor 2',
          city: 'Mumbai',
          state: 'Maharashtra',
          stateCode: '27',
          pincode: '400001',
          country: 'India',
        },
        contact: {
          phone: '9876543210',
          alternatePhone: null,
          email: 'firm@example.in',
          website: 'https://example.in',
        },
        bankAccount: {
          accountHolderName: 'Firm A LLP',
          bankName: 'HDFC Bank',
          branchName: 'Fort',
          accountNumber: '123456789012',
          ifscCode: 'HDFC0001234',
          accountType: 'current',
        },
        logoDocumentId: '687000000000000000000901',
        letterheadDocumentId: '687000000000000000000902',
      });

      mockedGetSettings.mockResolvedValue({ settings: base });
      mockedListCounters.mockResolvedValue({
        financialYear: '2026-27',
        counters: [
          {
            numberType: 'file',
            financialYear: '2026-27',
            prefix: 'FA',
            padding: 3,
            separator: '/',
            currentValue: 1,
            nextSequenceValue: 2,
            nextFormattedPreview: 'FA/2026-27/002',
            reservedCancelledCount: 0,
          },
        ],
      });

      renderSettingsPage();
      expect(await screen.findByText('687000000000000000000901')).toBeInTheDocument();

      // Profile non-409 submit error + address/contact/bank populated render
      mockedUpdateProfile.mockRejectedValueOnce(
        new ApiClientError({
          code: 'INTERNAL_ERROR',
          status: 500,
          message: 'Profile write failed',
          requestId: 'req-prof-500',
        }),
      );
      await user.click(screen.getByRole('button', { name: 'Save Profile Settings' }));
      expect(await screen.findByText('Profile write failed')).toBeInTheDocument();
      expect(screen.getByText(/req-prof-500/)).toBeInTheDocument();

      // Numbering tab: valid FY apply, counters error, padding/separator change, 500 & 409
      await user.click(screen.getByRole('tab', { name: 'Numbering & Prefixes' }));
      expect(await screen.findByText('FA/2026-27/002')).toBeInTheDocument();

      await user.clear(screen.getByLabelText('Sequence Padding (3–6 digits)'));
      await user.type(screen.getByLabelText('Sequence Padding (3–6 digits)'), '4');
      await user.selectOptions(screen.getByLabelText('Separator'), '-');

      mockedUpdatePrefixes.mockRejectedValueOnce(
        new ApiClientError({
          code: 'INTERNAL_ERROR',
          status: 500,
          message: 'Prefix update failed',
          requestId: 'req-num-500',
        }),
      );
      await user.click(screen.getByRole('button', { name: 'Save Numbering Prefixes' }));
      expect(await screen.findByText('Prefix update failed')).toBeInTheDocument();
      expect(screen.getByText(/req-num-500/)).toBeInTheDocument();

      mockedUpdatePrefixes.mockRejectedValueOnce(
        new ApiClientError({
          code: 'CONFLICT_STALE_VERSION',
          status: 409,
          message: 'Stale prefixes',
          requestId: 'req-num-409',
        }),
      );
      await user.click(screen.getByRole('button', { name: 'Save Numbering Prefixes' }));
      expect(await screen.findByText(/req-num-409/)).toBeInTheDocument();

      mockedListCounters.mockRejectedValueOnce(
        new ApiClientError({
          code: 'INTERNAL_ERROR',
          status: 500,
          message: 'Counters offline',
          requestId: 'req-cnt-500',
        }),
      );
      const fyInput = screen.getByLabelText('Financial Year (YYYY-YY)');
      await user.clear(fyInput);
      await user.type(fyInput, '2027-28');
      await user.click(screen.getByRole('button', { name: 'Apply FY' }));
      expect(await screen.findByText('Counters offline')).toBeInTheDocument();
      expect(screen.getByText(/req-cnt-500/)).toBeInTheDocument();

      mockedListCounters.mockResolvedValueOnce({ financialYear: '2027-28', counters: [] });
      await user.click(screen.getByRole('button', { name: 'Refresh Counters' }));

      // Approvals & Privacy tab: privacy short reason, 500 & 409 on both forms, Dismiss notice
      await user.click(screen.getByRole('tab', { name: 'Approvals & Privacy' }));
      await user.type(screen.getByLabelText('Privacy Change Reason (Required)'), 'No');
      await user.click(screen.getByRole('button', { name: 'Save Privacy Setting' }));
      expect(await screen.findByText('Reason must be at least 3 characters')).toBeInTheDocument();

      await user.clear(screen.getByLabelText('Privacy Change Reason (Required)'));
      await user.type(screen.getByLabelText('Privacy Change Reason (Required)'), 'Audit check');
      mockedUpdatePrivacy.mockRejectedValueOnce(
        new ApiClientError({
          code: 'INTERNAL_ERROR',
          status: 500,
          message: 'Privacy update failed',
          requestId: 'req-priv-500',
        }),
      );
      await user.click(screen.getByRole('button', { name: 'Save Privacy Setting' }));
      expect(await screen.findByText('Privacy update failed')).toBeInTheDocument();
      expect(screen.getByText(/req-priv-500/)).toBeInTheDocument();

      mockedUpdatePrivacy.mockRejectedValueOnce(
        new ApiClientError({
          code: 'CONFLICT_STALE_VERSION',
          status: 409,
          message: 'Stale privacy',
          requestId: 'req-priv-409',
        }),
      );
      await user.click(screen.getByRole('button', { name: 'Save Privacy Setting' }));
      expect(await screen.findByText(/req-priv-409/)).toBeInTheDocument();

      await user.type(screen.getByLabelText('Governance Reason (Required)'), 'Valid reason');
      mockedUpdateApprovals.mockRejectedValueOnce(
        new ApiClientError({
          code: 'INTERNAL_ERROR',
          status: 500,
          message: 'Approvals update failed',
          requestId: 'req-app-500',
        }),
      );
      await user.click(screen.getByRole('button', { name: 'Save Approval Controls' }));
      expect(await screen.findByText('Approvals update failed')).toBeInTheDocument();
      expect(screen.getByText(/req-app-500/)).toBeInTheDocument();

      mockedUpdateApprovals.mockRejectedValueOnce(
        new ApiClientError({
          code: 'CONFLICT_STALE_VERSION',
          status: 409,
          message: 'Stale approvals',
          requestId: 'req-app-409',
        }),
      );
      await user.click(screen.getByRole('button', { name: 'Save Approval Controls' }));
      expect(await screen.findByText(/req-app-409/)).toBeInTheDocument();

      // Dismiss success banner
      mockedUpdatePrivacy.mockResolvedValueOnce({ ...base, version: 2 });
      await user.click(screen.getByRole('button', { name: 'Save Privacy Setting' }));
      expect(await screen.findByText('Privacy setting updated (v2).')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Dismiss' }));
      expect(screen.queryByText('Privacy setting updated (v2).')).not.toBeInTheDocument();

      // Audit tab: pagination Next/Previous, error state, and empty state
      mockedListAudits.mockResolvedValueOnce({
        items: [
          {
            id: 'ev-p1',
            firmId: base.firmId,
            actorType: 'firmUser',
            actorUserId: 'u-1',
            actorRole: 'firmAdmin',
            action: 'firm_settings.profile_updated',
            targetType: 'firm_settings',
            targetId: base.id,
            summary: 'Updated profile v1',
            before: { officeAddress: null },
            after: { officeAddress: {} },
            requestId: 'req-p1',
            createdAt: 'not-a-date',
          },
        ],
        meta: { page: 1, limit: 10, total: 11, totalPages: 2 },
        requestId: 'req-pg1',
      });
      await user.click(screen.getByRole('tab', { name: 'Audit Trail' }));
      expect(await screen.findByText('Page 1 of 2 (11 events)')).toBeInTheDocument();
      expect(screen.getByText('Updated profile v1')).toBeInTheDocument();

      mockedListAudits.mockResolvedValueOnce({
        items: [],
        meta: { page: 2, limit: 10, total: 0, totalPages: 0 },
        requestId: 'req-empty',
      });
      await user.click(screen.getByRole('button', { name: 'Next' }));
      expect(
        await screen.findByText('No settings changes have been recorded yet.'),
      ).toBeInTheDocument();

      mockedListAudits.mockRejectedValueOnce(
        new ApiClientError({
          code: 'INTERNAL_ERROR',
          status: 500,
          message: 'Audit read failed',
          requestId: 'req-aud-500',
        }),
      );
      await user.click(screen.getByRole('button', { name: 'Refresh' }));
      expect(await screen.findByText('Audit read failed')).toBeInTheDocument();
      expect(screen.getByText(/req-aud-500/)).toBeInTheDocument();
    },
  );

  it('blocks user/staff from /firm/settings via ProtectedRoute and hides Firm Settings nav link', async () => {
    useAuthStore.getState().setAuthenticated({
      accessToken: 'tok-user',
      actor: {
        actorType: 'firmUser',
        actorId: 'u-2',
        sessionId: 's-2',
        firmId: 'f-1',
        firmCode: 'FA',
        firmDisplayName: 'Firm A',
        fullName: 'Assoc User',
        userType: 'user',
        roleTemplateId: 'tpl-1',
        authzVersion: 1,
        mustResetPassword: false,
      },
    });

    const { unmount } = render(
      <MemoryRouter initialEntries={['/firm/settings']}>
        <AppRoutes />
      </MemoryRouter>,
    );
    expect(
      await screen.findByRole('heading', { name: /Access Denied|Unauthorized/i }),
    ).toBeInTheDocument();
    unmount();

    render(
      <MemoryRouter initialEntries={['/firm']}>
        <AppRoutes />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('link', { name: 'Firm Settings' })).not.toBeInTheDocument();

    // Firm Admin sees the live Firm Settings link
    useAuthStore.getState().setAuthenticated({
      accessToken: 'tok-admin',
      actor: {
        actorType: 'firmUser',
        actorId: 'u-1',
        sessionId: 's-1',
        firmId: 'f-1',
        firmCode: 'FA',
        firmDisplayName: 'Firm A',
        fullName: 'Admin User',
        userType: 'firmAdmin',
        roleTemplateId: 'tpl-admin',
        authzVersion: 1,
        mustResetPassword: false,
      },
    });
    expect(await screen.findByRole('link', { name: 'Firm Settings' })).toHaveAttribute(
      'href',
      '/firm/settings',
    );
  });
});
