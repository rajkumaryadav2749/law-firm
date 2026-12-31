import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createDefaultFieldVisibilityFlags,
  createEmptyPermissionMatrix,
} from '@/config/permissions';
import * as roleTemplatesApi from '@/features/roles/roleTemplatesApi';
import { ApiClientError } from '@/lib/apiClient';
import { AppRoutes } from '@/routes/AppRoutes';
import { type FirmAuthActor, useAuthStore } from '@/store/authStore';

vi.mock('@/features/roles/roleTemplatesApi', () => ({
  listRoleTemplates: vi.fn(),
  getRoleTemplate: vi.fn(),
  createRoleTemplate: vi.fn(),
  updateRoleTemplate: vi.fn(),
  seedDefaultRoleTemplates: vi.fn(),
  activateRoleTemplate: vi.fn(),
  deactivateRoleTemplate: vi.fn(),
  getUserPermissions: vi.fn(),
  updateUserPermissions: vi.fn(),
  getMyPermissions: vi.fn(),
}));

const FIRM_ADMIN_ACTOR: FirmAuthActor = {
  actorType: 'firmUser',
  actorId: '65fc00000000000000000101',
  sessionId: '65fc00000000000000000777',
  firmId: '65fc00000000000000000001',
  firmCode: 'FA',
  firmDisplayName: 'Verma & Associates LLP',
  userType: 'firmAdmin',
  roleTemplateId: '000000000000000000000001',
  authzVersion: 1,
  mustResetPassword: false,
  fullName: 'Meera Verma',
};

const SENIOR_MATRIX = createEmptyPermissionMatrix();
SENIOR_MATRIX.CLIENT_MASTER.VIEW = true;
SENIOR_MATRIX.COURT_TRANSACTIONS.VIEW = true;
SENIOR_MATRIX.COURT_TRANSACTIONS.ADD = true;

const SAMPLE_TPL: roleTemplatesApi.RoleTemplateDto = {
  id: '65fc00000000000000000010',
  firmId: '65fc00000000000000000001',
  name: 'Senior Associate',
  description: 'Handles hearings and drafting',
  targetUserType: 'user',
  permissions: SENIOR_MATRIX,
  fieldVisibilityDefaults: {
    ...createDefaultFieldVisibilityFlags(),
    canViewInternalSynopsis: true,
  },
  isSystemDefault: true,
  isActive: true,
  createdAt: '2026-12-30T00:00:00.000Z',
  updatedAt: '2026-12-30T00:00:00.000Z',
};

function renderRolesPage(actor: FirmAuthActor = FIRM_ADMIN_ACTOR) {
  useAuthStore.getState().setAuthenticated({ accessToken: 'firm-jwt', actor });
  return render(
    <MemoryRouter initialEntries={['/firm/roles']}>
      <AppRoutes />
    </MemoryRouter>,
  );
}

