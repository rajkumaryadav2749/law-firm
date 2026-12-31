import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, Info, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { createFirmUser, type FirmUserDto } from '@/features/users/usersApi';
import {
  type CreateUserFormInput,
  createUserFormSchema,
  type CreateUserFormValues,
} from '@/features/users/userSchemas';
import { type ApiClientError, extractApiError } from '@/lib/apiClient';

export interface CreateUserDialogProps {
  open: boolean;
  onClose: () => void;
  onCreated: (user: FirmUserDto, mode: 'invite' | 'direct') => void;
}

function CreateUserDialogContent({ onClose, onCreated }: Omit<CreateUserDialogProps, 'open'>) {
  const [apiError, setApiError] = useState<ApiClientError | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

  const {
    control,
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<CreateUserFormInput, unknown, CreateUserFormValues>({
    resolver: zodResolver(createUserFormSchema),
    defaultValues: {
      fullName: '',
      userType: 'user',
      email: '',
      mobile: '',
      mode: 'invite',
      initialPassword: '',
      mustResetPassword: true,
    },
  });

  const mode = useWatch({ control, name: 'mode' });

  useEffect(() => {
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButtonRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [onClose, isSubmitting]);

  const onSubmit = async (values: CreateUserFormValues) => {
    setApiError(null);
    try {
      const emailTrimmed = values.email.trim();
      const mobileTrimmed = values.mobile.trim();
      const created = await createFirmUser({
        fullName: values.fullName,
        userType: values.userType,
        ...(emailTrimmed ? { email: emailTrimmed } : {}),
        ...(mobileTrimmed ? { mobile: mobileTrimmed } : {}),
        mode: values.mode,
        ...(values.mode === 'direct'
          ? {
              initialPassword: values.initialPassword,
              mustResetPassword: values.mustResetPassword,
            }
          : {}),
      });
      onCreated(created, values.mode);
    } catch (err) {
      setApiError(extractApiError(err));
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-brand-primary/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-user-title"
    >
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-lg border border-border bg-surface text-brand-primary">
        <div className="flex items-start justify-between gap-4 border-b border-border px-6 py-4">
          <div>
            <h2 id="create-user-title" className="text-lg font-semibold text-brand-primary">
              Add / Invite Firm User
            </h2>
            <p className="mt-1 text-xs text-muted-readable">
              Create a single firm-scoped account. Email and mobile uniqueness are enforced per firm
              only (L-07).
            </p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            aria-label="Close add user dialog"
            disabled={isSubmitting}
            onClick={onClose}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-brand-primary transition-colors hover:bg-canvas focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4 px-6 py-5">
          <div className="flex items-start gap-2.5 rounded-md border border-border bg-canvas px-4 py-3 text-xs text-brand-primary">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-muted-readable" aria-hidden="true" />
            <p>
              Invite and reset tokens are delivered strictly out-of-band through the server delivery
              port and are never displayed in API responses (no automated Email/SMS reminders).
            </p>
          </div>

          {apiError ? (
            <div
              role="alert"
              aria-live="assertive"
              data-testid="create-user-error"
              className="rounded-md border border-brand-primary bg-canvas px-4 py-3 text-sm text-brand-primary"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <div className="min-w-0 space-y-1">
                  <p className="font-semibold">
                    {apiError.status === 409
                      ? 'Duplicate Email or Mobile in This Firm'
                      : 'Unable to create user'}
                  </p>
                  <p className="text-xs text-muted-readable">{apiError.message}</p>
                  {apiError.requestId ? (
                    <p className="font-mono text-xs text-muted-readable">
                      Request ID: {apiError.requestId}
                    </p>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-brand-primary">Onboarding Mode</legend>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                aria-pressed={mode === 'invite'}
                onClick={() => {
                  setValue('mode', 'invite', { shouldValidate: false });
                  setValue('initialPassword', '', { shouldValidate: false });
                }}
                className={[
                  'rounded-md border px-3 py-2.5 text-left text-xs transition-colors',
                  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                  mode === 'invite'
                    ? 'border-brand-primary bg-brand-primary text-surface'
                    : 'border-border bg-surface text-brand-primary hover:bg-canvas',
                ].join(' ')}
              >
                <span className="block font-semibold">Send Invite (Recommended)</span>
                <span
                  className={
                    mode === 'invite'
                      ? 'mt-0.5 block text-surface/80'
                      : 'mt-0.5 block text-muted-readable'
                  }
                >
                  Single-use invite token; account activates when user sets password.
                </span>
              </button>
              <button
                type="button"
                aria-pressed={mode === 'direct'}
                onClick={() => setValue('mode', 'direct', { shouldValidate: false })}
                className={[
                  'rounded-md border px-3 py-2.5 text-left text-xs transition-colors',
                  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                  mode === 'direct'
                    ? 'border-brand-primary bg-brand-primary text-surface'
                    : 'border-border bg-surface text-brand-primary hover:bg-canvas',
                ].join(' ')}
              >
                <span className="block font-semibold">Create with Temporary Password</span>
                <span
                  className={
                    mode === 'direct'
                      ? 'mt-0.5 block text-surface/80'
                      : 'mt-0.5 block text-muted-readable'
                  }
                >
                  Account starts active with a strong temporary password.
                </span>
              </button>
            </div>
          </fieldset>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="create-user-fullName">Full Name</Label>
              <Input
                id="create-user-fullName"
                placeholder="Adv. Priya Nair"
                hasError={Boolean(errors.fullName)}
                aria-describedby={errors.fullName ? 'create-user-fullName-err' : undefined}
                {...register('fullName')}
              />
              {errors.fullName ? (
                <p id="create-user-fullName-err" className="text-xs font-medium text-brand-primary">
                  {errors.fullName.message}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="create-user-role">Role</Label>
              <select
                id="create-user-role"
                className="flex h-10 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-brand-primary focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-accent"
                {...register('userType')}
              >
                <option value="user">User (Associate)</option>
                <option value="staff">Staff (Clerk)</option>
                <option value="firmAdmin">Firm Admin</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="create-user-email">Email Address</Label>
              <Input
                id="create-user-email"
                type="email"
                placeholder="priya@firm.in"
                hasError={Boolean(errors.email)}
                aria-describedby={errors.email ? 'create-user-email-err' : undefined}
                {...register('email')}
              />
              {errors.email ? (
                <p id="create-user-email-err" className="text-xs font-medium text-brand-primary">
                  {errors.email.message}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="create-user-mobile">Mobile Number</Label>
              <Input
                id="create-user-mobile"
                placeholder="+91 98111-22222"
                hasError={Boolean(errors.mobile)}
                aria-describedby={errors.mobile ? 'create-user-mobile-err' : undefined}
                {...register('mobile')}
              />
              {errors.mobile ? (
                <p id="create-user-mobile-err" className="text-xs font-medium text-brand-primary">
                  {errors.mobile.message}
                </p>
              ) : null}
            </div>
          </div>

          {mode === 'direct' ? (
            <div className="space-y-3 rounded-md border border-border bg-canvas/60 p-4">
              <div className="space-y-1.5">
                <Label htmlFor="create-user-initialPassword">Temporary Password</Label>
                <Input
                  id="create-user-initialPassword"
                  type="password"
                  autoComplete="new-password"
                  placeholder="Min 10 chars, upper, lower, digit, special"
                  hasError={Boolean(errors.initialPassword)}
                  aria-describedby={
                    errors.initialPassword
                      ? 'create-user-password-err'
                      : 'create-user-password-help'
                  }
                  {...register('initialPassword')}
                />
                <p id="create-user-password-help" className="text-xs text-muted-readable">
                  10–72 UTF-8 bytes with uppercase, lowercase, digit, and special character.
                </p>
                {errors.initialPassword ? (
                  <p
                    id="create-user-password-err"
                    className="text-xs font-medium text-brand-primary"
                  >
                    {errors.initialPassword.message}
                  </p>
                ) : null}
              </div>

              <label
                htmlFor="create-user-mustReset"
                className="flex cursor-pointer items-center gap-2 text-xs text-brand-primary"
              >
                <input
                  id="create-user-mustReset"
                  type="checkbox"
                  className="h-4 w-4 accent-brand-primary"
                  {...register('mustResetPassword')}
                />
                <span>Require password reset on first sign-in</span>
              </label>
            </div>
          ) : null}

          <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
            <Button variant="secondary" disabled={isSubmitting} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="accent" disabled={isSubmitting}>
              {isSubmitting
                ? mode === 'invite'
                  ? 'Sending Invite...'
                  : 'Creating User...'
                : mode === 'invite'
                  ? 'Send Invite'
                  : 'Create User'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function CreateUserDialog({ open, onClose, onCreated }: CreateUserDialogProps) {
  if (!open) {
    return null;
  }
  return <CreateUserDialogContent onClose={onClose} onCreated={onCreated} />;
}
