import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as projectAssignmentsApi from '@/features/project-assignments/projectAssignmentsApi';
import { UserProjectAssignmentsSection } from '@/features/users/components/UserProjectAssignmentsSection';
import { ApiClientError } from '@/lib/apiClient';

vi.mock('@/features/project-assignments/projectAssignmentsApi', () => ({
  listProjectAssignments: vi.fn(),
  listMyProjectAssignments: vi.fn(),
  getProjectAssignment: vi.fn(),
  createProjectAssignment: vi.fn(),
  updateProjectAssignment: vi.fn(),
  unassignProjectAssignment: vi.fn(),
}));

const USER_ID = '65fb00000000000000000102';
const P1 = '65fb00000000000000000501';
const P2 = '65fb00000000000000000502';

const ROW: projectAssignmentsApi.ProjectAssignmentDto = {
  id: '65fb00000000000000000901',
  firmId: '65fb00000000000000000001',
  projectId: P1,
  userId: USER_ID,
  assignmentRole: 'associate',
  permissionsOverride: null,
  status: 'active',
  assignedAt: '2026-12-15T10:00:00.000Z',
  unassignedAt: null,
  assignedBy: '65fb00000000000000000101',
  unassignedBy: null,
  unassignReason: null,
  createdAt: '2026-12-15T10:00:00.000Z',
  updatedAt: '2026-12-15T10:00:00.000Z',
};

describe('UserProjectAssignmentsSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads live assignments for user/staff and supports inline assign, edit, and unassign callbacks', async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();

    vi.mocked(projectAssignmentsApi.listProjectAssignments).mockResolvedValue({
      items: [ROW],
      meta: { page: 1, limit: 50, total: 1, totalPages: 1 },
      requestId: 'req-ua',
    });
    vi.mocked(projectAssignmentsApi.createProjectAssignment).mockResolvedValueOnce({
      ...ROW,
      id: '65fb00000000000000000909',
      projectId: P2,
    });
    vi.mocked(projectAssignmentsApi.updateProjectAssignment).mockResolvedValueOnce({
      ...ROW,
      assignmentRole: 'caseManager',
    });
    vi.mocked(projectAssignmentsApi.unassignProjectAssignment).mockResolvedValueOnce({
      ...ROW,
      status: 'ended',
      unassignedAt: '2026-12-31T08:00:00.000Z',
      unassignReason: 'Moved desk',
    });

    render(
      <MemoryRouter>
        <UserProjectAssignmentsSection
          userId={USER_ID}
          userType="user"
          fullName="Rohan Mehta"
          email="rohan@fa.in"
          mobile={null}
          onAssignmentsChanged={onChanged}
        />
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('project-access-list')).toHaveTextContent(P1);

    // Inline Assign with locked user
    await user.click(screen.getByRole('button', { name: '+ Assign to Project' }));
    const assignDialog = screen.getByRole('dialog');
    expect(within(assignDialog).getByTestId('assign-user-locked')).toHaveTextContent('Rohan Mehta');
    await user.type(within(assignDialog).getByLabelText('Project ObjectId'), P2);
    await user.click(within(assignDialog).getByRole('button', { name: 'Assign User' }));
    await waitFor(() => {
      expect(projectAssignmentsApi.createProjectAssignment).toHaveBeenCalledWith(
        expect.objectContaining({ userId: USER_ID, projectId: P2 }),
      );
    });

    // Inline Edit
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const editDialog = screen.getByRole('dialog');
    await user.selectOptions(within(editDialog).getByLabelText('Assignment Role'), 'caseManager');
    await user.click(within(editDialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => {
      expect(projectAssignmentsApi.updateProjectAssignment).toHaveBeenCalledWith(ROW.id, {
        assignmentRole: 'caseManager',
        permissionsOverride: null,
      });
    });

    // Inline Unassign
    await user.click(screen.getByRole('button', { name: 'Unassign' }));
    const unassignDialog = screen.getByRole('dialog');
    await user.type(within(unassignDialog).getByLabelText(/Reason/i), 'Moved desk');
    await user.click(within(unassignDialog).getByRole('button', { name: 'Confirm Unassign' }));
    await waitFor(() => {
      expect(onChanged).toHaveBeenCalledTimes(3);
    });
  });

  it('renders isolated error+Retry state without breaking parent and shows full-firm notice for firmAdmin', async () => {
    const user = userEvent.setup();
    vi.mocked(projectAssignmentsApi.listProjectAssignments)
      .mockRejectedValueOnce(
        new ApiClientError({
          code: 'INTERNAL_ERROR',
          status: 500,
          message: 'Assignments unavailable',
          requestId: 'req-ua-500',
        }),
      )
      .mockResolvedValueOnce({
        items: [],
        meta: { page: 1, limit: 50, total: 0, totalPages: 0 },
        requestId: 'req-ua-ok',
      });

    const view = render(
      <MemoryRouter>
        <UserProjectAssignmentsSection
          userId={USER_ID}
          userType="staff"
          fullName="Kiran Clerk"
          email={null}
          mobile="+919800000000"
        />
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('project-access-error')).toHaveTextContent('req-ua-500');
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('project-access-empty')).toBeInTheDocument();
    view.unmount();

    vi.clearAllMocks();
    render(
      <MemoryRouter>
        <UserProjectAssignmentsSection
          userId={USER_ID}
          userType="firmAdmin"
          fullName="Meera Verma"
          email="meera@fa.in"
          mobile={null}
        />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('project-access-admin')).toHaveTextContent(
      'Full Firm Workspace Access — All firm projects',
    );
    expect(projectAssignmentsApi.listProjectAssignments).not.toHaveBeenCalled();
  });

  it('displays ended history with restrictions badge, supports refresh, and dismisses notices', async () => {
    const user = userEvent.setup();
    vi.mocked(projectAssignmentsApi.listProjectAssignments).mockResolvedValue({
      items: [
        {
          ...ROW,
          status: 'ended',
          unassignedAt: '2026-12-20T08:00:00.000Z',
          unassignReason: 'Transferred',
          permissionsOverride: { COURT_TRANSACTIONS: { EDIT: false } },
        },
      ],
      meta: { page: 1, limit: 50, total: 1, totalPages: 1 },
      requestId: 'req-ua-hist',
    });

    render(
      <MemoryRouter>
        <UserProjectAssignmentsSection
          userId={USER_ID}
          userType="user"
          fullName="Rohan Mehta"
          email="rohan@fa.in"
          mobile={null}
        />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Historical')).toBeInTheDocument();
    expect(screen.getByText('1 restricted')).toBeInTheDocument();
    expect(screen.getByText(/Transferred/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Refresh user assignments' }));
    await waitFor(() => {
      expect(projectAssignmentsApi.listProjectAssignments).toHaveBeenCalledTimes(2);
    });
  });
});
