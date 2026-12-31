import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as projectAssignmentsApi from '@/features/project-assignments/projectAssignmentsApi';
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

const BASE_ACTOR: FirmAuthActor = {
  actorType: 'firmUser',
  actorId: '65fb00000000000000000102',
  sessionId: 'sess-user',
  firmId: '65fb00000000000000000001',
  firmCode: 'FA',
  firmDisplayName: 'Verma & Associates LLP',
  userType: 'user',
  roleTemplateId: '000000000000000000000002',
  authzVersion: 1,
  mustResetPassword: false,
  fullName: 'Rohan Mehta',
};

const ACTIVE_ASSIGNMENT: projectAssignmentsApi.ProjectAssignmentDto = {
  id: '65fb00000000000000000901',
  firmId: '65fb00000000000000000001',
  projectId: '65fb00000000000000000501',
  userId: BASE_ACTOR.actorId,
  assignmentRole: 'associate',
  permissionsOverride: { COURT_TRANSACTIONS: { EDIT: false } },
  status: 'active',
  assignedAt: '2026-12-15T10:00:00.000Z',
  unassignedAt: null,
  assignedBy: '65fb00000000000000000101',
  unassignedBy: null,
  unassignReason: null,
  createdAt: '2026-12-15T10:00:00.000Z',
  updatedAt: '2026-12-15T10:00:00.000Z',
};

const ENDED_ASSIGNMENT: projectAssignmentsApi.ProjectAssignmentDto = {
  ...ACTIVE_ASSIGNMENT,
  id: '65fb00000000000000000902',
  projectId: '65fb00000000000000000502',
  status: 'ended',
  unassignedAt: '2026-12-20T12:00:00.000Z',
  unassignedBy: '65fb00000000000000000101',
  unassignReason: 'Matter concluded',
  permissionsOverride: null,
};

function renderPage(actor: FirmAuthActor = BASE_ACTOR) {
  useAuthStore.getState().setAuthenticated({ accessToken: 'jwt', actor });
  return render(
    <MemoryRouter initialEntries={['/firm/assigned-projects']}>
      <AppRoutes />
    </MemoryRouter>,
  );
}

describe('MyAssignedProjectsPage (/firm/assigned-projects)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.getState().resetAuthState();
  });

  it('shows active & history tabs with restrictions for User/Staff and hides Project Assignments admin link', async () => {
    const user = userEvent.setup();
    vi.mocked(projectAssignmentsApi.listMyProjectAssignments)
      .mockResolvedValueOnce({
        items: [ACTIVE_ASSIGNMENT],
        meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
        requestId: 'req-me-1',
      })
      .mockResolvedValueOnce({
        items: [ENDED_ASSIGNMENT],
        meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
        requestId: 'req-me-2',
      });

    renderPage();

    expect(await screen.findByText('65fb00000000000000000501')).toBeInTheDocument();
    expect(screen.getByText('Deny Court Transactions: Edit')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Project Assignments' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Ended History' }));
    await waitFor(() => {
      expect(projectAssignmentsApi.listMyProjectAssignments).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: 'ended' }),
      );
    });
    expect(await screen.findByText('65fb00000000000000000502')).toBeInTheDocument();
    expect(screen.getByText('Matter concluded')).toBeInTheDocument();
  });

  it('renders empty state, error+Retry, and firmAdmin Full Firm Workspace Access notice', async () => {
    const user = userEvent.setup();
    vi.mocked(projectAssignmentsApi.listMyProjectAssignments).mockResolvedValueOnce({
      items: [],
      meta: { page: 1, limit: 20, total: 0, totalPages: 0 },
      requestId: 'req-me-empty',
    });
    const emptyView = renderPage({ ...BASE_ACTOR, userType: 'staff' });
    expect(await screen.findByTestId('my-assignments-empty')).toHaveTextContent(
      /No projects are currently assigned to your account/i,
    );
    emptyView.unmount();

    vi.mocked(projectAssignmentsApi.listMyProjectAssignments)
      .mockRejectedValueOnce(
        new ApiClientError({
          code: 'INTERNAL_ERROR',
          status: 500,
          message: 'Temporary failure',
          requestId: 'req-me-500',
        }),
      )
      .mockResolvedValueOnce({
        items: [ACTIVE_ASSIGNMENT],
        meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
        requestId: 'req-me-ok',
      });
    const errView = renderPage();
    expect(await screen.findByTestId('my-assignments-error')).toHaveTextContent('req-me-500');
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('65fb00000000000000000501')).toBeInTheDocument();
    errView.unmount();

    // firmAdmin sees notice without hitting /me
    vi.clearAllMocks();
    renderPage({ ...BASE_ACTOR, userType: 'firmAdmin' });
    expect(await screen.findByTestId('my-assignments-admin-notice')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Manage Team Assignments' })).toHaveAttribute(
      'href',
      '/firm/assignments',
    );
    expect(projectAssignmentsApi.listMyProjectAssignments).not.toHaveBeenCalled();
  });

  it('covers 403 access restricted state, Refresh, ended empty copy, and pagination', async () => {
    const user = userEvent.setup();
    vi.mocked(projectAssignmentsApi.listMyProjectAssignments).mockRejectedValueOnce(
      new ApiClientError({
        code: 'FORBIDDEN',
        status: 403,
        message: 'Session cannot list assignments',
        requestId: 'req-me-403',
      }),
    );
    const forbiddenView = renderPage();
    expect(await screen.findByTestId('my-assignments-permission-denied')).toHaveTextContent(
      'req-me-403',
    );
    forbiddenView.unmount();

    vi.mocked(projectAssignmentsApi.listMyProjectAssignments)
      .mockResolvedValueOnce({
        items: [ACTIVE_ASSIGNMENT],
        meta: { page: 1, limit: 20, total: 25, totalPages: 2 },
        requestId: 'req-me-p1',
      })
      .mockResolvedValueOnce({
        items: [ACTIVE_ASSIGNMENT],
        meta: { page: 2, limit: 20, total: 25, totalPages: 2 },
        requestId: 'req-me-p2',
      })
      .mockResolvedValueOnce({
        items: [ACTIVE_ASSIGNMENT],
        meta: { page: 1, limit: 20, total: 25, totalPages: 2 },
        requestId: 'req-me-p1-back',
      })
      .mockResolvedValueOnce({
        items: [ACTIVE_ASSIGNMENT],
        meta: { page: 1, limit: 20, total: 25, totalPages: 2 },
        requestId: 'req-me-refresh',
      })
      .mockResolvedValueOnce({
        items: [],
        meta: { page: 1, limit: 20, total: 0, totalPages: 0 },
        requestId: 'req-me-ended-empty',
      });

    renderPage();
    expect(await screen.findByText('65fb00000000000000000501')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => {
      expect(projectAssignmentsApi.listMyProjectAssignments).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 2 }),
      );
    });
    await user.click(screen.getByRole('button', { name: 'Previous' }));
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    await user.click(screen.getByRole('tab', { name: 'Ended History' }));
    expect(await screen.findByText('No ended assignment history')).toBeInTheDocument();
  });
});
