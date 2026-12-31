import type {
  ProjectAssignmentRole,
  ProjectAssignmentStatusFilter,
  ProjectRestrictOnlyOverrides,
} from '@/features/project-assignments/projectAssignmentSchemas';
import { apiClient, type ApiSuccessEnvelope } from '@/lib/apiClient';

export type ProjectAssignmentStatus = 'active' | 'ended';
export type ProjectAssignmentSortField =
  'assignedAt' | 'unassignedAt' | 'assignmentRole' | 'createdAt' | 'updatedAt';
export type ProjectAssignmentSortOrder = 'asc' | 'desc';

export interface ProjectAssignmentPaginatedMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  nextCursor?: string;
}

interface ApiPaginatedEnvelope<TData> extends ApiSuccessEnvelope<TData> {
  meta?: ProjectAssignmentPaginatedMeta;
}

export interface ProjectAssignmentDto {
  id: string;
  firmId: string;
  projectId: string;
  userId: string;
  assignmentRole: ProjectAssignmentRole;
  permissionsOverride: ProjectRestrictOnlyOverrides | null;
  status: ProjectAssignmentStatus;
  assignedAt: string;
  unassignedAt: string | null;
  assignedBy: string;
  unassignedBy: string | null;
  unassignReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectAssignmentListParams {
  page?: number;
  limit?: number;
  projectId?: string;
  userId?: string;
  status?: ProjectAssignmentStatusFilter;
  assignmentRole?: ProjectAssignmentRole | '';
  sortBy?: ProjectAssignmentSortField;
  sortOrder?: ProjectAssignmentSortOrder;
}

export type MyProjectAssignmentListParams = Omit<ProjectAssignmentListParams, 'userId'>;

export interface ProjectAssignmentListResponse {
  items: ProjectAssignmentDto[];
  meta: ProjectAssignmentPaginatedMeta;
  requestId: string;
}

export interface CreateProjectAssignmentPayload {
  projectId: string;
  userId: string;
  assignmentRole: ProjectAssignmentRole;
  permissionsOverride?: ProjectRestrictOnlyOverrides | null;
  assignedAt?: string;
}

export interface UpdateProjectAssignmentPayload {
  assignmentRole?: ProjectAssignmentRole;
  permissionsOverride?: ProjectRestrictOnlyOverrides | null;
}

export interface UnassignProjectAssignmentPayload {
  reason: string;
  unassignedAt?: string;
}

const DEFAULT_META: ProjectAssignmentPaginatedMeta = {
  page: 1,
  limit: 20,
  total: 0,
  totalPages: 0,
};

function buildQueryParams(
  params: ProjectAssignmentListParams,
  includeUserId: boolean,
): Record<string, string | number> {
  const query: Record<string, string | number> = {};
  if (params.page !== undefined) query.page = params.page;
  if (params.limit !== undefined) query.limit = params.limit;
  if (params.projectId && params.projectId.trim().length > 0) {
    query.projectId = params.projectId.trim();
  }
  if (includeUserId && params.userId && params.userId.trim().length > 0) {
    query.userId = params.userId.trim();
  }
  if (params.status) query.status = params.status;
  if (params.assignmentRole) query.assignmentRole = params.assignmentRole;
  if (params.sortBy) query.sortBy = params.sortBy;
  if (params.sortOrder) query.sortOrder = params.sortOrder;
  return query;
}

function normalizeListResponse(
  data: ApiPaginatedEnvelope<{ items: ProjectAssignmentDto[] }>,
): ProjectAssignmentListResponse {
  return {
    items: data.data.items,
    meta: data.meta ?? {
      ...DEFAULT_META,
      total: data.data.items.length,
      totalPages: data.data.items.length > 0 ? 1 : 0,
    },
    requestId: data.requestId,
  };
}

export async function listProjectAssignments(
  params: ProjectAssignmentListParams = {},
): Promise<ProjectAssignmentListResponse> {
  const res = await apiClient.get<ApiPaginatedEnvelope<{ items: ProjectAssignmentDto[] }>>(
    '/project-assignments',
    { params: buildQueryParams(params, true) },
  );
  return normalizeListResponse(res.data);
}

export async function listMyProjectAssignments(
  params: MyProjectAssignmentListParams = {},
): Promise<ProjectAssignmentListResponse> {
  const res = await apiClient.get<ApiPaginatedEnvelope<{ items: ProjectAssignmentDto[] }>>(
    '/project-assignments/me',
    { params: buildQueryParams(params, false) },
  );
  return normalizeListResponse(res.data);
}

export async function getProjectAssignment(assignmentId: string): Promise<ProjectAssignmentDto> {
  const res = await apiClient.get<ApiSuccessEnvelope<{ assignment: ProjectAssignmentDto }>>(
    `/project-assignments/${encodeURIComponent(assignmentId)}`,
  );
  return res.data.data.assignment;
}

export async function createProjectAssignment(
  payload: CreateProjectAssignmentPayload,
): Promise<ProjectAssignmentDto> {
  const res = await apiClient.post<ApiSuccessEnvelope<{ assignment: ProjectAssignmentDto }>>(
    '/project-assignments',
    payload,
  );
  return res.data.data.assignment;
}

export async function updateProjectAssignment(
  assignmentId: string,
  payload: UpdateProjectAssignmentPayload,
): Promise<ProjectAssignmentDto> {
  const res = await apiClient.patch<ApiSuccessEnvelope<{ assignment: ProjectAssignmentDto }>>(
    `/project-assignments/${encodeURIComponent(assignmentId)}`,
    payload,
  );
  return res.data.data.assignment;
}

export async function unassignProjectAssignment(
  assignmentId: string,
  payload: UnassignProjectAssignmentPayload,
): Promise<ProjectAssignmentDto> {
  const res = await apiClient.post<ApiSuccessEnvelope<{ assignment: ProjectAssignmentDto }>>(
    `/project-assignments/${encodeURIComponent(assignmentId)}/unassign`,
    payload,
  );
  return res.data.data.assignment;
}
