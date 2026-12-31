import { randomUUID } from 'node:crypto';

import mongoose from 'mongoose';

import type { SessionActorType } from '@/constants/enums.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import type { LivePrincipalVerifier } from '@/middlewares/authenticate.js';
import {
  LoginSessionModel,
  type SessionRevocationReason,
} from '@/models/documents-audit/loginSession.model.js';
import type {
  AuthenticatedFirmIdentity,
  AuthenticatedPlatformAdminIdentity,
  AuthIdentityStore,
} from '@/services/authCredentials.service.js';
import type { AuthenticatedRequestContext } from '@/types/express.js';
import { AppError } from '@/utils/appError.js';
import { generateCsrfToken } from '@/utils/authCookies.js';
import { constantTimeHexEqual, hashOpaqueToken } from '@/utils/identity.js';
import {
  type JwtConfig,
  parseDurationToMs,
  signFirmAccessToken,
  signFirmRefreshToken,
  signPlatformAccessToken,
  signPlatformRefreshToken,
  verifyFirmRefreshToken,
  verifyPlatformRefreshToken,
} from '@/utils/jwt.js';
import { isValidObjectIdHex, toObjectId } from '@/utils/mongooseConventions.js';

export const DEFAULT_IDLE_TTL_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_MAX_CONCURRENT_SESSIONS = 5;

export interface SessionPolicyConfig {
  absoluteTtlMs: number;
  idleTtlMs: number;
  maxConcurrentSessions: number;
}

export interface AuthSessionRecord {
  id: string;
  actorType: SessionActorType;
  actorId: string;
  firmId: string | null;
  familyId: string;
  refreshTokenHash: string;
  lastActivityAt: Date;
  idleExpiresAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  revocationReason: SessionRevocationReason | null;
  rotatedToSessionId: string | null;
  createdAt: Date;
}

export interface CreateSessionInput {
  id: string;
  actorType: SessionActorType;
  actorId: string;
  firmId: string | null;
  familyId: string;
  refreshTokenHash: string;
  lastActivityAt: Date;
  idleExpiresAt: Date;
  expiresAt: Date;
}

export interface AuthSessionStore {
  createSession(input: CreateSessionInput): Promise<AuthSessionRecord>;
  findSessionById(sessionId: string): Promise<AuthSessionRecord | null>;
  listActiveSessionsForActor(
    actorType: SessionActorType,
    actorId: string,
    firmId: string | null,
    now: Date,
  ): Promise<AuthSessionRecord[]>;
  revokeSession(
    sessionId: string,
    revokedAt: Date,
    reason: SessionRevocationReason,
    rotatedToSessionId?: string | null,
  ): Promise<boolean>;
  revokeSessionFamily(
    familyId: string,
    revokedAt: Date,
    reason: SessionRevocationReason,
  ): Promise<number>;
  revokeAllActiveSessionsForActor(
    actorType: SessionActorType,
    actorId: string,
    firmId: string | null,
    revokedAt: Date,
    reason: SessionRevocationReason,
  ): Promise<number>;
}

export interface PublicFirmActor extends AuthenticatedFirmIdentity {
  sessionId: string;
}

export interface PublicPlatformAdminActor extends AuthenticatedPlatformAdminIdentity {
  sessionId: string;
}

export type PublicAuthActor = PublicFirmActor | PublicPlatformAdminActor;

export interface IssuedSessionResult {
  sessionId: string;
  accessToken: string;
  refreshToken: string;
  csrfToken: string;
  refreshMaxAgeMs: number;
  actor: PublicAuthActor;
}

