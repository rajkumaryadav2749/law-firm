import type { RequestHandler } from 'express';

import type { SessionActorType } from '@/constants/enums.js';
import type { createAuthCredentialsService } from '@/services/authCredentials.service.js';
import type { createAuthSessionService } from '@/services/authSession.service.js';
import { sendSuccess } from '@/utils/apiResponse.js';
import { AppError } from '@/utils/appError.js';
import {
  clearCsrfCookie,
  clearRefreshTokenCookie,
  type CookiePolicyConfig,
  extractRefreshTokenCookie,
  setCsrfCookie,
  setRefreshTokenCookie,
} from '@/utils/authCookies.js';
import type {
  AcceptInviteDto,
  ChangePasswordDto,
  ConfirmPasswordResetDto,
  FirmLoginDto,
  PlatformAdminLoginDto,
  RequestPasswordResetDto,
} from '@/validations/auth.validation.js';

export interface AuthControllerDeps {
  credentialsService: ReturnType<typeof createAuthCredentialsService>;
  sessionService: ReturnType<typeof createAuthSessionService>;
  cookiePolicy: CookiePolicyConfig;
}

function clearActorCookies(
  res: Parameters<typeof clearRefreshTokenCookie>[0],
  actorType: SessionActorType,
  cookiePolicy: CookiePolicyConfig,
): void {
  clearRefreshTokenCookie(res, actorType, cookiePolicy);
  clearCsrfCookie(res, cookiePolicy);
}

/**
 * Thin MVC HTTP controller for `/api/v1/auth/*`. Never imports Mongoose models,
 * never echoes plaintext refresh tokens in JSON, and always clears cookies on
 * refresh authentication/authorization failures.
 */
export function createAuthController(deps: AuthControllerDeps) {
  const { credentialsService, sessionService, cookiePolicy } = deps;

  const firmLogin: RequestHandler = async (req, res, next) => {
    try {
      const body = req.validated?.body as FirmLoginDto;
      const identity = await credentialsService.verifyFirmUserLogin(body);
      const session = await sessionService.issueSession(identity);

      setRefreshTokenCookie(
        res,
        'firmUser',
        session.refreshToken,
        session.refreshMaxAgeMs,
        cookiePolicy,
      );
      setCsrfCookie(res, session.csrfToken, session.refreshMaxAgeMs, cookiePolicy);

      sendSuccess(res, { accessToken: session.accessToken, actor: session.actor }, 200);
    } catch (err) {
      next(err);
    }
  };

  const platformLogin: RequestHandler = async (req, res, next) => {
    try {
      const body = req.validated?.body as PlatformAdminLoginDto;
      const identity = await credentialsService.verifyPlatformAdminLogin(body);
      const session = await sessionService.issueSession(identity);

      setRefreshTokenCookie(
        res,
        'platformAdmin',
        session.refreshToken,
        session.refreshMaxAgeMs,
        cookiePolicy,
      );
      setCsrfCookie(res, session.csrfToken, session.refreshMaxAgeMs, cookiePolicy);

      sendSuccess(res, { accessToken: session.accessToken, actor: session.actor }, 200);
    } catch (err) {
      next(err);
    }
  };

  const buildRefreshHandler =
    (actorType: SessionActorType): RequestHandler =>
    async (req, res, next) => {
      try {
        const rawRefreshToken = extractRefreshTokenCookie(req, actorType);
        if (!rawRefreshToken) {
          clearActorCookies(res, actorType, cookiePolicy);
          throw AppError.unauthorized('Refresh token cookie is missing');
        }

        const rotated = await sessionService.rotateSession({ actorType, rawRefreshToken });
        setRefreshTokenCookie(
          res,
          actorType,
          rotated.refreshToken,
          rotated.refreshMaxAgeMs,
          cookiePolicy,
        );
        setCsrfCookie(res, rotated.csrfToken, rotated.refreshMaxAgeMs, cookiePolicy);

        sendSuccess(res, { accessToken: rotated.accessToken, actor: rotated.actor }, 200);
      } catch (err) {
        if (err instanceof AppError && (err.statusCode === 401 || err.statusCode === 403)) {
          clearActorCookies(res, actorType, cookiePolicy);
        }
        next(err);
      }
    };

  const buildLogoutHandler =
    (actorType: SessionActorType): RequestHandler =>
    async (req, res, next) => {
      try {
        const rawRefreshToken = extractRefreshTokenCookie(req, actorType);
        await sessionService.logoutSession({ actorType, rawRefreshToken });
        clearActorCookies(res, actorType, cookiePolicy);
        sendSuccess(res, { loggedOut: true }, 200);
      } catch (err) {
        next(err);
      }
    };

  const getMe: RequestHandler = async (req, res, next) => {
    try {
      if (!req.auth) {
        throw AppError.unauthorized('Authentication required');
      }
      const actor = await sessionService.getCurrentActor(req.auth);
      sendSuccess(res, { actor }, 200);
    } catch (err) {
      next(err);
    }
  };

  const requestPasswordReset: RequestHandler = async (req, res, next) => {
    try {
      const body = req.validated?.body as RequestPasswordResetDto;
      const result = await credentialsService.requestPasswordReset(body);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  };

  const confirmPasswordReset: RequestHandler = async (req, res, next) => {
    try {
      const body = req.validated?.body as ConfirmPasswordResetDto;
      const result = await credentialsService.confirmPasswordReset(body);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  };

  const acceptInvite: RequestHandler = async (req, res, next) => {
    try {
      const body = req.validated?.body as AcceptInviteDto;
      await credentialsService.acceptInvite(body);
      sendSuccess(res, { activated: true }, 200);
    } catch (err) {
      next(err);
    }
  };

  const changePassword: RequestHandler = async (req, res, next) => {
    try {
      if (!req.auth) {
        throw AppError.unauthorized('Authentication required');
      }
      const body = req.validated?.body as ChangePasswordDto;
      const result = await credentialsService.changePassword({
        actorType: req.auth.actorType,
        actorId: req.auth.actorId,
        firmId: req.auth.firmId,
        currentPassword: body.currentPassword,
        newPassword: body.newPassword,
      });
      await sessionService.revokeAllActorSessions({
        actorType: req.auth.actorType,
        actorId: req.auth.actorId,
        firmId: req.auth.firmId,
        reason: 'passwordChanged',
      });
      clearActorCookies(res, req.auth.actorType, cookiePolicy);
      sendSuccess(res, result, 200);
    } catch (err) {
      next(err);
    }
  };

  return {
    firmLogin,
    platformLogin,
    firmRefresh: buildRefreshHandler('firmUser'),
    platformRefresh: buildRefreshHandler('platformAdmin'),
    firmLogout: buildLogoutHandler('firmUser'),
    platformLogout: buildLogoutHandler('platformAdmin'),
    getMe,
    requestPasswordReset,
    confirmPasswordReset,
    acceptInvite,
    changePassword,
  };
}
