import type { UserType } from '@/constants/enums.js';
import type { PermissionMatrix } from '@/constants/permissions.js';
import type { ApprovedPlatformAdminAction } from '@/middlewares/platformActionGuard.js';
import type { PlatformAdminPermissions } from '@/models/platform/platformAdmin.model.js';
import type { PermissionGrantSource } from '@/services/permissionEvaluation.service.js';
import type { AssignedProjectScope } from '@/utils/projectScope.js';
import type { FieldVisibilityFlags } from '@/utils/sensitiveFieldRedaction.js';
import type { PlatformContext, TenantContext } from '@/utils/tenantContext.js';

export interface RequestAuthzContext {
  firmId: string;
  actorId: string;
  userType: UserType;
  roleTemplateId: string;
  authzVersion: number;
  effectivePermissions: PermissionMatrix;
  effectiveFieldVisibility: FieldVisibilityFlags;
  lastGrantSource?: PermissionGrantSource;
}

export interface ValidatedRequestParts {
  body?: unknown;
  query?: unknown;
  params?: unknown;
}

export interface FirmAuthContext {
  actorType: 'firmUser';
  actorId: string;
  sessionId: string;
  firmId: string;
  firmCode: string;
  userType: UserType;
  roleTemplateId: string;
  authzVersion: number;
  mustResetPassword: boolean;
}

export interface PlatformAuthContext {
  actorType: 'platformAdmin';
  actorId: string;
  sessionId: string;
  firmId: null;
  authzVersion: number;
  mustResetPassword: boolean;
}

export type AuthenticatedRequestContext = FirmAuthContext | PlatformAuthContext;

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      correlationId: string;
      validated?: ValidatedRequestParts;
      auth?: AuthenticatedRequestContext;
      tenant?: Readonly<TenantContext>;
      platformContext?: Readonly<PlatformContext>;
      platformPermissions?: Readonly<PlatformAdminPermissions>;
      platformAction?: ApprovedPlatformAdminAction;
      authz?: Readonly<RequestAuthzContext>;
      projectScope?: Readonly<AssignedProjectScope>;
    }
  }
}

export {};
