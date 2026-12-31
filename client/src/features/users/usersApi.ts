import type { UserAccountStatus, UserSortField } from '@/features/users/userSchemas';
import { apiClient, type ApiSuccessEnvelope } from '@/lib/apiClient';
import type { FirmUserType } from '@/store/authStore';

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

export interface FirmUserDto {
  id: string;
  firmId: string;
  userType: FirmUserType;
  fullName: string;
  email: string | null;
  mobile: string | null;
  roleTemplateId: string;
  status: UserAccountStatus;
  assignedProjectIdsCache: string[];
  mustResetPassword: boolean;
  lastLoginAt: string | null;
  authzVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface FirmUserListParams {
  page?: number;
  limit?: number;
  status?: UserAccountStatus | '';
  userType?: FirmUserType | '';
  search?: string;
  sortBy?: UserSortField;
  sortOrder?: SortOrder;
}

export interface FirmUserListResponse {
  items: FirmUserDto[];
  meta: PaginatedMeta;
  requestId: string;
}

export interface CreateFirmUserPayload {
  fullName: string;
  userType: FirmUserType;
  email?: string | null;
  mobile?: string | null;
  mode: 'invite' | 'direct';
  initialPassword?: string;
  mustResetPassword?: boolean;
}

export interface UpdateFirmUserPayload {
  fullName?: string;
  email?: string | null;
  mobile?: string | null;
  userType?: FirmUserType;
}

export interface UpdateSelfProfilePayload {
  fullName?: string;
  email?: string | null;
  mobile?: string | null;
}

export interface UserOptionalReasonPayload {
  reason?: string;
}

export interface UserRequiredReasonPayload {
  reason: string;
}

export interface UserLifecycleResponse {
  user: FirmUserDto;
  requestId: string;
}

export interface AdminPasswordResetResponse {
  accepted: true;
  requestId: string;
}

const DEFAULT_META: PaginatedMeta = {
  page: 1,
  limit: 20,
  total: 0,
  totalPages: 0,
};

function buildListQueryParams(params: FirmUserListParams): Record<string, string | number> {
  const query: Record<string, string | number> = {};
  if (params.page !== undefined) query.page = params.page;
  if (params.limit !== undefined) query.limit = params.limit;
  if (params.status) query.status = params.status;
  if (params.userType) query.userType = params.userType;
  if (params.search && params.search.trim().length > 0) {
    query.search = params.search.trim();
  }
  if (params.sortBy) query.sortBy = params.sortBy;
  if (params.sortOrder) query.sortOrder = params.sortOrder;
  return query;
}

export async function listFirmUsers(
  params: FirmUserListParams = {},
): Promise<FirmUserListResponse> {
  const res = await apiClient.get<ApiPaginatedEnvelope<{ items: FirmUserDto[] }>>('/users', {
    params: buildListQueryParams(params),
  });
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

export async function getFirmUser(userId: string): Promise<FirmUserDto> {
  const res = await apiClient.get<ApiSuccessEnvelope<{ user: FirmUserDto }>>(
    `/users/${encodeURIComponent(userId)}`,
  );
  return res.data.data.user;
}

export async function createFirmUser(payload: CreateFirmUserPayload): Promise<FirmUserDto> {
  const res = await apiClient.post<ApiSuccessEnvelope<{ user: FirmUserDto }>>('/users', payload);
  return res.data.data.user;
}

export async function updateFirmUser(
  userId: string,
  payload: UpdateFirmUserPayload,
): Promise<FirmUserDto> {
  const res = await apiClient.patch<ApiSuccessEnvelope<{ user: FirmUserDto }>>(
    `/users/${encodeURIComponent(userId)}`,
    payload,
  );
  return res.data.data.user;
}

export async function activateFirmUser(
  userId: string,
  payload: UserOptionalReasonPayload = {},
): Promise<UserLifecycleResponse> {
  const res = await apiClient.post<ApiSuccessEnvelope<{ user: FirmUserDto }>>(
    `/users/${encodeURIComponent(userId)}/activate`,
    payload,
  );
  return { user: res.data.data.user, requestId: res.data.requestId };
}

export async function deactivateFirmUser(
  userId: string,
  payload: UserRequiredReasonPayload,
): Promise<UserLifecycleResponse> {
  const res = await apiClient.post<ApiSuccessEnvelope<{ user: FirmUserDto }>>(
    `/users/${encodeURIComponent(userId)}/deactivate`,
    payload,
  );
  return { user: res.data.data.user, requestId: res.data.requestId };
}

export async function lockFirmUser(
  userId: string,
  payload: UserRequiredReasonPayload,
): Promise<UserLifecycleResponse> {
  const res = await apiClient.post<ApiSuccessEnvelope<{ user: FirmUserDto }>>(
    `/users/${encodeURIComponent(userId)}/lock`,
    payload,
  );
  return { user: res.data.data.user, requestId: res.data.requestId };
}

export async function unlockFirmUser(
  userId: string,
  payload: UserOptionalReasonPayload = {},
): Promise<UserLifecycleResponse> {
  const res = await apiClient.post<ApiSuccessEnvelope<{ user: FirmUserDto }>>(
    `/users/${encodeURIComponent(userId)}/unlock`,
    payload,
  );
  return { user: res.data.data.user, requestId: res.data.requestId };
}

export async function resetFirmUserPassword(
  userId: string,
  payload: UserRequiredReasonPayload,
): Promise<AdminPasswordResetResponse> {
  const res = await apiClient.post<ApiSuccessEnvelope<{ accepted: true }>>(
    `/users/${encodeURIComponent(userId)}/reset-password`,
    payload,
  );
  return { accepted: res.data.data.accepted, requestId: res.data.requestId };
}

export async function getSelfUserProfile(): Promise<FirmUserDto> {
  const res = await apiClient.get<ApiSuccessEnvelope<{ user: FirmUserDto }>>('/users/me');
  return res.data.data.user;
}

export async function updateSelfUserProfile(
  payload: UpdateSelfProfilePayload,
): Promise<FirmUserDto> {
  const res = await apiClient.patch<ApiSuccessEnvelope<{ user: FirmUserDto }>>(
    '/users/me',
    payload,
  );
  return res.data.data.user;
}
