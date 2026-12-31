import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as projectAssignmentsApi from '@/features/project-assignments/projectAssignmentsApi';
import * as usersApi from '@/features/users/usersApi';
import { ApiClientError } from '@/lib/apiClient';
import { AppRoutes } from '@/routes/AppRoutes';
import { type FirmAuthActor, useAuthStore } from '@/store/authStore';

vi.mock('@/features/project-assignments/projectAssignmentsApi', () => ({
  listProjectAssignments: vi.fn(),
  listMyProjectAssignments: vi.fn(),
  getProjectAssignment: vi.fn(),
  createProjectAssignment: vi.fn(),
  updateProjectAssignment: vi.fn(),
  unassignProjectAssignment: vi.fn(),
}));

vi.mock('@/features/users/usersApi', () => ({
  listFirmUsers: vi.fn(),
  getFirmUser: vi.fn(),
  createFirmUser: vi.fn(),
  updateFirmUser: vi.fn(),
  activateFirmUser: vi.fn(),
  deactivateFirmUser: vi.fn(),
  lockFirmUser: vi.fn(),
  unlockFirmUser: vi.fn(),
  resetFirmUserPassword: vi.fn(),
  getSelfUserProfile: vi.fn(),
  updateSelfUserProfile: vi.fn(),
}));

const FIRM_ID = '65fb00000000000000000001';
const ADMIN_ID = '65fb00000000000000000101';
const ASSOC_ID = '65fb00000000000000000102';
const STAFF_ID = '65fb00000000000000000103';
const P1 = '65fb00000000000000000501';
const P2 = '65fb00000000000000000502';

const FIRM_ADMIN_ACTOR: FirmAuthActor = {
  actorType: 'firmUser',
  actorId: ADMIN_ID,
  sessionId: 'sess-admin',
  firmId: FIRM_ID,
  firmCode: 'FA',
  firmDisplayName: 'Verma & Associates LLP',
  userType: 'firmAdmin',
  roleTemplateId: '000000000000000000000001',
  authzVersion: 1,
  mustResetPassword: false,
  fullName: 'Meera Verma',
};

const USERS: usersApi.FirmUserDto[] = [
  {
    id: ADMIN_ID,
    firmId: FIRM_ID,
    userType: 'firmAdmin',
    fullName: 'Meera Verma',
    email: 'meera@fa.in',
    mobile: null,
    roleTemplateId: '000000000000000000000001',
    status: 'active',
    assignedProjectIdsCache: [],
    mustResetPassword: false,
    lastLoginAt: null,
    authzVersion: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  },
  {
    id: ASSOC_ID,
    firmId: FIRM_ID,
    userType: 'user',
    fullName: 'Rohan Mehta',
    email: 'rohan@fa.in',
    mobile: null,
    roleTemplateId: '000000000000000000000002',
    status: 'active',
    assignedProjectIdsCache: [P1],
    mustResetPassword: false,
    lastLoginAt: null,
    authzVersion: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  },
  {
    id: STAFF_ID,
    firmId: FIRM_ID,
    userType: 'staff',
    fullName: 'Kiran Clerk',
    email: 'kiran@fa.in',
    mobile: null,
    roleTemplateId: '000000000000000000000003',
    status: 'active',
    assignedProjectIdsCache: [],
    mustResetPassword: false,
    lastLoginAt: null,
    authzVersion: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  },
];

const ACTIVE_ROW: projectAssignmentsApi.ProjectAssignmentDto = {
  id: '65fb00000000000000000901',
  firmId: FIRM_ID,
  projectId: P1,
  userId: ASSOC_ID,
  assignmentRole: 'caseManager',
  permissionsOverride: { COURT_TRANSACTIONS: { EDIT: false } },
  status: 'active',
  assignedAt: '2026-12-15T10:00:00.000Z',
  unassignedAt: null,
  assignedBy: ADMIN_ID,
  unassignedBy: null,
  unassignReason: null,
  createdAt: '2026-12-15T10:00:00.000Z',
  updatedAt: '2026-12-15T10:00:00.000Z',
};

