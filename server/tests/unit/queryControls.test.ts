import { describe, expect, it } from 'vitest';

import {
  buildAllowlistedFilter,
  buildPaginatedMeta,
  buildSafeSort,
  decodeCursor,
  DEFAULT_PAGE_SIZE,
  encodeCursor,
  MAX_PAGE_SIZE,
  parsePaginationParams,
} from '@/utils/queryControls.js';

describe('queryControls pagination, filter, sort & cursor safety', () => {
  it('parses pagination defaults and enforces hard ceilings', () => {
    expect(parsePaginationParams({})).toEqual({
      page: 1,
      limit: DEFAULT_PAGE_SIZE,
      sortOrder: 'desc',
    });

    expect(
      parsePaginationParams(
        { page: '2', limit: '50', sortBy: 'hearingDate', sortOrder: 'asc' },
        { allowedSortFields: ['hearingDate', 'createdAt'], defaultSortField: 'createdAt' },
      ),
    ).toEqual({
      page: 2,
      limit: 50,
      sortBy: 'hearingDate',
      sortOrder: 'asc',
    });

    expect(() => parsePaginationParams({ limit: String(MAX_PAGE_SIZE + 1) })).toThrow(
      /Invalid pagination/,
    );
    expect(() => parsePaginationParams({ page: '501' })).toThrow(/Invalid pagination/);
    expect(() =>
      parsePaginationParams({ sortBy: 'passwordHash' }, { allowedSortFields: ['createdAt'] }),
    ).toThrow(/Invalid pagination/);
  });

  it('builds deterministic sort objects with stable _id tie-breaker', () => {
    expect(buildSafeSort('hearingDate', 'asc', ['hearingDate', 'createdAt'], 'createdAt')).toEqual({
      hearingDate: 1,
      _id: 1,
    });
    expect(buildSafeSort('_id', 'desc', ['_id', 'createdAt'], 'createdAt')).toEqual({ _id: -1 });
    expect(() => buildSafeSort('secretField', 'asc', ['createdAt'], 'createdAt')).toThrow(
      /Invalid sort field/,
    );
  });

  it('extracts ONLY allow-listed typed filters and blocks NoSQL operator / dotted keys', () => {
    const spec = {
      status: { type: 'enum' as const, values: ['active', 'closed'] as const },
      isRestricted: { type: 'boolean' as const },
      projectId: { type: 'objectId' as const },
      hearingDate: { type: 'dateOnly' as const },
      search: { type: 'string' as const, maxLength: 50 },
    };

    const safe = buildAllowlistedFilter(
      {
        status: 'active',
        isRestricted: 'false',
        projectId: '507f1f77bcf86cd799439011',
        hearingDate: '2026-04-01',
        search: '  deccan  ',
        unknownIgnored: 'value',
      },
      spec,
    );

    expect(safe).toEqual({
      status: 'active',
      isRestricted: false,
      projectId: '507f1f77bcf86cd799439011',
      hearingDate: '2026-04-01',
      search: 'deccan',
    });

    expect(() => buildAllowlistedFilter({ $ne: '' }, spec)).toThrow(
      /Invalid filter parameter name/,
    );
    expect(() => buildAllowlistedFilter({ 'nested.path': 'x' }, spec)).toThrow(
      /Invalid filter parameter name/,
    );
    expect(() => buildAllowlistedFilter({ hearingDate: '2026-02-30' }, spec)).toThrow(
      /Invalid filter parameter/,
    );
    expect(() => buildAllowlistedFilter({ status: 'hacked' }, spec)).toThrow(
      /Invalid filter parameter/,
    );
    expect(() => buildAllowlistedFilter({ projectId: 'bad-id' }, spec)).toThrow(
      /Invalid filter parameter/,
    );
  });

  it('round-trips valid cursors and rejects tampered cursors', () => {
    const payload = { sortValue: '2026-04-01', id: '507f1f77bcf86cd799439011' };
    const token = encodeCursor(payload);
    expect(decodeCursor(token)).toEqual(payload);

    expect(() => decodeCursor('not!valid!cursor')).toThrow(/Invalid pagination cursor/);
    const tampered = Buffer.from(JSON.stringify({ sortValue: 'x', id: 'bad' }), 'utf8').toString(
      'base64url',
    );
    expect(() => decodeCursor(tampered)).toThrow(/Invalid pagination cursor/);
  });

  it('builds consistent pagination meta objects', () => {
    expect(buildPaginatedMeta({ page: 1, limit: 20, totalItems: 45, nextCursor: 'abc' })).toEqual({
      page: 1,
      limit: 20,
      total: 45,
      totalPages: 3,
      nextCursor: 'abc',
    });
    expect(buildPaginatedMeta({ page: 1, limit: 20, totalItems: 0 })).toEqual({
      page: 1,
      limit: 20,
      total: 0,
      totalPages: 0,
    });
  });
});
