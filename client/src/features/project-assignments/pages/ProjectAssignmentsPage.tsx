import { format } from 'date-fns';
import { Briefcase, CheckCircle2, Lock, Plus, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { AssignmentRoleBadge } from '@/features/project-assignments/components/AssignmentRoleBadge';
import { AssignmentStatusBadge } from '@/features/project-assignments/components/AssignmentStatusBadge';
import { AssignUserDialog } from '@/features/project-assignments/components/AssignUserDialog';
import { EditAssignmentDialog } from '@/features/project-assignments/components/EditAssignmentDialog';
import { UnassignUserDialog } from '@/features/project-assignments/components/UnassignUserDialog';
import {
  listProjectAssignments,
  type ProjectAssignmentDto,
  type ProjectAssignmentPaginatedMeta,
} from '@/features/project-assignments/projectAssignmentsApi';
import {
  countActiveRestrictions,
  OBJECT_ID_HEX_PATTERN,
  PROJECT_ASSIGNMENT_ROLE_LABELS,
  PROJECT_ASSIGNMENT_ROLES,
  type ProjectAssignmentRole,
  type ProjectAssignmentStatusFilter,
} from '@/features/project-assignments/projectAssignmentSchemas';
import { type FirmUserDto, listFirmUsers } from '@/features/users/usersApi';
import { type ApiClientError, extractApiError } from '@/lib/apiClient';

const DEFAULT_META: ProjectAssignmentPaginatedMeta = {
  page: 1,
  limit: 20,
  total: 0,
  totalPages: 0,
};

function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '—';
  return format(parsed, 'dd MMM yyyy, HH:mm');
}

