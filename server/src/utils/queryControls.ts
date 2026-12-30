import { z } from 'zod';

import { AppError } from '@/utils/appError.js';
import { dateOnlySchema, objectIdHexSchema } from '@/validations/common.validation.js';

export const DEFAULT_PAGE_SIZE = 20 as const;
export const MAX_PAGE_SIZE = 100 as const;
export const MAX_PAGE = 500 as const;

const CURSOR_PATTERN = /^[A-Za-z0-9_-]{1,256}$/;

export type SortOrder = 'asc' | 'desc';

export interface PaginationQueryOptions {
  allowedSortFields?: readonly string[];
  defaultSortField?: string;
  defaultSortOrder?: SortOrder;
  maxPage?: number;
}

export interface ParsedPaginationParams {
  page: number;
  limit: number;
  cursor?: string;
  sortBy?: string;
  sortOrder: SortOrder;
}

export type FilterFieldSpec =
  | { type: 'string'; maxLength?: number }
  | { type: 'enum'; values: readonly [string, ...string[]] }
  | { type: 'boolean' }
  | { type: 'objectId' }
  | { type: 'dateOnly' };

export type FilterAllowListSpec = Record<string, FilterFieldSpec>;

export interface CursorPayload {
  sortValue: string | number;
  id: string;
}

export interface PaginatedMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  nextCursor?: string;
}

function parseStrictQueryInt(label: string, defaultValue: number, min: number, max: number) {
  return z.preprocess(
    (value) => {
      if (value === undefined || value === null || value === '') {
        return defaultValue;
      }
      if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
        return Number(value.trim());
      }
      return value;
    },
    z
      .number({ message: `${label} must be an integer` })
      .int(`${label} must be an integer`)
      .min(min, `${label} must be at least ${min}`)
      .max(max, `${label} must be at most ${max}`),
  );
}

/**
 * Builds a Zod schema for validated pagination, cursor, and allow-listed sort params.
 */
export function createPaginationQuerySchema(options: PaginationQueryOptions = {}) {
  const maxPage = options.maxPage ?? MAX_PAGE;
  const defaultSortOrder = options.defaultSortOrder ?? 'desc';
  const allowedSortFields = options.allowedSortFields;

  return z.object({
    page: parseStrictQueryInt('page', 1, 1, maxPage),
    limit: parseStrictQueryInt('limit', DEFAULT_PAGE_SIZE, 1, MAX_PAGE_SIZE),
    cursor: z.preprocess(
      (value) => (value === '' || value === null ? undefined : value),
      z.string().regex(CURSOR_PATTERN, 'Invalid cursor format').optional(),
    ),
    sortBy: z.preprocess(
      (value) => (value === '' || value === null ? undefined : value),
      allowedSortFields && allowedSortFields.length > 0
        ? z
            .string()
            .trim()
            .refine((field) => allowedSortFields.includes(field), 'Sort field is not allowed')
            .optional()
        : z
            .string()
            .trim()
            .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/, 'Invalid sort field name')
            .optional(),
    ),
    sortOrder: z.preprocess(
      (value) => (value === undefined || value === null || value === '' ? defaultSortOrder : value),
      z.enum(['asc', 'desc']),
    ),
  });
}

/**
 * Validates pagination, cursor, and allow-listed sort parameters from raw query
 * strings, enforcing hard ceilings (`limit <= 100`, `page <= maxPage`).
 */
export function parsePaginationParams(
  rawQuery: Record<string, unknown>,
  options: PaginationQueryOptions = {},
): ParsedPaginationParams {
  const schema = createPaginationQuerySchema(options);
  const result = schema.safeParse(rawQuery);
  if (!result.success) {
    throw AppError.validationError(
      'Invalid pagination or sort parameters',
      result.error.issues.map((issue) => ({
        field: issue.path.join('.') || 'query',
        issue: issue.message,
      })),
    );
  }

  return {
    page: result.data.page,
    limit: result.data.limit,
    sortOrder: result.data.sortOrder,
    ...(result.data.cursor !== undefined ? { cursor: result.data.cursor } : {}),
    ...(result.data.sortBy !== undefined
      ? { sortBy: result.data.sortBy }
      : options.defaultSortField !== undefined
        ? { sortBy: options.defaultSortField }
        : {}),
  };
}

/**
 * Builds a deterministic Mongo-compatible sort object strictly constrained to
 * `allowedSortFields`, always appending `_id` as a stable tie-breaker.
 */
export function buildSafeSort(
  sortBy: string | undefined,
  sortOrder: SortOrder,
  allowedSortFields: readonly string[],
  defaultSortField: string,
): Record<string, 1 | -1> {
  const resolvedField = sortBy ?? defaultSortField;
  if (!allowedSortFields.includes(resolvedField)) {
    throw AppError.validationError('Invalid sort field', [
      { field: 'sortBy', issue: 'Sort field is not allowed' },
    ]);
  }
  const direction: 1 | -1 = sortOrder === 'asc' ? 1 : -1;
  if (resolvedField === '_id') {
    return { _id: direction };
  }
  return { [resolvedField]: direction, _id: direction };
}

