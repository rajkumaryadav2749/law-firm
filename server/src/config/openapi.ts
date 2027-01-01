import { z, type ZodType } from 'zod';

import { ERROR_CODES } from '@/constants/errorCodes.js';
import {
  acceptInviteSchema,
  changePasswordSchema,
  confirmPasswordResetSchema,
  firmLoginSchema,
  platformAdminLoginSchema,
  requestPasswordResetSchema,
} from '@/validations/auth.validation.js';
import {
  updateFirmApprovalFlagsSchema,
  updateFirmNumberingPrefixesSchema,
  updateFirmPrivacyFlagsSchema,
  updateFirmProfileSettingsSchema,
} from '@/validations/firmSettings.validation.js';
import {
  changePlatformAdminStatusSchema,
  createPlatformAdminSchema,
  updatePlatformAdminSchema,
} from '@/validations/platformAdmin.validation.js';
import {
  activateFirmCommandSchema,
  createPlatformFirmSchema,
  firmReasonCommandSchema,
  updatePlatformFirmSchema,
} from '@/validations/platformFirm.validation.js';
import {
  createProjectAssignmentSchema,
  unassignProjectAssignmentSchema,
  updateProjectAssignmentSchema,
} from '@/validations/projectAssignment.validation.js';
import {
  assignUserRolePermissionsSchema,
  createRoleTemplateSchema,
  roleTemplateOptionalReasonSchema,
  roleTemplateRequiredReasonSchema,
  updateRoleTemplateSchema,
} from '@/validations/roleTemplate.validation.js';
import {
  createFirmUserSchema,
  provisionFirmAdminSchema,
  updateFirmUserProfileSchema,
  updateSelfProfileSchema,
  userOptionalReasonSchema,
  userRequiredReasonSchema,
} from '@/validations/user.validation.js';

export type OpenApiHttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

export interface OpenApiOperationDefinition {
  path: string;
  method: OpenApiHttpMethod;
  summary: string;
  tags?: readonly string[];
  operationId: string;
  requestBodySchema?: ZodType;
  responses: Record<
    string,
    {
      description: string;
      schemaRef?: string;
      schema?: ZodType;
    }
  >;
}

export interface BuildOpenApiOptions {
  apiPrefix?: string;
  title?: string;
  version?: string;
}

const registeredOperations: OpenApiOperationDefinition[] = [];

function toOpenApiSchema(zodSchema: ZodType): Record<string, unknown> {
  const raw = z.toJSONSchema(zodSchema, {
    io: 'input',
    unrepresentable: 'any',
  }) as Record<string, unknown>;
  const { $schema: _unusedSchema, ...openApiSchema } = raw;
  return openApiSchema;
}

const validationIssueSchema = z.object({
  field: z.string(),
  issue: z.string(),
});

const paginationMetaSchema = z.object({
  page: z.number().int().min(1),
  limit: z.number().int().min(1).max(100),
  total: z.number().int().min(0),
  totalPages: z.number().int().min(0),
  nextCursor: z.string().optional(),
});

const healthLiveDataSchema = z.object({
  status: z.literal('ok'),
  service: z.string(),
  timestamp: z.string(),
});

const healthLiveResponseSchema = z.object({
  success: z.literal(true),
  data: healthLiveDataSchema,
  requestId: z.string(),
});

const healthReadyResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    status: z.literal('ready'),
    service: z.string(),
    checks: z.object({
      database: z.literal('up'),
    }),
    timestamp: z.string(),
  }),
  requestId: z.string(),
});

const errorCodeValues = Object.values(ERROR_CODES) as [string, ...string[]];

const errorEnvelopeSchema = z.object({
  success: z.literal(false),
  error: z.object({
    code: z.enum(errorCodeValues),
    message: z.string(),
    details: z.array(validationIssueSchema).optional(),
    retryable: z.boolean(),
  }),
  requestId: z.string(),
});

const successEnvelopeSchema = z.object({
  success: z.literal(true),
  data: z.unknown(),
  meta: paginationMetaSchema.optional(),
  requestId: z.string(),
});

