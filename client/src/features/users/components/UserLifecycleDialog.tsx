import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, AlertTriangle, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  activateFirmUser,
  deactivateFirmUser,
  type FirmUserDto,
  lockFirmUser,
  resetFirmUserPassword,
  unlockFirmUser,
} from '@/features/users/usersApi';
import {
  optionalUserActionReasonFormSchema,
  userActionReasonFormSchema,
  type UserActionReasonFormValues,
} from '@/features/users/userSchemas';
import { type ApiClientError, extractApiError } from '@/lib/apiClient';

export type UserLifecycleAction = 'activate' | 'deactivate' | 'lock' | 'unlock' | 'reset-password';

interface ActionCopy {
  title: string;
  submitLabel: string;
  submittingLabel: string;
  reasonRequired: boolean;
  warningText: string;
  buttonVariant: 'primary' | 'accent';
}

const ACTION_COPY: Record<UserLifecycleAction, ActionCopy> = {
  activate: {
    title: 'Activate User',
    submitLabel: 'Confirm Activation',
    submittingLabel: 'Activating...',
    reasonRequired: false,
    warningText:
      'Restores account access within this firm and clears any previous lockout counters. Invited users must finish invite acceptance first.',
    buttonVariant: 'primary',
  },
  deactivate: {
    title: 'Deactivate User',
    submitLabel: 'Confirm Deactivation',
    submittingLabel: 'Deactivating...',
    reasonRequired: true,
    warningText:
      'Immediately revokes all active sessions for this user in this firm and preserves historical audit attribution. Accounts are never hard-deleted.',
    buttonVariant: 'accent',
  },
  lock: {
    title: 'Lock User',
    submitLabel: 'Confirm Lock',
    submittingLabel: 'Locking...',
    reasonRequired: true,
    warningText:
      'Immediately revokes all active sessions for this user in this firm and blocks sign-in until unlocked by a Firm Admin. Historical records remain preserved.',
    buttonVariant: 'accent',
  },
  unlock: {
    title: 'Unlock User',
    submitLabel: 'Confirm Unlock',
    submittingLabel: 'Unlocking...',
    reasonRequired: false,
    warningText:
      'Clears lockout status and failed sign-in counters, restoring active access to this firm workspace.',
    buttonVariant: 'primary',
  },
  'reset-password': {
    title: 'Trigger Password Reset',
    submitLabel: 'Issue Reset Token',
    submittingLabel: 'Issuing...',
    reasonRequired: true,
    warningText:
      'Immediately revokes all active sessions, requires password reset, and delivers a single-use reset token out-of-band (never returned in API responses or logs).',
    buttonVariant: 'accent',
  },
};

export interface UserLifecycleDialogProps {
  open: boolean;
  action: UserLifecycleAction | null;
  user: FirmUserDto;
  onClose: () => void;
  onUserUpdated: (
    updated: FirmUserDto,
    action: Exclude<UserLifecycleAction, 'reset-password'>,
  ) => void;
  onResetTriggered: () => void;
}

