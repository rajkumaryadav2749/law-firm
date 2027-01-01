import { Navigate, Route, Routes } from 'react-router-dom';

import { clientEnv } from '@/config/env';
import { AcceptInvitePage } from '@/features/auth/pages/AcceptInvitePage';
import { AccountDisabledPage } from '@/features/auth/pages/AccountDisabledPage';
import { FirmLoginPage } from '@/features/auth/pages/FirmLoginPage';
import { ForgotPasswordPage } from '@/features/auth/pages/ForgotPasswordPage';
import { PlatformLoginPage } from '@/features/auth/pages/PlatformLoginPage';
import { ResetPasswordPage } from '@/features/auth/pages/ResetPasswordPage';
import { SessionExpiredPage } from '@/features/auth/pages/SessionExpiredPage';
import { UnauthorizedPage } from '@/features/auth/pages/UnauthorizedPage';
import { FirmSettingsPage } from '@/features/firm-settings/pages/FirmSettingsPage';
import { PlatformFirmDetailPage } from '@/features/platform-firms/pages/PlatformFirmDetailPage';
import { PlatformFirmsPage } from '@/features/platform-firms/pages/PlatformFirmsPage';
import { MyAssignedProjectsPage } from '@/features/project-assignments/pages/MyAssignedProjectsPage';
import { ProjectAssignmentsPage } from '@/features/project-assignments/pages/ProjectAssignmentsPage';
import { RoleTemplateDetailPage } from '@/features/roles/pages/RoleTemplateDetailPage';
import { RoleTemplatesPage } from '@/features/roles/pages/RoleTemplatesPage';
import { FirmSelfProfilePage } from '@/features/users/pages/FirmSelfProfilePage';
import { FirmUserDetailPage } from '@/features/users/pages/FirmUserDetailPage';
import { FirmUsersPage } from '@/features/users/pages/FirmUsersPage';
import { ShellLayout } from '@/layouts/ShellLayout';
import { ProtectedRoute } from '@/routes/ProtectedRoute';
import { useAuthStore } from '@/store/authStore';

function HomeRedirect() {
  const status = useAuthStore((state) => state.status);
  const actor = useAuthStore((state) => state.actor);

  if (status === 'authenticated' && actor) {
    return <Navigate to={actor.actorType === 'platformAdmin' ? '/platform' : '/firm'} replace />;
  }
  return <Navigate to="/login" replace />;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<FirmLoginPage />} />
      <Route path="/platform/login" element={<PlatformLoginPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/accept-invite" element={<AcceptInvitePage />} />
      <Route path="/session-expired" element={<SessionExpiredPage />} />
      <Route path="/account-disabled" element={<AccountDisabledPage />} />
      <Route path="/unauthorized" element={<UnauthorizedPage />} />

      <Route
        path="/firm/profile"
        element={
          <ProtectedRoute allowedActorTypes={['firmUser']}>
            <ShellLayout mode="authenticated" activeNavKeyOverride="profile">
              <FirmSelfProfilePage />
            </ShellLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/firm/users"
        element={
          <ProtectedRoute allowedActorTypes={['firmUser']} allowedUserTypes={['firmAdmin']}>
            <ShellLayout mode="authenticated" activeNavKeyOverride="users">
              <FirmUsersPage />
            </ShellLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/firm/users/:userId"
        element={
          <ProtectedRoute allowedActorTypes={['firmUser']} allowedUserTypes={['firmAdmin']}>
            <ShellLayout mode="authenticated" activeNavKeyOverride="users">
              <FirmUserDetailPage />
            </ShellLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/firm/assignments"
        element={
          <ProtectedRoute allowedActorTypes={['firmUser']} allowedUserTypes={['firmAdmin']}>
            <ShellLayout mode="authenticated" activeNavKeyOverride="assignments">
              <ProjectAssignmentsPage />
            </ShellLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/firm/assigned-projects"
        element={
          <ProtectedRoute allowedActorTypes={['firmUser']}>
            <ShellLayout mode="authenticated" activeNavKeyOverride="projects">
              <MyAssignedProjectsPage />
            </ShellLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/firm/roles"
        element={
          <ProtectedRoute allowedActorTypes={['firmUser']} allowedUserTypes={['firmAdmin']}>
            <ShellLayout mode="authenticated" activeNavKeyOverride="role-templates">
              <RoleTemplatesPage />
            </ShellLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/firm/roles/:templateId"
        element={
          <ProtectedRoute allowedActorTypes={['firmUser']} allowedUserTypes={['firmAdmin']}>
            <ShellLayout mode="authenticated" activeNavKeyOverride="role-templates">
              <RoleTemplateDetailPage />
            </ShellLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/firm/settings"
        element={
          <ProtectedRoute allowedActorTypes={['firmUser']} allowedUserTypes={['firmAdmin']}>
            <ShellLayout mode="authenticated" activeNavKeyOverride="settings">
              <FirmSettingsPage />
            </ShellLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/firm"
        element={
          <ProtectedRoute allowedActorTypes={['firmUser']}>
            <ShellLayout mode="authenticated" activeNavKeyOverride="dashboard" />
          </ProtectedRoute>
        }
      />

      <Route path="/firm/*" element={<Navigate to="/firm" replace />} />

      <Route
        path="/platform/firms"
        element={
          <ProtectedRoute allowedActorTypes={['platformAdmin']}>
            <ShellLayout mode="authenticated" activeNavKeyOverride="firms">
              <PlatformFirmsPage />
            </ShellLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/platform/firms/:firmId"
        element={
          <ProtectedRoute allowedActorTypes={['platformAdmin']}>
            <ShellLayout mode="authenticated" activeNavKeyOverride="firms">
              <PlatformFirmDetailPage />
            </ShellLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/platform/*"
        element={
          <ProtectedRoute allowedActorTypes={['platformAdmin']}>
            <ShellLayout mode="authenticated" activeNavKeyOverride="dashboard" />
          </ProtectedRoute>
        }
      />

      {clientEnv.VITE_SHOW_PROTOTYPE_BANNER ? (
        <Route path="/prototype" element={<ShellLayout mode="prototype" />} />
      ) : (
        <Route path="/prototype" element={<Navigate to="/login" replace />} />
      )}

      <Route path="/" element={<HomeRedirect />} />
      <Route path="*" element={<HomeRedirect />} />
    </Routes>
  );
}
