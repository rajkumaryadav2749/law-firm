import { apiClient, type ApiSuccessEnvelope } from '@/lib/apiClient';
import type { AuthActor, AuthActorType } from '@/store/authStore';

export interface AuthSessionResponseData {
  accessToken: string;
  actor: AuthActor;
}

export interface FirmLoginRequest {
  firmCode: string;
  identifier: string;
  password: string;
}

export interface PlatformLoginRequest {
  email: string;
  password: string;
}

export interface PasswordResetRequestPayload {
  actorType: AuthActorType;
  firmCode?: string;
  identifier: string;
}

export interface ConfirmPasswordResetPayload {
  actorType: AuthActorType;
  firmCode?: string;
  token: string;
  newPassword: string;
}

export interface AcceptInvitePayload {
  actorType: AuthActorType;
  firmCode?: string;
  token: string;
  newPassword: string;
}

export async function loginFirm(payload: FirmLoginRequest): Promise<AuthSessionResponseData> {
  const res = await apiClient.post<ApiSuccessEnvelope<AuthSessionResponseData>>(
    '/auth/firm/login',
    payload,
  );
  return res.data.data;
}

export async function loginPlatformAdmin(
  payload: PlatformLoginRequest,
): Promise<AuthSessionResponseData> {
  const res = await apiClient.post<ApiSuccessEnvelope<AuthSessionResponseData>>(
    '/auth/platform/login',
    payload,
  );
  return res.data.data;
}

export async function refreshSession(actorType: AuthActorType): Promise<AuthSessionResponseData> {
  const scope = actorType === 'platformAdmin' ? 'platform' : 'firm';
  const res = await apiClient.post<ApiSuccessEnvelope<AuthSessionResponseData>>(
    `/auth/${scope}/refresh`,
    {},
  );
  return res.data.data;
}

export async function logoutSession(actorType: AuthActorType): Promise<{ loggedOut: boolean }> {
  const scope = actorType === 'platformAdmin' ? 'platform' : 'firm';
  const res = await apiClient.post<ApiSuccessEnvelope<{ loggedOut: boolean }>>(
    `/auth/${scope}/logout`,
    {},
  );
  return res.data.data;
}

export async function fetchCurrentActor(): Promise<{ actor: AuthActor }> {
  const res = await apiClient.get<ApiSuccessEnvelope<{ actor: AuthActor }>>('/auth/me');
  return res.data.data;
}

export async function requestPasswordReset(
  payload: PasswordResetRequestPayload,
): Promise<{ accepted: boolean }> {
  const res = await apiClient.post<ApiSuccessEnvelope<{ accepted: boolean }>>(
    '/auth/password-reset/request',
    payload,
  );
  return res.data.data;
}

export async function confirmPasswordReset(
  payload: ConfirmPasswordResetPayload,
): Promise<{ reset: boolean }> {
  const res = await apiClient.post<ApiSuccessEnvelope<{ reset: boolean }>>(
    '/auth/password-reset/confirm',
    payload,
  );
  return res.data.data;
}

export async function acceptInvite(payload: AcceptInvitePayload): Promise<{ activated: boolean }> {
  const res = await apiClient.post<ApiSuccessEnvelope<{ activated: boolean }>>(
    '/auth/invite/accept',
    payload,
  );
  return res.data.data;
}