function UserLifecycleDialogContent({
  action,
  user,
  onClose,
  onUserUpdated,
  onResetTriggered,
}: {
  action: UserLifecycleAction;
  user: FirmUserDto;
  onClose: () => void;
  onUserUpdated: (
    updated: FirmUserDto,
    action: Exclude<UserLifecycleAction, 'reset-password'>,
  ) => void;
  onResetTriggered: () => void;
}) {
  const [apiError, setApiError] = useState<ApiClientError | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

  const copy = ACTION_COPY[action];
  const schema = copy.reasonRequired
    ? userActionReasonFormSchema
    : optionalUserActionReasonFormSchema;

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<UserActionReasonFormValues>({
    resolver: zodResolver(schema),
    defaultValues: { reason: '' },
  });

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

  const onSubmit = async (values: UserActionReasonFormValues) => {
    setApiError(null);
    const trimmedReason = values.reason.trim();
    try {
      if (action === 'activate') {
        const res = await activateFirmUser(user.id, trimmedReason ? { reason: trimmedReason } : {});
        onUserUpdated(res.user, 'activate');
      } else if (action === 'deactivate') {
        const res = await deactivateFirmUser(user.id, { reason: trimmedReason });
        onUserUpdated(res.user, 'deactivate');
      } else if (action === 'lock') {
        const res = await lockFirmUser(user.id, { reason: trimmedReason });
        onUserUpdated(res.user, 'lock');
      } else if (action === 'unlock') {
        const res = await unlockFirmUser(user.id, trimmedReason ? { reason: trimmedReason } : {});
        onUserUpdated(res.user, 'unlock');
      } else {
        await resetFirmUserPassword(user.id, { reason: trimmedReason });
        onResetTriggered();
      }
    } catch (err) {
      setApiError(extractApiError(err));
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-brand-primary/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="user-lifecycle-dialog-title"
    >
      <div className="w-full max-w-lg rounded-lg border border-border bg-surface text-brand-primary">
        <div className="flex items-start justify-between gap-4 border-b border-border px-6 py-4">
          <div>
            <h2
              id="user-lifecycle-dialog-title"
              className="text-lg font-semibold text-brand-primary"
            >
              {copy.title}: {user.fullName}
            </h2>
            <p className="mt-1 text-xs text-muted-readable">
              {user.email ?? user.mobile ?? 'Firm Account'}
            </p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            aria-label="Close confirmation dialog"
            disabled={isSubmitting}
            onClick={onClose}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-brand-primary transition-colors hover:bg-canvas focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4 px-6 py-5">
          <div className="flex items-start gap-2.5 rounded-md border border-accent bg-canvas px-4 py-3 text-xs text-brand-primary">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p>{copy.warningText}</p>
          </div>

          {apiError ? (
            <div
              role="alert"
              aria-live="assertive"
              data-testid="user-lifecycle-dialog-error"
              className="rounded-md border border-brand-primary bg-canvas px-4 py-3 text-sm text-brand-primary"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <div className="min-w-0 space-y-1">
                  <p className="text-xs font-medium">{apiError.message}</p>
                  {apiError.requestId ? (
                    <p className="font-mono text-xs text-muted-readable">
                      Request ID: {apiError.requestId}
                    </p>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="user-lifecycle-reason">
              {copy.reasonRequired ? 'Reason (Required)' : 'Reason (Optional)'}
            </Label>
            <textarea
              id="user-lifecycle-reason"
              rows={3}
              placeholder={
                copy.reasonRequired
                  ? 'Provide a clear governance reason (3–500 characters)...'
                  : 'Optional administrative note...'
              }
              aria-invalid={Boolean(errors.reason) || undefined}
              aria-describedby={
                errors.reason ? 'user-lifecycle-reason-err' : 'user-lifecycle-reason-help'
              }
              className={[
                'w-full rounded-md border bg-surface px-3 py-2 text-sm text-brand-primary placeholder:text-muted',
                'focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent',
                errors.reason ? 'border-brand-primary ring-1 ring-brand-primary' : 'border-border',
              ].join(' ')}
              {...register('reason')}
            />
            <p id="user-lifecycle-reason-help" className="text-xs text-muted-readable">
              Recorded in firm-scoped append-only audit logs without IP or device tracking (OOS-16).
            </p>
            {errors.reason ? (
              <p id="user-lifecycle-reason-err" className="text-xs font-medium text-brand-primary">
                {errors.reason.message}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
            <Button variant="secondary" disabled={isSubmitting} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant={copy.buttonVariant} disabled={isSubmitting}>
              {isSubmitting ? copy.submittingLabel : copy.submitLabel}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function UserLifecycleDialog({
  open,
  action,
  user,
  onClose,
  onUserUpdated,
  onResetTriggered,
}: UserLifecycleDialogProps) {
  if (!open || !action) {
    return null;
  }
  return (
    <UserLifecycleDialogContent
      key={action}
      action={action}
      user={user}
      onClose={onClose}
      onUserUpdated={onUserUpdated}
      onResetTriggered={onResetTriggered}
    />
  );
}
