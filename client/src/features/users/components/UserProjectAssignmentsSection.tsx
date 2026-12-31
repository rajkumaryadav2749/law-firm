import { format } from 'date-fns';
import { Briefcase, CheckCircle2, Plus, RefreshCw, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { AssignmentRoleBadge } from '@/features/project-assignments/components/AssignmentRoleBadge';
import { AssignmentStatusBadge } from '@/features/project-assignments/components/AssignmentStatusBadge';
import { AssignUserDialog } from '@/features/project-assignments/components/AssignUserDialog';
import { EditAssignmentDialog } from '@/features/project-assignments/components/EditAssignmentDialog';
import { UnassignUserDialog } from '@/features/project-assignments/components/UnassignUserDialog';
import {
  listProjectAssignments,
  type ProjectAssignmentDto,
} from '@/features/project-assignments/projectAssignmentsApi';
import { countActiveRestrictions } from '@/features/project-assignments/projectAssignmentSchemas';
import { type ApiClientError, extractApiError } from '@/lib/apiClient';
import type { FirmUserType } from '@/store/authStore';

export interface UserProjectAssignmentsSectionProps {
  userId: string;
  userType: FirmUserType;
  fullName: string;
  email: string | null;
  mobile: string | null;
  onAssignmentsChanged?: () => void;
}

function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '—';
  return format(parsed, 'dd MMM yyyy, HH:mm');
}

