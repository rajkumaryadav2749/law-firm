import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';

import { sanitizeRedirectPath } from '@/features/auth/authSchemas';
import { type AuthActorType, type FirmUserType, useAuthStore } from '@/store/authStore';

export interface ProtectedRouteProps {
  allowedActorTypes: readonly AuthActorType[];
  allowedUserTypes?: readonly FirmUserType[];
  children: ReactNode;
}

export function ProtectedRoute({
  allowedActorTypes,
  allowedUserTypes,
  children,
}: ProtectedRouteProps) {
  const location = useLocation();
  const status = useAuthStore((state) => state.status);
  const actor = useAuthStore((state) => state.actor);

  if (status === 'disabled' || status === 'firmSuspended') {
    return <Navigate to="/account-disabled" replace />;
  }

  if (status === 'expired') {
    return <Navigate to="/session-expired" replace />;
  }

  if (status !== 'authenticated' || !actor) {
    const loginPath =
      allowedActorTypes.length === 1 && allowedActorTypes[0] === 'platformAdmin'
        ? '/platform/login'
        : '/login';
    const rawTarget = `${location.pathname}${location.search}`;
    const safeFrom = sanitizeRedirectPath(
      rawTarget,
      loginPath === '/platform/login' ? '/platform' : '/firm',
    );
    return <Navigate to={loginPath} state={{ from: safeFrom }} replace />;
  }

  if (!allowedActorTypes.includes(actor.actorType)) {
    return <Navigate to="/unauthorized" replace />;
  }

  if (
    actor.actorType === 'firmUser' &&
    allowedUserTypes &&
    !allowedUserTypes.includes(actor.userType)
  ) {
    return <Navigate to="/unauthorized" replace />;
  }

  return <>{children}</>;
}
