import { type AccountStatus, type FirmStatus, type UserType } from '@/constants/enums.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import { UserModel } from '@/models/access/user.model.js';
import { PlatformAdminModel } from '@/models/platform/platformAdmin.model.js';
import { PlatformFirmModel } from '@/models/platform/platformFirm.model.js';
import { AppError } from '@/utils/appError.js';
import {
  constantTimeHexEqual,
  type DetectedLoginIdentifier,
  detectLoginIdentifierType,
  generateOpaqueToken,
  hashOpaqueToken,
  normalizeEmail,
  normalizeFirmCode,
} from '@/utils/identity.js';
import { toObjectId } from '@/utils/mongooseConventions.js';
import {
  DEFAULT_BCRYPT_ROUNDS,
  hashPassword,
  verifyPassword,
  verifyPasswordAgainstDummy,
} from '@/utils/password.js';

export interface AuthLockoutConfig {
  maxFailedAttempts: number;
  lockoutDurationMs: number;
  resetTokenTtlMs: number;
  inviteTokenTtlMs: number;
}

export const DEFAULT_AUTH_LOCKOUT_CONFIG: Readonly<AuthLockoutConfig> = {
  maxFailedAttempts: 5,
  lockoutDurationMs: 15 * 60 * 1000,
  resetTokenTtlMs: 30 * 60 * 1000,
  inviteTokenTtlMs: 48 * 60 * 60 * 1000,
};

export interface FirmSummaryRecord {
  id: string;
  firmCode: string;
  shortCode: string;
  displayName: string;
  status: FirmStatus;
}

export interface FirmUserAuthRecord {
  id: string;
  firmId: string;
  userType: UserType;
  fullName: string;
  normalizedEmail: string | null;
  normalizedMobile: string | null;
  passwordHash: string;
  roleTemplateId: string;
  status: AccountStatus;
  authzVersion: number;
  mustResetPassword: boolean;
  failedLoginAttempts: number;
  lockoutUntil: Date | null;
  resetTokenHash: string | null;
  resetTokenExpiresAt: Date | null;
  inviteTokenHash: string | null;
  inviteTokenExpiresAt: Date | null;
  lastLoginAt: Date | null;
}

export interface PlatformAdminAuthRecord {
  id: string;
  adminName: string;
  normalizedEmail: string;
  passwordHash: string;
  mfaEnabled: boolean;
  status: AccountStatus;
  authzVersion: number;
  mustResetPassword: boolean;
  failedLoginAttempts: number;
  lockoutUntil: Date | null;
  resetTokenHash: string | null;
  resetTokenExpiresAt: Date | null;
  inviteTokenHash: string | null;
  inviteTokenExpiresAt: Date | null;
  lastLoginAt: Date | null;
}

export interface AuthenticatedFirmIdentity {
  actorType: 'firmUser';
  actorId: string;
  firmId: string;
  firmCode: string;
  firmDisplayName: string;
  userType: UserType;
  roleTemplateId: string;
  authzVersion: number;
  mustResetPassword: boolean;
  fullName: string;
}

export interface AuthenticatedPlatformAdminIdentity {
  actorType: 'platformAdmin';
  actorId: string;
  firmId: null;
  authzVersion: number;
  mustResetPassword: boolean;
  adminName: string;
  mfaEnabled: boolean;
}

export type AuthActorType = 'firmUser' | 'platformAdmin';

export interface AuthTokenDeliveryPayload {
  actorType: AuthActorType;
  actorId: string;
  firmId: string | null;
  firmCode: string | null;
  recipientEmail: string | null;
  recipientMobile: string | null;
  rawToken: string;
  expiresAt: Date;
}

/**
 * Clean abstraction for delivering reset/invite tokens without coupling to any
 * external Email/SMS/WhatsApp provider (OOS-07).
 */
export interface AuthTokenDeliveryPort {
  deliverResetToken(payload: AuthTokenDeliveryPayload): Promise<void>;
  deliverInviteToken(payload: AuthTokenDeliveryPayload): Promise<void>;
}

