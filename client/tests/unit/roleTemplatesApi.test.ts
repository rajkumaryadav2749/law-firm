import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createDefaultFieldVisibilityFlags,
  createEmptyPermissionMatrix,
} from '@/config/permissions';
import {
  activateRoleTemplate,
  createRoleTemplate,
  deactivateRoleTemplate,
  getMyPermissions,
  getRoleTemplate,
  getUserPermissions,
  listRoleTemplates,
  seedDefaultRoleTemplates,
  updateRoleTemplate,
  updateUserPermissions,
} from '@/features/roles/roleTemplatesApi';
import { apiClient } from '@/lib/apiClient';

vi.mock('@/lib/apiClient', () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
  },
}));

const SAMPLE_TEMPLATE = {
  id: '65fc00000000000000000010',
  firmId: '65fc00000000000000000001',
  name: 'Senior Associate',
  description: 'Litigation lead',
  targetUserType: 'user' as const,
  permissions: createEmptyPermissionMatrix(),
  fieldVisibilityDefaults: createDefaultFieldVisibilityFlags(),
  isSystemDefault: true,
  isActive: true,
  createdAt: '2026-12-31T00:00:00.000Z',
  updatedAt: '2026-12-31T00:00:00.000Z',
};

describe('roleTemplatesApi', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('calls all 10 role-template & user-permission endpoints with exact methods, URLs, and payloads', async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: {
        data: { items: [SAMPLE_TEMPLATE] },
        meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
        requestId: 'req-list',
      },
    });
    const listRes = await listRoleTemplates({
      page: 2,
      limit: 10,
      isActive: true,
      targetUserType: 'user',
      search: ' Senior ',
      sortBy: 'name',
      sortOrder: 'asc',
    });
    expect(apiClient.get).toHaveBeenCalledWith('/role-templates', {
      params: {
        page: 2,
        limit: 10,
        isActive: true,
        targetUserType: 'user',
        search: 'Senior',
        sortBy: 'name',
        sortOrder: 'asc',
      },
    });
    expect(listRes.items).toHaveLength(1);
    expect(listRes.requestId).toBe('req-list');

    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: { data: { template: SAMPLE_TEMPLATE }, requestId: 'req-get' },
    });
    expect((await getRoleTemplate('tpl/1')).id).toBe(SAMPLE_TEMPLATE.id);
    expect(apiClient.get).toHaveBeenLastCalledWith('/role-templates/tpl%2F1');

    vi.mocked(apiClient.post).mockResolvedValueOnce({
      data: { data: { template: SAMPLE_TEMPLATE }, requestId: 'req-create' },
    });
    const createPayload = {
      name: 'Custom Role',
      targetUserType: 'user' as const,
      permissions: createEmptyPermissionMatrix(),
    };
    await createRoleTemplate(createPayload);
    expect(apiClient.post).toHaveBeenLastCalledWith('/role-templates', createPayload);

    vi.mocked(apiClient.patch).mockResolvedValueOnce({
      data: {
        data: { template: SAMPLE_TEMPLATE, affectedUsersCount: 2 },
        requestId: 'req-update',
      },
    });
    const updateRes = await updateRoleTemplate(SAMPLE_TEMPLATE.id, { description: 'Updated' });
    expect(apiClient.patch).toHaveBeenLastCalledWith(`/role-templates/${SAMPLE_TEMPLATE.id}`, {
      description: 'Updated',
    });
    expect(updateRes.affectedUsersCount).toBe(2);

    vi.mocked(apiClient.post).mockResolvedValueOnce({
      data: {
        data: { created: [SAMPLE_TEMPLATE], skipped: ['Court Clerk'] },
        requestId: 'req-seed',
      },
    });
    const seedRes = await seedDefaultRoleTemplates();
    expect(apiClient.post).toHaveBeenLastCalledWith('/role-templates/seed-defaults');
    expect(seedRes.skipped).toEqual(['Court Clerk']);

    vi.mocked(apiClient.post).mockResolvedValueOnce({
      data: { data: { template: SAMPLE_TEMPLATE }, requestId: 'req-act' },
    });
    await activateRoleTemplate(SAMPLE_TEMPLATE.id, { reason: 'Re-enabled' });
    expect(apiClient.post).toHaveBeenLastCalledWith(
      `/role-templates/${SAMPLE_TEMPLATE.id}/activate`,
      { reason: 'Re-enabled' },
    );

    vi.mocked(apiClient.post).mockResolvedValueOnce({
      data: { data: { template: { ...SAMPLE_TEMPLATE, isActive: false } }, requestId: 'req-deact' },
    });
    await deactivateRoleTemplate(SAMPLE_TEMPLATE.id, { reason: 'Retired' });
    expect(apiClient.post).toHaveBeenLastCalledWith(
      `/role-templates/${SAMPLE_TEMPLATE.id}/deactivate`,
      { reason: 'Retired' },
    );

    const permsDto = {
      userId: 'u1',
      firmId: SAMPLE_TEMPLATE.firmId,
      userType: 'user' as const,
      authzVersion: 3,
      roleTemplate: SAMPLE_TEMPLATE,
      permissionOverrides: {},
      fieldVisibility: createDefaultFieldVisibilityFlags(),
      effectiveFieldVisibility: createDefaultFieldVisibilityFlags(),
      effectivePermissions: createEmptyPermissionMatrix(),
      resolvedMatrix: {} as never,
    };

    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: { data: permsDto, requestId: 'req-up' },
    });
    expect((await getUserPermissions('u/1')).authzVersion).toBe(3);
    expect(apiClient.get).toHaveBeenLastCalledWith('/users/u%2F1/permissions');

    vi.mocked(apiClient.patch).mockResolvedValueOnce({
      data: { data: permsDto, requestId: 'req-uup' },
    });
    await updateUserPermissions('u1', {
      roleTemplateId: SAMPLE_TEMPLATE.id,
      fieldVisibility: { canViewInternalSynopsis: true },
    });
    expect(apiClient.patch).toHaveBeenLastCalledWith('/users/u1/permissions', {
      roleTemplateId: SAMPLE_TEMPLATE.id,
      fieldVisibility: { canViewInternalSynopsis: true },
    });

    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: { data: permsDto, requestId: 'req-me' },
    });
    expect((await getMyPermissions()).userId).toBe('u1');
    expect(apiClient.get).toHaveBeenLastCalledWith('/users/me/permissions');

    // Default params & missing meta fallback + optional reason default
    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: { data: { items: [SAMPLE_TEMPLATE] }, requestId: 'req-default' },
    });
    const defaultList = await listRoleTemplates();
    expect(apiClient.get).toHaveBeenLastCalledWith('/role-templates', { params: {} });
    expect(defaultList.meta).toEqual({ page: 1, limit: 20, total: 1, totalPages: 1 });

    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: { data: { items: [] }, requestId: 'req-empty' },
    });
    const emptyList = await listRoleTemplates({ search: '   ' });
    expect(emptyList.meta.totalPages).toBe(0);

    vi.mocked(apiClient.post).mockResolvedValueOnce({
      data: { data: { template: SAMPLE_TEMPLATE }, requestId: 'req-act-def' },
    });
    await activateRoleTemplate(SAMPLE_TEMPLATE.id);
    expect(apiClient.post).toHaveBeenLastCalledWith(
      `/role-templates/${SAMPLE_TEMPLATE.id}/activate`,
      {},
    );
  });
});
