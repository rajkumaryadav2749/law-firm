import { zodResolver } from '@hookform/resolvers/zod';
import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import type { PermissionActionCode, PermissionModuleCode } from '@/config/permissions';
import { RestrictOnlyOverridesPicker } from '@/features/project-assignments/components/RestrictOnlyOverridesPicker';
import {
  type ProjectAssignmentDto,
  updateProjectAssignment,
} from '@/features/project-assignments/projectAssignmentsApi';
import {
  buildRestrictOnlyOverridesPayload,
  type DeniedCellsMap,
  overridesToDeniedCells,
  PROJECT_ASSIGNMENT_ROLE_LABELS,
  PROJECT_ASSIGNMENT_ROLES,
  updateAssignmentFormSchema,
  type UpdateAssignmentFormValues,
} from '@/features/project-assignments/projectAssignmentSchemas';
import { type ApiClientError, extractApiError } from '@/lib/apiClient';

export interface EditAssignmentDialogProps {
  open: boolean;
  assignment: ProjectAssignmentDto | null;
  userLabel?: string;
  onClose: () => void;
  onUpdated: (assignment: ProjectAssignmentDto) => void;
}

interface EditAssignmentDialogBodyProps {
  assignment: ProjectAssignmentDto;
  userLabel?: string;
  onClose: () => void;
  onUpdated: (assignment: ProjectAssignmentDto) => void;
}

function EditAssignmentDialogBody({
  assignment,
  userLabel,
  onClose,
  onUpdated,
}: EditAssignmentDialogBodyProps) {
  const [submitError, setSubmitError] = useState<ApiClientError | null>(null);
  const [deniedCells, setDeniedCells] = useState<DeniedCellsMap>(() =>
    overridesToDeniedCells(assignment.permissionsOverride),
  );
  const [clearAllRequested, setClearAllRequested] = useState(false);
  const isSubmittingRef = useRef(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<UpdateAssignmentFormValues>({
    resolver: zodResolver(updateAssignmentFormSchema),
    defaultValues: {
      assignmentRole: assignment.assignmentRole,
    },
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

  const handleToggleCell = (
    module: PermissionModuleCode,
    action: PermissionActionCode,
    denied: boolean,
  ) => {
    setClearAllRequested(false);
    setDeniedCells((prev) => {
      const nextModule = { ...(prev[module] ?? {}) };
      if (denied) {
        nextModule[action] = true;
      } else {
        delete nextModule[action];
      }
      const next = { ...prev };
      if (Object.keys(nextModule).length > 0) {
        next[module] = nextModule;
      } else {
        delete next[module];
      }
      return next;
    });
  };

  const handleClearAllRestrictions = () => {
    setDeniedCells({});
    setClearAllRequested(true);
  };

  const buildPatchOverrides = () => {
    if (clearAllRequested) {
      return null;
    }
    const nextDenied = buildRestrictOnlyOverridesPayload(deniedCells);
    if (!nextDenied) {
      return null;
    }
    const patch: Record<string, Record<string, false | null>> = {};
    const existing = assignment.permissionsOverride ?? {};

    for (const [modKey, row] of Object.entries(existing)) {
      if (!row) continue;
      for (const [actionKey, val] of Object.entries(row)) {
        if (
          val === false &&
          !nextDenied[modKey as PermissionModuleCode]?.[actionKey as PermissionActionCode]
        ) {
          (patch[modKey] ??= {})[actionKey] = null;
        }
      }
    }
    for (const [modKey, row] of Object.entries(nextDenied)) {
      if (!row) continue;
      for (const [actionKey, val] of Object.entries(row)) {
        if (val === false) {
          (patch[modKey] ??= {})[actionKey] = false;
        }
      }
    }

    return patch;
  };

  const onSubmit = async (values: UpdateAssignmentFormValues) => {
    setSubmitError(null);
    const patchOverrides = buildPatchOverrides();

    try {
      const updated = await updateProjectAssignment(assignment.id, {
        assignmentRole: values.assignmentRole,
        permissionsOverride: patchOverrides as Parameters<
          typeof updateProjectAssignment
        >[1]['permissionsOverride'],
      });
      onUpdated(updated);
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
        aria-labelledby="edit-assignment-dialog-title"
        className="relative z-10 flex max-h-[90vh] w-full max-w-xl flex-col rounded-lg border border-border bg-surface text-brand-primary"
      >
        <div className="flex items-start justify-between gap-4 border-b border-border px-6 py-4">
          <div>
            <h2
              id="edit-assignment-dialog-title"
              className="text-lg font-semibold text-brand-primary"
            >
              Edit Project Assignment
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

        <form
          onSubmit={handleSubmit(onSubmit)}
          noValidate
          className="flex flex-1 flex-col overflow-hidden"
        >
          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
            {submitError ? (
              <div
                role="alert"
                aria-live="assertive"
                data-testid="edit-assignment-dialog-error"
                className="rounded-md border border-brand-primary bg-canvas px-4 py-3 text-sm text-brand-primary"
              >
                <p className="font-semibold">
                  {submitError.status === 409
                    ? 'Cannot Modify Ended Assignment'
                    : 'Unable to Update Assignment'}
                </p>
                <p className="mt-0.5 text-xs text-muted-readable">{submitError.message}</p>
                {submitError.requestId ? (
                  <p className="mt-1 font-mono text-xs text-muted-readable">
                    Request ID: {submitError.requestId}
                  </p>
                ) : null}
              </div>
            ) : null}

            <div className="space-y-1.5">
              <Label htmlFor="edit-assignment-role">Assignment Role</Label>
              <select
                id="edit-assignment-role"
                disabled={isSubmitting}
                className="flex h-10 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-brand-primary focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:bg-canvas disabled:opacity-60"
                {...register('assignmentRole')}
              >
                {PROJECT_ASSIGNMENT_ROLES.map((role) => (
                  <option key={role} value={role}>
                    {PROJECT_ASSIGNMENT_ROLE_LABELS[role]}
                  </option>
                ))}
              </select>
              {errors.assignmentRole ? (
                <p className="text-xs font-medium text-brand-primary">
                  {errors.assignmentRole.message}
                </p>
              ) : null}
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-brand-primary">
                  Restrict-Only Overrides
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={isSubmitting}
                  onClick={handleClearAllRestrictions}
                >
                  Clear All Restrictions
                </Button>
              </div>
              {clearAllRequested ? (
                <p
                  data-testid="restrictions-cleared-note"
                  className="rounded border border-accent bg-canvas px-3 py-1.5 text-xs text-brand-primary"
                >
                  All project-level restrictions will be cleared on save (sends <code>null</code>).
                </p>
              ) : null}
              <RestrictOnlyOverridesPicker
                idPrefix="edit-restrict"
                deniedCells={deniedCells}
                disabled={isSubmitting}
                onToggleCell={handleToggleCell}
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 border-t border-border px-6 py-4">
            <Button type="button" variant="secondary" disabled={isSubmitting} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={isSubmitting}>
              {isSubmitting ? 'Saving...' : 'Save Changes'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function EditAssignmentDialog({
  open,
  assignment,
  userLabel,
  onClose,
  onUpdated,
}: EditAssignmentDialogProps) {
  if (!open || !assignment) return null;
  return (
    <EditAssignmentDialogBody
      key={assignment.id}
      assignment={assignment}
      userLabel={userLabel}
      onClose={onClose}
      onUpdated={onUpdated}
    />
  );
}