export interface AuthIdentityStore {
  findFirmByCode(firmCode: string): Promise<FirmSummaryRecord | null>;
  findFirmById(firmId: string): Promise<FirmSummaryRecord | null>;
  findFirmUserByIdentifier(
    firmId: string,
    identifier: DetectedLoginIdentifier,
  ): Promise<FirmUserAuthRecord | null>;
  findFirmUserById(firmId: string, userId: string): Promise<FirmUserAuthRecord | null>;
  findFirmUserByResetTokenHash(
    firmId: string,
    tokenHash: string,
    now: Date,
  ): Promise<FirmUserAuthRecord | null>;
  findFirmUserByInviteTokenHash(
    firmId: string,
    tokenHash: string,
    now: Date,
  ): Promise<FirmUserAuthRecord | null>;

  findPlatformAdminByEmail(normalizedEmail: string): Promise<PlatformAdminAuthRecord | null>;
  findPlatformAdminById(adminId: string): Promise<PlatformAdminAuthRecord | null>;
  findPlatformAdminByResetTokenHash(
    tokenHash: string,
    now: Date,
  ): Promise<PlatformAdminAuthRecord | null>;
  findPlatformAdminByInviteTokenHash(
    tokenHash: string,
    now: Date,
  ): Promise<PlatformAdminAuthRecord | null>;

  recordFailedAttempt(
    actorType: AuthActorType,
    actorId: string,
    firmId: string | null,
    nextAttempts: number,
    lockoutUntil: Date | null,
  ): Promise<void>;
  recordSuccessfulLogin(
    actorType: AuthActorType,
    actorId: string,
    firmId: string | null,
    loginAt: Date,
  ): Promise<void>;
  setResetToken(
    actorType: AuthActorType,
    actorId: string,
    firmId: string | null,
    tokenHash: string,
    expiresAt: Date,
  ): Promise<void>;
  setInviteToken(
    actorType: AuthActorType,
    actorId: string,
    firmId: string | null,
    tokenHash: string,
    expiresAt: Date,
  ): Promise<void>;
  consumeResetTokenAndUpdatePassword(
    actorType: AuthActorType,
    actorId: string,
    firmId: string | null,
    expectedTokenHash: string,
    newPasswordHash: string,
    now: Date,
  ): Promise<boolean>;
  consumeInviteTokenAndActivate(
    actorType: AuthActorType,
    actorId: string,
    firmId: string | null,
    expectedTokenHash: string,
    newPasswordHash: string,
    now: Date,
  ): Promise<boolean>;
  updatePassword(
    actorType: AuthActorType,
    actorId: string,
    firmId: string | null,
    newPasswordHash: string,
  ): Promise<void>;
}

const AUTH_SECRET_PROJECTION = '+passwordHash +resetTokenHash +inviteTokenHash';

function mapFirmUserDoc(doc: {
  _id: { toString(): string };
  firmId: { toString(): string };
  userType: UserType;
  fullName: string;
  normalizedEmail: string | null;
  normalizedMobile: string | null;
  passwordHash: string;
  roleTemplateId: { toString(): string };
  status: AccountStatus;
  authzVersion: number;
  mustResetPassword: boolean;
  failedLoginAttempts: number;
  lockoutUntil: Date | null;
  resetTokenHash: string | null;
  resetTokenExpiresAt: Date | null;
  inviteTokenHash: string | null;
  inviteTokenExpiresAt: Date | null;
  lastLoginAt: Date | null;
}): FirmUserAuthRecord {
  return {
    id: doc._id.toString(),
    firmId: doc.firmId.toString(),
    userType: doc.userType,
    fullName: doc.fullName,
    normalizedEmail: doc.normalizedEmail,
    normalizedMobile: doc.normalizedMobile,
    passwordHash: doc.passwordHash,
    roleTemplateId: doc.roleTemplateId.toString(),
    status: doc.status,
    authzVersion: doc.authzVersion,
    mustResetPassword: doc.mustResetPassword,
    failedLoginAttempts: doc.failedLoginAttempts,
    lockoutUntil: doc.lockoutUntil,
    resetTokenHash: doc.resetTokenHash,
    resetTokenExpiresAt: doc.resetTokenExpiresAt,
    inviteTokenHash: doc.inviteTokenHash,
    inviteTokenExpiresAt: doc.inviteTokenExpiresAt,
    lastLoginAt: doc.lastLoginAt,
  };
}

