import { zodResolver } from '@hookform/resolvers/zod';
import { AlertTriangle, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  type ProjectAssignmentDto,
  unassignProjectAssignment,
} from '@/features/project-assignments/projectAssignmentsApi';
import {
  unassignFormSchema,
  type UnassignFormValues,
} from '@/features/project-assignments/projectAssignmentSchemas';
import { type ApiClientError, extractApiError } from '@/lib/apiClient';

export interface UnassignUserDialogProps {
  open: boolean;
  assignment: ProjectAssignmentDto | null;
  userLabel?: string;
  onClose: () => void;
  onUnassigned: (assignment: ProjectAssignmentDto) => void;
}

interface UnassignUserDialogBodyProps {
  assignment: ProjectAssignmentDto;
  userLabel?: string;
  onClose: () => void;
  onUnassigned: (assignment: ProjectAssignmentDto) => void;
}

function UnassignUserDialogBody({
  assignment,
  userLabel,
  onClose,
  onUnassigned,
}: UnassignUserDialogBodyProps) {
  const [submitError, setSubmitError] = useState<ApiClientError | null>(null);
  const isSubmittingRef = useRef(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<UnassignFormValues>({
    resolver: zodResolver(unassignFormSchema),
    defaultValues: { reason: '' },
  });

  useEffect(() => {
    isSubmittingRef.current = isSubmitting;
  }, [isSubmitting]);

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isSubmittingRef.current) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (previousFocus && typeof previousFocus.focus === 'function') {
        previousFocus.focus();
      }
    };
  }, [onClose]);

  const onSubmit = async (values: UnassignFormValues) => {
    setSubmitError(null);
    try {
      const ended = await unassignProjectAssignment(assignment.id, {
        reason: values.reason.trim(),
      });
      onUnassigned(ended);
    } catch (err) {
      setSubmitError(extractApiError(err));
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-brand-primary/40"
        aria-hidden="true"
        onClick={() => {
          if (!isSubmitting) onClose();
        }}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="unassign-user-dialog-title"
        className="relative z-10 w-full max-w-md rounded-lg border border-border bg-surface text-brand-primary"
      >
        <div className="flex items-start justify-between gap-4 border-b border-border px-6 py-4">
          <div>
            <h2
              id="unassign-user-dialog-title"
              className="text-lg font-semibold text-brand-primary"
            >
              Unassign from Project
            </h2>
            <p className="mt-0.5 text-xs text-muted-readable">
              {userLabel ? `${userLabel} · ` : ''}
              <span className="font-mono tabular-nums">{assignment.projectId}</span>
            </p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Close dialog"
            disabled={isSubmitting}
            onClick={onClose}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>

        <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4 px-6 py-5">
          <div className="flex items-start gap-2.5 rounded-md border border-accent bg-canvas px-3.5 py-3 text-xs text-brand-primary">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p>
              Removing this assignment revokes project access immediately across lists, searches,
              reports, and exports. Historical assignment records are permanently retained (never
              deleted).
            </p>
          </div>

          {submitError ? (
            <div
              role="alert"
              aria-live="assertive"
              data-testid="unassign-dialog-error"
              className="rounded-md border border-brand-primary bg-canvas px-4 py-3 text-sm text-brand-primary"
            >
              <p className="font-semibold">Unable to Unassign</p>
              <p className="mt-0.5 text-xs text-muted-readable">{submitError.message}</p>
              {submitError.requestId ? (
                <p className="mt-1 font-mono text-xs text-muted-readable">
                  Request ID: {submitError.requestId}
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="unassign-reason">Reason (required)</Label>
            <textarea
              id="unassign-reason"
              rows={3}
              placeholder="Explain why this team member is being unassigned (3–500 chars)"
              disabled={isSubmitting}
              aria-invalid={Boolean(errors.reason) || undefined}
              className="flex w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-brand-primary placeholder:text-muted focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:bg-canvas disabled:opacity-60"
              {...register('reason')}
            />
            {errors.reason ? (
              <p className="text-xs font-medium text-brand-primary">{errors.reason.message}</p>
            ) : null}
          </div>

          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="secondary" disabled={isSubmitting} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={isSubmitting}>
              {isSubmitting ? 'Unassigning...' : 'Confirm Unassign'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function UnassignUserDialog({
  open,
  assignment,
  userLabel,
  onClose,
  onUnassigned,
}: UnassignUserDialogProps) {
  if (!open || !assignment) return null;
  return (
    <UnassignUserDialogBody
      key={assignment.id}
      assignment={assignment}
      userLabel={userLabel}
      onClose={onClose}
      onUnassigned={onUnassigned}
    />
  );
}
