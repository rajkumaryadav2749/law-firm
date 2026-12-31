import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, AlertTriangle, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  activatePlatformFirm,
  archivePlatformFirm,
  type PlatformFirmDto,
  reactivatePlatformFirm,
  suspendPlatformFirm,
} from '@/features/platform-firms/platformFirmsApi';
import {
  lifecycleReasonFormSchema,
  type LifecycleReasonFormValues,
  optionalLifecycleReasonFormSchema,
} from '@/features/platform-firms/platformFirmSchemas';
import { type ApiClientError, extractApiError } from '@/lib/apiClient';

export type FirmLifecycleAction = 'activate' | 'suspend' | 'reactivate' | 'archive';

interface ActionCopy {
  title: string;
  submitLabel: string;
  submittingLabel: string;
  reasonRequired: boolean;
  warningText: string;
  buttonVariant: 'primary' | 'accent';
}

const ACTION_COPY: Record<FirmLifecycleAction, ActionCopy> = {
  activate: {
    title: 'Activate Firm',
    submitLabel: 'Confirm Activation',
    submittingLabel: 'Activating...',
    reasonRequired: false,
    warningText:
      'Activation enables workspace sign-in and permanently locks Firm Code and Short Code from further edits.',
    buttonVariant: 'primary',
  },
  suspend: {
    title: 'Suspend Firm',
    submitLabel: 'Confirm Suspension',
    submittingLabel: 'Suspending...',
    reasonRequired: true,
    warningText:
      'Immediately revokes all active firm user sessions; private records are locked, never deleted, and contributed shared records stay intact.',
    buttonVariant: 'accent',
  },
  reactivate: {
    title: 'Reactivate Firm',
    submitLabel: 'Confirm Reactivation',
    submittingLabel: 'Reactivating...',
    reasonRequired: true,
    warningText:
      'Restores active workspace access while preserving the original onboarded date and immutable codes.',
    buttonVariant: 'primary',
  },
  archive: {
    title: 'Archive Firm',
    submitLabel: 'Confirm Archive',
    submittingLabel: 'Archiving...',
    reasonRequired: true,
    warningText:
      'Terminal state — immediately revokes all active sessions and locks the firm read-only without deleting private records or breaking shared directory links.',
    buttonVariant: 'primary',
  },
};

export interface FirmLifecycleDialogProps {
  open: boolean;
  action: FirmLifecycleAction | null;
  firm: PlatformFirmDto;
  onClose: () => void;
  onCompleted: (updated: PlatformFirmDto, action: FirmLifecycleAction) => void;
}

function FirmLifecycleDialogContent({
  action,
  firm,
  onClose,
  onCompleted,
}: {
  action: FirmLifecycleAction;
  firm: PlatformFirmDto;
  onClose: () => void;
  onCompleted: (updated: PlatformFirmDto, action: FirmLifecycleAction) => void;
}) {
  const [apiError, setApiError] = useState<ApiClientError | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

  const copy = ACTION_COPY[action];
  const schema = copy.reasonRequired
    ? lifecycleReasonFormSchema
    : optionalLifecycleReasonFormSchema;

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LifecycleReasonFormValues>({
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

  const onSubmit = async (values: LifecycleReasonFormValues) => {
    setApiError(null);
    const trimmedReason = values.reason.trim();
    try {
      let updated: PlatformFirmDto;
      if (action === 'activate') {
        updated = await activatePlatformFirm(
          firm.id,
          trimmedReason ? { reason: trimmedReason } : {},
        );
      } else if (action === 'suspend') {
        updated = await suspendPlatformFirm(firm.id, { reason: trimmedReason });
      } else if (action === 'reactivate') {
        updated = await reactivatePlatformFirm(firm.id, { reason: trimmedReason });
      } else {
        updated = await archivePlatformFirm(firm.id, { reason: trimmedReason });
      }
      onCompleted(updated, action);
    } catch (err) {
      setApiError(extractApiError(err));
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-brand-primary/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lifecycle-dialog-title"
    >
      <div className="w-full max-w-lg rounded-lg border border-border bg-surface text-brand-primary">
        <div className="flex items-start justify-between gap-4 border-b border-border px-6 py-4">
          <div>
            <h2 id="lifecycle-dialog-title" className="text-lg font-semibold text-brand-primary">
              {copy.title}: {firm.firmCode}
            </h2>
            <p className="mt-1 text-xs text-muted-readable">{firm.displayName}</p>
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
              data-testid="lifecycle-dialog-error"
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
            <Label htmlFor="lifecycle-reason">
              {copy.reasonRequired ? 'Reason (Required)' : 'Reason (Optional)'}
            </Label>
            <textarea
              id="lifecycle-reason"
              rows={3}
              placeholder={
                copy.reasonRequired
                  ? 'Provide a clear governance reason (3–500 characters)...'
                  : 'Optional onboarding or KYC verification note...'
              }
              aria-invalid={Boolean(errors.reason) || undefined}
              aria-describedby={errors.reason ? 'lifecycle-reason-err' : 'lifecycle-reason-help'}
              className={[
                'w-full rounded-md border bg-surface px-3 py-2 text-sm text-brand-primary placeholder:text-muted',
                'focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent',
                errors.reason ? 'border-brand-primary ring-1 ring-brand-primary' : 'border-border',
              ].join(' ')}
              {...register('reason')}
            />
            <p id="lifecycle-reason-help" className="text-xs text-muted-readable">
              Recorded in append-only platform governance audit logs (`firmId: null`, no IP/device
              data).
            </p>
            {errors.reason ? (
              <p id="lifecycle-reason-err" className="text-xs font-medium text-brand-primary">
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

export function FirmLifecycleDialog({
  open,
  action,
  firm,
  onClose,
  onCompleted,
}: FirmLifecycleDialogProps) {
  if (!open || !action) {
    return null;
  }
  return (
    <FirmLifecycleDialogContent
      key={action}
      action={action}
      firm={firm}
      onClose={onClose}
      onCompleted={onCompleted}
    />
  );
}