function mapPlatformAdminDoc(doc: {
  _id: { toString(): string };
  adminName: string;
  normalizedEmail: string;
  passwordHash: string;
  mfaEnabled: boolean;
  status: AccountStatus;
  authzVersion: number;
  mustResetPassword: boolean;
  failedLoginAttempts: number;
  lockoutUntil: Date | null;
  resetTokenHash: string | null;
  resetTokenExpiresAt: Date | null;
  inviteTokenHash: string | null;
  inviteTokenExpiresAt: Date | null;
  lastLoginAt: Date | null;
}): PlatformAdminAuthRecord {
  return {
    id: doc._id.toString(),
    adminName: doc.adminName,
    normalizedEmail: doc.normalizedEmail,
    passwordHash: doc.passwordHash,
    mfaEnabled: doc.mfaEnabled,
    status: doc.status,
    authzVersion: doc.authzVersion,
    mustResetPassword: doc.mustResetPassword,
    failedLoginAttempts: doc.failedLoginAttempts,
    lockoutUntil: doc.lockoutUntil,
    resetTokenHash: doc.resetTokenHash,
    resetTokenExpiresAt: doc.resetTokenExpiresAt,
    inviteTokenHash: doc.inviteTokenHash,
    inviteTokenExpiresAt: doc.inviteTokenExpiresAt,
    lastLoginAt: doc.lastLoginAt,
  };
}

