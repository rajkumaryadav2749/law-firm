import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  activateFirmUser,
  createFirmUser,
  deactivateFirmUser,
  type FirmUserDto,
  getFirmUser,
  getSelfUserProfile,
  listFirmUsers,
  lockFirmUser,
  resetFirmUserPassword,
  unlockFirmUser,
  updateFirmUser,
  updateSelfUserProfile,
} from '@/features/users/usersApi';
import type * as ApiClientModule from '@/lib/apiClient';
import { apiClient } from '@/lib/apiClient';

vi.mock('@/lib/apiClient', async (importOriginal) => {
  const original = await importOriginal<typeof ApiClientModule>();
  return {
    ...original,
    apiClient: {
      get: vi.fn(),
      post: vi.fn(),
      patch: vi.fn(),
    },
  };
});

const SAMPLE_USER: FirmUserDto = {
  id: '65f600000000000000000101',
  firmId: '65f600000000000000000001',
  userType: 'user',
  fullName: 'Adv. Priya Nair',
  email: 'priya@firma.in',
  mobile: '+919811122222',
  roleTemplateId: '000000000000000000000002',
  status: 'active',
  assignedProjectIdsCache: ['65f600000000000000000501'],
  mustResetPassword: false,
  lastLoginAt: '2026-12-30T10:00:00.000Z',
  authzVersion: 1,
  createdAt: '2026-12-01T06:00:00.000Z',
  updatedAt: '2026-12-30T10:00:00.000Z',
};

describe('usersApi', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('calls listFirmUsers with serialized filters and returns meta + requestId', async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: {
        success: true,
        data: { items: [SAMPLE_USER] },
        meta: { page: 2, limit: 10, total: 11, totalPages: 2 },
        requestId: 'req-u-list',
      },
    });

    const result = await listFirmUsers({
      page: 2,
      limit: 10,
      userType: 'user',
      status: 'active',
      search: '  priya  ',
      sortBy: 'fullName',
      sortOrder: 'asc',
    });

    expect(apiClient.get).toHaveBeenCalledWith('/users', {
      params: {
        page: 2,
        limit: 10,
        status: 'active',
        userType: 'user',
        search: 'priya',
        sortBy: 'fullName',
        sortOrder: 'asc',
      },
    });
    expect(result.items).toEqual([SAMPLE_USER]);
    expect(result.meta.total).toBe(11);
    expect(result.requestId).toBe('req-u-list');
  });

  it('omits empty list filters and provides default meta when missing', async () => {
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({
        data: { success: true, data: { items: [SAMPLE_USER] }, requestId: 'r-def-1' },
      })
      .mockResolvedValueOnce({
        data: { success: true, data: { items: [] }, requestId: 'r-def-0' },
      });

    const one = await listFirmUsers({ status: '', userType: '', search: '   ' });
    expect(apiClient.get).toHaveBeenNthCalledWith(1, '/users', { params: {} });
    expect(one.meta.total).toBe(1);
    expect(one.meta.totalPages).toBe(1);

    const zero = await listFirmUsers();
    expect(zero.meta.total).toBe(0);
    expect(zero.meta.totalPages).toBe(0);
  });

  it('calls get, create, update, and all 5 lifecycle endpoints accurately', async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: { success: true, data: { user: SAMPLE_USER }, requestId: 'r-get' },
    });
    vi.mocked(apiClient.post)
      .mockResolvedValueOnce({
        data: { success: true, data: { user: SAMPLE_USER }, requestId: 'r-create' },
      })
      .mockResolvedValueOnce({
        data: { success: true, data: { user: SAMPLE_USER }, requestId: 'r-act' },
      })
      .mockResolvedValueOnce({
        data: {
          success: true,
          data: { user: { ...SAMPLE_USER, status: 'inactive' } },
          requestId: 'r-deact',
        },
      })
      .mockResolvedValueOnce({
        data: {
          success: true,
          data: { user: { ...SAMPLE_USER, status: 'locked' } },
          requestId: 'r-lock',
        },
      })
      .mockResolvedValueOnce({
        data: { success: true, data: { user: SAMPLE_USER }, requestId: 'r-unlock' },
      })
      .mockResolvedValueOnce({
        data: { success: true, data: { accepted: true }, requestId: 'r-reset' },
      });
    vi.mocked(apiClient.patch).mockResolvedValueOnce({
      data: {
        success: true,
        data: { user: { ...SAMPLE_USER, fullName: 'Updated Name' } },
        requestId: 'r-patch',
      },
    });

    await expect(getFirmUser(SAMPLE_USER.id)).resolves.toEqual(SAMPLE_USER);
    expect(apiClient.get).toHaveBeenCalledWith(`/users/${SAMPLE_USER.id}`);

    await createFirmUser({
      fullName: 'Adv. Priya Nair',
      userType: 'user',
      email: 'priya@firma.in',
      mode: 'invite',
    });
    expect(apiClient.post).toHaveBeenNthCalledWith(1, '/users', {
      fullName: 'Adv. Priya Nair',
      userType: 'user',
      email: 'priya@firma.in',
      mode: 'invite',
    });

    await updateFirmUser(SAMPLE_USER.id, { fullName: 'Updated Name' });
    expect(apiClient.patch).toHaveBeenCalledWith(`/users/${SAMPLE_USER.id}`, {
      fullName: 'Updated Name',
    });

    const act = await activateFirmUser(SAMPLE_USER.id);
    expect(act.requestId).toBe('r-act');
    expect(apiClient.post).toHaveBeenNthCalledWith(2, `/users/${SAMPLE_USER.id}/activate`, {});

    const deact = await deactivateFirmUser(SAMPLE_USER.id, { reason: 'Left firm' });
    expect(deact.user.status).toBe('inactive');
    expect(apiClient.post).toHaveBeenNthCalledWith(3, `/users/${SAMPLE_USER.id}/deactivate`, {
      reason: 'Left firm',
    });

    const locked = await lockFirmUser(SAMPLE_USER.id, { reason: 'Audit hold' });
    expect(locked.user.status).toBe('locked');
    expect(apiClient.post).toHaveBeenNthCalledWith(4, `/users/${SAMPLE_USER.id}/lock`, {
      reason: 'Audit hold',
    });

    await unlockFirmUser(SAMPLE_USER.id);
    expect(apiClient.post).toHaveBeenNthCalledWith(5, `/users/${SAMPLE_USER.id}/unlock`, {});

    const reset = await resetFirmUserPassword(SAMPLE_USER.id, { reason: 'Lost credentials' });
    expect(reset).toEqual({ accepted: true, requestId: 'r-reset' });
    expect(apiClient.post).toHaveBeenNthCalledWith(6, `/users/${SAMPLE_USER.id}/reset-password`, {
      reason: 'Lost credentials',
    });
  });

  it('calls getSelfUserProfile and updateSelfUserProfile against /users/me', async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: { success: true, data: { user: SAMPLE_USER }, requestId: 'r-me-get' },
    });
    vi.mocked(apiClient.patch).mockResolvedValueOnce({
      data: {
        success: true,
        data: { user: { ...SAMPLE_USER, mobile: '+919900011111' } },
        requestId: 'r-me-patch',
      },
    });

    await expect(getSelfUserProfile()).resolves.toEqual(SAMPLE_USER);
    expect(apiClient.get).toHaveBeenCalledWith('/users/me');

    const updated = await updateSelfUserProfile({ mobile: '+919900011111' });
    expect(updated.mobile).toBe('+919900011111');
    expect(apiClient.patch).toHaveBeenCalledWith('/users/me', { mobile: '+919900011111' });
  });
});
