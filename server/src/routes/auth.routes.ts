import { Router } from 'express';

import { createAuthController } from '@/controllers/auth.controller.js';
import { createAuthenticateMiddleware } from '@/middlewares/authenticate.js';
import { createCsrfMiddleware } from '@/middlewares/csrf.js';
import { createAuthRateLimiter, type RateLimiterOptions } from '@/middlewares/rateLimit.js';
import { validateRequest } from '@/middlewares/validateRequest.js';
import type { createAuthCredentialsService } from '@/services/authCredentials.service.js';
import type { createAuthSessionService } from '@/services/authSession.service.js';
import type { CookiePolicyConfig } from '@/utils/authCookies.js';
import type { JwtConfig } from '@/utils/jwt.js';
import {
  acceptInviteSchema,
  changePasswordSchema,
  confirmPasswordResetSchema,
  firmLoginSchema,
  platformAdminLoginSchema,
  requestPasswordResetSchema,
} from '@/validations/auth.validation.js';

export interface AuthRouterDeps {
  credentialsService: ReturnType<typeof createAuthCredentialsService>;
  sessionService: ReturnType<typeof createAuthSessionService>;
  jwtConfig: JwtConfig;
  cookiePolicy: CookiePolicyConfig;
  allowedOrigins?: readonly string[];
  rateLimit?: Omit<RateLimiterOptions, 'apiPrefix'>;
}

/**
 * Mounts all 11 `/api/v1/auth/*` routes with auth rate limiting, CSRF double-submit
 * protection on cookie/authenticated mutations, strict Zod validation, and live
 * session/principal verification.
 */
export function createAuthRouter(deps: AuthRouterDeps): Router {
  const router = Router();
  const controller = createAuthController({
    credentialsService: deps.credentialsService,
    sessionService: deps.sessionService,
    cookiePolicy: deps.cookiePolicy,
  });

  const authRateLimiter = createAuthRateLimiter(deps.rateLimit);
  const csrfProtection = createCsrfMiddleware({ allowedOrigins: deps.allowedOrigins });
  const authenticateAny = createAuthenticateMiddleware({
    jwtConfig: deps.jwtConfig,
    allowedActorTypes: ['firmUser', 'platformAdmin'],
    verifyLivePrincipal: deps.sessionService.createLivePrincipalVerifier(),
  });

  router.post(
    '/firm/login',
    authRateLimiter,
    validateRequest({ body: firmLoginSchema }),
    controller.firmLogin,
  );
  router.post(
    '/platform/login',
    authRateLimiter,
    validateRequest({ body: platformAdminLoginSchema }),
    controller.platformLogin,
  );

  router.post('/firm/refresh', authRateLimiter, csrfProtection, controller.firmRefresh);
  router.post('/platform/refresh', authRateLimiter, csrfProtection, controller.platformRefresh);

  router.post('/firm/logout', csrfProtection, controller.firmLogout);
  router.post('/platform/logout', csrfProtection, controller.platformLogout);

  router.get('/me', authenticateAny, controller.getMe);

  router.post(
    '/password-reset/request',
    authRateLimiter,
    validateRequest({ body: requestPasswordResetSchema }),
    controller.requestPasswordReset,
  );
  router.post(
    '/password-reset/confirm',
    authRateLimiter,
    validateRequest({ body: confirmPasswordResetSchema }),
    controller.confirmPasswordReset,
  );
  router.post(
    '/invite/accept',
    authRateLimiter,
    validateRequest({ body: acceptInviteSchema }),
    controller.acceptInvite,
  );
  router.post(
    '/change-password',
    authenticateAny,
    csrfProtection,
    validateRequest({ body: changePasswordSchema }),
    controller.changePassword,
  );

  return router;
}
