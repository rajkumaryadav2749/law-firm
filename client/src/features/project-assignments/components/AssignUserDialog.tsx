import { zodResolver } from '@hookform/resolvers/zod';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { PermissionActionCode, PermissionModuleCode } from '@/config/permissions';
import { RestrictOnlyOverridesPicker } from '@/features/project-assignments/components/RestrictOnlyOverridesPicker';
import {
  createProjectAssignment,
  type ProjectAssignmentDto,
} from '@/features/project-assignments/projectAssignmentsApi';
import {
  buildRestrictOnlyOverridesPayload,
  createAssignmentFormSchema,
  type CreateAssignmentFormValues,
  type DeniedCellsMap,
  PROJECT_ASSIGNMENT_ROLE_LABELS,
  PROJECT_ASSIGNMENT_ROLES,
} from '@/features/project-assignments/projectAssignmentSchemas';
import type { FirmUserDto } from '@/features/users/usersApi';
import { type ApiClientError, extractApiError } from '@/lib/apiClient';

export interface AssignUserDialogProps {
  open: boolean;
  users: readonly FirmUserDto[];
  lockedUser?: { id: string; fullName: string; email: string | null; mobile: string | null } | null;
  onClose: () => void;
  onAssigned: (assignment: ProjectAssignmentDto) => void;
}

interface AssignUserDialogBodyProps {
  users: readonly FirmUserDto[];
  lockedUser: { id: string; fullName: string; email: string | null; mobile: string | null } | null;
  onClose: () => void;
  onAssigned: (assignment: ProjectAssignmentDto) => void;
}

function AssignUserDialogBody({
  users,
  lockedUser,
  onClose,
  onAssigned,
}: AssignUserDialogBodyProps) {
  const [submitError, setSubmitError] = useState<ApiClientError | null>(null);
  const [showRestrictions, setShowRestrictions] = useState(false);
  const [deniedCells, setDeniedCells] = useState<DeniedCellsMap>({});
  const isSubmittingRef = useRef(false);

  const eligibleUsers = users.filter((u) => u.userType !== 'firmAdmin' && u.status !== 'inactive');

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<CreateAssignmentFormValues>({
    resolver: zodResolver(createAssignmentFormSchema),
    defaultValues: {
      projectId: '',
      userId: lockedUser?.id ?? '',
      assignmentRole: 'associate',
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

  const onSubmit = async (values: CreateAssignmentFormValues) => {
    setSubmitError(null);
    const permissionsOverride = buildRestrictOnlyOverridesPayload(deniedCells);

    try {
      const created = await createProjectAssignment({
        projectId: values.projectId.trim(),
        userId: lockedUser ? lockedUser.id : values.userId.trim(),
        assignmentRole: values.assignmentRole,
        ...(permissionsOverride !== null ? { permissionsOverride } : {}),
      });
      onAssigned(created);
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
        aria-labelledby="assign-user-dialog-title"
        className="relative z-10 flex max-h-[90vh] w-full max-w-xl flex-col rounded-lg border border-border bg-surface text-brand-primary"
      >
        <div className="flex items-start justify-between gap-4 border-b border-border px-6 py-4">
          <div>
            <h2 id="assign-user-dialog-title" className="text-lg font-semibold text-brand-primary">
              Assign User to Project
            </h2>
            <p className="mt-0.5 text-xs text-muted-readable">
              Grant dated project access to a User or Staff member. Firm Admins already hold
              full-firm access and do not require project assignments.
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
                data-testid="assign-user-dialog-error"
                className="rounded-md border border-brand-primary bg-canvas px-4 py-3 text-sm text-brand-primary"
              >
                <p className="font-semibold">
                  {submitError.status === 409
                    ? 'Assignment Conflict'
                    : submitError.status === 404
                      ? 'User or Project Not Found'
                      : 'Unable to Assign User'}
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
              <Label htmlFor="assign-user-select">Team Member</Label>
              {lockedUser ? (
                <>
                  <input type="hidden" {...register('userId')} value={lockedUser.id} />
                  <div
                    data-testid="assign-user-locked"
                    className="rounded-md border border-border bg-canvas px-3 py-2 text-sm text-brand-primary"
                  >
                    <span className="font-medium">{lockedUser.fullName}</span>
                    <span className="ml-2 text-xs text-muted-readable">
                      {lockedUser.email ?? lockedUser.mobile ?? lockedUser.id}
                    </span>
                  </div>
                </>
              ) : (
                <>
                  <select
                    id="assign-user-select"
                    disabled={isSubmitting}
                    className="flex h-10 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-brand-primary focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:bg-canvas disabled:opacity-60"
                    {...register('userId')}
                  >
                    <option value="">Select a User or Staff member...</option>
                    {eligibleUsers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.fullName} ({u.userType === 'staff' ? 'Staff' : 'User'}) —{' '}
                        {u.email ?? u.mobile ?? u.id}
                      </option>
                    ))}
                  </select>
                  {errors.userId ? (
                    <p className="text-xs font-medium text-brand-primary">
                      {errors.userId.message}
                    </p>
                  ) : null}
                </>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="assign-project-id">Project ObjectId</Label>
              <Input
                id="assign-project-id"
                placeholder="e.g. 65fe00000000000000000101"
                className="font-mono tabular-nums"
                hasError={Boolean(errors.projectId)}
                disabled={isSubmitting}
                {...register('projectId')}
              />
              <p className="text-xs text-muted-readable">
                Enter the firm Project ObjectId — live project picker connects in Project Master.
              </p>
              {errors.projectId ? (
                <p className="text-xs font-medium text-brand-primary">{errors.projectId.message}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="assign-role-select">Assignment Role</Label>
              <select
                id="assign-role-select"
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

            <div className="border-t border-border pt-3">
              <button
                type="button"
                aria-expanded={showRestrictions}
                onClick={() => setShowRestrictions((prev) => !prev)}
                className="flex w-full items-center justify-between rounded-md border border-border bg-canvas/40 px-3 py-2 text-left text-xs font-semibold text-brand-primary hover:bg-canvas focus-visible:outline-2 focus-visible:outline-accent"
              >
                <span>Optional Restrict-Only Overrides</span>
                {showRestrictions ? (
                  <ChevronUp className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
              {showRestrictions ? (
                <div className="mt-3">
                  <RestrictOnlyOverridesPicker
                    idPrefix="assign-restrict"
                    deniedCells={deniedCells}
                    disabled={isSubmitting}
                    onToggleCell={handleToggleCell}
                  />
                </div>
              ) : null}
            </div>
          </div>

          <div className="flex justify-end gap-2 border-t border-border px-6 py-4">
            <Button type="button" variant="secondary" disabled={isSubmitting} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="accent" disabled={isSubmitting}>
              {isSubmitting ? 'Assigning...' : 'Assign User'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function AssignUserDialog({
  open,
  users,
  lockedUser = null,
  onClose,
  onAssigned,
}: AssignUserDialogProps) {
  if (!open) return null;
  return (
    <AssignUserDialogBody
      key={lockedUser?.id ?? 'unbounded'}
      users={users}
      lockedUser={lockedUser}
      onClose={onClose}
      onAssigned={onAssigned}
    />
  );
}