export function UserProjectAssignmentsSection({
  userId,
  userType,
  fullName,
  email,
  mobile,
  onAssignmentsChanged,
}: UserProjectAssignmentsSectionProps) {
  const isFirmAdmin = userType === 'firmAdmin';
  const [items, setItems] = useState<ProjectAssignmentDto[]>([]);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState<ApiClientError | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  const [assignOpen, setAssignOpen] = useState(false);
  const [editingAssignment, setEditingAssignment] = useState<ProjectAssignmentDto | null>(null);
  const [unassigningAssignment, setUnassigningAssignment] = useState<ProjectAssignmentDto | null>(
    null,
  );

  const requestKey = `${userId}|${reloadTick}`;
  const loading = !isFirmAdmin && loadedKey !== requestKey;

  useEffect(() => {
    if (isFirmAdmin) return undefined;

    let cancelled = false;
    listProjectAssignments({
      userId,
      status: 'all',
      page: 1,
      limit: 50,
      sortBy: 'assignedAt',
      sortOrder: 'desc',
    })
      .then((res) => {
        if (cancelled) return;
        setItems(res.items);
        setError(null);
        setLoadedKey(requestKey);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(extractApiError(err));
        setItems([]);
        setLoadedKey(requestKey);
      });

    return () => {
      cancelled = true;
    };
  }, [isFirmAdmin, userId, requestKey]);

  const activeCount = items.filter((item) => item.status === 'active').length;

  return (
    <section className="rounded-lg border border-border bg-surface p-6">
      <div className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-brand-primary">Project Access</h2>
          <p className="mt-0.5 text-xs text-muted-readable">
            Live project assignments and permanent history. Ending an assignment revokes access
            immediately without deleting historical rows.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isFirmAdmin ? (
            <Badge variant="navy">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>All Firm Projects</span>
            </Badge>
          ) : (
            <>
              <Badge variant="outline" className="tabular-nums">
                {activeCount} active
              </Badge>
              <Button
                variant="secondary"
                size="sm"
                disabled={loading}
                aria-label="Refresh user assignments"
                onClick={() => setReloadTick((tick) => tick + 1)}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
              <Button variant="accent" size="sm" onClick={() => setAssignOpen(true)}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>+ Assign to Project</span>
              </Button>
            </>
          )}
        </div>
      </div>

      {notice ? (
        <div
          role="status"
          aria-live="polite"
          data-testid="user-assignments-notice"
          className="mt-4 flex items-start justify-between gap-3 rounded-md border border-accent bg-canvas px-3.5 py-2.5 text-xs text-brand-primary"
        >
          <div className="flex items-start gap-2">
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{notice}</span>
          </div>
          <Button variant="ghost" size="sm" onClick={() => setNotice(null)}>
            Dismiss
          </Button>
        </div>
      ) : null}

      <div className="mt-4">
        {isFirmAdmin ? (
          <div
            data-testid="project-access-admin"
            className="flex flex-col gap-3 rounded-md border border-border bg-canvas/60 px-4 py-3 text-sm text-brand-primary sm:flex-row sm:items-center sm:justify-between"
          >
            <p>
              <strong>Full Firm Workspace Access — All firm projects</strong> (not restricted by
              per-project assignments).
            </p>
            <Button asChild variant="secondary" size="sm">
              <Link to="/firm/assignments">Manage Team Assignments</Link>
            </Button>
          </div>
        ) : loading ? (
          <div data-testid="project-access-loading" className="space-y-2">
            <div className="h-12 animate-pulse rounded bg-border" />
            <div className="h-12 animate-pulse rounded bg-border" />
          </div>
        ) : error ? (
          <div
            role="alert"
            data-testid="project-access-error"
            className="flex flex-col gap-3 rounded-md border border-brand-primary bg-canvas px-4 py-3 text-sm text-brand-primary sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="space-y-0.5">
              <p className="font-semibold">Unable to load project assignments</p>
              <p className="text-xs text-muted-readable">{error.message}</p>
              {error.requestId ? (
                <p className="font-mono text-xs text-muted-readable">
                  Request ID: {error.requestId}
                </p>
              ) : null}
            </div>
            <Button variant="secondary" size="sm" onClick={() => setReloadTick((tick) => tick + 1)}>
              Retry
            </Button>
          </div>
        ) : items.length === 0 ? (
          <div
            data-testid="project-access-empty"
            className="rounded-md border border-border bg-canvas/60 px-4 py-6 text-center"
          >
            <Briefcase className="mx-auto h-6 w-6 text-muted-readable" aria-hidden="true" />
            <p className="mt-2 text-sm text-muted-readable">
              No projects currently assigned. Assign this team member to grant scoped matter access.
            </p>
          </div>
        ) : (
          <ul data-testid="project-access-list" className="space-y-2.5">
            {items.map((assignment) => {
              const restrictionCount = countActiveRestrictions(assignment.permissionsOverride);
              return (
                <li
                  key={assignment.id}
                  className="flex flex-col gap-3 rounded-md border border-border bg-canvas/40 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Briefcase
                        className="h-3.5 w-3.5 shrink-0 text-muted-readable"
                        aria-hidden="true"
                      />
                      <span className="truncate font-mono text-xs font-semibold text-brand-primary tabular-nums">
                        {assignment.projectId}
                      </span>
                      <AssignmentRoleBadge role={assignment.assignmentRole} />
                      <AssignmentStatusBadge status={assignment.status} />
                      {restrictionCount > 0 ? (
                        <Badge variant="default" className="tabular-nums">
                          {restrictionCount} restricted
                        </Badge>
                      ) : null}
                    </div>
                    <p className="text-xs text-muted-readable tabular-nums">
                      Assigned {formatDateTime(assignment.assignedAt)}
                      {assignment.status === 'ended'
                        ? ` · Ended ${formatDateTime(assignment.unassignedAt)}${
                            assignment.unassignReason ? ` (${assignment.unassignReason})` : ''
                          }`
                        : ''}
                    </p>
                  </div>

                  {assignment.status === 'active' ? (
                    <div className="flex shrink-0 items-center gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setEditingAssignment(assignment)}
                      >
                        Edit
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setUnassigningAssignment(assignment)}
                      >
                        Unassign
                      </Button>
                    </div>
                  ) : (
                    <span className="shrink-0 text-xs font-medium text-muted-readable">
                      Historical
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <AssignUserDialog
        open={assignOpen}
        users={[]}
        lockedUser={{ id: userId, fullName, email, mobile }}
        onClose={() => setAssignOpen(false)}
        onAssigned={(created) => {
          setAssignOpen(false);
          setNotice(`Assigned ${fullName} to project ${created.projectId}.`);
          setReloadTick((tick) => tick + 1);
          onAssignmentsChanged?.();
        }}
      />

      <EditAssignmentDialog
        open={editingAssignment !== null}
        assignment={editingAssignment}
        userLabel={fullName}
        onClose={() => setEditingAssignment(null)}
        onUpdated={(updated) => {
          setEditingAssignment(null);
          setNotice(`Updated assignment for project ${updated.projectId}.`);
          setReloadTick((tick) => tick + 1);
          onAssignmentsChanged?.();
        }}
      />

      <UnassignUserDialog
        open={unassigningAssignment !== null}
        assignment={unassigningAssignment}
        userLabel={fullName}
        onClose={() => setUnassigningAssignment(null)}
        onUnassigned={(ended) => {
          setUnassigningAssignment(null);
          setNotice(`Unassigned ${fullName} from project ${ended.projectId}. History retained.`);
          setReloadTick((tick) => tick + 1);
          onAssignmentsChanged?.();
        }}
      />
    </section>
  );
}
