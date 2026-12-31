import { beforeEach, describe, expect, it, vi } from 'vitest';

import { isActionApplicable } from '@/config/permissions';
import {
  createProjectAssignment,
  getProjectAssignment,
  listMyProjectAssignments,
  listProjectAssignments,
  type ProjectAssignmentDto,
  unassignProjectAssignment,
  updateProjectAssignment,
} from '@/features/project-assignments/projectAssignmentsApi';
import {
  buildRestrictOnlyOverridesPayload,
  countActiveRestrictions,
  listActiveRestrictions,
  overridesToDeniedCells,
  RESTRICT_ONLY_MODULE_OPTIONS,
} from '@/features/project-assignments/projectAssignmentSchemas';
import { apiClient } from '@/lib/apiClient';

vi.mock('@/lib/apiClient', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@/lib/apiClient');
  return {
    ...actual,
    apiClient: {
      get: vi.fn(),
      post: vi.fn(),
      patch: vi.fn(),
    },
  };
});

const SAMPLE_DTO: ProjectAssignmentDto = {
  id: '65fa00000000000000000901',
  firmId: '65fa00000000000000000001',
  projectId: '65fa00000000000000000101',
  userId: '65fa00000000000000000201',
  assignmentRole: 'associate',
  permissionsOverride: { COURT_TRANSACTIONS: { EDIT: false } },
  status: 'active',
  assignedAt: '2026-12-30T10:00:00.000Z',
  unassignedAt: null,
  assignedBy: '65fa00000000000000000010',
  unassignedBy: null,
  unassignReason: null,
  createdAt: '2026-12-30T10:00:00.000Z',
  updatedAt: '2026-12-30T10:00:00.000Z',
};

describe('projectAssignmentsApi & restrict-only schema helpers (018.3)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('calls exact endpoints, HTTP verbs, query params, and payloads for all 6 methods', async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: {
        success: true,
        data: { items: [SAMPLE_DTO] },
        meta: { page: 2, limit: 20, total: 21, totalPages: 2 },
        requestId: 'req-list',
      },
    });
    const listed = await listProjectAssignments({
      page: 2,
      limit: 20,
      status: 'all',
      assignmentRole: 'associate',
      userId: ' 65fa00000000000000000201 ',
      projectId: ' 65fa00000000000000000101 ',
      sortBy: 'assignedAt',
      sortOrder: 'desc',
    });
    expect(apiClient.get).toHaveBeenCalledWith('/project-assignments', {
      params: {
        page: 2,
        limit: 20,
        status: 'all',
        assignmentRole: 'associate',
        userId: '65fa00000000000000000201',
        projectId: '65fa00000000000000000101',
        sortBy: 'assignedAt',
        sortOrder: 'desc',
      },
    });
    expect(listed.items).toHaveLength(1);
    expect(listed.meta.total).toBe(21);

    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: {
        success: true,
        data: { items: [SAMPLE_DTO] },
        requestId: 'req-me',
      },
    });
    const mine = await listMyProjectAssignments({ status: 'active' });
    expect(apiClient.get).toHaveBeenCalledWith('/project-assignments/me', {
      params: { status: 'active' },
    });
    expect(mine.meta.total).toBe(1);

    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: { success: true, data: { assignment: SAMPLE_DTO }, requestId: 'req-get' },
    });
    expect(await getProjectAssignment(SAMPLE_DTO.id)).toEqual(SAMPLE_DTO);
    expect(apiClient.get).toHaveBeenCalledWith(`/project-assignments/${SAMPLE_DTO.id}`);

    vi.mocked(apiClient.post).mockResolvedValueOnce({
      data: { success: true, data: { assignment: SAMPLE_DTO }, requestId: 'req-create' },
    });
    const createPayload = {
      projectId: SAMPLE_DTO.projectId,
      userId: SAMPLE_DTO.userId,
      assignmentRole: 'caseManager' as const,
      permissionsOverride: { COURT_TRANSACTIONS: { EDIT: false as const } },
    };
    expect(await createProjectAssignment(createPayload)).toEqual(SAMPLE_DTO);
    expect(apiClient.post).toHaveBeenCalledWith('/project-assignments', createPayload);

    vi.mocked(apiClient.patch).mockResolvedValueOnce({
      data: { success: true, data: { assignment: SAMPLE_DTO }, requestId: 'req-update' },
    });
    const patchPayload = { assignmentRole: 'clerk' as const, permissionsOverride: null };
    expect(await updateProjectAssignment(SAMPLE_DTO.id, patchPayload)).toEqual(SAMPLE_DTO);
    expect(apiClient.patch).toHaveBeenCalledWith(
      `/project-assignments/${SAMPLE_DTO.id}`,
      patchPayload,
    );

    vi.mocked(apiClient.post).mockResolvedValueOnce({
      data: {
        success: true,
        data: { assignment: { ...SAMPLE_DTO, status: 'ended' } },
        requestId: 'req-unassign',
      },
    });
    const ended = await unassignProjectAssignment(SAMPLE_DTO.id, { reason: 'Reassigned desk' });
    expect(ended.status).toBe('ended');
    expect(apiClient.post).toHaveBeenCalledWith(`/project-assignments/${SAMPLE_DTO.id}/unassign`, {
      reason: 'Reassigned desk',
    });
  });

  it('builds strictly restrict-only payloads, never emits true or N/A cells, and summarizes restrictions', () => {
    for (const group of RESTRICT_ONLY_MODULE_OPTIONS) {
      for (const action of group.actions) {
        expect(isActionApplicable(group.module, action)).toBe(true);
      }
    }

    // Never emits `true`; N/A action `REPORTS_LEDGERS.APPROVE` stripped cleanly
    const payload = buildRestrictOnlyOverridesPayload({
      COURT_TRANSACTIONS: { EDIT: true, DELETE: false },
      REPORTS_LEDGERS: { EXPORT: true, APPROVE: true },
    });
    expect(payload).toEqual({
      COURT_TRANSACTIONS: { EDIT: false },
      REPORTS_LEDGERS: { EXPORT: false },
    });
    expect(buildRestrictOnlyOverridesPayload({})).toBeNull();
    expect(countActiveRestrictions(payload)).toBe(2);
    expect(countActiveRestrictions(null)).toBe(0);

    const hydrated = overridesToDeniedCells({
      COURT_TRANSACTIONS: { EDIT: false },
      // Simulate tampered true ignored on hydrate
      EXPENSES: { APPROVE: true as unknown as false },
    });
    expect(hydrated).toEqual({ COURT_TRANSACTIONS: { EDIT: true } });

    const list = listActiveRestrictions(payload);
    expect(list).toEqual([
      {
        module: 'COURT_TRANSACTIONS',
        moduleLabel: 'Court Transactions',
        action: 'EDIT',
        actionLabel: 'Edit',
      },
      {
        module: 'REPORTS_LEDGERS',
        moduleLabel: 'Reports & Ledgers',
        action: 'EXPORT',
        actionLabel: 'Export',
      },
    ]);

    expect(listActiveRestrictions(null)).toEqual([]);
    expect(
      listActiveRestrictions({
        EXPENSES: { APPROVE: true },
        UNKNOWN_MOD: { VIEW: false },
      } as unknown as Parameters<typeof listActiveRestrictions>[0]),
    ).toEqual([
      {
        module: 'UNKNOWN_MOD',
        moduleLabel: 'UNKNOWN_MOD',
        action: 'VIEW',
        actionLabel: 'View',
      },
    ]);
    expect(
      countActiveRestrictions({
        EXPENSES: { APPROVE: true as unknown as false },
      }),
    ).toBe(0);
  });
});