function parseFilterValue(field: string, rawValue: unknown, spec: FilterFieldSpec): unknown {
  if (rawValue === undefined || rawValue === null || rawValue === '') {
    return undefined;
  }

  switch (spec.type) {
    case 'string': {
      const schema = z
        .string()
        .trim()
        .min(1, 'Must not be empty')
        .max(spec.maxLength ?? 200, `Must be at most ${spec.maxLength ?? 200} characters`);
      const parsed = schema.safeParse(rawValue);
      if (!parsed.success) {
        throw AppError.validationError('Invalid filter parameter', [
          { field, issue: parsed.error.issues[0]?.message ?? 'Invalid string value' },
        ]);
      }
      return parsed.data;
    }
    case 'enum': {
      const parsed = z.enum(spec.values).safeParse(rawValue);
      if (!parsed.success) {
        throw AppError.validationError('Invalid filter parameter', [
          { field, issue: 'Value is not in allowed list' },
        ]);
      }
      return parsed.data;
    }
    case 'boolean': {
      if (typeof rawValue === 'boolean') {
        return rawValue;
      }
      if (typeof rawValue === 'string') {
        const normalized = rawValue.trim().toLowerCase();
        if (normalized === 'true' || normalized === '1') return true;
        if (normalized === 'false' || normalized === '0') return false;
      }
      throw AppError.validationError('Invalid filter parameter', [
        { field, issue: 'Expected boolean ("true", "false", "1", or "0")' },
      ]);
    }
    case 'objectId': {
      const parsed = objectIdHexSchema.safeParse(rawValue);
      if (!parsed.success) {
        throw AppError.validationError('Invalid filter parameter', [
          { field, issue: 'Must be a valid 24-character hex ObjectId' },
        ]);
      }
      return parsed.data;
    }
    case 'dateOnly': {
      const parsed = dateOnlySchema.safeParse(rawValue);
      if (!parsed.success) {
        throw AppError.validationError('Invalid filter parameter', [
          { field, issue: 'Must be a valid calendar date in YYYY-MM-DD format' },
        ]);
      }
      return parsed.data;
    }
  }
}

/**
 * Extracts ONLY explicitly allow-listed query filters with typed validation.
 * Rejects any NoSQL operator key (`$` prefix) or dotted path (`.`) immediately.
 */
export function buildAllowlistedFilter(
  rawQuery: Record<string, unknown>,
  filterSpec: FilterAllowListSpec,
): Record<string, unknown> {
  for (const key of Object.keys(rawQuery)) {
    if (key.startsWith('$') || key.includes('.')) {
      throw AppError.validationError('Invalid filter parameter name', [
        { field: 'query', issue: 'Operator or dotted filter keys are forbidden' },
      ]);
    }
  }

  const safeFilter: Record<string, unknown> = {};
  for (const [field, spec] of Object.entries(filterSpec)) {
    if (!(field in rawQuery)) {
      continue;
    }
    const parsed = parseFilterValue(field, rawQuery[field], spec);
    if (parsed !== undefined) {
      safeFilter[field] = parsed;
    }
  }
  return safeFilter;
}

const cursorPayloadSchema = z
  .object({
    sortValue: z.union([
      z.string().max(128),
      z.number().refine((n) => Number.isFinite(n), 'sortValue must be finite'),
    ]),
    id: objectIdHexSchema,
  })
  .strict();

export function encodeCursor(payload: CursorPayload): string {
  const parsed = cursorPayloadSchema.parse(payload);
  return Buffer.from(JSON.stringify(parsed), 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): CursorPayload {
  if (!CURSOR_PATTERN.test(cursor)) {
    throw AppError.validationError('Invalid pagination cursor', [
      { field: 'cursor', issue: 'Malformed cursor token' },
    ]);
  }

  try {
    const decoded = Buffer.from(cursor, 'base64url').toString('utf8');
    const json: unknown = JSON.parse(decoded);
    const parsed = cursorPayloadSchema.safeParse(json);
    if (!parsed.success) {
      throw AppError.validationError('Invalid pagination cursor', [
        { field: 'cursor', issue: 'Invalid cursor payload' },
      ]);
    }
    return parsed.data;
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    throw AppError.validationError('Invalid pagination cursor', [
      { field: 'cursor', issue: 'Unable to decode cursor' },
    ]);
  }
}

export function buildPaginatedMeta(input: {
  page: number;
  limit: number;
  totalItems: number;
  nextCursor?: string;
}): PaginatedMeta {
  const total = Math.max(0, input.totalItems);
  const totalPages = total === 0 ? 0 : Math.ceil(total / input.limit);
  return {
    page: input.page,
    limit: input.limit,
    total,
    totalPages,
    ...(input.nextCursor !== undefined ? { nextCursor: input.nextCursor } : {}),
  };
}
