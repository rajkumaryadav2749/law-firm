import type {
  ApprovalTargetType,
  BankAccountType,
  NumberingSeparator,
} from '@/features/firm-settings/firmSettingsSchemas';
import { apiClient, type ApiSuccessEnvelope } from '@/lib/apiClient';

export interface FirmOfficeAddressDto {
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  stateCode: string;
  pincode: string;
  country: string;
}

export interface FirmContactDetailsDto {
  phone: string | null;
  alternatePhone: string | null;
  email: string | null;
  website: string | null;
}

export interface FirmBankAccountDto {
  accountHolderName: string;
  bankName: string;
  branchName: string | null;
  accountNumber: string;
  ifscCode: string;
  accountType: BankAccountType;
}

export interface FirmNumberingPrefixesDto {
  filePrefix: string;
  invoicePrefix: string;
  receiptPrefix: string;
  creditNotePrefix: string;
  counselPaymentPrefix: string;
  journalPrefix: string;
  adjustmentPrefix: string;
  sequencePadding: number;
  separator: NumberingSeparator;
}

export interface FirmExpenseCategoryDto {
  code: string;
  label: string;
  isSystemDefault: boolean;
  isActive: boolean;
}

export interface FirmApprovalFlagsDto {
  expense: boolean;
  counselFeeOverride: boolean;
  invoiceFinalization: boolean;
  financialAdjustment: boolean;
  creditNote: boolean;
}

export interface ScheduledApprovalChangeDto {
  targetValue: boolean;
  effectiveFrom: string;
  scheduledAt: string;
  scheduledBy: string;
  reason: string;
}

export type ScheduledApprovalChangesDto = Partial<
  Record<ApprovalTargetType, ScheduledApprovalChangeDto>
>;

export interface FirmPrivacyFlagsDto {
  allowGroupFinanceSummary: boolean;
}

export interface FirmSettingsDto {
  id: string;
  firmId: string;
  officeAddress: FirmOfficeAddressDto | null;
  contact: FirmContactDetailsDto | null;
  barRegistrationNo: string | null;
  pan: string | null;
  primaryGstin: string | null;
  bankAccount: FirmBankAccountDto | null;
  logoDocumentId: string | null;
  letterheadDocumentId: string | null;
  invoiceTermsAndConditions: string;
  defaultInvoiceDueDays: number;
  currency: 'INR';
  timezone: 'Asia/Kolkata';
  financialYearStartMonth: 4;
  numberingPrefixes: FirmNumberingPrefixesDto;
  expenseCategories: FirmExpenseCategoryDto[];
  approvalFlags: FirmApprovalFlagsDto;
  scheduledApprovalChanges: ScheduledApprovalChangesDto;
  lastPolicyChangeAt: string | null;
  privacyFlags: FirmPrivacyFlagsDto;
  allowGroupFinanceSummaryUpdatedAt: string | null;
  allowGroupFinanceSummaryUpdatedBy: string | null;
  version: number;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EffectiveApprovalFlagsDto {
  flags: FirmApprovalFlagsDto;
  aliases: {
    expenseRequiresApproval: boolean;
    counselFeeOverrideRequiresApproval: boolean;
    invoiceFinalizationRequiresApproval: boolean;
    financialAdjustmentRequiresApproval: boolean;
    creditNoteRequiresApproval: boolean;
  };
  asOfDateOnly: string;
}

export interface FirmSettingsPayloadResponse {
  settings: FirmSettingsDto;
  effectiveApprovalFlags?: EffectiveApprovalFlagsDto;
  approvalFlagAliases?: Record<ApprovalTargetType, string>;
}

export interface UpdateFirmProfileSettingsPayload {
  expectedVersion: number;
  officeAddress?: FirmOfficeAddressDto | null;
  contact?: FirmContactDetailsDto | null;
  barRegistrationNo?: string | null;
  pan?: string | null;
  primaryGstin?: string | null;
  bankAccount?: FirmBankAccountDto | null;
  invoiceTermsAndConditions?: string;
  defaultInvoiceDueDays?: number;
  expenseCategories?: FirmExpenseCategoryDto[];
}

export interface UpdateFirmNumberingPrefixesPayload {
  expectedVersion: number;
  numberingPrefixes: Partial<FirmNumberingPrefixesDto>;
}

export interface FirmCounterPreviewDto {
  numberType:
    'file' | 'invoice' | 'receipt' | 'creditNote' | 'counselPayment' | 'journal' | 'adjustment';
  financialYear: string;
  prefix: string;
  padding: number;
  separator: NumberingSeparator;
  currentValue: number;
  nextSequenceValue: number;
  nextFormattedPreview: string;
  reservedCancelledCount: number;
}

export interface FirmNumberingCountersResponse {
  financialYear: string;
  counters: FirmCounterPreviewDto[];
}

export interface UpdateFirmApprovalFlagsPayload {
  expectedVersion: number;
  approvalFlags: Partial<FirmApprovalFlagsDto>;
  reason: string;
  effectiveFrom?: string;
}

export interface UpdateFirmPrivacyFlagsPayload {
  expectedVersion: number;
  privacyFlags: {
    allowGroupFinanceSummary: boolean;
  };
  reason: string;
}

export interface FirmSettingsAuditEventDto {
  id: string;
  firmId: string | null;
  actorType: 'platformAdmin' | 'firmUser' | 'system';
  actorUserId: string | null;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string | null;
  summary: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  requestId: string;
  createdAt: string;
}

export interface FirmSettingsPaginatedMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  nextCursor?: string;
}