export function ProjectAssignmentsPage() {
  const [items, setItems] = useState<ProjectAssignmentDto[]>([]);
  const [meta, setMeta] = useState<ProjectAssignmentPaginatedMeta>(DEFAULT_META);
  const [firmUsers, setFirmUsers] = useState<FirmUserDto[]>([]);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState<ApiClientError | null>(null);

  const [statusFilter, setStatusFilter] = useState<ProjectAssignmentStatusFilter>('active');
  const [roleFilter, setRoleFilter] = useState<'' | ProjectAssignmentRole>('');
  const [userFilter, setUserFilter] = useState('');
  const [projectInput, setProjectInput] = useState('');
  const [appliedProjectId, setAppliedProjectId] = useState('');
  const [projectValidationError, setProjectValidationError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [reloadTick, setReloadTick] = useState(0);

  const [assignOpen, setAssignOpen] = useState(false);
  const [editingAssignment, setEditingAssignment] = useState<ProjectAssignmentDto | null>(null);
  const [unassigningAssignment, setUnassigningAssignment] = useState<ProjectAssignmentDto | null>(
    null,
  );
  const [notice, setNotice] = useState<string | null>(null);

  const requestKey = `${page}|${statusFilter}|${roleFilter}|${userFilter}|${appliedProjectId}|${reloadTick}`;
  const loading = loadedKey !== requestKey;

  useEffect(() => {
    let cancelled = false;
    listFirmUsers({ page: 1, limit: 100, sortBy: 'fullName', sortOrder: 'asc' })
      .then((res) => {
        if (!cancelled) {
          setFirmUsers(res.items);
        }
      })
      .catch(() => {
        // Gracefully degrade to displaying raw userId if user directory lookup fails
      });
    return () => {
      cancelled = true;
    };
  }, [reloadTick]);

  useEffect(() => {
    let cancelled = false;

    listProjectAssignments({
      page,
      limit: 20,
      status: statusFilter,
      assignmentRole: roleFilter,
      userId: userFilter || undefined,
      projectId: appliedProjectId || undefined,
      sortBy: 'assignedAt',
      sortOrder: 'desc',
    })
      .then((res) => {
        if (cancelled) return;
        setItems(res.items);
        setMeta(res.meta);
        setError(null);
        setLoadedKey(requestKey);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(extractApiError(err));
        setItems([]);
        setMeta(DEFAULT_META);
        setLoadedKey(requestKey);
      });

    return () => {
      cancelled = true;
    };
  }, [requestKey, page, statusFilter, roleFilter, userFilter, appliedProjectId]);

  const userById = new Map<string, FirmUserDto>(firmUsers.map((u) => [u.id, u]));
  const nonAdminUsers = firmUsers.filter((u) => u.userType !== 'firmAdmin');

  const resolveUserDisplay = (userId: string) => {
    const matched = userById.get(userId);
    if (!matched) {
      return { primary: userId, secondary: 'Team Member ID', label: userId };
    }
    return {
      primary: matched.fullName,
      secondary: matched.email ?? matched.mobile ?? matched.id,
      label: matched.fullName,
    };
  };

  const handleProjectFilterSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = projectInput.trim();
    if (trimmed.length === 0) {
      setProjectValidationError(null);
      setAppliedProjectId('');
      setPage(1);
      return;
    }
    if (!OBJECT_ID_HEX_PATTERN.test(trimmed)) {
      setProjectValidationError('Enter a valid 24-character hex Project ObjectId or leave blank.');
      return;
    }
    setProjectValidationError(null);
    setAppliedProjectId(trimmed);
    setPage(1);
  };

  const clearFilters = () => {
    setStatusFilter('active');
    setRoleFilter('');
    setUserFilter('');
    setProjectInput('');
    setAppliedProjectId('');
    setProjectValidationError(null);
    setPage(1);
  };

  const activeShown = items.filter((item) => item.status === 'active').length;
  const endedShown = items.filter((item) => item.status === 'ended').length;
  const hasFilters = Boolean(
    statusFilter !== 'active' || roleFilter || userFilter || appliedProjectId,
  );

  if (!loading && error?.status === 403) {
    return (
      <section
        role="alert"
        data-testid="assignments-permission-denied"
        className="rounded-lg border border-border bg-surface p-8 text-center"
      >
        <Lock className="mx-auto h-8 w-8 text-muted-readable" aria-hidden="true" />
        <h1 className="mt-3 text-lg font-semibold text-brand-primary">Access Restricted (403)</h1>
        <p className="mx-auto mt-1 max-w-md text-sm text-muted-readable">
          Firm administrator access is required to manage project assignments.
        </p>
        {error.requestId ? (
          <p className="mt-3 font-mono text-xs text-muted-readable">
            Request ID: {error.requestId}
          </p>
        ) : null}
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-brand-primary">
            Project Assignments
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-readable">
            Assign firm Users and Staff to matters, apply restrict-only overrides, and inspect
            permanent dated assignment history. Historical rows are never deleted.
          </p>
        </div>

        <Button variant="accent" onClick={() => setAssignOpen(true)}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>+ Assign User</span>
        </Button>
      </div>

      {notice ? (
        <div
          role="status"
          aria-live="polite"
          data-testid="assignments-notice"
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

      <section aria-label="Assignment summary" className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-lg border border-border bg-surface p-4">
          <p className="text-xs font-medium tracking-wide text-muted-readable uppercase">
            Total Shown
          </p>
          <p className="mt-1 text-xl font-semibold text-brand-primary tabular-nums">{meta.total}</p>
        </div>
        <div className="rounded-lg border border-border bg-surface p-4">
          <p className="text-xs font-medium tracking-wide text-muted-readable uppercase">Active</p>
          <p className="mt-1 text-xl font-semibold text-brand-primary tabular-nums">
            {activeShown}
          </p>
        </div>
        <div className="rounded-lg border border-border bg-surface p-4">
          <p className="text-xs font-medium tracking-wide text-muted-readable uppercase">
            Ended History
          </p>
          <p className="mt-1 text-xl font-semibold text-brand-primary tabular-nums">{endedShown}</p>
        </div>
      </section>

      <section className="rounded-lg border border-border bg-surface p-4">
        <form
          onSubmit={handleProjectFilterSubmit}
          noValidate
          className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end"
        >
          <div className="space-y-1 md:col-span-2">
            <Label htmlFor="assignments-status-filter">Status</Label>
            <select
              id="assignments-status-filter"
              value={statusFilter}
              onChange={(event) => {
                setPage(1);
                setStatusFilter(event.target.value as ProjectAssignmentStatusFilter);
              }}
              className="flex h-10 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-brand-primary focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-accent"
            >
              <option value="active">Active</option>
              <option value="ended">Ended History</option>
              <option value="all">All</option>
            </select>
          </div>

          <div className="space-y-1 md:col-span-2">
            <Label htmlFor="assignments-role-filter">Role</Label>
            <select
              id="assignments-role-filter"
              value={roleFilter}
              onChange={(event) => {
                setPage(1);
                setRoleFilter(event.target.value as '' | ProjectAssignmentRole);
              }}
              className="flex h-10 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-brand-primary focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-accent"
            >
              <option value="">All</option>
              {PROJECT_ASSIGNMENT_ROLES.map((role) => (
                <option key={role} value={role}>
                  {PROJECT_ASSIGNMENT_ROLE_LABELS[role]}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1 md:col-span-3">
            <Label htmlFor="assignments-user-filter">Team Member</Label>
            <select
              id="assignments-user-filter"
              value={userFilter}
              onChange={(event) => {
                setPage(1);
                setUserFilter(event.target.value);
              }}
              className="flex h-10 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-brand-primary focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-accent"
            >
              <option value="">All Team Members</option>
              {nonAdminUsers.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.fullName} ({u.userType === 'staff' ? 'Staff' : 'User'})
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1 md:col-span-3">
            <Label htmlFor="assignments-project-filter">Project ID</Label>
            <Input
              id="assignments-project-filter"
              placeholder="24-hex ObjectId"
              value={projectInput}
              hasError={Boolean(projectValidationError)}
              className="font-mono tabular-nums"
              onChange={(event) => {
                setProjectInput(event.target.value);
                if (projectValidationError) setProjectValidationError(null);
              }}
            />
          </div>

          <div className="flex gap-2 md:col-span-2">
            <Button type="submit" variant="primary" className="flex-1">
              Apply
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="icon"
              aria-label="Refresh assignments"
              onClick={() => setReloadTick((tick) => tick + 1)}
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>

          {projectValidationError ? (
            <p
              role="alert"
              data-testid="assignments-project-filter-error"
              className="text-xs font-medium text-brand-primary md:col-span-12"
            >
              {projectValidationError}
            </p>
          ) : null}
        </form>
      </section>

      {error ? (
        <section
          role="alert"
          data-testid="assignments-error"
          className="rounded-lg border border-brand-primary bg-surface p-6"
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-brand-primary">
                Unable to load project assignments
              </h2>
              <p className="text-sm text-muted-readable">{error.message}</p>
              {error.requestId ? (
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
      ) : loading ? (
        <section
          data-testid="assignments-loading"
          className="space-y-3 rounded-lg border border-border bg-surface p-6"
        >
          {[0, 1, 2, 3].map((row) => (
            <div key={row} className="h-11 animate-pulse rounded bg-border" />
          ))}
        </section>
      ) : items.length === 0 ? (
        <section
          data-testid="assignments-empty"
          className="rounded-lg border border-border bg-surface p-8 text-center"
        >
          <Briefcase className="mx-auto h-8 w-8 text-muted-readable" aria-hidden="true" />
          <h2 className="mt-3 text-lg font-semibold text-brand-primary">
            {hasFilters ? 'No matching project assignments' : 'No active project assignments yet'}
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-readable">
            {hasFilters
              ? 'Try clearing or adjusting your status, role, team member, or Project ID filter.'
              : 'Assign a User or Staff member to a firm project to grant scoped matter access.'}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            {hasFilters ? (
              <Button variant="secondary" onClick={clearFilters}>
                Clear Filters
              </Button>
            ) : null}
            <Button variant="accent" onClick={() => setAssignOpen(true)}>
              + Assign User
            </Button>
          </div>
        </section>
      ) : (
        <section className="overflow-hidden rounded-lg border border-border bg-surface">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] border-collapse text-left text-sm">
              <thead className="sticky top-0 bg-brand-primary text-xs tracking-wide text-surface uppercase">
                <tr>
                  <th scope="col" className="px-4 py-3 font-semibold">
                    Team Member
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold">
                    Project ID
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold">
                    Assignment Role
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold">
                    Status
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold">
                    Timeline
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold">
                    Restrictions
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {items.map((assignment) => {
                  const userDisplay = resolveUserDisplay(assignment.userId);
                  const restrictionCount = countActiveRestrictions(assignment.permissionsOverride);

                  return (
                    <tr key={assignment.id} className="hover:bg-canvas/60">
                      <td className="px-4 py-3">
                        <p className="font-medium text-brand-primary">{userDisplay.primary}</p>
                        <p className="text-xs text-muted-readable">{userDisplay.secondary}</p>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-brand-primary tabular-nums">
                        {assignment.projectId}
                      </td>
                      <td className="px-4 py-3">
                        <AssignmentRoleBadge role={assignment.assignmentRole} />
                      </td>
                      <td className="px-4 py-3">
                        <AssignmentStatusBadge status={assignment.status} />
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <p className="text-brand-primary tabular-nums">
                          Assigned {formatDateTime(assignment.assignedAt)}
                        </p>
                        {assignment.status === 'ended' ? (
                          <p className="mt-0.5 text-muted-readable tabular-nums">
                            Ended {formatDateTime(assignment.unassignedAt)}
                            {assignment.unassignReason ? ` · ${assignment.unassignReason}` : ''}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">
                        {restrictionCount === 0 ? (
                          <span className="text-xs text-muted-readable">None</span>
                        ) : (
                          <Badge variant="default" className="tabular-nums">
                            {restrictionCount} restricted
                          </Badge>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {assignment.status === 'active' ? (
                          <div className="inline-flex items-center justify-end gap-2">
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
                          <span className="text-xs font-medium text-muted-readable">
                            Historical
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex flex-col gap-3 border-t border-border px-4 py-3 text-xs text-muted-readable sm:flex-row sm:items-center sm:justify-between">
            <span className="tabular-nums">
              Page {meta.page} of {Math.max(meta.totalPages, 1)} · {meta.total} assignment
              {meta.total === 1 ? '' : 's'}
            </span>
            <div className="flex gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={meta.page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={meta.totalPages === 0 || meta.page >= meta.totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        </section>
      )}

      <AssignUserDialog
        open={assignOpen}
        users={firmUsers}
        onClose={() => setAssignOpen(false)}
        onAssigned={(created) => {
          setAssignOpen(false);
          setNotice(
            `Assigned ${resolveUserDisplay(created.userId).label} to project ${created.projectId}.`,
          );
          setPage(1);
          setReloadTick((tick) => tick + 1);
        }}
      />

      <EditAssignmentDialog
        open={editingAssignment !== null}
        assignment={editingAssignment}
        userLabel={editingAssignment ? resolveUserDisplay(editingAssignment.userId).label : ''}
        onClose={() => setEditingAssignment(null)}
        onUpdated={(updated) => {
          setEditingAssignment(null);
          setNotice(`Updated assignment for project ${updated.projectId}.`);
          setReloadTick((tick) => tick + 1);
        }}
      />

      <UnassignUserDialog
        open={unassigningAssignment !== null}
        assignment={unassigningAssignment}
        userLabel={
          unassigningAssignment ? resolveUserDisplay(unassigningAssignment.userId).label : ''
        }
        onClose={() => setUnassigningAssignment(null)}
        onUnassigned={(ended) => {
          setUnassigningAssignment(null);
          setNotice(
            `Unassigned ${resolveUserDisplay(ended.userId).label} from project ${ended.projectId}. History retained.`,
          );
          setReloadTick((tick) => tick + 1);
        }}
      />
    </div>
  );
}
