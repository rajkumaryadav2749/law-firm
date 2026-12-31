import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  createPlatformFirm,
  type PlatformFirmDto,
} from '@/features/platform-firms/platformFirmsApi';
import {
  type CreateFirmFormInput,
  createFirmFormSchema,
  type CreateFirmFormValues,
} from '@/features/platform-firms/platformFirmSchemas';
import { type ApiClientError, extractApiError } from '@/lib/apiClient';

export interface OnboardFirmDialogProps {
  open: boolean;
  onClose: () => void;
  onCreated: (firm: PlatformFirmDto) => void;
}

function OnboardFirmDialogContent({ onClose, onCreated }: Omit<OnboardFirmDialogProps, 'open'>) {
  const [apiError, setApiError] = useState<ApiClientError | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<CreateFirmFormInput, unknown, CreateFirmFormValues>({
    resolver: zodResolver(createFirmFormSchema),
    defaultValues: {
      firmCode: '',
      shortCode: '',
      legalName: '',
      displayName: '',
      activateImmediately: false,
      reason: '',
    },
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

  const onSubmit = async (values: CreateFirmFormValues) => {
    setApiError(null);
    try {
      const created = await createPlatformFirm({
        firmCode: values.firmCode,
        shortCode: values.shortCode,
        legalName: values.legalName,
        ...(values.displayName ? { displayName: values.displayName } : {}),
        activateImmediately: values.activateImmediately,
        ...(values.reason ? { reason: values.reason } : {}),
      });
      onCreated(created);
    } catch (err) {
      setApiError(extractApiError(err));
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-brand-primary/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboard-firm-title"
    >
      <div className="w-full max-w-lg rounded-lg border border-border bg-surface text-brand-primary">
        <div className="flex items-start justify-between gap-4 border-b border-border px-6 py-4">
          <div>
            <h2 id="onboard-firm-title" className="text-lg font-semibold text-brand-primary">
              Onboard New Firm
            </h2>
            <p className="mt-1 text-xs text-muted-readable">
              Creates a firm tenant in <strong className="text-brand-primary">pending</strong>{' '}
              status by default. Firm Code and Short Code are immutable once activated.
            </p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            aria-label="Close onboard firm dialog"
            disabled={isSubmitting}
            onClick={onClose}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-brand-primary transition-colors hover:bg-canvas focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4 px-6 py-5">
          {apiError ? (
            <div
              role="alert"
              aria-live="assertive"
              data-testid="onboard-firm-error"
              className="rounded-md border border-brand-primary bg-canvas px-4 py-3 text-sm text-brand-primary"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <div className="min-w-0 space-y-1">
                  <p className="font-semibold">
                    {apiError.status === 409
                      ? 'Duplicate Firm Code Conflict'
                      : 'Unable to create firm'}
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

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="onboard-firmCode">Firm Code</Label>
              <Input
                id="onboard-firmCode"
                placeholder="ALPHA_LAW"
                autoComplete="off"
                hasError={Boolean(errors.firmCode)}
                aria-describedby="onboard-firmCode-help onboard-firmCode-err"
                {...register('firmCode')}
              />
              <p id="onboard-firmCode-help" className="text-xs text-muted-readable">
                2–20 chars, auto-uppercased.
              </p>
              {errors.firmCode ? (
                <p id="onboard-firmCode-err" className="text-xs font-medium text-brand-primary">
                  {errors.firmCode.message}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="onboard-shortCode">Short Code</Label>
              <Input
                id="onboard-shortCode"
                placeholder="ALP"
                autoComplete="off"
                hasError={Boolean(errors.shortCode)}
                aria-describedby="onboard-shortCode-help onboard-shortCode-err"
                {...register('shortCode')}
              />
              <p id="onboard-shortCode-help" className="text-xs text-muted-readable">
                2–12 chars, auto-uppercased.
              </p>
              {errors.shortCode ? (
                <p id="onboard-shortCode-err" className="text-xs font-medium text-brand-primary">
                  {errors.shortCode.message}
                </p>
              ) : null}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="onboard-legalName">Legal Name</Label>
            <Input
              id="onboard-legalName"
              placeholder="Alpha Legal Chambers LLP"
              hasError={Boolean(errors.legalName)}
              aria-describedby={errors.legalName ? 'onboard-legalName-err' : undefined}
              {...register('legalName')}
            />
            {errors.legalName ? (
              <p id="onboard-legalName-err" className="text-xs font-medium text-brand-primary">
                {errors.legalName.message}
              </p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="onboard-displayName">Display Name (Optional)</Label>
            <Input
              id="onboard-displayName"
              placeholder="Defaults to Legal Name"
              hasError={Boolean(errors.displayName)}
              aria-describedby={errors.displayName ? 'onboard-displayName-err' : undefined}
              {...register('displayName')}
            />
            {errors.displayName ? (
              <p id="onboard-displayName-err" className="text-xs font-medium text-brand-primary">
                {errors.displayName.message}
              </p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="onboard-reason">Onboarding Notes (Optional)</Label>
            <Input
              id="onboard-reason"
              placeholder="e.g., Pilot cohort onboarding"
              hasError={Boolean(errors.reason)}
              aria-describedby={errors.reason ? 'onboard-reason-err' : undefined}
              {...register('reason')}
            />
            {errors.reason ? (
              <p id="onboard-reason-err" className="text-xs font-medium text-brand-primary">
                {errors.reason.message}
              </p>
            ) : null}
          </div>

          <label
            htmlFor="onboard-activateImmediately"
            className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border bg-canvas px-3 py-2.5 text-sm text-brand-primary"
          >
            <input
              id="onboard-activateImmediately"
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-brand-primary"
              {...register('activateImmediately')}
            />
            <span>
              <span className="font-medium">Activate immediately</span>
              <span className="block text-xs text-muted-readable">
                Sets status to active immediately and locks Firm Code and Short Code permanently.
              </span>
            </span>
          </label>

          <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
            <Button variant="secondary" disabled={isSubmitting} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="accent" disabled={isSubmitting}>
              {isSubmitting ? 'Creating Firm...' : 'Create Firm'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function OnboardFirmDialog({ open, onClose, onCreated }: OnboardFirmDialogProps) {
  if (!open) {
    return null;
  }
  return <OnboardFirmDialogContent onClose={onClose} onCreated={onCreated} />;
}