interface ApiPaginatedEnvelope<TData> extends ApiSuccessEnvelope<TData> {
  meta?: FirmSettingsPaginatedMeta;
}

export interface FirmSettingsAuditListResponse {
  items: FirmSettingsAuditEventDto[];
  meta: FirmSettingsPaginatedMeta;
  requestId: string;
}

const DEFAULT_META: FirmSettingsPaginatedMeta = {
  page: 1,
  limit: 20,
  total: 0,
  totalPages: 0,
};

export async function getFirmSettings(): Promise<FirmSettingsPayloadResponse> {
  const res =
    await apiClient.get<ApiSuccessEnvelope<FirmSettingsPayloadResponse>>('/firm-settings');
  return res.data.data;
}

export async function updateFirmProfileSettings(
  payload: UpdateFirmProfileSettingsPayload,
): Promise<FirmSettingsDto> {
  const res = await apiClient.patch<ApiSuccessEnvelope<{ settings: FirmSettingsDto }>>(
    '/firm-settings',
    payload,
  );
  return res.data.data.settings;
}

export async function updateFirmNumberingPrefixes(
  payload: UpdateFirmNumberingPrefixesPayload,
): Promise<FirmSettingsDto> {
  const res = await apiClient.patch<ApiSuccessEnvelope<{ settings: FirmSettingsDto }>>(
    '/firm-settings/numbering',
    payload,
  );
  return res.data.data.settings;
}

export async function listFirmNumberingCounters(
  params: { financialYear?: string } = {},
): Promise<FirmNumberingCountersResponse> {
  const query: Record<string, string> = {};
  if (params.financialYear && params.financialYear.trim().length > 0) {
    query.financialYear = params.financialYear.trim();
  }
  const res = await apiClient.get<ApiSuccessEnvelope<FirmNumberingCountersResponse>>(
    '/firm-settings/numbering/counters',
    { params: query },
  );
  return res.data.data;
}

export async function updateFirmApprovalFlags(
  payload: UpdateFirmApprovalFlagsPayload,
): Promise<FirmSettingsPayloadResponse> {
  const res = await apiClient.patch<ApiSuccessEnvelope<FirmSettingsPayloadResponse>>(
    '/firm-settings/approvals',
    payload,
  );
  return res.data.data;
}

export async function updateFirmPrivacyFlags(
  payload: UpdateFirmPrivacyFlagsPayload,
): Promise<FirmSettingsDto> {
  const res = await apiClient.patch<ApiSuccessEnvelope<{ settings: FirmSettingsDto }>>(
    '/firm-settings/privacy',
    payload,
  );
  return res.data.data.settings;
}

export async function listFirmSettingsAuditEvents(
  params: { page?: number; limit?: number; sortOrder?: 'asc' | 'desc' } = {},
): Promise<FirmSettingsAuditListResponse> {
  const query: Record<string, string | number> = {};
  if (params.page !== undefined) query.page = params.page;
  if (params.limit !== undefined) query.limit = params.limit;
  if (params.sortOrder) query.sortOrder = params.sortOrder;

  const res = await apiClient.get<ApiPaginatedEnvelope<{ items: FirmSettingsAuditEventDto[] }>>(
    '/firm-settings/audit-events',
    { params: query },
  );
  return {
    items: res.data.data.items,
    meta: res.data.meta ?? {
      ...DEFAULT_META,
      total: res.data.data.items.length,
      totalPages: res.data.data.items.length > 0 ? 1 : 0,
    },
    requestId: res.data.requestId,
  };
}