/**
 * Registers a route operation into the single source-of-truth OpenAPI 3.1
 * registry so future phases (`P013`–`P089`) plug their Zod DTOs in cleanly.
 */
export function registerOpenApiOperation(operation: OpenApiOperationDefinition): void {
  const existingIndex = registeredOperations.findIndex(
    (entry) => entry.path === operation.path && entry.method === operation.method,
  );
  if (existingIndex >= 0) {
    registeredOperations[existingIndex] = operation;
    return;
  }
  registeredOperations.push(operation);
}

/**
 * Clears custom registered operations (intended for isolated unit tests only).
 */
export function resetOpenApiRegistry(): void {
  registeredOperations.length = 0;
}

/**
 * Generates an OpenAPI 3.1.0 specification document directly from Zod v4
 * schemas via native `z.toJSONSchema()` (zero extra OpenAPI dependencies).
 */
export function buildOpenApiDocument(options: BuildOpenApiOptions = {}): Record<string, unknown> {
  const apiPrefix = options.apiPrefix ?? '/api/v1';
  const title = options.title ?? 'Multi-Firm Law Firm ERP API';
  const version = options.version ?? '0.1.0';

  const paths: Record<string, Record<string, unknown>> = {
    [`${apiPrefix}/health/live`]: {
      get: {
        operationId: 'getHealthLive',
        summary: 'API process liveness probe',
        tags: ['Health'],
        responses: {
          '200': {
            description: 'API process is healthy and accepting requests',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/HealthLiveResponse' },
              },
            },
          },
        },
      },
    },
    [`${apiPrefix}/health/ready`]: {
      get: {
        operationId: 'getHealthReady',
        summary: 'API and database readiness probe',
        tags: ['Health'],
        responses: {
          '200': {
            description: 'API dependencies (MongoDB replica set) are ready',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/HealthReadyResponse' },
              },
            },
          },
          '503': {
            description: 'Required service dependency is unavailable',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorEnvelope' },
              },
            },
          },
        },
      },
    },
    [`${apiPrefix}/openapi.json`]: {
      get: {
        operationId: 'getOpenApiSpec',
        summary: 'OpenAPI 3.1.0 specification document (gated by ENABLE_OPENAPI_DOCS)',
        tags: ['Meta'],
        responses: {
          '200': {
            description: 'OpenAPI 3.1.0 JSON specification',
            content: {
              'application/json': {
                schema: { type: 'object' },
              },
            },
          },
          '404': {
            description: 'Disabled when ENABLE_OPENAPI_DOCS is false',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorEnvelope' },
              },
            },
          },
        },
      },
    },
    [`${apiPrefix}/auth/firm/login`]: {
      post: {
        operationId: 'firmLogin',
        summary: 'Authenticate a firm user and issue access JWT + HttpOnly refresh cookie',
        tags: ['Auth'],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: toOpenApiSchema(firmLoginSchema) } },
        },
        responses: {
          '200': {
            description: 'Authenticated firm session',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
          '401': {
            description: 'Invalid credentials or inactive account',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
          '403': {
            description: 'Firm workspace suspended or unavailable',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
          '429': {
            description: 'Locked out or rate limited',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/auth/platform/login`]: {
      post: {
        operationId: 'platformAdminLogin',
        summary: 'Authenticate a Super Admin platform account (firmId: null)',
        tags: ['Auth'],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: toOpenApiSchema(platformAdminLoginSchema) } },
        },
        responses: {
          '200': {
            description: 'Authenticated platform session',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
          '401': {
            description: 'Invalid credentials or inactive account',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
          '429': {
            description: 'Locked out or rate limited',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/auth/firm/refresh`]: {
      post: {
        operationId: 'firmRefresh',
        summary: 'Rotate firm refresh cookie and issue a fresh access JWT (CSRF required)',
        tags: ['Auth'],
        responses: {
          '200': {
            description: 'Rotated firm session',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
          '401': {
            description: 'Missing, expired, revoked, or reused refresh token',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
          '403': {
            description: 'CSRF failure or suspended firm',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/auth/platform/refresh`]: {
      post: {
        operationId: 'platformRefresh',
        summary: 'Rotate platform refresh cookie and issue a fresh access JWT (CSRF required)',
        tags: ['Auth'],
        responses: {
          '200': {
            description: 'Rotated platform session',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
          '401': {
            description: 'Missing, expired, revoked, or reused refresh token',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
          '403': {
            description: 'CSRF failure',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/auth/firm/logout`]: {
      post: {
        operationId: 'firmLogout',
        summary: 'Revoke current firm session and clear auth/CSRF cookies',
        tags: ['Auth'],
        responses: {
          '200': {
            description: 'Logged out',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
          '403': {
            description: 'CSRF failure',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/auth/platform/logout`]: {
      post: {
        operationId: 'platformLogout',
        summary: 'Revoke current platform session and clear auth/CSRF cookies',
        tags: ['Auth'],
        responses: {
          '200': {
            description: 'Logged out',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
          '403': {
            description: 'CSRF failure',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/auth/me`]: {
      get: {
        operationId: 'getCurrentAuthActor',
        summary: 'Return sanitized live identity for the current Bearer access token',
        tags: ['Auth'],
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Authenticated actor profile',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
          '401': {
            description: 'Unauthorized, revoked, expired, or stale authzVersion',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
          '403': {
            description: 'Firm workspace suspended',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/auth/password-reset/request`]: {
      post: {
        operationId: 'requestPasswordReset',
        summary: 'Request a single-use password reset token (generic zero-enumeration response)',
        tags: ['Auth'],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: toOpenApiSchema(requestPasswordResetSchema) } },
        },
        responses: {
          '200': {
            description: 'Request accepted',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/auth/password-reset/confirm`]: {
      post: {
        operationId: 'confirmPasswordReset',
        summary: 'Consume reset token, update password, bump authzVersion, and revoke sessions',
        tags: ['Auth'],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: toOpenApiSchema(confirmPasswordResetSchema) } },
        },
        responses: {
          '200': {
            description: 'Password reset completed',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
          '401': {
            description: 'Invalid or expired reset token',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/auth/invite/accept`]: {
      post: {
        operationId: 'acceptInvite',
        summary: 'Consume invite token, set password, and activate invited account',
        tags: ['Auth'],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: toOpenApiSchema(acceptInviteSchema) } },
        },
        responses: {
          '200': {
            description: 'Account activated',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
          '401': {
            description: 'Invalid or expired invite token',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/auth/change-password`]: {
      post: {
        operationId: 'changePassword',
        summary:
          'Change current password, bump authzVersion, revoke all sessions, and clear cookies',
        tags: ['Auth'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: toOpenApiSchema(changePasswordSchema) } },
        },
        responses: {
          '200': {
            description: 'Password changed',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
          '400': {
            description: 'Validation error or password reuse',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
          '401': {
            description: 'Unauthorized or incorrect current password',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
          '403': {
            description: 'CSRF failure',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/platform/admins/me`]: {
      get: {
        operationId: 'getCurrentPlatformAdmin',
        summary: 'Get authenticated platform administrator profile',
        tags: ['Platform Admins'],
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Platform administrator profile',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/platform/admins`]: {
      get: {
        operationId: 'listPlatformAdmins',
        summary: 'List platform administrator accounts (requires managePlatformAdmins)',
        tags: ['Platform Admins'],
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Paginated platform administrators',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
      post: {
        operationId: 'createPlatformAdmin',
        summary: 'Create a platform administrator account (requires managePlatformAdmins)',
        tags: ['Platform Admins'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: toOpenApiSchema(createPlatformAdminSchema) } },
        },
        responses: {
          '201': {
            description: 'Created platform administrator',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/platform/admins/{id}`]: {
      get: {
        operationId: 'getPlatformAdminById',
        summary: 'Get platform administrator by ID (requires managePlatformAdmins)',
        tags: ['Platform Admins'],
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Platform administrator detail',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
      patch: {
        operationId: 'updatePlatformAdmin',
        summary: 'Update platform administrator name, MFA, or permissions',
        tags: ['Platform Admins'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: toOpenApiSchema(updatePlatformAdminSchema) } },
        },
        responses: {
          '200': {
            description: 'Updated platform administrator',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/platform/admins/{id}/status`]: {
      post: {
        operationId: 'changePlatformAdminStatus',
        summary: 'Transition platform administrator status (active|inactive|locked)',
        tags: ['Platform Admins'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: toOpenApiSchema(changePlatformAdminStatusSchema) },
          },
        },
        responses: {
          '200': {
            description: 'Updated platform administrator status',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/platform/firms`]: {
      get: {
        operationId: 'listPlatformFirms',
        summary: 'List registered firms (requires manageFirms)',
        tags: ['Platform Firms'],
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Paginated platform firms',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
      post: {
        operationId: 'createPlatformFirm',
        summary: 'Onboard a new firm (pending by default or active immediately)',
        tags: ['Platform Firms'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: toOpenApiSchema(createPlatformFirmSchema) } },
        },
        responses: {
          '201': {
            description: 'Created firm',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/platform/firms/{id}`]: {
      get: {
        operationId: 'getPlatformFirmById',
        summary: 'Get firm detail by ID (requires manageFirms)',
        tags: ['Platform Firms'],
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Firm detail',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
      patch: {
        operationId: 'updatePlatformFirm',
        summary: 'Edit firm metadata (firmCode/shortCode immutable once activated)',
        tags: ['Platform Firms'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: toOpenApiSchema(updatePlatformFirmSchema) } },
        },
        responses: {
          '200': {
            description: 'Updated firm',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/platform/firms/{id}/activate`]: {
      post: {
        operationId: 'activatePlatformFirm',
        summary: 'Activate a pending firm (pending -> active)',
        tags: ['Platform Firms'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: false,
          content: { 'application/json': { schema: toOpenApiSchema(activateFirmCommandSchema) } },
        },
        responses: {
          '200': {
            description: 'Activated firm',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/platform/firms/{id}/suspend`]: {
      post: {
        operationId: 'suspendPlatformFirm',
        summary: 'Suspend an active firm and revoke active firm sessions',
        tags: ['Platform Firms'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: toOpenApiSchema(firmReasonCommandSchema) } },
        },
        responses: {
          '200': {
            description: 'Suspended firm',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/platform/firms/{id}/reactivate`]: {
      post: {
        operationId: 'reactivatePlatformFirm',
        summary: 'Reactivate a suspended firm (suspended -> active)',
        tags: ['Platform Firms'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: toOpenApiSchema(firmReasonCommandSchema) } },
        },
        responses: {
          '200': {
            description: 'Reactivated firm',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/platform/firms/{id}/archive`]: {
      post: {
        operationId: 'archivePlatformFirm',
        summary: 'Soft-archive a firm permanently and revoke active firm sessions (no hard-delete)',
        tags: ['Platform Firms'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: toOpenApiSchema(firmReasonCommandSchema) } },
        },
        responses: {
          '200': {
            description: 'Archived firm',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/platform/firms/{id}/audit-events`]: {
      get: {
        operationId: 'listPlatformFirmAuditEvents',
        summary: 'List platform governance audit events for a firm (firmId: null only)',
        tags: ['Platform Firms'],
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Paginated firm governance audit events',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/firm/profile`]: {
      get: {
        operationId: 'getOwnFirmProfile',
        summary: 'Read-only own-firm summary strictly for Firm Admin session scope',
        tags: ['Firm'],
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Own firm summary',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/platform/firms/{id}/admins`]: {
      post: {
        operationId: 'provisionInitialFirmAdmin',
        summary: 'Provision initial firmAdmin (invite or direct) for a non-archived firm',
        tags: ['Platform Firms'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: toOpenApiSchema(provisionFirmAdminSchema) } },
        },
        responses: {
          '201': {
            description: 'Provisioned firm administrator',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/users/me`]: {
      get: {
        operationId: 'getSelfUserProfile',
        summary: 'Get authenticated firm user own profile',
        tags: ['Users'],
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Own user profile',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
      patch: {
        operationId: 'updateSelfUserProfile',
        summary: 'Update own fullName, email, or mobile (cannot mutate role or status)',
        tags: ['Users'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: toOpenApiSchema(updateSelfProfileSchema) } },
        },
        responses: {
          '200': {
            description: 'Updated own user profile',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/users`]: {
      get: {
        operationId: 'listFirmUsers',
        summary: 'List users within the authenticated firm (firmAdmin only)',
        tags: ['Users'],
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Paginated firm users',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
      post: {
        operationId: 'createOrInviteFirmUser',
        summary: 'Invite or directly create a firm user or staff account (firmAdmin only)',
        tags: ['Users'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: toOpenApiSchema(createFirmUserSchema) } },
        },
        responses: {
          '201': {
            description: 'Created or invited user',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/users/{id}`]: {
      get: {
        operationId: 'getFirmUserById',
        summary: 'Get firm user detail by ID (firmAdmin only; neutral 404 cross-firm)',
        tags: ['Users'],
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Firm user detail',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
      patch: {
        operationId: 'updateFirmUserProfile',
        summary: 'Update user profile, contact, userType, or roleTemplateId (firmAdmin only)',
        tags: ['Users'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: toOpenApiSchema(updateFirmUserProfileSchema) } },
        },
        responses: {
          '200': {
            description: 'Updated user',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/users/{id}/activate`]: {
      post: {
        operationId: 'activateFirmUser',
        summary: 'Activate an inactive or password-ready invited firm user',
        tags: ['Users'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: false,
          content: { 'application/json': { schema: toOpenApiSchema(userOptionalReasonSchema) } },
        },
        responses: {
          '200': {
            description: 'Activated user',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/users/{id}/deactivate`]: {
      post: {
        operationId: 'deactivateFirmUser',
        summary: 'Deactivate a firm user and revoke active sessions (no hard-delete)',
        tags: ['Users'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: toOpenApiSchema(userRequiredReasonSchema) } },
        },
        responses: {
          '200': {
            description: 'Deactivated user',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/users/{id}/lock`]: {
      post: {
        operationId: 'lockFirmUser',
        summary: 'Lock a firm user and revoke active sessions',
        tags: ['Users'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: toOpenApiSchema(userRequiredReasonSchema) } },
        },
        responses: {
          '200': {
            description: 'Locked user',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/users/{id}/unlock`]: {
      post: {
        operationId: 'unlockFirmUser',
        summary: 'Unlock a locked firm user and clear failed login counters',
        tags: ['Users'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: false,
          content: { 'application/json': { schema: toOpenApiSchema(userOptionalReasonSchema) } },
        },
        responses: {
          '200': {
            description: 'Unlocked user',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/users/{id}/reset-password`]: {
      post: {
        operationId: 'triggerAdminUserPasswordReset',
        summary:
          'Issue single-use reset token via delivery port, bump authzVersion, revoke sessions',
        tags: ['Users'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: toOpenApiSchema(userRequiredReasonSchema) } },
        },
        responses: {
          '200': {
            description: 'Password reset triggered',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/users/me/permissions`]: {
      get: {
        operationId: 'getSelfEffectivePermissions',
        summary:
          'Get authenticated firm user resolved effective 16x6 permissions, fieldVisibility, and effectiveFieldVisibility',
        tags: ['Users', 'Role Templates'],
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description:
              'Resolved effective permissions including fieldVisibility and effectiveFieldVisibility (RBAC-007)',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/users/{id}/permissions`]: {
      get: {
        operationId: 'getUserEffectivePermissions',
        summary:
          'Inspect a firm user single role template, overrides, fieldVisibility, effectiveFieldVisibility, and effective matrix',
        tags: ['Users', 'Role Templates'],
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description:
              'Resolved effective permissions including fieldVisibility and effectiveFieldVisibility (RBAC-007)',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
      patch: {
        operationId: 'updateUserRoleAndOverrides',
        summary:
          'Assign single roleTemplateId (RBAC-001), sparse overrides (RBAC-002), and/or sensitive fieldVisibility flags (RBAC-007)',
        tags: ['Users', 'Role Templates'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: toOpenApiSchema(assignUserRolePermissionsSchema) },
          },
        },
        responses: {
          '200': {
            description:
              'Updated resolved permissions, fieldVisibility, and effectiveFieldVisibility (authzVersion bumped)',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/role-templates`]: {
      get: {
        operationId: 'listRoleTemplates',
        summary: 'List firm role templates (firmAdmin only)',
        tags: ['Role Templates'],
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Paginated role templates',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
      post: {
        operationId: 'createRoleTemplate',
        summary: 'Create a custom 16x6 role template rejecting N/A: true (RBAC-006)',
        tags: ['Role Templates'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: toOpenApiSchema(createRoleTemplateSchema) } },
        },
        responses: {
          '201': {
            description: 'Created role template',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/role-templates/seed-defaults`]: {
      post: {
        operationId: 'seedDefaultRoleTemplates',
        summary: 'Idempotently seed the 5 D-05 starter role templates for the active firm',
        tags: ['Role Templates'],
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Seeded and skipped template names',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/role-templates/{id}`]: {
      get: {
        operationId: 'getRoleTemplateById',
        summary: 'Get firm role template detail by ID (neutral 404 cross-firm)',
        tags: ['Role Templates'],
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Role template detail',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
      patch: {
        operationId: 'updateRoleTemplate',
        summary: 'Update role template metadata or 16x6 matrix (bumps assigned authzVersion)',
        tags: ['Role Templates'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: toOpenApiSchema(updateRoleTemplateSchema) } },
        },
        responses: {
          '200': {
            description: 'Updated role template and affectedUsersCount',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/role-templates/{id}/activate`]: {
      post: {
        operationId: 'activateRoleTemplate',
        summary: 'Reactivate an inactive role template',
        tags: ['Role Templates'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: false,
          content: {
            'application/json': { schema: toOpenApiSchema(roleTemplateOptionalReasonSchema) },
          },
        },
        responses: {
          '200': {
            description: 'Activated role template',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/role-templates/{id}/deactivate`]: {
      post: {
        operationId: 'deactivateRoleTemplate',
        summary: 'Deactivate an unassigned role template (409 if assigned to users)',
        tags: ['Role Templates'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: toOpenApiSchema(roleTemplateRequiredReasonSchema) },
          },
        },
        responses: {
          '200': {
            description: 'Deactivated role template',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/project-assignments/me`]: {
      get: {
        operationId: 'listMyProjectAssignments',
        summary:
          'List authenticated firm user own project assignments (active by default; supports ended/all history)',
        tags: ['Project Assignments'],
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Paginated own project assignments',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/project-assignments`]: {
      get: {
        operationId: 'listProjectAssignments',
        summary:
          'List firm project assignments (firmAdmin only; supports active, ended, or all history)',
        tags: ['Project Assignments'],
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Paginated project assignments',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
        },
      },
      post: {
        operationId: 'createProjectAssignment',
        summary:
          'Assign a user or staff member to a project (firmAdmin only; restrict-only overrides, cache & authzVersion sync)',
        tags: ['Project Assignments'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: toOpenApiSchema(createProjectAssignmentSchema) },
          },
        },
        responses: {
          '201': {
            description: 'Created active project assignment',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
          '400': {
            description: 'Validation error, firmAdmin target, or true elevation override rejected',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
          '404': {
            description: 'User or project not found in active firm',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
          '409': {
            description: 'Duplicate active assignment or inactive user',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/project-assignments/{id}`]: {
      get: {
        operationId: 'getProjectAssignmentById',
        summary: 'Get a project assignment record by ID (firmAdmin only; neutral 404 cross-firm)',
        tags: ['Project Assignments'],
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Project assignment detail',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
          '404': {
            description: 'Assignment not found in active firm',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
        },
      },
      patch: {
        operationId: 'updateActiveProjectAssignment',
        summary:
          'Update assignmentRole or sparse restrict-only permissionsOverride on an active assignment (bumps authzVersion; null clears all restrictions)',
        tags: ['Project Assignments'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: toOpenApiSchema(updateProjectAssignmentSchema) },
          },
        },
        responses: {
          '200': {
            description: 'Updated active project assignment',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
          '400': {
            description: 'Validation error or true elevation override rejected',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
          '409': {
            description: 'Cannot modify an ended historical assignment',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/project-assignments/{id}/unassign`]: {
      post: {
        operationId: 'unassignProjectAssignment',
        summary:
          'End an active project assignment with reason/date/actor while retaining historical row (no hard-delete; syncs cache & bumps authzVersion)',
        tags: ['Project Assignments'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: toOpenApiSchema(unassignProjectAssignmentSchema) },
          },
        },
        responses: {
          '200': {
            description: 'Ended project assignment (history preserved)',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
          '400': {
            description: 'Validation error or unassignedAt earlier than assignedAt',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
          '409': {
            description: 'Assignment has already been ended',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/firm-settings`]: {
      get: {
        operationId: 'getFirmSettings',
        summary:
          'Get singleton firm profile and operational settings (auto-initializes defaults; masks PAN/GSTIN/bank when canViewTaxAndBankDetails is false)',
        tags: ['Firm Settings'],
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Firm settings DTO (tax/bank masked if unauthorized)',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
          '403': {
            description: 'Missing FIRM_MASTER.VIEW or platformAdmin session',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
        },
      },
      patch: {
        operationId: 'updateFirmProfileSettings',
        summary:
          'Update firm profile, contact, PAN, single primary GSTIN, single bankAccount, terms, and expense categories with optimistic version lock (Firm Admin only)',
        tags: ['Firm Settings'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: toOpenApiSchema(updateFirmProfileSettingsSchema) },
          },
        },
        responses: {
          '200': {
            description: 'Updated firm settings with incremented version',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
          '400': {
            description: 'Validation error, OOS-11 violation, or PAN/GSTIN mismatch',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
          '403': {
            description: 'Firm Admin access required or tenant spoofing rejected',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
          '409': {
            description: 'Optimistic lock mismatch (CONFLICT_STALE_VERSION)',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/firm-settings/numbering`]: {
      patch: {
        operationId: 'updateFirmNumberingPrefixes',
        summary:
          'Update firm FY numbering prefixes, padding, and separator with pairwise uniqueness and optimistic version lock (Firm Admin only)',
        tags: ['Firm Settings'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: toOpenApiSchema(updateFirmNumberingPrefixesSchema) },
          },
        },
        responses: {
          '200': {
            description: 'Updated firm settings with new numbering prefixes and version',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
          '400': {
            description: 'Duplicate prefix collision or invalid format',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
          '403': {
            description: 'Firm Admin access required or tenant spoofing rejected',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
          '409': {
            description: 'Optimistic lock mismatch (CONFLICT_STALE_VERSION)',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/firm-settings/numbering/counters`]: {
      get: {
        operationId: 'listFirmNumberingCounters',
        summary:
          'List active firm-scoped FY sequence counters and next-number previews (never leaks platform or other firms)',
        tags: ['Firm Settings'],
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: 'financialYear',
            in: 'query',
            required: false,
            schema: { type: 'string', pattern: '^\\d{4}-\\d{2}$' },
          },
        ],
        responses: {
          '200': {
            description: 'Firm FY sequence counters and previews',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
          '400': {
            description: 'Invalid financialYear query parameter',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
          '403': {
            description: 'Firm Admin access required or tenant spoofing rejected',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/firm-settings/approvals`]: {
      patch: {
        operationId: 'updateFirmApprovalFlags',
        summary:
          'Update or prospectively schedule the 5 firm approval toggles with optimistic version lock and audit trail (Firm Admin only)',
        tags: ['Firm Settings'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: toOpenApiSchema(updateFirmApprovalFlagsSchema) },
          },
        },
        responses: {
          '200': {
            description:
              'Updated firm settings with effective approval flags, aliases, and incremented version',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
          '400': {
            description: 'Backdated effectiveFrom, invalid payload, or missing reason',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
          '403': {
            description: 'Firm Admin access required or tenant spoofing rejected',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
          '409': {
            description: 'Optimistic lock mismatch (CONFLICT_STALE_VERSION)',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/firm-settings/privacy`]: {
      patch: {
        operationId: 'updateFirmPrivacyFlags',
        summary:
          'Update firm opt-in allowGroupFinanceSummary privacy toggle with optimistic version lock and audit trail (Firm Admin only)',
        tags: ['Firm Settings'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: toOpenApiSchema(updateFirmPrivacyFlagsSchema) },
          },
        },
        responses: {
          '200': {
            description: 'Updated firm settings with privacy toggle and incremented version',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
          '400': {
            description: 'Invalid payload or missing reason',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
          '403': {
            description: 'Firm Admin access required or tenant spoofing rejected',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
          '409': {
            description: 'Optimistic lock mismatch (CONFLICT_STALE_VERSION)',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
        },
      },
    },
    [`${apiPrefix}/firm-settings/audit-events`]: {
      get: {
        operationId: 'listFirmSettingsAuditEvents',
        summary:
          'List paginated append-only firm_settings governance audit events strictly for the active firm (respects canViewAuditDiffs)',
        tags: ['Firm Settings'],
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: 'page',
            in: 'query',
            required: false,
            schema: { type: 'integer', minimum: 1, default: 1 },
          },
          {
            name: 'limit',
            in: 'query',
            required: false,
            schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
          },
          {
            name: 'sortOrder',
            in: 'query',
            required: false,
            schema: { type: 'string', enum: ['asc', 'desc'], default: 'desc' },
          },
        ],
        responses: {
          '200': {
            description: 'Paginated firm settings audit events (zero IP/device metadata)',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } },
            },
          },
          '400': {
            description: 'Invalid pagination or sort query parameter',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
          '403': {
            description: 'Firm Admin access required or tenant spoofing rejected',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } },
            },
          },
        },
      },
    },
  };

  for (const op of registeredOperations) {
    const pathItem = (paths[op.path] ??= {});
    const responsesObj: Record<string, unknown> = {};
    for (const [statusCode, spec] of Object.entries(op.responses)) {
      responsesObj[statusCode] = {
        description: spec.description,
        content: {
          'application/json': {
            schema: spec.schemaRef
              ? { $ref: spec.schemaRef }
              : spec.schema
                ? toOpenApiSchema(spec.schema)
                : { $ref: '#/components/schemas/SuccessEnvelope' },
          },
        },
      };
    }

    pathItem[op.method] = {
      operationId: op.operationId,
      summary: op.summary,
      ...(op.tags ? { tags: [...op.tags] } : {}),
      ...(op.requestBodySchema
        ? {
            requestBody: {
              required: true,
              content: {
                'application/json': {
                  schema: toOpenApiSchema(op.requestBodySchema),
                },
              },
            },
          }
        : {}),
      responses: responsesObj,
    };
  }

  return {
    openapi: '3.1.0',
    info: {
      title,
      version,
      description:
        'Versioned REST /api/v1 specification for the Multi-Firm Law Firm Management System & Legal Accounting ERP.',
    },
    paths,
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
        },
      },
      schemas: {
        ValidationIssue: toOpenApiSchema(validationIssueSchema),
        PaginationMeta: toOpenApiSchema(paginationMetaSchema),
        HealthLiveResponse: toOpenApiSchema(healthLiveResponseSchema),
        HealthReadyResponse: toOpenApiSchema(healthReadyResponseSchema),
        SuccessEnvelope: toOpenApiSchema(successEnvelopeSchema),
        ErrorEnvelope: toOpenApiSchema(errorEnvelopeSchema),
      },
    },
  };
}