const ENDED_ROW: projectAssignmentsApi.ProjectAssignmentDto = {
  id: '65fb00000000000000000902',
  firmId: FIRM_ID,
  projectId: P2,
  userId: STAFF_ID,
  assignmentRole: 'clerk',
  permissionsOverride: null,
  status: 'ended',
  assignedAt: '2026-12-01T09:00:00.000Z',
  unassignedAt: '2026-12-10T11:00:00.000Z',
  assignedBy: ADMIN_ID,
  unassignedBy: ADMIN_ID,
  unassignReason: 'Bench transfer',
  createdAt: '2026-12-01T09:00:00.000Z',
  updatedAt: '2026-12-10T11:00:00.000Z',
};

function renderPage(actor: FirmAuthActor = FIRM_ADMIN_ACTOR) {
  useAuthStore.getState().setAuthenticated({ accessToken: 'jwt', actor });
  return render(
    <MemoryRouter initialEntries={['/firm/assignments']}>
      <AppRoutes />
    </MemoryRouter>,
  );
}

describe('ProjectAssignmentsPage (/firm/assignments)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.getState().resetAuthState();
    vi.mocked(usersApi.listFirmUsers).mockResolvedValue({
      items: USERS,
      meta: { page: 1, limit: 100, total: USERS.length, totalPages: 1 },
      requestId: 'req-users',
    });
  });

  it('renders active and ended history rows, supports filters & validation, zero delete controls, and zero IP/device labels', async () => {
    const user = userEvent.setup();
    vi.mocked(projectAssignmentsApi.listProjectAssignments).mockResolvedValue({
      items: [ACTIVE_ROW, ENDED_ROW],
      meta: { page: 1, limit: 20, total: 2, totalPages: 1 },
      requestId: 'req-list',
    });

    renderPage();

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Project Assignments' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('Rohan Mehta')).toBeInTheDocument();
    expect(screen.getByText('Kiran Clerk')).toBeInTheDocument();
    expect(screen.getByText('1 restricted')).toBeInTheDocument();
    expect(screen.getByText('Historical')).toBeInTheDocument();
    expect(screen.getByText(/Bench transfer/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /delete/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/ip address|user agent|device id/i)).not.toBeInTheDocument();
    expect(screen.getByTestId('static-firm-badge')).toBeInTheDocument();

    // Invalid Project ID filter triggers inline validation without calling API
    const callsBefore = vi.mocked(projectAssignmentsApi.listProjectAssignments).mock.calls.length;
    await user.type(screen.getByLabelText('Project ID'), 'bad-id');
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    expect(await screen.findByTestId('assignments-project-filter-error')).toBeInTheDocument();
    expect(vi.mocked(projectAssignmentsApi.listProjectAssignments).mock.calls.length).toBe(
      callsBefore,
    );

    // Valid Project ID filter + Status + Role + Team Member filters
    await user.clear(screen.getByLabelText('Project ID'));
    await user.type(screen.getByLabelText('Project ID'), P1);
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => {
      expect(projectAssignmentsApi.listProjectAssignments).toHaveBeenLastCalledWith(
        expect.objectContaining({ projectId: P1 }),
      );
    });

    await user.selectOptions(screen.getByLabelText('Status'), 'all');
    await waitFor(() => {
      expect(projectAssignmentsApi.listProjectAssignments).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: 'all' }),
      );
    });
  });

  it('supports AssignUserDialog (validation, restrict-only picker, 409 requestId, submit), EditAssignmentDialog (clear all), and UnassignUserDialog', async () => {
    const user = userEvent.setup();
    vi.mocked(projectAssignmentsApi.listProjectAssignments).mockResolvedValue({
      items: [ACTIVE_ROW],
      meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
      requestId: 'req-list-1',
    });
    vi.mocked(projectAssignmentsApi.createProjectAssignment)
      .mockRejectedValueOnce(
        new ApiClientError({
          code: 'CONFLICT_STALE_VERSION',
          status: 409,
          message: 'User already has an active assignment to this project',
          requestId: 'req-assign-409',
        }),
      )
      .mockResolvedValueOnce({ ...ACTIVE_ROW, id: '65fb00000000000000000999', projectId: P2 });
    vi.mocked(projectAssignmentsApi.updateProjectAssignment).mockResolvedValueOnce({
      ...ACTIVE_ROW,
      assignmentRole: 'associate',
      permissionsOverride: null,
    });
    vi.mocked(projectAssignmentsApi.unassignProjectAssignment).mockResolvedValueOnce({
      ...ACTIVE_ROW,
      status: 'ended',
      unassignedAt: '2026-12-31T10:00:00.000Z',
      unassignReason: 'Case disposed',
    });

    renderPage();
    expect(await screen.findByText('Rohan Mehta')).toBeInTheDocument();

    // Assign dialog: validation -> expand restrict-only picker -> 409 -> success
    await user.click(screen.getByRole('button', { name: '+ Assign User' }));
    const assignDialog = screen.getByRole('dialog');
    await user.click(within(assignDialog).getByRole('button', { name: 'Assign User' }));
    expect(
      await within(assignDialog).findByText(/Enter a valid 24-character hex Project ObjectId/i),
    ).toBeInTheDocument();

    await user.selectOptions(within(assignDialog).getByLabelText('Team Member'), ASSOC_ID);
    await user.type(within(assignDialog).getByLabelText('Project ObjectId'), P2);
    await user.click(
      within(assignDialog).getByRole('button', { name: /Optional Restrict-Only Overrides/i }),
    );
    const courtTxGroup = within(assignDialog).getByRole('group', { name: 'Court Transactions' });
    await user.click(within(courtTxGroup).getByLabelText('Deny Delete'));
    expect(within(assignDialog).queryByText(/Allow /i)).not.toBeInTheDocument();

    await user.click(within(assignDialog).getByRole('button', { name: 'Assign User' }));
    expect(await within(assignDialog).findByTestId('assign-user-dialog-error')).toHaveTextContent(
      'req-assign-409',
    );

    await user.click(within(assignDialog).getByRole('button', { name: 'Assign User' }));
    expect(await screen.findByTestId('assignments-notice')).toHaveTextContent(P2);

    // Edit dialog: clear all restrictions -> sends null
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const editDialog = screen.getByRole('dialog');
    await user.selectOptions(within(editDialog).getByLabelText('Assignment Role'), 'associate');
    await user.click(within(editDialog).getByRole('button', { name: 'Clear All Restrictions' }));
    expect(await within(editDialog).findByTestId('restrictions-cleared-note')).toBeInTheDocument();
    await user.click(within(editDialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => {
      expect(projectAssignmentsApi.updateProjectAssignment).toHaveBeenCalledWith(ACTIVE_ROW.id, {
        assignmentRole: 'associate',
        permissionsOverride: null,
      });
    });

    // Unassign dialog: validation -> submit
    await user.click(screen.getByRole('button', { name: 'Unassign' }));
    const unassignDialog = screen.getByRole('dialog');
    await user.click(within(unassignDialog).getByRole('button', { name: 'Confirm Unassign' }));
    expect(
      await within(unassignDialog).findByText(/Reason must be at least 3 characters/i),
    ).toBeInTheDocument();
    await user.type(within(unassignDialog).getByLabelText(/Reason/i), 'Case disposed');
    await user.click(within(unassignDialog).getByRole('button', { name: 'Confirm Unassign' }));
    await waitFor(() => {
      expect(projectAssignmentsApi.unassignProjectAssignment).toHaveBeenCalledWith(ACTIVE_ROW.id, {
        reason: 'Case disposed',
      });
    });
    expect(await screen.findByTestId('assignments-notice')).toHaveTextContent('History retained');
  });

  it('handles empty, error+Retry, 403 states, and blocks user/staff from /firm/assignments via ProtectedRoute', async () => {
    const user = userEvent.setup();
    vi.mocked(projectAssignmentsApi.listProjectAssignments).mockResolvedValueOnce({
      items: [],
      meta: { page: 1, limit: 20, total: 0, totalPages: 0 },
      requestId: 'req-empty',
    });
    const emptyView = renderPage();
    expect(await screen.findByTestId('assignments-empty')).toBeInTheDocument();
    emptyView.unmount();

    vi.mocked(projectAssignmentsApi.listProjectAssignments)
      .mockRejectedValueOnce(
        new ApiClientError({
          code: 'INTERNAL_ERROR',
          status: 500,
          message: 'Server busy',
          requestId: 'req-pa-500',
        }),
      )
      .mockResolvedValueOnce({
        items: [ACTIVE_ROW],
        meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
        requestId: 'req-pa-retry',
      });
    const errView = renderPage();
    expect(await screen.findByTestId('assignments-error')).toHaveTextContent('req-pa-500');
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Rohan Mehta')).toBeInTheDocument();
    errView.unmount();

    vi.mocked(projectAssignmentsApi.listProjectAssignments).mockRejectedValueOnce(
      new ApiClientError({
        code: 'FORBIDDEN',
        status: 403,
        message: 'Denied',
        requestId: 'req-pa-403',
      }),
    );
    const forbiddenView = renderPage();
    expect(await screen.findByTestId('assignments-permission-denied')).toHaveTextContent(
      'req-pa-403',
    );
    forbiddenView.unmount();

    // Route guard blocks user & staff from /firm/assignments
    for (const userType of ['user', 'staff'] as const) {
      const blocked = renderPage({ ...FIRM_ADMIN_ACTOR, userType });
      expect(
        await screen.findByRole('heading', { level: 1, name: /Unauthorized Route/i }),
      ).toBeInTheDocument();
      expect(screen.getByText(/403 · Access Denied/i)).toBeInTheDocument();
      blocked.unmount();
    }
  });

  it('covers Role/User/Clear Filters, pagination, and directory fallback', async () => {
    const user = userEvent.setup();
    vi.mocked(usersApi.listFirmUsers).mockRejectedValueOnce(new Error('Directory unavailable'));
    vi.mocked(projectAssignmentsApi.listProjectAssignments)
      .mockResolvedValueOnce({
        items: [ACTIVE_ROW],
        meta: { page: 1, limit: 20, total: 25, totalPages: 2 },
        requestId: 'req-p1',
      })
      .mockResolvedValueOnce({
        items: [ACTIVE_ROW],
        meta: { page: 2, limit: 20, total: 25, totalPages: 2 },
        requestId: 'req-p2',
      })
      .mockResolvedValueOnce({
        items: [ACTIVE_ROW],
        meta: { page: 1, limit: 20, total: 25, totalPages: 2 },
        requestId: 'req-p1-back',
      })
      .mockResolvedValueOnce({
        items: [],
        meta: { page: 1, limit: 20, total: 0, totalPages: 0 },
        requestId: 'req-filtered-empty',
      })
      .mockResolvedValue({
        items: [ACTIVE_ROW],
        meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
        requestId: 'req-restored',
      });

    renderPage();
    expect(await screen.findByText('Team Member ID')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => {
      expect(projectAssignmentsApi.listProjectAssignments).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 2 }),
      );
    });
    await user.click(screen.getByRole('button', { name: 'Previous' }));
    await waitFor(() => {
      expect(projectAssignmentsApi.listProjectAssignments).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 1 }),
      );
    });

    await user.selectOptions(screen.getByLabelText('Role'), 'clerk');
    expect(await screen.findByText('No matching project assignments')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear Filters' }));
    expect(await screen.findByText(P1)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Refresh assignments' }));
    expect(await screen.findByText('Rohan Mehta')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Team Member'), ASSOC_ID);
    await waitFor(() => {
      expect(projectAssignmentsApi.listProjectAssignments).toHaveBeenLastCalledWith(
        expect.objectContaining({ userId: ASSOC_ID }),
      );
    });
    await user.type(screen.getByLabelText('Project ID'), P1);
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    await user.clear(screen.getByLabelText('Project ID'));
    await user.click(screen.getByRole('button', { name: 'Apply' }));
  });

  it('covers Assign/Edit/Unassign Escape close, 404/409/500 errors, partial restriction patch, and Dismiss', async () => {
    const user = userEvent.setup();
    vi.mocked(projectAssignmentsApi.listProjectAssignments).mockResolvedValue({
      items: [ACTIVE_ROW],
      meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
      requestId: 'req-dialogs',
    });
    vi.mocked(projectAssignmentsApi.createProjectAssignment).mockRejectedValueOnce(
      new ApiClientError({
        code: 'NOT_FOUND',
        status: 404,
        message: 'Project not found',
        requestId: 'req-assign-404',
      }),
    );

    renderPage();
    expect(await screen.findByText('Rohan Mehta')).toBeInTheDocument();

    // AssignUserDialog: toggle checkbox on then off + Escape close
    await user.click(screen.getByRole('button', { name: '+ Assign User' }));
    const assignDialog = screen.getByRole('dialog');
    await user.click(
      within(assignDialog).getByRole('button', { name: /Optional Restrict-Only Overrides/i }),
    );
    const draftGroup = within(assignDialog).getByRole('group', { name: 'Drafting' });
    const denyDraftEdit = within(draftGroup).getByLabelText('Deny Edit');
    await user.click(denyDraftEdit);
    await user.click(denyDraftEdit);
    expect(denyDraftEdit).not.toBeChecked();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // AssignUserDialog: 404 error + Close button
    await user.click(screen.getByRole('button', { name: '+ Assign User' }));
    const assignDialog2 = screen.getByRole('dialog');
    await user.selectOptions(within(assignDialog2).getByLabelText('Team Member'), ASSOC_ID);
    await user.type(within(assignDialog2).getByLabelText('Project ObjectId'), P2);
    await user.click(within(assignDialog2).getByRole('button', { name: 'Assign User' }));
    expect(await within(assignDialog2).findByTestId('assign-user-dialog-error')).toHaveTextContent(
      'User or Project Not Found',
    );
    await user.click(within(assignDialog2).getByRole('button', { name: 'Close dialog' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // EditAssignmentDialog: partial patch (EDIT: null, DELETE: false), 409 & 500 errors, Dismiss
    vi.mocked(projectAssignmentsApi.updateProjectAssignment)
      .mockRejectedValueOnce(
        new ApiClientError({
          code: 'CONFLICT_STALE_VERSION',
          status: 409,
          message: 'Assignment already ended',
          requestId: 'req-edit-409',
        }),
      )
      .mockRejectedValueOnce(
        new ApiClientError({
          code: 'INTERNAL_ERROR',
          status: 500,
          message: 'Update failed',
          requestId: 'req-edit-500',
        }),
      )
      .mockResolvedValueOnce({
        ...ACTIVE_ROW,
        permissionsOverride: { COURT_TRANSACTIONS: { DELETE: false } },
      });

    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const editDialog = screen.getByRole('dialog');
    const courtGroup = within(editDialog).getByRole('group', { name: 'Court Transactions' });
    await user.click(within(courtGroup).getByLabelText('Deny Edit'));
    await user.click(within(courtGroup).getByLabelText('Deny Delete'));

    await user.click(within(editDialog).getByRole('button', { name: 'Save Changes' }));
    expect(await within(editDialog).findByTestId('edit-assignment-dialog-error')).toHaveTextContent(
      'Cannot Modify Ended Assignment',
    );
    await user.click(within(editDialog).getByRole('button', { name: 'Save Changes' }));
    expect(await within(editDialog).findByTestId('edit-assignment-dialog-error')).toHaveTextContent(
      'Unable to Update Assignment',
    );
    await user.click(within(editDialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => {
      expect(projectAssignmentsApi.updateProjectAssignment).toHaveBeenLastCalledWith(
        ACTIVE_ROW.id,
        {
          assignmentRole: ACTIVE_ROW.assignmentRole,
          permissionsOverride: {
            COURT_TRANSACTIONS: { EDIT: null, DELETE: false },
          },
        },
      );
    });

    expect(await screen.findByTestId('assignments-notice')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByTestId('assignments-notice')).not.toBeInTheDocument();

    // EditDialog Escape close
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // UnassignUserDialog: error banner with requestId + Escape close
    vi.mocked(projectAssignmentsApi.unassignProjectAssignment).mockRejectedValueOnce(
      new ApiClientError({
        code: 'CONFLICT_STALE_VERSION',
        status: 409,
        message: 'Already ended',
        requestId: 'req-unassign-409',
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Unassign' }));
    const unassignDialog = screen.getByRole('dialog');
    await user.type(within(unassignDialog).getByLabelText(/Reason/i), 'Matter closed');
    await user.click(within(unassignDialog).getByRole('button', { name: 'Confirm Unassign' }));
    expect(await within(unassignDialog).findByTestId('unassign-dialog-error')).toHaveTextContent(
      'req-unassign-409',
    );
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
