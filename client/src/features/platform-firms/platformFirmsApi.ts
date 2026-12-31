import type {
  FirmStatusValue,
  PlatformFirmSortField,
} from '@/features/platform-firms/platformFirmSchemas';
import { apiClient, type ApiSuccessEnvelope } from '@/lib/apiClient';

export type FirmStatus = FirmStatusValue;
export type SortOrder = 'asc' | 'desc';

export interface PaginatedMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  nextCursor?: string;
}

interface ApiPaginatedEnvelope<TData> extends ApiSuccessEnvelope<TData> {
  meta?: PaginatedMeta;
}

export interface PlatformFirmDto {
  id: string;
  firmCode: string;
  shortCode: string;
  legalName: string;
  displayName: string;
  status: FirmStatus;
  onboardedAt: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PlatformFirmListParams {
  page?: number;
  limit?: number;
  status?: FirmStatus | '';
  search?: string;
  sortBy?: PlatformFirmSortField;
  sortOrder?: SortOrder;
}

export interface PlatformFirmListResponse {
  items: PlatformFirmDto[];
  meta: PaginatedMeta;
  requestId: string;
}

export interface FirmAuditEventDto {
  id: string;
  firmId: null;
  actorType: 'platformAdmin' | 'firmUser' | 'system';
  actorUserId: string | null;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string | null;
  summary: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  requestId: string;
  createdAt: string;
}

export interface FirmAuditListParams {
  page?: number;
  limit?: number;
}

export interface FirmAuditListResponse {
  items: FirmAuditEventDto[];
  meta: PaginatedMeta;
  requestId: string;
}

export interface CreatePlatformFirmPayload {
  firmCode: string;
  shortCode: string;
  legalName: string;
  displayName?: string;
  activateImmediately?: boolean;
  reason?: string;
}

export interface UpdatePlatformFirmPayload {
  firmCode?: string;
  shortCode?: string;
  legalName?: string;
  displayName?: string;
}

export interface ActivateFirmPayload {
  reason?: string;
}

export interface FirmReasonPayload {
  reason: string;
}

const DEFAULT_META: PaginatedMeta = {
  page: 1,
  limit: 20,
  total: 0,
  totalPages: 0,
};

function buildListQueryParams(params: PlatformFirmListParams): Record<string, string | number> {
  const query: Record<string, string | number> = {};
  if (params.page !== undefined) query.page = params.page;
  if (params.limit !== undefined) query.limit = params.limit;
  if (params.status) query.status = params.status;
  if (params.search && params.search.trim().length > 0) {
    query.search = params.search.trim();
  }
  if (params.sortBy) query.sortBy = params.sortBy;
  if (params.sortOrder) query.sortOrder = params.sortOrder;
  return query;
}

export async function listPlatformFirms(
  params: PlatformFirmListParams = {},
): Promise<PlatformFirmListResponse> {
  const res = await apiClient.get<ApiPaginatedEnvelope<{ items: PlatformFirmDto[] }>>(
    '/platform/firms',
    { params: buildListQueryParams(params) },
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

export async function getPlatformFirm(firmId: string): Promise<PlatformFirmDto> {
  const res = await apiClient.get<ApiSuccessEnvelope<{ firm: PlatformFirmDto }>>(
    `/platform/firms/${encodeURIComponent(firmId)}`,
  );
  return res.data.data.firm;
}

export async function createPlatformFirm(
  payload: CreatePlatformFirmPayload,
): Promise<PlatformFirmDto> {
  const res = await apiClient.post<ApiSuccessEnvelope<{ firm: PlatformFirmDto }>>(
    '/platform/firms',
    payload,
  );
  return res.data.data.firm;
}

export async function updatePlatformFirm(
  firmId: string,
  payload: UpdatePlatformFirmPayload,
): Promise<PlatformFirmDto> {
  const res = await apiClient.patch<ApiSuccessEnvelope<{ firm: PlatformFirmDto }>>(
    `/platform/firms/${encodeURIComponent(firmId)}`,
    payload,
  );
  return res.data.data.firm;
}

export async function activatePlatformFirm(
  firmId: string,
  payload: ActivateFirmPayload = {},
): Promise<PlatformFirmDto> {
  const res = await apiClient.post<ApiSuccessEnvelope<{ firm: PlatformFirmDto }>>(
    `/platform/firms/${encodeURIComponent(firmId)}/activate`,
    payload,
  );
  return res.data.data.firm;
}

export async function suspendPlatformFirm(
  firmId: string,
  payload: FirmReasonPayload,
): Promise<PlatformFirmDto> {
  const res = await apiClient.post<ApiSuccessEnvelope<{ firm: PlatformFirmDto }>>(
    `/platform/firms/${encodeURIComponent(firmId)}/suspend`,
    payload,
  );
  return res.data.data.firm;
}

export async function reactivatePlatformFirm(
  firmId: string,
  payload: FirmReasonPayload,
): Promise<PlatformFirmDto> {
  const res = await apiClient.post<ApiSuccessEnvelope<{ firm: PlatformFirmDto }>>(
    `/platform/firms/${encodeURIComponent(firmId)}/reactivate`,
    payload,
  );
  return res.data.data.firm;
}

export async function archivePlatformFirm(
  firmId: string,
  payload: FirmReasonPayload,
): Promise<PlatformFirmDto> {
  const res = await apiClient.post<ApiSuccessEnvelope<{ firm: PlatformFirmDto }>>(
    `/platform/firms/${encodeURIComponent(firmId)}/archive`,
    payload,
  );
  return res.data.data.firm;
}

export async function listPlatformFirmAuditEvents(
  firmId: string,
  params: FirmAuditListParams = {},
): Promise<FirmAuditListResponse> {
  const query: Record<string, number> = {};
  if (params.page !== undefined) query.page = params.page;
  if (params.limit !== undefined) query.limit = params.limit;

  const res = await apiClient.get<ApiPaginatedEnvelope<{ items: FirmAuditEventDto[] }>>(
    `/platform/firms/${encodeURIComponent(firmId)}/audit-events`,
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
