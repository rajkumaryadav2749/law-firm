import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  activatePlatformFirm,
  archivePlatformFirm,
  createPlatformFirm,
  getPlatformFirm,
  listPlatformFirmAuditEvents,
  listPlatformFirms,
  type PlatformFirmDto,
  reactivatePlatformFirm,
  suspendPlatformFirm,
  updatePlatformFirm,
} from '@/features/platform-firms/platformFirmsApi';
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

const SAMPLE_FIRM: PlatformFirmDto = {
  id: '65f500000000000000000001',
  firmCode: 'ALPHA_LAW',
  shortCode: 'ALP',
  legalName: 'Alpha Legal LLP',
  displayName: 'Alpha Legal',
  status: 'pending',
  onboardedAt: null,
  archivedAt: null,
  createdAt: '2026-12-31T06:00:00.000Z',
  updatedAt: '2026-12-31T06:00:00.000Z',
};

describe('platformFirmsApi', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('calls listPlatformFirms with serialized query parameters and returns meta + requestId', async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: {
        success: true,
        data: { items: [SAMPLE_FIRM] },
        meta: { page: 2, limit: 10, total: 11, totalPages: 2 },
        requestId: 'req-list-1',
      },
    });

    const result = await listPlatformFirms({
      page: 2,
      limit: 10,
      status: 'pending',
      search: '  alpha  ',
      sortBy: 'firmCode',
      sortOrder: 'asc',
    });

    expect(apiClient.get).toHaveBeenCalledWith('/platform/firms', {
      params: {
        page: 2,
        limit: 10,
        status: 'pending',
        search: 'alpha',
        sortBy: 'firmCode',
        sortOrder: 'asc',
      },
    });
    expect(result.items).toEqual([SAMPLE_FIRM]);
    expect(result.meta).toEqual({ page: 2, limit: 10, total: 11, totalPages: 2 });
    expect(result.requestId).toBe('req-list-1');
  });

  it('omits empty filters and provides default pagination meta when absent', async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: {
        success: true,
        data: { items: [SAMPLE_FIRM] },
        requestId: 'req-list-2',
      },
    });

    const result = await listPlatformFirms({ status: '', search: '   ' });
    expect(apiClient.get).toHaveBeenCalledWith('/platform/firms', { params: {} });
    expect(result.meta.total).toBe(1);
    expect(result.meta.totalPages).toBe(1);
  });

  it('executes get, create, update, and lifecycle POST endpoints accurately', async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: { success: true, data: { firm: SAMPLE_FIRM }, requestId: 'r-get' },
    });
    vi.mocked(apiClient.post)
      .mockResolvedValueOnce({
        data: { success: true, data: { firm: SAMPLE_FIRM }, requestId: 'r-create' },
      })
      .mockResolvedValueOnce({
        data: {
          success: true,
          data: { firm: { ...SAMPLE_FIRM, status: 'active' } },
          requestId: 'r-act',
        },
      })
      .mockResolvedValueOnce({
        data: {
          success: true,
          data: { firm: { ...SAMPLE_FIRM, status: 'suspended' } },
          requestId: 'r-susp',
        },
      })
      .mockResolvedValueOnce({
        data: {
          success: true,
          data: { firm: { ...SAMPLE_FIRM, status: 'active' } },
          requestId: 'r-react',
        },
      })
      .mockResolvedValueOnce({
        data: {
          success: true,
          data: { firm: { ...SAMPLE_FIRM, status: 'archived' } },
          requestId: 'r-arch',
        },
      });
    vi.mocked(apiClient.patch).mockResolvedValueOnce({
      data: {
        success: true,
        data: { firm: { ...SAMPLE_FIRM, displayName: 'Renamed' } },
        requestId: 'r-patch',
      },
    });

    await expect(getPlatformFirm(SAMPLE_FIRM.id)).resolves.toEqual(SAMPLE_FIRM);
    expect(apiClient.get).toHaveBeenCalledWith(`/platform/firms/${SAMPLE_FIRM.id}`);

    const created = await createPlatformFirm({
      firmCode: 'ALPHA_LAW',
      shortCode: 'ALP',
      legalName: 'Alpha Legal LLP',
      activateImmediately: false,
    });
    expect(created.id).toBe(SAMPLE_FIRM.id);
    expect(apiClient.post).toHaveBeenNthCalledWith(1, '/platform/firms', {
      firmCode: 'ALPHA_LAW',
      shortCode: 'ALP',
      legalName: 'Alpha Legal LLP',
      activateImmediately: false,
    });

    const updated = await updatePlatformFirm(SAMPLE_FIRM.id, { displayName: 'Renamed' });
    expect(updated.displayName).toBe('Renamed');
    expect(apiClient.patch).toHaveBeenCalledWith(`/platform/firms/${SAMPLE_FIRM.id}`, {
      displayName: 'Renamed',
    });

    await activatePlatformFirm(SAMPLE_FIRM.id, { reason: 'KYC done' });
    expect(apiClient.post).toHaveBeenNthCalledWith(
      2,
      `/platform/firms/${SAMPLE_FIRM.id}/activate`,
      { reason: 'KYC done' },
    );

    await suspendPlatformFirm(SAMPLE_FIRM.id, { reason: 'Review hold' });
    expect(apiClient.post).toHaveBeenNthCalledWith(3, `/platform/firms/${SAMPLE_FIRM.id}/suspend`, {
      reason: 'Review hold',
    });

    await reactivatePlatformFirm(SAMPLE_FIRM.id, { reason: 'Review cleared' });
    expect(apiClient.post).toHaveBeenNthCalledWith(
      4,
      `/platform/firms/${SAMPLE_FIRM.id}/reactivate`,
      { reason: 'Review cleared' },
    );

    await archivePlatformFirm(SAMPLE_FIRM.id, { reason: 'Closed permanently' });
    expect(apiClient.post).toHaveBeenNthCalledWith(5, `/platform/firms/${SAMPLE_FIRM.id}/archive`, {
      reason: 'Closed permanently',
    });
  });

  it('calls listPlatformFirmAuditEvents with page and limit params', async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: {
        success: true,
        data: {
          items: [
            {
              id: '65f500000000000000000777',
              firmId: null,
              actorType: 'platformAdmin',
              actorUserId: '65f500000000000000000901',
              actorRole: 'platformAdmin',
              action: 'platform_firm.created',
              targetType: 'platform_firm',
              targetId: SAMPLE_FIRM.id,
              summary: 'Created firm ALPHA_LAW (pending)',
              before: null,
              after: { status: 'pending' },
              requestId: 'req-aud-1',
              createdAt: '2026-12-31T06:00:00.000Z',
            },
          ],
        },
        meta: { page: 1, limit: 10, total: 1, totalPages: 1 },
        requestId: 'req-aud-res',
      },
    });

    const result = await listPlatformFirmAuditEvents(SAMPLE_FIRM.id, { page: 1, limit: 10 });
    expect(apiClient.get).toHaveBeenCalledWith(`/platform/firms/${SAMPLE_FIRM.id}/audit-events`, {
      params: { page: 1, limit: 10 },
    });
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.firmId).toBeNull();
  });

  it('defaults audit pagination meta and handles omitted activate payload cleanly', async () => {
    vi.mocked(apiClient.post).mockResolvedValueOnce({
      data: { success: true, data: { firm: SAMPLE_FIRM }, requestId: 'r-act-default' },
    });
    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: { success: true, data: { items: [] }, requestId: 'r-aud-empty' },
    });

    await activatePlatformFirm(SAMPLE_FIRM.id);
    expect(apiClient.post).toHaveBeenCalledWith(`/platform/firms/${SAMPLE_FIRM.id}/activate`, {});

    const emptyAudits = await listPlatformFirmAuditEvents(SAMPLE_FIRM.id);
    expect(emptyAudits.meta.total).toBe(0);
    expect(emptyAudits.meta.totalPages).toBe(0);
  });
});
