import { create } from 'zustand';

export type AuthActorType = 'firmUser' | 'platformAdmin';
export type FirmUserType = 'firmAdmin' | 'user' | 'staff';

export interface FirmAuthActor {
  actorType: 'firmUser';
  actorId: string;
  sessionId: string;
  firmId: string;
  firmCode: string;
  firmDisplayName: string;
  userType: FirmUserType;
  roleTemplateId: string;
  authzVersion: number;
  mustResetPassword: boolean;
  fullName: string;
}

export interface PlatformAdminAuthActor {
  actorType: 'platformAdmin';
  actorId: string;
  sessionId: string;
  firmId: null;
  authzVersion: number;
  mustResetPassword: boolean;
  adminName: string;
  mfaEnabled: boolean;
}

export type AuthActor = FirmAuthActor | PlatformAdminAuthActor;

export type AuthStatus =
  'idle' | 'authenticated' | 'unauthenticated' | 'expired' | 'disabled' | 'firmSuspended';

export type ClearSessionReason = 'logout' | 'expired' | 'disabled' | 'firmSuspended';

export interface AuthState {
  status: AuthStatus;
  accessToken: string | null;
  actor: AuthActor | null;
  statusMessage: string | null;
  setAuthenticated: (payload: { accessToken: string; actor: AuthActor }) => void;
  clearSession: (reason?: ClearSessionReason, message?: string | null) => void;
  resetAuthState: () => void;
}

const REASON_TO_STATUS: Record<
  ClearSessionReason,
  Exclude<AuthStatus, 'idle' | 'authenticated'>
> = {
  logout: 'unauthenticated',
  expired: 'expired',
  disabled: 'disabled',
  firmSuspended: 'firmSuspended',
};

const INITIAL_AUTH_STATE = {
  status: 'idle' as AuthStatus,
  accessToken: null,
  actor: null,
  statusMessage: null,
};

/**
 * Memory-only Zustand auth store (strictly NO `persist` middleware and ZERO
 * browser web-storage persistence of access tokens, refresh tokens, or passwords).
 */
export const useAuthStore = create<AuthState>((set) => ({
  ...INITIAL_AUTH_STATE,
  setAuthenticated: ({ accessToken, actor }) =>
    set({
      status: 'authenticated',
      accessToken,
      actor,
      statusMessage: null,
    }),
  clearSession: (reason = 'logout', message = null) =>
    set({
      status: REASON_TO_STATUS[reason],
      accessToken: null,
      actor: null,
      statusMessage: message,
    }),
  resetAuthState: () => set(INITIAL_AUTH_STATE),
}));