describe('RoleTemplatesPage (/firm/roles)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    useAuthStore.getState().resetAuthState();
  });

  it('lists templates, supports filters/search, seeds D-05 defaults, and creates a template with 80 toggles and 16 N/A cells', async () => {
    const user = userEvent.setup();
    vi.mocked(roleTemplatesApi.listRoleTemplates).mockResolvedValue({
      items: [SAMPLE_TPL],
      meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
      requestId: 'req-1',
    });
    vi.mocked(roleTemplatesApi.seedDefaultRoleTemplates).mockResolvedValueOnce({
      created: [SAMPLE_TPL],
      skipped: ['Firm Admin', 'Junior Associate', 'Accountant', 'Court Clerk'],
      requestId: 'req-seed',
    });
    vi.mocked(roleTemplatesApi.createRoleTemplate).mockResolvedValueOnce({
      ...SAMPLE_TPL,
      id: '65fc00000000000000000099',
      name: 'Tax Lead',
      isSystemDefault: false,
    });

    renderRolesPage();
    expect(await screen.findByText('Senior Associate')).toBeInTheDocument();
    expect(screen.getByText('3 / 80')).toBeInTheDocument();
    expect(screen.getByText('1 / 6')).toBeInTheDocument();
    expect(screen.getByText('Starter Default')).toBeInTheDocument();

    // Seed D-05 defaults
    await user.click(screen.getByRole('button', { name: /Seed Starter Templates/i }));
    expect(await screen.findByTestId('roles-notice')).toHaveTextContent(
      'Seeded 1 starter role template (4 already present, D-05 defaults).',
    );

    // Filter
    await user.selectOptions(screen.getByLabelText('Status'), 'active');
    await waitFor(() => {
      expect(roleTemplatesApi.listRoleTemplates).toHaveBeenCalledWith(
        expect.objectContaining({ isActive: true }),
      );
    });

    // Open Create dialog and inspect 80 interactive checkboxes + 16 N/A cells
    await user.click(screen.getByRole('button', { name: /\+ New Role Template/i }));
    const dialog = screen.getByRole('dialog');
    const matrixTable = within(dialog).getByRole('table', {
      name: /16 by 6 role permission matrix/i,
    });
    expect(within(matrixTable).getAllByRole('checkbox')).toHaveLength(80);
    expect(matrixTable.querySelectorAll('[data-cell-state="na"]')).toHaveLength(16);

    // Validation error on empty name
    await user.click(within(dialog).getByRole('button', { name: 'Create Role Template' }));
    expect(
      await within(dialog).findByText(/Template name must be at least 2 characters/i),
    ).toBeInTheDocument();

    // Submit valid template with description & field flag toggle
    await user.type(within(dialog).getByLabelText('Template Name'), 'Tax Lead');
    await user.type(within(dialog).getByLabelText(/Description/i), 'Handles tax matters');
    await user.click(within(dialog).getByLabelText('Client Master View'));
    await user.click(within(dialog).getByLabelText(/Internal Synopsis & Notes/i));
    await user.click(within(dialog).getByRole('button', { name: 'Create Role Template' }));

    await waitFor(() => {
      expect(roleTemplatesApi.createRoleTemplate).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Tax Lead',
          description: 'Handles tax matters',
          targetUserType: 'user',
        }),
      );
    });
    expect(await screen.findByTestId('roles-notice')).toHaveTextContent(
      'Created role template "Tax Lead".',
    );
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByTestId('roles-notice')).not.toBeInTheDocument();
  }, 15_000);

  it('handles create 409 conflict, Cancel close, and Escape close', async () => {
    const user = userEvent.setup();
    vi.mocked(roleTemplatesApi.listRoleTemplates).mockResolvedValue({
      items: [SAMPLE_TPL],
      meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
      requestId: 'req-1',
    });
    vi.mocked(roleTemplatesApi.createRoleTemplate).mockRejectedValueOnce(
      new ApiClientError({
        code: 'CONFLICT_STALE_VERSION',
        status: 409,
        message: 'Name already exists',
        requestId: 'req-dup-409',
      }),
    );

    renderRolesPage();
    expect(await screen.findByText('Senior Associate')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /\+ New Role Template/i }));
    const dupDialog = screen.getByRole('dialog');
    await user.type(within(dupDialog).getByLabelText('Template Name'), 'Senior Associate');
    await user.click(within(dupDialog).getByRole('button', { name: 'Create Role Template' }));
    expect(await within(dupDialog).findByTestId('create-template-error')).toHaveTextContent(
      'req-dup-409',
    );
    await user.click(within(dupDialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /\+ New Role Template/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('handles inactive rows, pagination, search/clear filters, and seed errors', async () => {
    const user = userEvent.setup();
    vi.mocked(roleTemplatesApi.listRoleTemplates)
      .mockResolvedValueOnce({
        items: [{ ...SAMPLE_TPL, isActive: false, isSystemDefault: false, description: '' }],
        meta: { page: 1, limit: 20, total: 25, totalPages: 2 },
        requestId: 'req-p1',
      })
      .mockResolvedValueOnce({
        items: [{ ...SAMPLE_TPL, id: 'p2', name: 'Page 2 Role' }],
        meta: { page: 2, limit: 20, total: 25, totalPages: 2 },
        requestId: 'req-p2',
      })
      .mockResolvedValueOnce({
        items: [{ ...SAMPLE_TPL, id: 'p1', name: 'Page 1 Role' }],
        meta: { page: 1, limit: 20, total: 25, totalPages: 2 },
        requestId: 'req-p1-back',
      })
      .mockResolvedValueOnce({
        items: [],
        meta: { page: 1, limit: 20, total: 0, totalPages: 0 },
        requestId: 'req-no-match',
      })
      .mockResolvedValueOnce({
        items: [SAMPLE_TPL],
        meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
        requestId: 'req-cleared',
      });
    vi.mocked(roleTemplatesApi.seedDefaultRoleTemplates).mockRejectedValueOnce(
      new ApiClientError({
        code: 'INTERNAL_SERVER_ERROR',
        status: 500,
        message: 'Seed failed',
        requestId: 'req-seed-500',
      }),
    );

    renderRolesPage();
    expect(await screen.findByTestId('template-status-inactive')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Seed Starter Templates/i }));
    expect(await screen.findByTestId('roles-seed-error')).toHaveTextContent('req-seed-500');

    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Page 2 Role')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Previous' }));
    expect(await screen.findByText('Page 1 Role')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Search Templates'), 'Nothing');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByText('No matching role templates')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear Filters' }));
    expect(await screen.findByText('Senior Associate')).toBeInTheDocument();
  });

  it('renders empty, error+retry, and 403 states cleanly', async () => {
    const user = userEvent.setup();
    vi.mocked(roleTemplatesApi.listRoleTemplates)
      .mockResolvedValueOnce({
        items: [],
        meta: { page: 1, limit: 20, total: 0, totalPages: 0 },
        requestId: 'req-empty',
      })
      .mockRejectedValueOnce(
        new ApiClientError({
          code: 'INTERNAL_SERVER_ERROR',
          status: 500,
          message: 'Server busy',
          requestId: 'req-500',
        }),
      )
      .mockRejectedValueOnce(
        new ApiClientError({
          code: 'FORBIDDEN',
          status: 403,
          message: 'Admin required',
          requestId: 'req-403',
        }),
      );

    renderRolesPage();
    expect(await screen.findByTestId('roles-empty')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Refresh templates' }));
    expect(await screen.findByTestId('roles-error')).toHaveTextContent('req-500');

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('roles-permission-denied')).toHaveTextContent('req-403');
  });

  it('blocks non-admin user and staff actors from /firm/roles via ProtectedRoute', () => {
    const assocView = renderRolesPage({ ...FIRM_ADMIN_ACTOR, userType: 'user' });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/unauthorized|access/i);
    expect(screen.queryByRole('link', { name: 'Role Templates' })).not.toBeInTheDocument();
    assocView.unmount();

    renderRolesPage({ ...FIRM_ADMIN_ACTOR, userType: 'staff' });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/unauthorized|access/i);
    expect(screen.queryByRole('link', { name: 'Role Templates' })).not.toBeInTheDocument();
  });
});