function assertActorTenantScope(actorType: AuthActorType, firmId: string | null): void {
  if (actorType === 'firmUser' && !firmId) {
    throw AppError.forbidden(
      'firmId is required for firmUser credential operations',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }
  if (actorType === 'platformAdmin' && firmId !== null) {
    throw AppError.forbidden(
      'firmId must be null for platformAdmin credential operations',
      ERROR_CODES.TENANT_ISOLATION_VIOLATION,
    );
  }
}

/**
 * Concrete Mongoose-backed `AuthIdentityStore`. Always scopes `UserModel`
 * operations strictly by `firmId` and explicitly selects hidden hash fields
 * only inside internal authentication lookups.
 */
export function createMongooseAuthIdentityStore(): AuthIdentityStore {
  return {
    async findFirmByCode(firmCode) {
      const doc = await PlatformFirmModel.findOne({ firmCode }).lean().exec();
      if (!doc) return null;
      return {
        id: doc._id.toString(),
        firmCode: doc.firmCode,
        shortCode: doc.shortCode,
        displayName: doc.displayName,
        status: doc.status,
      };
    },

    async findFirmById(firmId) {
      const doc = await PlatformFirmModel.findById(toObjectId(firmId, 'firmId')).lean().exec();
      if (!doc) return null;
      return {
        id: doc._id.toString(),
        firmCode: doc.firmCode,
        shortCode: doc.shortCode,
        displayName: doc.displayName,
        status: doc.status,
      };
    },

    async findFirmUserByIdentifier(firmId, identifier) {
      const filter =
        identifier.kind === 'email'
          ? { firmId: toObjectId(firmId, 'firmId'), normalizedEmail: identifier.normalized }
          : { firmId: toObjectId(firmId, 'firmId'), normalizedMobile: identifier.normalized };
      const doc = await UserModel.findOne(filter).select(AUTH_SECRET_PROJECTION).lean().exec();
      return doc ? mapFirmUserDoc(doc) : null;
    },

    async findFirmUserById(firmId, userId) {
      const doc = await UserModel.findOne({
        _id: toObjectId(userId, 'userId'),
        firmId: toObjectId(firmId, 'firmId'),
      })
        .select(AUTH_SECRET_PROJECTION)
        .lean()
        .exec();
      return doc ? mapFirmUserDoc(doc) : null;
    },

    async findFirmUserByResetTokenHash(firmId, tokenHash, now) {
      const doc = await UserModel.findOne({
        firmId: toObjectId(firmId, 'firmId'),
        resetTokenHash: tokenHash,
        resetTokenExpiresAt: { $gt: now },
      })
        .select(AUTH_SECRET_PROJECTION)
        .lean()
        .exec();
      return doc ? mapFirmUserDoc(doc) : null;
    },

    async findFirmUserByInviteTokenHash(firmId, tokenHash, now) {
      const doc = await UserModel.findOne({
        firmId: toObjectId(firmId, 'firmId'),
        inviteTokenHash: tokenHash,
        inviteTokenExpiresAt: { $gt: now },
      })
        .select(AUTH_SECRET_PROJECTION)
        .lean()
        .exec();
      return doc ? mapFirmUserDoc(doc) : null;
    },

    async findPlatformAdminByEmail(normalizedEmail) {
      const doc = await PlatformAdminModel.findOne({ normalizedEmail })
        .select(AUTH_SECRET_PROJECTION)
        .lean()
        .exec();
      return doc ? mapPlatformAdminDoc(doc) : null;
    },

    async findPlatformAdminById(adminId) {
      const doc = await PlatformAdminModel.findById(toObjectId(adminId, 'adminId'))
        .select(AUTH_SECRET_PROJECTION)
        .lean()
        .exec();
      return doc ? mapPlatformAdminDoc(doc) : null;
    },

    async findPlatformAdminByResetTokenHash(tokenHash, now) {
      const doc = await PlatformAdminModel.findOne({
        resetTokenHash: tokenHash,
        resetTokenExpiresAt: { $gt: now },
      })
        .select(AUTH_SECRET_PROJECTION)
        .lean()
        .exec();
      return doc ? mapPlatformAdminDoc(doc) : null;
    },

    async findPlatformAdminByInviteTokenHash(tokenHash, now) {
      const doc = await PlatformAdminModel.findOne({
        inviteTokenHash: tokenHash,
        inviteTokenExpiresAt: { $gt: now },
      })
        .select(AUTH_SECRET_PROJECTION)
        .lean()
        .exec();
      return doc ? mapPlatformAdminDoc(doc) : null;
    },

    async recordFailedAttempt(actorType, actorId, firmId, nextAttempts, lockoutUntil) {
      assertActorTenantScope(actorType, firmId);
      const update = { $set: { failedLoginAttempts: nextAttempts, lockoutUntil } };
      if (actorType === 'firmUser') {
        await UserModel.updateOne(
          { _id: toObjectId(actorId, 'userId'), firmId: toObjectId(firmId!, 'firmId') },
          update,
        ).exec();
      } else {
        await PlatformAdminModel.updateOne({ _id: toObjectId(actorId, 'adminId') }, update).exec();
      }
    },

    async recordSuccessfulLogin(actorType, actorId, firmId, loginAt) {
      assertActorTenantScope(actorType, firmId);
      const update = {
        $set: { failedLoginAttempts: 0, lockoutUntil: null, lastLoginAt: loginAt },
      };
      if (actorType === 'firmUser') {
        await UserModel.updateOne(
          { _id: toObjectId(actorId, 'userId'), firmId: toObjectId(firmId!, 'firmId') },
          update,
        ).exec();
      } else {
        await PlatformAdminModel.updateOne({ _id: toObjectId(actorId, 'adminId') }, update).exec();
      }
    },

    async setResetToken(actorType, actorId, firmId, tokenHash, expiresAt) {
      assertActorTenantScope(actorType, firmId);
      const update = { $set: { resetTokenHash: tokenHash, resetTokenExpiresAt: expiresAt } };
      if (actorType === 'firmUser') {
        await UserModel.updateOne(
          { _id: toObjectId(actorId, 'userId'), firmId: toObjectId(firmId!, 'firmId') },
          update,
        ).exec();
      } else {
        await PlatformAdminModel.updateOne({ _id: toObjectId(actorId, 'adminId') }, update).exec();
      }
    },

    async setInviteToken(actorType, actorId, firmId, tokenHash, expiresAt) {
      assertActorTenantScope(actorType, firmId);
      const update = { $set: { inviteTokenHash: tokenHash, inviteTokenExpiresAt: expiresAt } };
      if (actorType === 'firmUser') {
        await UserModel.updateOne(
          { _id: toObjectId(actorId, 'userId'), firmId: toObjectId(firmId!, 'firmId') },
          update,
        ).exec();
      } else {
        await PlatformAdminModel.updateOne({ _id: toObjectId(actorId, 'adminId') }, update).exec();
      }
    },

    async consumeResetTokenAndUpdatePassword(
      actorType,
      actorId,
      firmId,
      expectedTokenHash,
      newPasswordHash,
      now,
    ) {
      assertActorTenantScope(actorType, firmId);
      const update = {
        $set: {
          passwordHash: newPasswordHash,
          resetTokenHash: null,
          resetTokenExpiresAt: null,
          failedLoginAttempts: 0,
          lockoutUntil: null,
          mustResetPassword: false,
        },
        $inc: { authzVersion: 1 },
      };

      if (actorType === 'firmUser') {
        const res = await UserModel.updateOne(
          {
            _id: toObjectId(actorId, 'userId'),
            firmId: toObjectId(firmId!, 'firmId'),
            resetTokenHash: expectedTokenHash,
            resetTokenExpiresAt: { $gt: now },
          },
          update,
        ).exec();
        return res.modifiedCount === 1;
      }

      const res = await PlatformAdminModel.updateOne(
        {
          _id: toObjectId(actorId, 'adminId'),
          resetTokenHash: expectedTokenHash,
          resetTokenExpiresAt: { $gt: now },
        },
        update,
      ).exec();
      return res.modifiedCount === 1;
    },

    async consumeInviteTokenAndActivate(
      actorType,
      actorId,
      firmId,
      expectedTokenHash,
      newPasswordHash,
      now,
    ) {
      assertActorTenantScope(actorType, firmId);
      const update = {
        $set: {
          passwordHash: newPasswordHash,
          status: 'active',
          inviteTokenHash: null,
          inviteTokenExpiresAt: null,
          failedLoginAttempts: 0,
          lockoutUntil: null,
          mustResetPassword: false,
        },
        $inc: { authzVersion: 1 },
      };

      if (actorType === 'firmUser') {
        const res = await UserModel.updateOne(
          {
            _id: toObjectId(actorId, 'userId'),
            firmId: toObjectId(firmId!, 'firmId'),
            inviteTokenHash: expectedTokenHash,
            inviteTokenExpiresAt: { $gt: now },
          },
          update,
        ).exec();
        return res.modifiedCount === 1;
      }

      const res = await PlatformAdminModel.updateOne(
        {
          _id: toObjectId(actorId, 'adminId'),
          inviteTokenHash: expectedTokenHash,
          inviteTokenExpiresAt: { $gt: now },
        },
        update,
      ).exec();
      return res.modifiedCount === 1;
    },

    async updatePassword(actorType, actorId, firmId, newPasswordHash) {
      assertActorTenantScope(actorType, firmId);
      const update = {
        $set: {
          passwordHash: newPasswordHash,
          mustResetPassword: false,
          resetTokenHash: null,
          resetTokenExpiresAt: null,
        },
        $inc: { authzVersion: 1 },
      };

      if (actorType === 'firmUser') {
        await UserModel.updateOne(
          { _id: toObjectId(actorId, 'userId'), firmId: toObjectId(firmId!, 'firmId') },
          update,
        ).exec();
      } else {
        await PlatformAdminModel.updateOne({ _id: toObjectId(actorId, 'adminId') }, update).exec();
      }
    },
  };
}

export interface CredentialsInvalidatedEvent {
  actorType: AuthActorType;
  actorId: string;
  firmId: string | null;
  reason: 'passwordReset' | 'passwordChanged';
}

export interface CreateAuthCredentialsServiceOptions {
  store: AuthIdentityStore;
  tokenDelivery?: AuthTokenDeliveryPort;
  onCredentialsInvalidated?: (event: CredentialsInvalidatedEvent) => Promise<void>;
  lockout?: Partial<AuthLockoutConfig>;
  bcryptRounds?: number;
  now?: () => Date;
}

function assertActorFirmCodeConsistency(actorType: AuthActorType, firmCode?: string): void {
  if (actorType === 'firmUser' && !firmCode) {
    throw AppError.validationError('firmCode is required for firmUser');
  }
  if (actorType === 'platformAdmin' && firmCode !== undefined) {
    throw AppError.validationError('firmCode must not be supplied for platformAdmin');
  }
}

export function createAuthCredentialsService(options: CreateAuthCredentialsServiceOptions) {
  const { store, tokenDelivery, onCredentialsInvalidated } = options;
  const lockout: AuthLockoutConfig = {
    ...DEFAULT_AUTH_LOCKOUT_CONFIG,
    ...options.lockout,
  };
  const bcryptRounds = options.bcryptRounds ?? DEFAULT_BCRYPT_ROUNDS;
  const nowFn = options.now ?? (() => new Date());

  return {
    async verifyFirmUserLogin(input: {
      firmCode: string;
      identifier: string;
      password: string;
    }): Promise<AuthenticatedFirmIdentity> {
      const normalizedFirmCode = normalizeFirmCode(input.firmCode);
      const detected = detectLoginIdentifierType(input.identifier);
      const now = nowFn();

      const firm = await store.findFirmByCode(normalizedFirmCode);
      if (!firm) {
        await verifyPasswordAgainstDummy(input.password);
        throw AppError.unauthorized('Invalid credentials');
      }

      const user = await store.findFirmUserByIdentifier(firm.id, detected);
      if (!user || user.firmId !== firm.id) {
        await verifyPasswordAgainstDummy(input.password);
        throw AppError.unauthorized('Invalid credentials');
      }

      if (user.lockoutUntil && user.lockoutUntil.getTime() > now.getTime()) {
        await verifyPasswordAgainstDummy(input.password);
        throw AppError.rateLimited(
          'Account temporarily locked due to repeated failed login attempts. Try again later.',
        );
      }

      const passwordOk = await verifyPassword(input.password, user.passwordHash);
      if (!passwordOk) {
        if (user.status === 'active') {
          const nextAttempts = user.failedLoginAttempts + 1;
          const nextLockout =
            nextAttempts >= lockout.maxFailedAttempts
              ? new Date(now.getTime() + lockout.lockoutDurationMs)
              : null;
          await store.recordFailedAttempt('firmUser', user.id, firm.id, nextAttempts, nextLockout);
        }
        throw AppError.unauthorized('Invalid credentials');
      }

      if (firm.status !== 'active') {
        throw AppError.forbidden(
          'Firm workspace is suspended or unavailable.',
          ERROR_CODES.FIRM_SUSPENDED,
        );
      }

      if (user.status !== 'active') {
        throw new AppError({
          code: ERROR_CODES.ACCOUNT_INACTIVE,
          message: 'Account is inactive. Contact your firm administrator.',
          statusCode: 401,
        });
      }

      await store.recordSuccessfulLogin('firmUser', user.id, firm.id, now);

      return {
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
    },

    async verifyPlatformAdminLogin(input: {
      email: string;
      password: string;
    }): Promise<AuthenticatedPlatformAdminIdentity> {
      const normalizedEmail = normalizeEmail(input.email);
      const now = nowFn();

      const admin = await store.findPlatformAdminByEmail(normalizedEmail);
      if (!admin) {
        await verifyPasswordAgainstDummy(input.password);
        throw AppError.unauthorized('Invalid credentials');
      }

      if (admin.lockoutUntil && admin.lockoutUntil.getTime() > now.getTime()) {
        await verifyPasswordAgainstDummy(input.password);
        throw AppError.rateLimited(
          'Account temporarily locked due to repeated failed login attempts. Try again later.',
        );
      }

      const passwordOk = await verifyPassword(input.password, admin.passwordHash);
      if (!passwordOk) {
        if (admin.status === 'active') {
          const nextAttempts = admin.failedLoginAttempts + 1;
          const nextLockout =
            nextAttempts >= lockout.maxFailedAttempts
              ? new Date(now.getTime() + lockout.lockoutDurationMs)
              : null;
          await store.recordFailedAttempt(
            'platformAdmin',
            admin.id,
            null,
            nextAttempts,
            nextLockout,
          );
        }
        throw AppError.unauthorized('Invalid credentials');
      }

      if (admin.status !== 'active') {
        throw new AppError({
          code: ERROR_CODES.ACCOUNT_INACTIVE,
          message: 'Account is inactive. Contact the platform administrator.',
          statusCode: 401,
        });
      }

      await store.recordSuccessfulLogin('platformAdmin', admin.id, null, now);

      return {
        actorType: 'platformAdmin',
        actorId: admin.id,
        firmId: null,
        authzVersion: admin.authzVersion,
        mustResetPassword: admin.mustResetPassword,
        adminName: admin.adminName,
        mfaEnabled: admin.mfaEnabled,
      };
    },

    async requestPasswordReset(input: {
      actorType: AuthActorType;
      firmCode?: string | undefined;
      identifier: string;
    }): Promise<{ accepted: true }> {
      assertActorFirmCodeConsistency(input.actorType, input.firmCode);
      const now = nowFn();
      const expiresAt = new Date(now.getTime() + lockout.resetTokenTtlMs);

      if (input.actorType === 'firmUser') {
        const normalizedFirmCode = normalizeFirmCode(input.firmCode!);
        const detected = detectLoginIdentifierType(input.identifier);
        const firm = await store.findFirmByCode(normalizedFirmCode);
        if (!firm || firm.status !== 'active') {
          return { accepted: true };
        }
        const user = await store.findFirmUserByIdentifier(firm.id, detected);
        if (!user || user.firmId !== firm.id || user.status === 'inactive') {
          return { accepted: true };
        }
        const { rawToken, tokenHash } = generateOpaqueToken(32);
        await store.setResetToken('firmUser', user.id, firm.id, tokenHash, expiresAt);
        await tokenDelivery?.deliverResetToken({
          actorType: 'firmUser',
          actorId: user.id,
          firmId: firm.id,
          firmCode: firm.firmCode,
          recipientEmail: user.normalizedEmail,
          recipientMobile: user.normalizedMobile,
          rawToken,
          expiresAt,
        });
        return { accepted: true };
      }

      const normalizedEmail = normalizeEmail(input.identifier);
      const admin = await store.findPlatformAdminByEmail(normalizedEmail);
      if (!admin || admin.status === 'inactive') {
        return { accepted: true };
      }
      const { rawToken, tokenHash } = generateOpaqueToken(32);
      await store.setResetToken('platformAdmin', admin.id, null, tokenHash, expiresAt);
      await tokenDelivery?.deliverResetToken({
        actorType: 'platformAdmin',
        actorId: admin.id,
        firmId: null,
        firmCode: null,
        recipientEmail: admin.normalizedEmail,
        recipientMobile: null,
        rawToken,
        expiresAt,
      });
      return { accepted: true };
    },

    async confirmPasswordReset(input: {
      actorType: AuthActorType;
      firmCode?: string | undefined;
      token: string;
      newPassword: string;
    }): Promise<{ reset: true }> {
      assertActorFirmCodeConsistency(input.actorType, input.firmCode);
      const now = nowFn();
      const tokenHash = hashOpaqueToken(input.token);
      const newPasswordHash = await hashPassword(input.newPassword, bcryptRounds);

      if (input.actorType === 'firmUser') {
        const normalizedFirmCode = normalizeFirmCode(input.firmCode!);
        const firm = await store.findFirmByCode(normalizedFirmCode);
        if (!firm) {
          throw AppError.unauthorized('Invalid or expired reset token');
        }
        const user = await store.findFirmUserByResetTokenHash(firm.id, tokenHash, now);
        if (
          !user ||
          user.firmId !== firm.id ||
          !user.resetTokenHash ||
          !constantTimeHexEqual(user.resetTokenHash, tokenHash)
        ) {
          throw AppError.unauthorized('Invalid or expired reset token');
        }
        const consumed = await store.consumeResetTokenAndUpdatePassword(
          'firmUser',
          user.id,
          firm.id,
          tokenHash,
          newPasswordHash,
          now,
        );
        if (!consumed) {
          throw AppError.unauthorized('Invalid or expired reset token');
        }
        await onCredentialsInvalidated?.({
          actorType: 'firmUser',
          actorId: user.id,
          firmId: firm.id,
          reason: 'passwordReset',
        });
        return { reset: true };
      }

      const admin = await store.findPlatformAdminByResetTokenHash(tokenHash, now);
      if (
        !admin ||
        !admin.resetTokenHash ||
        !constantTimeHexEqual(admin.resetTokenHash, tokenHash)
      ) {
        throw AppError.unauthorized('Invalid or expired reset token');
      }
      const consumed = await store.consumeResetTokenAndUpdatePassword(
        'platformAdmin',
        admin.id,
        null,
        tokenHash,
        newPasswordHash,
        now,
      );
      if (!consumed) {
        throw AppError.unauthorized('Invalid or expired reset token');
      }
      await onCredentialsInvalidated?.({
        actorType: 'platformAdmin',
        actorId: admin.id,
        firmId: null,
        reason: 'passwordReset',
      });
      return { reset: true };
    },

    async issueInviteToken(input: {
      actorType: AuthActorType;
      firmId: string | null;
      firmCode?: string | null;
      actorId: string;
    }): Promise<{ issued: true; expiresAt: string }> {
      assertActorTenantScope(input.actorType, input.firmId);
      const now = nowFn();
      const expiresAt = new Date(now.getTime() + lockout.inviteTokenTtlMs);

      if (input.actorType === 'firmUser') {
        const user = await store.findFirmUserById(input.firmId!, input.actorId);
        if (!user || user.firmId !== input.firmId) {
          throw AppError.notFound('User not found');
        }
        const { rawToken, tokenHash } = generateOpaqueToken(32);
        await store.setInviteToken('firmUser', user.id, user.firmId, tokenHash, expiresAt);
        await tokenDelivery?.deliverInviteToken({
          actorType: 'firmUser',
          actorId: user.id,
          firmId: user.firmId,
          firmCode: input.firmCode ?? null,
          recipientEmail: user.normalizedEmail,
          recipientMobile: user.normalizedMobile,
          rawToken,
          expiresAt,
        });
        return { issued: true, expiresAt: expiresAt.toISOString() };
      }

      const admin = await store.findPlatformAdminById(input.actorId);
      if (!admin) {
        throw AppError.notFound('Platform admin not found');
      }
      const { rawToken, tokenHash } = generateOpaqueToken(32);
      await store.setInviteToken('platformAdmin', admin.id, null, tokenHash, expiresAt);
      await tokenDelivery?.deliverInviteToken({
        actorType: 'platformAdmin',
        actorId: admin.id,
        firmId: null,
        firmCode: null,
        recipientEmail: admin.normalizedEmail,
        recipientMobile: null,
        rawToken,
        expiresAt,
      });
      return { issued: true, expiresAt: expiresAt.toISOString() };
    },

    async acceptInvite(input: {
      actorType: AuthActorType;
      firmCode?: string | undefined;
      token: string;
      newPassword: string;
    }): Promise<{ accepted: true }> {
      assertActorFirmCodeConsistency(input.actorType, input.firmCode);
      const now = nowFn();
      const tokenHash = hashOpaqueToken(input.token);
      const newPasswordHash = await hashPassword(input.newPassword, bcryptRounds);

      if (input.actorType === 'firmUser') {
        const normalizedFirmCode = normalizeFirmCode(input.firmCode!);
        const firm = await store.findFirmByCode(normalizedFirmCode);
        if (!firm) {
          throw AppError.unauthorized('Invalid or expired invite token');
        }
        const user = await store.findFirmUserByInviteTokenHash(firm.id, tokenHash, now);
        if (
          !user ||
          user.firmId !== firm.id ||
          !user.inviteTokenHash ||
          !constantTimeHexEqual(user.inviteTokenHash, tokenHash)
        ) {
          throw AppError.unauthorized('Invalid or expired invite token');
        }
        const consumed = await store.consumeInviteTokenAndActivate(
          'firmUser',
          user.id,
          firm.id,
          tokenHash,
          newPasswordHash,
          now,
        );
        if (!consumed) {
          throw AppError.unauthorized('Invalid or expired invite token');
        }
        return { accepted: true };
      }

      const admin = await store.findPlatformAdminByInviteTokenHash(tokenHash, now);
      if (
        !admin ||
        !admin.inviteTokenHash ||
        !constantTimeHexEqual(admin.inviteTokenHash, tokenHash)
      ) {
        throw AppError.unauthorized('Invalid or expired invite token');
      }
      const consumed = await store.consumeInviteTokenAndActivate(
        'platformAdmin',
        admin.id,
        null,
        tokenHash,
        newPasswordHash,
        now,
      );
      if (!consumed) {
        throw AppError.unauthorized('Invalid or expired invite token');
      }
      return { accepted: true };
    },

    async changePassword(input: {
      actorType: AuthActorType;
      actorId: string;
      firmId: string | null;
      currentPassword: string;
      newPassword: string;
    }): Promise<{ changed: true }> {
      assertActorTenantScope(input.actorType, input.firmId);

      const record =
        input.actorType === 'firmUser'
          ? await store.findFirmUserById(input.firmId!, input.actorId)
          : await store.findPlatformAdminById(input.actorId);

      if (
        !record ||
        record.id !== input.actorId ||
        (input.actorType === 'firmUser' && (record as FirmUserAuthRecord).firmId !== input.firmId)
      ) {
        throw AppError.unauthorized('Invalid credentials');
      }
      if (record.status !== 'active') {
        throw new AppError({
          code: ERROR_CODES.ACCOUNT_INACTIVE,
          message: 'Account is inactive.',
          statusCode: 401,
        });
      }

      const currentMatches = await verifyPassword(input.currentPassword, record.passwordHash);
      if (!currentMatches) {
        throw AppError.unauthorized('Current password is incorrect');
      }

      const reusingCurrent = await verifyPassword(input.newPassword, record.passwordHash);
      if (reusingCurrent) {
        throw AppError.validationError('New password must be different from current password');
      }

      const newPasswordHash = await hashPassword(input.newPassword, bcryptRounds);
      await store.updatePassword(input.actorType, input.actorId, input.firmId, newPasswordHash);
      await onCredentialsInvalidated?.({
        actorType: input.actorType,
        actorId: input.actorId,
        firmId: input.firmId,
        reason: 'passwordChanged',
      });
      return { changed: true };
    },
  };
}
