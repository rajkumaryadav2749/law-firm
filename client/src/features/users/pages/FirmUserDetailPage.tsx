import { zodResolver } from '@hookform/resolvers/zod';
import { format } from 'date-fns';
import {
  AlertCircle,
  ArrowLeft,
  Briefcase,
  CheckCircle2,
  Lock,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useParams } from 'react-router-dom';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  type UserLifecycleAction,
  UserLifecycleDialog,
} from '@/features/users/components/UserLifecycleDialog';
import { UserPermissionsSection } from '@/features/users/components/UserPermissionsSection';
import { UserRoleBadge } from '@/features/users/components/UserRoleBadge';
import { UserStatusBadge } from '@/features/users/components/UserStatusBadge';
import { type FirmUserDto, getFirmUser, updateFirmUser } from '@/features/users/usersApi';
import {
  editUserProfileFormSchema,
  type EditUserProfileFormValues,
} from '@/features/users/userSchemas';
import { type ApiClientError, extractApiError } from '@/lib/apiClient';
import { useAuthStore } from '@/store/authStore';

function formatTimestamp(iso: string | null, fallback = '—'): string {
  if (!iso) return fallback;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return fallback;
  return format(parsed, 'dd MMM yyyy, HH:mm:ss');
}

export function FirmUserDetailPage() {
  const { userId = '' } = useParams<{ userId: string }>();
  const currentActor = useAuthStore((state) => state.actor);

  const [userRecord, setUserRecord] = useState<FirmUserDto | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState<ApiClientError | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [saveError, setSaveError] = useState<ApiClientError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lifecycleAction, setLifecycleAction] = useState<UserLifecycleAction | null>(null);

  const requestKey = `${userId}|${reloadTick}`;
  const loading = loadedKey !== requestKey;

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<EditUserProfileFormValues>({
    resolver: zodResolver(editUserProfileFormSchema),
    defaultValues: {
      fullName: '',
      email: '',
      mobile: '',
      userType: 'user',
    },
  });

  useEffect(() => {
    let cancelled = false;

    getFirmUser(userId)
      .then((data) => {
        if (cancelled) return;
        setUserRecord(data);
        setError(null);
        reset({
          fullName: data.fullName,
          email: data.email ?? '',
          mobile: data.mobile ?? '',
          userType: data.userType,
        });
        setLoadedKey(requestKey);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(extractApiError(err));
        setUserRecord(null);
        setLoadedKey(requestKey);
      });

    return () => {
      cancelled = true;
    };
  }, [requestKey, userId, reset]);

  const isSelf = currentActor?.actorType === 'firmUser' && currentActor.actorId === userRecord?.id;

  const handleSaveProfile = async (values: EditUserProfileFormValues) => {
    if (!userRecord) return;
    setSaveError(null);
    setNotice(null);

    const emailTrimmed = values.email.trim();
    const mobileTrimmed = values.mobile.trim();

    try {
      const updated = await updateFirmUser(userRecord.id, {
        fullName: values.fullName,
        email: emailTrimmed.length > 0 ? emailTrimmed : null,
        mobile: mobileTrimmed.length > 0 ? mobileTrimmed : null,
        ...(isSelf ? {} : { userType: values.userType }),
      });
      setUserRecord(updated);
      reset({
        fullName: updated.fullName,
        email: updated.email ?? '',
        mobile: updated.mobile ?? '',
        userType: updated.userType,
      });
      setNotice(`Saved profile changes for ${updated.fullName}.`);
    } catch (err) {
      setSaveError(extractApiError(err));
    }
  };

  const handleLifecycleUpdated = (
    updated: FirmUserDto,
    action: Exclude<UserLifecycleAction, 'reset-password'>,
  ) => {
    setLifecycleAction(null);
    setSaveError(null);
    setUserRecord(updated);
    reset({
      fullName: updated.fullName,
      email: updated.email ?? '',
      mobile: updated.mobile ?? '',
      userType: updated.userType,
    });
    const labels: Record<Exclude<UserLifecycleAction, 'reset-password'>, string> = {
      activate: 'activated',
      deactivate: 'deactivated (active sessions revoked)',
      lock: 'locked (active sessions revoked)',
      unlock: 'unlocked and lockout counters cleared',
    };
    setNotice(`Account for ${updated.fullName} ${labels[action]}.`);
  };

  const handleResetTriggered = () => {
    setLifecycleAction(null);
    setSaveError(null);
    setNotice(
      'Password reset token issued out-of-band, active sessions revoked, and reset required on next login.',
    );
    setReloadTick((tick) => tick + 1);
  };

  const backLink = (
    <Link
      to="/firm/users"
      className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-primary hover:underline focus-visible:outline-2 focus-visible:outline-accent"
    >
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
      <span>Back to Users &amp; Staff</span>
    </Link>
  );

  if (loading) {
    return (
      <div className="space-y-6">
        {backLink}
        <section
          data-testid="user-detail-loading"
          className="space-y-4 rounded-lg border border-border bg-surface p-6"
        >
          <div className="h-7 w-64 animate-pulse rounded bg-border" />
          <div className="h-4 w-80 max-w-full animate-pulse rounded bg-border" />
          <div className="grid grid-cols-1 gap-4 pt-2 sm:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-16 animate-pulse rounded bg-border" />
            ))}
          </div>
        </section>
      </div>
    );
  }

  if (error?.status === 403) {
    return (
      <div className="space-y-6">
        {backLink}
        <section
          role="alert"
          data-testid="user-detail-permission-denied"
          className="rounded-lg border border-border bg-surface p-8 text-center"
        >
          <Lock className="mx-auto h-8 w-8 text-muted-readable" aria-hidden="true" />
          <h1 className="mt-3 text-lg font-semibold text-brand-primary">Access Restricted (403)</h1>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-readable">
            Firm administrator access is required to view or manage this account.
          </p>
          {error.requestId ? (
            <p className="mt-3 font-mono text-xs text-muted-readable">
              Request ID: {error.requestId}
            </p>
          ) : null}
        </section>
      </div>
    );
  }

  if (error?.status === 404) {
    return (
      <div className="space-y-6">
        {backLink}
        <section
          data-testid="user-detail-not-found"
          className="rounded-lg border border-border bg-surface p-8 text-center"
        >
          <AlertCircle className="mx-auto h-8 w-8 text-muted-readable" aria-hidden="true" />
          <h1 className="mt-3 text-lg font-semibold text-brand-primary">User Not Found (404)</h1>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-readable">
            No user account exists for the requested identifier inside this firm.
          </p>
          <div className="mt-4">
            <Button asChild variant="secondary">
              <Link to="/firm/users">Return to Users &amp; Staff</Link>
            </Button>
          </div>
        </section>
      </div>
    );
  }

  if (error || !userRecord) {
    return (
      <div className="space-y-6">
        {backLink}
        <section
          role="alert"
          data-testid="user-detail-error"
          className="rounded-lg border border-brand-primary bg-surface p-6"
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <h1 className="text-base font-semibold text-brand-primary">
                Unable to load user account
              </h1>
              <p className="text-sm text-muted-readable">
                {error?.message ?? 'Unexpected error loading user.'}
              </p>
              {error?.requestId ? (
                <p className="font-mono text-xs text-muted-readable">
                  Request ID: {error.requestId}
                </p>
              ) : null}
            </div>
            <Button variant="secondary" onClick={() => setReloadTick((tick) => tick + 1)}>
              Retry
            </Button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        {backLink}
        <Button variant="secondary" size="sm" onClick={() => setReloadTick((tick) => tick + 1)}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Refresh</span>
        </Button>
      </div>

      {notice ? (
        <div
          role="status"
          aria-live="polite"
          data-testid="user-detail-notice"
          className="flex items-start justify-between gap-3 rounded-lg border border-accent bg-surface px-4 py-3 text-sm text-brand-primary"
        >
          <div className="flex items-start gap-2">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{notice}</span>
          </div>
          <Button variant="ghost" size="sm" onClick={() => setNotice(null)}>
            Dismiss
          </Button>
        </div>
      ) : null}

      <section className="rounded-lg border border-border bg-surface p-6">
        <div className="flex flex-col gap-4 border-b border-border pb-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-semibold tracking-tight text-brand-primary">
                {userRecord.fullName}
              </h1>
              <UserRoleBadge userType={userRecord.userType} />
              <UserStatusBadge status={userRecord.status} />
            </div>
            <p className="text-sm text-muted-readable">
              {userRecord.email ?? 'No email'}
              {userRecord.mobile ? ` · ${userRecord.mobile}` : ''}
            </p>
            {isSelf ? (
              <p className="text-xs font-medium text-brand-primary">
                Viewing your own Firm Admin account. Self-lock, self-deactivation, and self-demotion
                are disabled.
              </p>
            ) : null}
          </div>

          <div className="flex flex-wrap gap-2">
            {userRecord.status === 'active' || userRecord.status === 'invited' ? (
              <>
                <Button
                  variant="secondary"
                  disabled={isSelf}
                  title={isSelf ? 'You cannot lock your own account' : undefined}
                  onClick={() => setLifecycleAction('lock')}
                >
                  Lock
                </Button>
                <Button
                  variant="accent"
                  disabled={isSelf}
                  title={isSelf ? 'You cannot deactivate your own account' : undefined}
                  onClick={() => setLifecycleAction('deactivate')}
                >
                  Deactivate
                </Button>
                <Button variant="primary" onClick={() => setLifecycleAction('reset-password')}>
                  Reset Password
                </Button>
              </>
            ) : null}
            {userRecord.status === 'inactive' ? (
              <Button variant="primary" onClick={() => setLifecycleAction('activate')}>
                Activate
              </Button>
            ) : null}
            {userRecord.status === 'locked' ? (
              <>
                <Button variant="primary" onClick={() => setLifecycleAction('unlock')}>
                  Unlock
                </Button>
                <Button
                  variant="accent"
                  disabled={isSelf}
                  onClick={() => setLifecycleAction('deactivate')}
                >
                  Deactivate
                </Button>
                <Button variant="secondary" onClick={() => setLifecycleAction('reset-password')}>
                  Reset Password
                </Button>
              </>
            ) : null}
          </div>
        </div>

        {userRecord.status === 'invited' ? (
          <div
            data-testid="invited-status-note"
            className="mt-4 rounded-md border border-accent bg-canvas px-4 py-3 text-xs text-brand-primary"
          >
            Invited accounts activate automatically once the user accepts their out-of-band invite
            token and sets a password.
          </div>
        ) : null}

        <dl className="mt-5 grid grid-cols-1 gap-4 text-sm sm:grid-cols-2 lg:grid-cols-5">
          <div className="rounded-md border border-border bg-canvas/50 p-3">
            <dt className="text-xs font-medium tracking-wide text-muted-readable uppercase">
              Last Login
            </dt>
            <dd className="mt-1 font-medium text-brand-primary tabular-nums">
              {formatTimestamp(userRecord.lastLoginAt, 'Never signed in')}
            </dd>
          </div>
          <div className="rounded-md border border-border bg-canvas/50 p-3">
            <dt className="text-xs font-medium tracking-wide text-muted-readable uppercase">
              Password Reset Required
            </dt>
            <dd className="mt-1 font-medium text-brand-primary">
              {userRecord.mustResetPassword ? 'Yes' : 'No'}
            </dd>
          </div>
          <div className="rounded-md border border-border bg-canvas/50 p-3">
            <dt className="text-xs font-medium tracking-wide text-muted-readable uppercase">
              Authz Version
            </dt>
            <dd className="mt-1 font-medium text-brand-primary tabular-nums">
              v{userRecord.authzVersion}
            </dd>
          </div>
          <div className="rounded-md border border-border bg-canvas/50 p-3">
            <dt className="text-xs font-medium tracking-wide text-muted-readable uppercase">
              Created At
            </dt>
            <dd className="mt-1 font-medium text-brand-primary tabular-nums">
              {formatTimestamp(userRecord.createdAt)}
            </dd>
          </div>
          <div className="rounded-md border border-border bg-canvas/50 p-3">
            <dt className="text-xs font-medium tracking-wide text-muted-readable uppercase">
              Updated At
            </dt>
            <dd className="mt-1 font-medium text-brand-primary tabular-nums">
              {formatTimestamp(userRecord.updatedAt)}
            </dd>
          </div>
        </dl>
      </section>

      <section className="rounded-lg border border-border bg-surface p-6">
        <div className="border-b border-border pb-4">
          <h2 className="text-lg font-semibold text-brand-primary">Profile, Contact &amp; Role</h2>
          <p className="mt-1 text-xs text-muted-readable">
            Email or mobile must remain provided. Changing role increments authz version so stale
            sessions refresh permissions immediately.
          </p>
        </div>

        <form onSubmit={handleSubmit(handleSaveProfile)} noValidate className="mt-5 space-y-4">
          {saveError ? (
            <div
              role="alert"
              aria-live="assertive"
              data-testid="user-edit-error"
              className="flex flex-col gap-3 rounded-md border border-brand-primary bg-canvas px-4 py-3 text-sm text-brand-primary sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="space-y-1">
                <p className="font-semibold">
                  {saveError.status === 409
                    ? 'Conflict — Duplicate or Protected Admin'
                    : 'Save Failed'}
                </p>
                <p className="text-xs text-muted-readable">{saveError.message}</p>
                {saveError.requestId ? (
                  <p className="font-mono text-xs text-muted-readable">
                    Request ID: {saveError.requestId}
                  </p>
                ) : null}
              </div>
              {saveError.status === 409 ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setSaveError(null);
                    setReloadTick((tick) => tick + 1);
                  }}
                >
                  Reload Latest
                </Button>
              ) : null}
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="edit-user-fullName">Full Name</Label>
              <Input
                id="edit-user-fullName"
                hasError={Boolean(errors.fullName)}
                {...register('fullName')}
              />
              {errors.fullName ? (
                <p className="text-xs font-medium text-brand-primary">{errors.fullName.message}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="edit-user-role">Role</Label>
                {isSelf ? (
                  <span className="inline-flex items-center gap-1 text-xs text-muted-readable">
                    <Lock className="h-3 w-3" aria-hidden="true" />
                    Self-demotion disabled
                  </span>
                ) : null}
              </div>
              <select
                id="edit-user-role"
                disabled={isSelf}
                className="flex h-10 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-brand-primary focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:bg-canvas disabled:opacity-60"
                {...register('userType')}
              >
                <option value="firmAdmin">Firm Admin</option>
                <option value="user">User (Associate)</option>
                <option value="staff">Staff (Clerk)</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="edit-user-email">Email Address</Label>
              <Input
                id="edit-user-email"
                type="email"
                hasError={Boolean(errors.email)}
                {...register('email')}
              />
              {errors.email ? (
                <p className="text-xs font-medium text-brand-primary">{errors.email.message}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="edit-user-mobile">Mobile Number</Label>
              <Input
                id="edit-user-mobile"
                hasError={Boolean(errors.mobile)}
                {...register('mobile')}
              />
              {errors.mobile ? (
                <p className="text-xs font-medium text-brand-primary">{errors.mobile.message}</p>
              ) : null}
            </div>
          </div>

          <div className="flex justify-end border-t border-border pt-4">
            <Button type="submit" variant="primary" disabled={isSubmitting}>
              {isSubmitting ? 'Saving...' : 'Save Changes'}
            </Button>
          </div>
        </form>
      </section>

      <section className="rounded-lg border border-border bg-surface p-6">
        <div className="flex flex-col gap-2 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-brand-primary">Project Access</h2>
            <p className="mt-0.5 text-xs text-muted-readable">
              Read-only project scope summary. Assignment management arrives in Project Assignments.
            </p>
          </div>
          {userRecord.userType === 'firmAdmin' ? (
            <Badge variant="navy">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>All Firm Projects</span>
            </Badge>
          ) : (
            <Badge variant="outline" className="tabular-nums">
              {userRecord.assignedProjectIdsCache.length} assigned
            </Badge>
          )}
        </div>

        <div className="mt-4">
          {userRecord.userType === 'firmAdmin' ? (
            <div
              data-testid="project-access-admin"
              className="rounded-md border border-border bg-canvas/60 px-4 py-3 text-sm text-brand-primary"
            >
              <strong>Full Firm Workspace Access — All firm projects</strong> (not restricted by
              per-project assignments).
            </div>
          ) : userRecord.assignedProjectIdsCache.length === 0 ? (
            <div
              data-testid="project-access-empty"
              className="rounded-md border border-border bg-canvas/60 px-4 py-6 text-center"
            >
              <Briefcase className="mx-auto h-6 w-6 text-muted-readable" aria-hidden="true" />
              <p className="mt-2 text-sm text-muted-readable">
                No projects currently assigned. Project access is scoped strictly to assigned
                matters once Project Assignments are configured.
              </p>
            </div>
          ) : (
            <ul
              data-testid="project-access-list"
              className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3"
            >
              {userRecord.assignedProjectIdsCache.map((projectId) => (
                <li
                  key={projectId}
                  className="flex items-center gap-2 rounded-md border border-border bg-canvas/50 px-3 py-2 font-mono text-xs text-brand-primary"
                >
                  <Briefcase
                    className="h-3.5 w-3.5 shrink-0 text-muted-readable"
                    aria-hidden="true"
                  />
                  <span className="truncate">{projectId}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <UserPermissionsSection
        userId={userRecord.id}
        userType={userRecord.userType}
        onAuthzVersionChanged={(nextVersion) => {
          setUserRecord((prev) => (prev ? { ...prev, authzVersion: nextVersion } : prev));
        }}
      />

      <UserLifecycleDialog
        open={lifecycleAction !== null}
        action={lifecycleAction}
        user={userRecord}
        onClose={() => setLifecycleAction(null)}
        onUserUpdated={handleLifecycleUpdated}
        onResetTriggered={handleResetTriggered}
      />
    </div>
  );
}
