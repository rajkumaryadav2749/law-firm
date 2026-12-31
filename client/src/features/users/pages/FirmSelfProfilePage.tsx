import { zodResolver } from '@hookform/resolvers/zod';
import { format } from 'date-fns';
import { AlertCircle, Briefcase, CheckCircle2, RefreshCw, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router-dom';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { UserRoleBadge } from '@/features/users/components/UserRoleBadge';
import { UserStatusBadge } from '@/features/users/components/UserStatusBadge';
import {
  type FirmUserDto,
  getSelfUserProfile,
  updateSelfUserProfile,
} from '@/features/users/usersApi';
import { selfProfileFormSchema, type SelfProfileFormValues } from '@/features/users/userSchemas';
import { type ApiClientError, extractApiError } from '@/lib/apiClient';

function formatLastLogin(iso: string | null): string {
  if (!iso) return 'Never signed in';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return 'Never signed in';
  return format(parsed, 'dd MMM yyyy, HH:mm:ss');
}

export function FirmSelfProfilePage() {
  const [profile, setProfile] = useState<FirmUserDto | null>(null);
  const [loadedKey, setLoadedKey] = useState(0);
  const [reloadTick, setReloadTick] = useState(1);
  const [error, setError] = useState<ApiClientError | null>(null);
  const [saveError, setSaveError] = useState<ApiClientError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loading = loadedKey !== reloadTick;

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<SelfProfileFormValues>({
    resolver: zodResolver(selfProfileFormSchema),
    defaultValues: {
      fullName: '',
      email: '',
      mobile: '',
    },
  });

  useEffect(() => {
    let cancelled = false;

    getSelfUserProfile()
      .then((data) => {
        if (cancelled) return;
        setProfile(data);
        setError(null);
        reset({
          fullName: data.fullName,
          email: data.email ?? '',
          mobile: data.mobile ?? '',
        });
        setLoadedKey(reloadTick);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(extractApiError(err));
        setProfile(null);
        setLoadedKey(reloadTick);
      });

    return () => {
      cancelled = true;
    };
  }, [reloadTick, reset]);

  const onSubmit = async (values: SelfProfileFormValues) => {
    setSaveError(null);
    setNotice(null);
    const emailTrimmed = values.email.trim();
    const mobileTrimmed = values.mobile.trim();

    try {
      const updated = await updateSelfUserProfile({
        fullName: values.fullName,
        email: emailTrimmed.length > 0 ? emailTrimmed : null,
        mobile: mobileTrimmed.length > 0 ? mobileTrimmed : null,
      });
      setProfile(updated);
      reset({
        fullName: updated.fullName,
        email: updated.email ?? '',
        mobile: updated.mobile ?? '',
      });
      setNotice('Your profile details have been updated.');
    } catch (err) {
      setSaveError(extractApiError(err));
    }
  };

  return (
    <div className="space-y-6">
      <section className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-brand-primary">My Profile</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-readable">
            Review your role, status, and project access within this firm, and update your contact
            details. Role and status are managed by a Firm Administrator.
          </p>
        </div>
        <Button
          variant="secondary"
          size="md"
          disabled={loading}
          onClick={() => setReloadTick((tick) => tick + 1)}
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          <span>Refresh</span>
        </Button>
      </section>

      {notice ? (
        <div
          role="status"
          aria-live="polite"
          data-testid="self-profile-notice"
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

      {loading ? (
        <section
          data-testid="self-profile-loading"
          className="space-y-4 rounded-lg border border-border bg-surface p-6"
        >
          <div className="h-6 w-48 animate-pulse rounded bg-border" />
          <div className="h-4 w-80 max-w-full animate-pulse rounded bg-border" />
        </section>
      ) : error || !profile ? (
        <section
          role="alert"
          data-testid="self-profile-error"
          className="rounded-lg border border-brand-primary bg-surface p-6"
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-brand-primary">
                  Unable to load your profile
                </h2>
                <p className="text-sm text-muted-readable">
                  {error?.message ?? 'Unexpected error loading profile.'}
                </p>
                {error?.requestId ? (
                  <p className="font-mono text-xs text-muted-readable">
                    Request ID: {error.requestId}
                  </p>
                ) : null}
              </div>
            </div>
            <Button variant="secondary" onClick={() => setReloadTick((tick) => tick + 1)}>
              Retry
            </Button>
          </div>
        </section>
      ) : (
        <>
          <section className="rounded-lg border border-border bg-surface p-6">
            <div className="flex flex-wrap items-center gap-2.5 border-b border-border pb-4">
              <h2 className="text-lg font-semibold text-brand-primary">{profile.fullName}</h2>
              <UserRoleBadge userType={profile.userType} />
              <UserStatusBadge status={profile.status} />
            </div>

            <dl className="mt-4 grid grid-cols-1 gap-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
              <div className="rounded-md border border-border bg-canvas/50 p-3">
                <dt className="text-xs font-medium tracking-wide text-muted-readable uppercase">
                  Last Login
                </dt>
                <dd className="mt-1 font-medium text-brand-primary tabular-nums">
                  {formatLastLogin(profile.lastLoginAt)}
                </dd>
              </div>
              <div className="rounded-md border border-border bg-canvas/50 p-3">
                <dt className="text-xs font-medium tracking-wide text-muted-readable uppercase">
                  Project Access
                </dt>
                <dd className="mt-1 space-y-1.5">
                  {profile.userType === 'firmAdmin' ? (
                    <Badge variant="navy">
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>All Firm Projects</span>
                    </Badge>
                  ) : (
                    <>
                      <Badge variant="outline" className="tabular-nums">
                        <Briefcase className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{profile.assignedProjectIdsCache.length} assigned</span>
                      </Badge>
                      <div>
                        <Link
                          to="/firm/assigned-projects"
                          className="text-xs font-medium text-brand-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-accent"
                        >
                          View My Assigned Projects
                        </Link>
                      </div>
                    </>
                  )}
                </dd>
              </div>
              <div className="rounded-md border border-border bg-canvas/50 p-3">
                <dt className="text-xs font-medium tracking-wide text-muted-readable uppercase">
                  Password Reset Required
                </dt>
                <dd className="mt-1 font-medium text-brand-primary">
                  {profile.mustResetPassword ? 'Yes' : 'No'}
                </dd>
              </div>
            </dl>
          </section>

          <section className="rounded-lg border border-border bg-surface p-6">
            <div className="border-b border-border pb-4">
              <h2 className="text-lg font-semibold text-brand-primary">Contact Information</h2>
              <p className="mt-1 text-xs text-muted-readable">
                Keep at least one email address or mobile number on your account.
              </p>
            </div>

            <form onSubmit={handleSubmit(onSubmit)} noValidate className="mt-5 space-y-4">
              {saveError ? (
                <div
                  role="alert"
                  aria-live="assertive"
                  data-testid="self-profile-save-error"
                  className="rounded-md border border-brand-primary bg-canvas px-4 py-3 text-sm text-brand-primary"
                >
                  <p className="font-semibold">
                    {saveError.status === 409
                      ? 'Duplicate Email or Mobile in This Firm'
                      : 'Unable to update profile'}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-readable">{saveError.message}</p>
                  {saveError.requestId ? (
                    <p className="mt-1 font-mono text-xs text-muted-readable">
                      Request ID: {saveError.requestId}
                    </p>
                  ) : null}
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="space-y-1.5 md:col-span-2">
                  <Label htmlFor="self-fullName">Full Name</Label>
                  <Input
                    id="self-fullName"
                    hasError={Boolean(errors.fullName)}
                    {...register('fullName')}
                  />
                  {errors.fullName ? (
                    <p className="text-xs font-medium text-brand-primary">
                      {errors.fullName.message}
                    </p>
                  ) : null}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="self-email">Email Address</Label>
                  <Input
                    id="self-email"
                    type="email"
                    hasError={Boolean(errors.email)}
                    {...register('email')}
                  />
                  {errors.email ? (
                    <p className="text-xs font-medium text-brand-primary">{errors.email.message}</p>
                  ) : null}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="self-mobile">Mobile Number</Label>
                  <Input
                    id="self-mobile"
                    hasError={Boolean(errors.mobile)}
                    {...register('mobile')}
                  />
                  {errors.mobile ? (
                    <p className="text-xs font-medium text-brand-primary">
                      {errors.mobile.message}
                    </p>
                  ) : null}
                </div>
              </div>

              <div className="flex justify-end border-t border-border pt-4">
                <Button type="submit" variant="primary" disabled={isSubmitting}>
                  {isSubmitting ? 'Saving...' : 'Save Profile'}
                </Button>
              </div>
            </form>
          </section>
        </>
      )}
    </div>
  );
}