function mapSessionDoc(doc: {
  _id: { toString(): string };
  actorType: SessionActorType;
  actorId: { toString(): string };
  firmId: { toString(): string } | null;
  familyId: string;
  refreshTokenHash: string;
  lastActivityAt: Date;
  idleExpiresAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  revocationReason: SessionRevocationReason | null;
  rotatedToSessionId: { toString(): string } | null;
  createdAt: Date;
}): AuthSessionRecord {
  return {
    id: doc._id.toString(),
    actorType: doc.actorType,
    actorId: doc.actorId.toString(),
    firmId: doc.firmId ? doc.firmId.toString() : null,
    familyId: doc.familyId,
    refreshTokenHash: doc.refreshTokenHash,
    lastActivityAt: doc.lastActivityAt,
    idleExpiresAt: doc.idleExpiresAt,
    expiresAt: doc.expiresAt,
    revokedAt: doc.revokedAt,
    revocationReason: doc.revocationReason,
    rotatedToSessionId: doc.rotatedToSessionId ? doc.rotatedToSessionId.toString() : null,
    createdAt: doc.createdAt,
  };
}

function assertSessionScope(actorType: SessionActorType, firmId: string | null): void {
  if (actorType === 'firmUser' && !firmId) {
    throw AppError.forbidden(
      'firmId is required for firmUser sessions',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }
  if (actorType === 'platformAdmin' && firmId !== null) {
    throw AppError.forbidden(
      'firmId must be null for platformAdmin sessions',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }
}

/**
 * Concrete Mongoose-backed `AuthSessionStore` for unified `login_sessions`.
 */
export function createMongooseAuthSessionStore(): AuthSessionStore {
  return {
    async createSession(input) {
      assertSessionScope(input.actorType, input.firmId);
      const doc = await LoginSessionModel.create({
        _id: toObjectId(input.id, 'sessionId'),
        actorType: input.actorType,
        actorId: toObjectId(input.actorId, 'actorId'),
        firmId: input.actorType === 'firmUser' ? toObjectId(input.firmId!, 'firmId') : null,
        familyId: input.familyId,
        refreshTokenHash: input.refreshTokenHash,
        lastActivityAt: input.lastActivityAt,
        idleExpiresAt: input.idleExpiresAt,
        expiresAt: input.expiresAt,
        revokedAt: null,
        revocationReason: null,
        rotatedToSessionId: null,
      });
      return mapSessionDoc({
        ...doc.toObject({ virtuals: false }),
        _id: doc._id,
        refreshTokenHash: input.refreshTokenHash,
        createdAt: doc.createdAt,
      });
    },

    async findSessionById(sessionId) {
      if (!isValidObjectIdHex(sessionId)) {
        return null;
      }
      const doc = await LoginSessionModel.findById(toObjectId(sessionId, 'sessionId'))
        .select('+refreshTokenHash')
        .lean()
        .exec();
      return doc ? mapSessionDoc(doc) : null;
    },

    async listActiveSessionsForActor(actorType, actorId, firmId, now) {
      assertSessionScope(actorType, firmId);
      const docs = await LoginSessionModel.find({
        actorType,
        actorId: toObjectId(actorId, 'actorId'),
        firmId: actorType === 'firmUser' ? toObjectId(firmId!, 'firmId') : null,
        revokedAt: null,
        expiresAt: { $gt: now },
        idleExpiresAt: { $gt: now },
      })
        .select('+refreshTokenHash')
        .sort({ createdAt: 1 })
        .lean()
        .exec();
      return docs.map(mapSessionDoc);
    },

    async revokeSession(sessionId, revokedAt, reason, rotatedToSessionId = null) {
      if (!isValidObjectIdHex(sessionId)) {
        return false;
      }
      const res = await LoginSessionModel.updateOne(
        { _id: toObjectId(sessionId, 'sessionId'), revokedAt: null },
        {
          $set: {
            revokedAt,
            revocationReason: reason,
            rotatedToSessionId: rotatedToSessionId
              ? toObjectId(rotatedToSessionId, 'rotatedToSessionId')
              : null,
          },
        },
      ).exec();
      return res.modifiedCount === 1;
    },

    async revokeSessionFamily(familyId, revokedAt, reason) {
      const res = await LoginSessionModel.updateMany(
        { familyId, revokedAt: null },
        { $set: { revokedAt, revocationReason: reason } },
      ).exec();
      return res.modifiedCount;
    },

    async revokeAllActiveSessionsForActor(actorType, actorId, firmId, revokedAt, reason) {
      assertSessionScope(actorType, firmId);
      const res = await LoginSessionModel.updateMany(
        {
          actorType,
          actorId: toObjectId(actorId, 'actorId'),
          firmId: actorType === 'firmUser' ? toObjectId(firmId!, 'firmId') : null,
          revokedAt: null,
        },
        { $set: { revokedAt, revocationReason: reason } },
      ).exec();
      return res.modifiedCount;
    },
  };
}

export interface CreateAuthSessionServiceOptions {
  sessionStore: AuthSessionStore;
  identityStore: AuthIdentityStore;
  jwtConfig: JwtConfig;
  policy?: Partial<SessionPolicyConfig>;
  now?: () => Date;
}

function buildTokensForIdentity(
  identity: AuthenticatedFirmIdentity | AuthenticatedPlatformAdminIdentity,
  sessionId: string,
  jwtConfig: JwtConfig,
): { accessToken: string; refreshToken: string } {
  const jti = randomUUID();
  if (identity.actorType === 'firmUser') {
    const accessToken = signFirmAccessToken(
      {
        sub: identity.actorId,
        sid: sessionId,
        firmId: identity.firmId,
        firmCode: identity.firmCode,
        userType: identity.userType,
        roleTemplateId: identity.roleTemplateId,
        authzVersion: identity.authzVersion,
        mustResetPassword: identity.mustResetPassword,
      },
      jwtConfig,
    );
    const refreshToken = signFirmRefreshToken(
      {
        sub: identity.actorId,
        sid: sessionId,
        jti,
        firmId: identity.firmId,
      },
      jwtConfig,
    );
    return { accessToken, refreshToken };
  }

  const accessToken = signPlatformAccessToken(
    {
      sub: identity.actorId,
      sid: sessionId,
      authzVersion: identity.authzVersion,
      mustResetPassword: identity.mustResetPassword,
    },
    jwtConfig,
  );
  const refreshToken = signPlatformRefreshToken(
    {
      sub: identity.actorId,
      sid: sessionId,
      jti,
    },
    jwtConfig,
  );
  return { accessToken, refreshToken };
}

export function createAuthSessionService(options: CreateAuthSessionServiceOptions) {
  const { sessionStore, identityStore, jwtConfig } = options;
  const absoluteTtlMs = options.policy?.absoluteTtlMs ?? parseDurationToMs(jwtConfig.refreshTtl);
  const idleTtlMs = Math.min(options.policy?.idleTtlMs ?? DEFAULT_IDLE_TTL_MS, absoluteTtlMs);
  const maxConcurrentSessions = Math.max(
    1,
    options.policy?.maxConcurrentSessions ?? DEFAULT_MAX_CONCURRENT_SESSIONS,
  );
  const nowFn = options.now ?? (() => new Date());

  return {
    async issueSession(
      identity: AuthenticatedFirmIdentity | AuthenticatedPlatformAdminIdentity,
    ): Promise<IssuedSessionResult> {
      const now = nowFn();
      const actorFirmId = identity.actorType === 'firmUser' ? identity.firmId : null;
      assertSessionScope(identity.actorType, actorFirmId);

      const activeSessions = await sessionStore.listActiveSessionsForActor(
        identity.actorType,
        identity.actorId,
        actorFirmId,
        now,
      );
      const excessCount = activeSessions.length - maxConcurrentSessions + 1;
      for (let i = 0; i < excessCount; i += 1) {
        const oldest = activeSessions[i];
        if (oldest) {
          await sessionStore.revokeSession(oldest.id, now, 'concurrentCapExceeded');
        }
      }

      const sessionId = new mongoose.Types.ObjectId().toHexString();
      const familyId = randomUUID();
      const expiresAt = new Date(now.getTime() + absoluteTtlMs);
      const idleExpiresAt = new Date(Math.min(now.getTime() + idleTtlMs, expiresAt.getTime()));

      const { accessToken, refreshToken } = buildTokensForIdentity(identity, sessionId, jwtConfig);
      await sessionStore.createSession({
        id: sessionId,
        actorType: identity.actorType,
        actorId: identity.actorId,
        firmId: actorFirmId,
        familyId,
        refreshTokenHash: hashOpaqueToken(refreshToken),
        lastActivityAt: now,
        idleExpiresAt,
        expiresAt,
      });

      return {
        sessionId,
        accessToken,
        refreshToken,
        csrfToken: generateCsrfToken(),
        refreshMaxAgeMs: absoluteTtlMs,
        actor: {
          ...identity,
          sessionId,
        },
      };
    },

    async rotateSession(input: {
      actorType: SessionActorType;
      rawRefreshToken: string;
    }): Promise<IssuedSessionResult> {
      const now = nowFn();
      const claims =
        input.actorType === 'firmUser'
          ? verifyFirmRefreshToken(input.rawRefreshToken, jwtConfig)
          : verifyPlatformRefreshToken(input.rawRefreshToken, jwtConfig);

      const session = await sessionStore.findSessionById(claims.sid);
      if (!session) {
        throw AppError.unauthorized('Session is invalid or has been revoked');
      }

      if (
        session.actorType !== claims.actorType ||
        session.actorId !== claims.sub ||
        session.firmId !== claims.firmId
      ) {
        await sessionStore.revokeSessionFamily(session.familyId, now, 'tokenReuseDetected');
        throw AppError.unauthorized('Session is invalid or has been revoked');
      }

      const presentedHash = hashOpaqueToken(input.rawRefreshToken);
      if (
        session.revokedAt !== null ||
        !constantTimeHexEqual(session.refreshTokenHash, presentedHash)
      ) {
        await sessionStore.revokeSessionFamily(session.familyId, now, 'tokenReuseDetected');
        throw AppError.unauthorized('Session is invalid or has been revoked');
      }

      if (
        now.getTime() >= session.expiresAt.getTime() ||
        now.getTime() >= session.idleExpiresAt.getTime()
      ) {
        await sessionStore.revokeSession(session.id, now, 'expired');
        throw AppError.unauthorized('Session has expired');
      }

      let liveIdentity: AuthenticatedFirmIdentity | AuthenticatedPlatformAdminIdentity;
      if (input.actorType === 'firmUser') {
        if (!session.firmId) {
          await sessionStore.revokeSessionFamily(session.familyId, now, 'tokenReuseDetected');
          throw AppError.unauthorized('Session is invalid or has been revoked');
        }
        const firm = await identityStore.findFirmById(session.firmId);
        if (firm && firm.id !== session.firmId) {
          await sessionStore.revokeSessionFamily(session.familyId, now, 'tokenReuseDetected');
          throw AppError.unauthorized('Session is invalid or has been revoked');
        }
        if (!firm || firm.status !== 'active') {
          await sessionStore.revokeSession(session.id, now, 'adminRevoked');
          throw AppError.forbidden(
            'Firm workspace is suspended or unavailable.',
            ERROR_CODES.FIRM_SUSPENDED,
          );
        }
        const user = await identityStore.findFirmUserById(firm.id, session.actorId);
        if (user && (user.firmId !== session.firmId || user.id !== session.actorId)) {
          await sessionStore.revokeSessionFamily(session.familyId, now, 'tokenReuseDetected');
          throw AppError.unauthorized('Session is invalid or has been revoked');
        }
        if (!user || user.status !== 'active') {
          await sessionStore.revokeSession(session.id, now, 'adminRevoked');
          throw new AppError({
            code: ERROR_CODES.ACCOUNT_INACTIVE,
            message: 'Account is inactive. Contact your firm administrator.',
            statusCode: 401,
          });
        }
        liveIdentity = {
          actorType: 'firmUser',
          actorId: user.id,
          firmId: firm.id,
          firmCode: firm.firmCode,
          firmDisplayName: firm.displayName,
          userType: user.userType,
          roleTemplateId: user.roleTemplateId,
          authzVersion: user.authzVersion,
          mustResetPassword: user.mustResetPassword,
          fullName: user.fullName,
        };
      } else {
        const admin = await identityStore.findPlatformAdminById(session.actorId);
        if (admin && admin.id !== session.actorId) {
          await sessionStore.revokeSessionFamily(session.familyId, now, 'tokenReuseDetected');
          throw AppError.unauthorized('Session is invalid or has been revoked');
        }
        if (!admin || admin.status !== 'active') {
          await sessionStore.revokeSession(session.id, now, 'adminRevoked');
          throw new AppError({
            code: ERROR_CODES.ACCOUNT_INACTIVE,
            message: 'Account is inactive. Contact the platform administrator.',
            statusCode: 401,
          });
        }
        liveIdentity = {
          actorType: 'platformAdmin',
          actorId: admin.id,
          firmId: null,
          authzVersion: admin.authzVersion,
          mustResetPassword: admin.mustResetPassword,
          adminName: admin.adminName,
          mfaEnabled: admin.mfaEnabled,
        };
      }

      const newSessionId = new mongoose.Types.ObjectId().toHexString();
      const preservedExpiresAt = session.expiresAt;
      const nextIdleExpiresAt = new Date(
        Math.min(now.getTime() + idleTtlMs, preservedExpiresAt.getTime()),
      );
      const refreshMaxAgeMs = Math.max(0, preservedExpiresAt.getTime() - now.getTime());

      const { accessToken, refreshToken } = buildTokensForIdentity(
        liveIdentity,
        newSessionId,
        jwtConfig,
      );

      await sessionStore.revokeSession(session.id, now, 'rotated', newSessionId);
      await sessionStore.createSession({
        id: newSessionId,
        actorType: liveIdentity.actorType,
        actorId: liveIdentity.actorId,
        firmId: liveIdentity.actorType === 'firmUser' ? liveIdentity.firmId : null,
        familyId: session.familyId,
        refreshTokenHash: hashOpaqueToken(refreshToken),
        lastActivityAt: now,
        idleExpiresAt: nextIdleExpiresAt,
        expiresAt: preservedExpiresAt,
      });

      return {
        sessionId: newSessionId,
        accessToken,
        refreshToken,
        csrfToken: generateCsrfToken(),
        refreshMaxAgeMs,
        actor: {
          ...liveIdentity,
          sessionId: newSessionId,
        },
      };
    },

    async logoutSession(input: {
      actorType: SessionActorType;
      rawRefreshToken?: string | null;
      sessionId?: string | null;
    }): Promise<void> {
      const now = nowFn();
      let targetSessionId: string | null = null;
      let expectedActorId: string | null = null;
      let expectedFirmId: string | null | undefined;

      if (input.rawRefreshToken) {
        try {
          const claims =
            input.actorType === 'firmUser'
              ? verifyFirmRefreshToken(input.rawRefreshToken, jwtConfig)
              : verifyPlatformRefreshToken(input.rawRefreshToken, jwtConfig);
          targetSessionId = claims.sid;
          expectedActorId = claims.sub;
          expectedFirmId = claims.firmId;
        } catch {
          targetSessionId = null;
        }
      }

      if (!targetSessionId && input.sessionId && isValidObjectIdHex(input.sessionId)) {
        targetSessionId = input.sessionId;
      }

      if (!targetSessionId) {
        return;
      }

      const session = await sessionStore.findSessionById(targetSessionId);
      if (!session || session.actorType !== input.actorType || session.revokedAt !== null) {
        return;
      }
      if (
        expectedActorId !== null &&
        (session.actorId !== expectedActorId || session.firmId !== expectedFirmId)
      ) {
        return;
      }
      await sessionStore.revokeSession(session.id, now, 'logout');
    },

    async revokeAllActorSessions(input: {
      actorType: SessionActorType;
      actorId: string;
      firmId: string | null;
      reason: SessionRevocationReason;
    }): Promise<number> {
      assertSessionScope(input.actorType, input.firmId);
      return sessionStore.revokeAllActiveSessionsForActor(
        input.actorType,
        input.actorId,
        input.firmId,
        nowFn(),
        input.reason,
      );
    },

    async getCurrentActor(auth: AuthenticatedRequestContext): Promise<PublicAuthActor> {
      if (auth.actorType === 'firmUser') {
        const firm = await identityStore.findFirmById(auth.firmId);
        if (firm && firm.id !== auth.firmId) {
          throw AppError.unauthorized('Session is invalid or has expired');
        }
        if (!firm || firm.status !== 'active') {
          throw AppError.forbidden(
            'Firm workspace is suspended or unavailable.',
            ERROR_CODES.FIRM_SUSPENDED,
          );
        }
        const user = await identityStore.findFirmUserById(firm.id, auth.actorId);
        if (user && (user.firmId !== auth.firmId || user.id !== auth.actorId)) {
          throw AppError.unauthorized('Session is invalid or has expired');
        }
        if (!user || user.status !== 'active') {
          throw new AppError({
            code: ERROR_CODES.ACCOUNT_INACTIVE,
            message: 'Account is inactive. Contact your firm administrator.',
            statusCode: 401,
          });
        }
        return {
          actorType: 'firmUser',
          actorId: user.id,
          sessionId: auth.sessionId,
          firmId: firm.id,
          firmCode: firm.firmCode,
          firmDisplayName: firm.displayName,
          userType: user.userType,
          roleTemplateId: user.roleTemplateId,
          authzVersion: user.authzVersion,
          mustResetPassword: user.mustResetPassword,
          fullName: user.fullName,
        };
      }

      const admin = await identityStore.findPlatformAdminById(auth.actorId);
      if (admin && admin.id !== auth.actorId) {
        throw AppError.unauthorized('Session is invalid or has expired');
      }
      if (!admin || admin.status !== 'active') {
        throw new AppError({
          code: ERROR_CODES.ACCOUNT_INACTIVE,
          message: 'Account is inactive. Contact the platform administrator.',
          statusCode: 401,
        });
      }
      return {
        actorType: 'platformAdmin',
        actorId: admin.id,
        sessionId: auth.sessionId,
        firmId: null,
        authzVersion: admin.authzVersion,
        mustResetPassword: admin.mustResetPassword,
        adminName: admin.adminName,
        mfaEnabled: admin.mfaEnabled,
      };
    },

    createLivePrincipalVerifier(): LivePrincipalVerifier {
      return async (claims) => {
        const now = nowFn();
        const session = await sessionStore.findSessionById(claims.sessionId);

        if (
          !session ||
          session.revokedAt !== null ||
          session.actorType !== claims.actorType ||
          session.actorId !== claims.actorId ||
          session.firmId !== claims.firmId ||
          now.getTime() >= session.expiresAt.getTime() ||
          now.getTime() >= session.idleExpiresAt.getTime()
        ) {
          throw AppError.unauthorized('Session is invalid or has expired');
        }

        if (claims.actorType === 'firmUser') {
          const firm = await identityStore.findFirmById(claims.firmId);
          if (firm && firm.id !== claims.firmId) {
            throw AppError.unauthorized('Session is invalid or has expired');
          }
          if (!firm || firm.status !== 'active') {
            throw AppError.forbidden(
              'Firm workspace is suspended or unavailable.',
              ERROR_CODES.FIRM_SUSPENDED,
            );
          }
          const user = await identityStore.findFirmUserById(firm.id, claims.actorId);
          if (user && (user.firmId !== claims.firmId || user.id !== claims.actorId)) {
            throw AppError.unauthorized('Session is invalid or has expired');
          }
          if (!user || user.status !== 'active') {
            throw new AppError({
              code: ERROR_CODES.ACCOUNT_INACTIVE,
              message: 'Account is inactive. Contact your firm administrator.',
              statusCode: 401,
            });
          }
          if (user.authzVersion !== claims.authzVersion) {
            throw AppError.unauthorized('Session permissions are stale; please refresh session');
          }
          return;
        }

        const admin = await identityStore.findPlatformAdminById(claims.actorId);
        if (admin && admin.id !== claims.actorId) {
          throw AppError.unauthorized('Session is invalid or has expired');
        }
        if (!admin || admin.status !== 'active') {
          throw new AppError({
            code: ERROR_CODES.ACCOUNT_INACTIVE,
            message: 'Account is inactive. Contact the platform administrator.',
            statusCode: 401,
          });
        }
        if (admin.authzVersion !== claims.authzVersion) {
          throw AppError.unauthorized('Session permissions are stale; please refresh session');
        }
      };
    },
  };
}
