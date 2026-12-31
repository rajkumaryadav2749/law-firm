import type {
  FieldVisibilityFlags,
  PermissionMatrix,
  PermissionOverrides,
  ResolvedPermissionMatrix,
} from '@/config/permissions';
import { apiClient, type ApiSuccessEnvelope } from '@/lib/apiClient';
import type { FirmUserType } from '@/store/authStore';

export type SortOrder = 'asc' | 'desc';

export type RoleTemplateSortField =
  'name' | 'targetUserType' | 'isActive' | 'isSystemDefault' | 'createdAt' | 'updatedAt';

export interface RoleTemplatePaginatedMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  nextCursor?: string;
}

interface ApiPaginatedEnvelope<TData> extends ApiSuccessEnvelope<TData> {
  meta?: RoleTemplatePaginatedMeta;
}

export interface RoleTemplateDto {
  id: string;
  firmId: string;
  name: string;
  description: string;
  targetUserType: FirmUserType;
  permissions: PermissionMatrix;
  fieldVisibilityDefaults: FieldVisibilityFlags;
  isSystemDefault: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RoleTemplateListParams {
  page?: number;
  limit?: number;
  isActive?: boolean | '';
  targetUserType?: FirmUserType | '';
  search?: string;
  sortBy?: RoleTemplateSortField;
  sortOrder?: SortOrder;
}

export interface RoleTemplateListResponse {
  items: RoleTemplateDto[];
  meta: RoleTemplatePaginatedMeta;
  requestId: string;
}

export interface CreateRoleTemplatePayload {
  name: string;
  description?: string;
  targetUserType: FirmUserType;
  permissions: PermissionMatrix;
  fieldVisibilityDefaults?: Partial<FieldVisibilityFlags>;
}

export interface UpdateRoleTemplatePayload {
  name?: string;
  description?: string;
  targetUserType?: FirmUserType;
  permissions?: PermissionMatrix;
  fieldVisibilityDefaults?: Partial<FieldVisibilityFlags>;
}

export interface UpdateRoleTemplateResponse {
  template: RoleTemplateDto;
  affectedUsersCount: number;
  requestId: string;
}

export interface SeedDefaultRoleTemplatesResponse {
  created: RoleTemplateDto[];
  skipped: string[];
  requestId: string;
}

export interface RoleTemplateOptionalReasonPayload {
  reason?: string;
}

export interface RoleTemplateRequiredReasonPayload {
  reason: string;
}

export interface RoleTemplateLifecycleResponse {
  template: RoleTemplateDto;
  requestId: string;
}

export interface UserEffectivePermissionsDto {
  userId: string;
  firmId: string;
  userType: FirmUserType;
  authzVersion: number;
  roleTemplate: RoleTemplateDto;
  permissionOverrides: Record<string, Record<string, boolean>>;
  fieldVisibility: FieldVisibilityFlags;
  effectiveFieldVisibility: FieldVisibilityFlags;
  effectivePermissions: PermissionMatrix;
  resolvedMatrix: ResolvedPermissionMatrix;
}

export interface UpdateUserPermissionsPayload {
  roleTemplateId?: string;
  permissionOverrides?: PermissionOverrides;
  resetOverrides?: boolean;
  fieldVisibility?: Partial<FieldVisibilityFlags>;
  resetFieldVisibilityToTemplate?: boolean;
}

const DEFAULT_META: RoleTemplatePaginatedMeta = {
  page: 1,
  limit: 20,
  total: 0,
  totalPages: 0,
};

function buildListQueryParams(
  params: RoleTemplateListParams,
): Record<string, string | number | boolean> {
  const query: Record<string, string | number | boolean> = {};
  if (params.page !== undefined) query.page = params.page;
  if (params.limit !== undefined) query.limit = params.limit;
  if (typeof params.isActive === 'boolean') query.isActive = params.isActive;
  if (params.targetUserType) query.targetUserType = params.targetUserType;
  if (params.search && params.search.trim().length > 0) {
    query.search = params.search.trim();
  }
  if (params.sortBy) query.sortBy = params.sortBy;
  if (params.sortOrder) query.sortOrder = params.sortOrder;
  return query;
}

export async function listRoleTemplates(
  params: RoleTemplateListParams = {},
): Promise<RoleTemplateListResponse> {
  const res = await apiClient.get<ApiPaginatedEnvelope<{ items: RoleTemplateDto[] }>>(
    '/role-templates',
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

export async function getRoleTemplate(templateId: string): Promise<RoleTemplateDto> {
  const res = await apiClient.get<ApiSuccessEnvelope<{ template: RoleTemplateDto }>>(
    `/role-templates/${encodeURIComponent(templateId)}`,
  );
  return res.data.data.template;
}

export async function createRoleTemplate(
  payload: CreateRoleTemplatePayload,
): Promise<RoleTemplateDto> {
  const res = await apiClient.post<ApiSuccessEnvelope<{ template: RoleTemplateDto }>>(
    '/role-templates',
    payload,
  );
  return res.data.data.template;
}

export async function updateRoleTemplate(
  templateId: string,
  payload: UpdateRoleTemplatePayload,
): Promise<UpdateRoleTemplateResponse> {
  const res = await apiClient.patch<
    ApiSuccessEnvelope<{ template: RoleTemplateDto; affectedUsersCount: number }>
  >(`/role-templates/${encodeURIComponent(templateId)}`, payload);
  return {
    template: res.data.data.template,
    affectedUsersCount: res.data.data.affectedUsersCount,
    requestId: res.data.requestId,
  };
}

export async function seedDefaultRoleTemplates(): Promise<SeedDefaultRoleTemplatesResponse> {
  const res = await apiClient.post<
    ApiSuccessEnvelope<{ created: RoleTemplateDto[]; skipped: string[] }>
  >('/role-templates/seed-defaults');
  return {
    created: res.data.data.created,
    skipped: res.data.data.skipped,
    requestId: res.data.requestId,
  };
}

export async function activateRoleTemplate(
  templateId: string,
  payload: RoleTemplateOptionalReasonPayload = {},
): Promise<RoleTemplateLifecycleResponse> {
  const res = await apiClient.post<ApiSuccessEnvelope<{ template: RoleTemplateDto }>>(
    `/role-templates/${encodeURIComponent(templateId)}/activate`,
    payload,
  );
  return {
    template: res.data.data.template,
    requestId: res.data.requestId,
  };
}

export async function deactivateRoleTemplate(
  templateId: string,
  payload: RoleTemplateRequiredReasonPayload,
): Promise<RoleTemplateLifecycleResponse> {
  const res = await apiClient.post<ApiSuccessEnvelope<{ template: RoleTemplateDto }>>(
    `/role-templates/${encodeURIComponent(templateId)}/deactivate`,
    payload,
  );
  return {
    template: res.data.data.template,
    requestId: res.data.requestId,
  };
}

export async function getUserPermissions(userId: string): Promise<UserEffectivePermissionsDto> {
  const res = await apiClient.get<ApiSuccessEnvelope<UserEffectivePermissionsDto>>(
    `/users/${encodeURIComponent(userId)}/permissions`,
  );
  return res.data.data;
}

export async function updateUserPermissions(
  userId: string,
  payload: UpdateUserPermissionsPayload,
): Promise<UserEffectivePermissionsDto> {
  const res = await apiClient.patch<ApiSuccessEnvelope<UserEffectivePermissionsDto>>(
    `/users/${encodeURIComponent(userId)}/permissions`,
    payload,
  );
  return res.data.data;
}

export async function getMyPermissions(): Promise<UserEffectivePermissionsDto> {
  const res =
    await apiClient.get<ApiSuccessEnvelope<UserEffectivePermissionsDto>>('/users/me/permissions');
  return res.data.data;
}
