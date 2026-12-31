import { format } from 'date-fns';
import { AlertCircle, CheckCircle2, Lock, RefreshCw, Search, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CreateUserDialog } from '@/features/users/components/CreateUserDialog';
import { UserRoleBadge } from '@/features/users/components/UserRoleBadge';
import { UserStatusBadge } from '@/features/users/components/UserStatusBadge';
import {
  type FirmUserDto,
  listFirmUsers,
  type PaginatedMeta,
  type SortOrder,
} from '@/features/users/usersApi';
import {
  USER_SORT_OPTIONS,
  type UserAccountStatus,
  type UserSortField,
} from '@/features/users/userSchemas';
import { type ApiClientError, extractApiError } from '@/lib/apiClient';
import type { FirmUserType } from '@/store/authStore';

const DEFAULT_PAGE_LIMIT = 10;

function formatLastLogin(iso: string | null): string {
  if (!iso) return 'Never signed in';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return 'Never signed in';
  return format(parsed, 'dd MMM yyyy, HH:mm');
}

export function FirmUsersPage() {
  const [users, setUsers] = useState<FirmUserDto[]>([]);
  const [meta, setMeta] = useState<PaginatedMeta>({
    page: 1,
    limit: DEFAULT_PAGE_LIMIT,
    total: 0,
    totalPages: 0,
  });
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState<ApiClientError | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);

  const [roleFilter, setRoleFilter] = useState<FirmUserType | ''>('');
  const [statusFilter, setStatusFilter] = useState<UserAccountStatus | ''>('');
  const [searchInput, setSearchInput] = useState('');
  const [sortBy, setSortBy] = useState<UserSortField>('createdAt');
  const [sortOrder, setSortOrder] = useState<SortOrder>('desc');
  const [page, setPage] = useState(1);
  const [reloadTick, setReloadTick] = useState(0);
  const [createOpen, setCreateOpen] = useState(false);

  const requestKey = `${page}|${roleFilter}|${statusFilter}|${searchInput}|${sortBy}|${sortOrder}|${reloadTick}`;
  const loading = loadedKey !== requestKey;

  useEffect(() => {
    let cancelled = false;

    listFirmUsers({
      page,
      limit: DEFAULT_PAGE_LIMIT,
      userType: roleFilter,
      status: statusFilter,
      search: searchInput,
      sortBy,
      sortOrder,
    })
      .then((response) => {
        if (cancelled) return;
        setUsers(response.items);
        setMeta(response.meta);
        setError(null);
        setLoadedKey(requestKey);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(extractApiError(err));
        setUsers([]);
        setLoadedKey(requestKey);
      });

    return () => {
      cancelled = true;
    };
  }, [requestKey, page, roleFilter, statusFilter, searchInput, sortBy, sortOrder]);

  const counts = users.reduce(
    (acc, u) => {
      if (u.status === 'active') acc.active += 1;
      else if (u.status === 'invited') acc.invited += 1;
      else acc.inactiveOrLocked += 1;
      return acc;
    },
    { active: 0, invited: 0, inactiveOrLocked: 0 },
  );

  const handleCreated = (created: FirmUserDto, mode: 'invite' | 'direct') => {
    setCreateOpen(false);
    setSuccessNotice(
      mode === 'invite'
        ? `Invited ${created.fullName}. Token delivered out-of-band; status will become active once accepted.`
        : `Created active account for ${created.fullName}.`,
    );
    setPage(1);
    setReloadTick((tick) => tick + 1);
  };

  const hasFilters = roleFilter !== '' || statusFilter !== '' || searchInput.trim().length > 0;
  const isPermissionDenied = error?.status === 403;

  return (
    <div className="space-y-6">
      <section className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-brand-primary">
            Users &amp; Staff
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-readable">
            Manage firm-scoped accounts, invite or provision team members, and review lifecycle
            status and project access scope. Accounts are never hard-deleted.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="md"
            disabled={loading}
            onClick={() => setReloadTick((tick) => tick + 1)}
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Refresh</span>
          </Button>
          {isPermissionDenied ? null : (
            <Button variant="accent" size="md" onClick={() => setCreateOpen(true)}>
              + Add / Invite User
            </Button>
          )}
        </div>
      </section>

      {successNotice ? (
        <div
          role="status"
          aria-live="polite"
          data-testid="users-success-banner"
          className="flex items-start justify-between gap-3 rounded-lg border border-accent bg-surface px-4 py-3 text-sm text-brand-primary"
        >
          <div className="flex items-start gap-2">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{successNotice}</span>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setSuccessNotice(null)}
            aria-label="Dismiss success notice"
          >
            Dismiss
          </Button>
        </div>
      ) : null}

      {isPermissionDenied ? (
        <section
          role="alert"
          data-testid="users-permission-denied"
          className="rounded-lg border border-border bg-surface p-8 text-center"
        >
          <Lock className="mx-auto h-8 w-8 text-muted-readable" aria-hidden="true" />
          <h2 className="mt-3 text-lg font-semibold text-brand-primary">Access Restricted (403)</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-readable">
            Firm administrator access is required to view or manage Users &amp; Staff.
          </p>
          {error.requestId ? (
            <p className="mt-3 font-mono text-xs text-muted-readable">
              Request ID: {error.requestId}
            </p>
          ) : null}
        </section>
      ) : (
        <>
          <section
            aria-label="Users summary counts"
            className="grid grid-cols-2 gap-4 lg:grid-cols-4"
          >
            <article className="rounded-lg border border-border bg-surface p-4">
              <p className="text-xs font-medium tracking-wide text-muted-readable uppercase">
                Total
              </p>
              <p className="mt-2 text-2xl font-semibold text-brand-primary tabular-nums">
                {loading ? '—' : meta.total}
              </p>
              <p className="mt-1 text-xs text-muted-readable">Matching accounts</p>
            </article>
            <article className="rounded-lg border border-border bg-surface p-4">
              <p className="text-xs font-medium tracking-wide text-muted-readable uppercase">
                Active
              </p>
              <p className="mt-2 text-2xl font-semibold text-brand-primary tabular-nums">
                {loading ? '—' : counts.active}
              </p>
              <p className="mt-1 text-xs text-muted-readable">On current page</p>
            </article>
            <article className="rounded-lg border border-border bg-surface p-4">
              <p className="text-xs font-medium tracking-wide text-muted-readable uppercase">
                Invited
              </p>
              <p className="mt-2 text-2xl font-semibold text-brand-primary tabular-nums">
                {loading ? '—' : counts.invited}
              </p>
              <p className="mt-1 text-xs text-muted-readable">Awaiting setup</p>
            </article>
            <article className="rounded-lg border border-border bg-surface p-4">
              <p className="text-xs font-medium tracking-wide text-muted-readable uppercase">
                Inactive / Locked
              </p>
              <p className="mt-2 text-2xl font-semibold text-brand-primary tabular-nums">
                {loading ? '—' : counts.inactiveOrLocked}
              </p>
              <p className="mt-1 text-xs text-muted-readable">On current page</p>
            </article>
          </section>

          <section
            aria-label="Filter users"
            className="grid grid-cols-1 gap-3 rounded-lg border border-border bg-surface p-4 md:grid-cols-5"
          >
            <div className="space-y-1 md:col-span-2">
              <Label htmlFor="users-search">Search Users</Label>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-3 left-3 h-4 w-4 text-muted"
                  aria-hidden="true"
                />
                <Input
                  id="users-search"
                  placeholder="Search by name, email, or mobile..."
                  value={searchInput}
                  className="pl-9"
                  onChange={(event) => {
                    setSearchInput(event.target.value);
                    setPage(1);
                  }}
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label htmlFor="users-role-filter">Role</Label>
              <select
                id="users-role-filter"
                value={roleFilter}
                onChange={(event) => {
                  setRoleFilter(event.target.value as FirmUserType | '');
                  setPage(1);
                }}
                className="flex h-10 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-brand-primary focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-accent"
              >
                <option value="">All</option>
                <option value="firmAdmin">Firm Admin</option>
                <option value="user">User</option>
                <option value="staff">Staff</option>
              </select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="users-status-filter">Status</Label>
              <select
                id="users-status-filter"
                value={statusFilter}
                onChange={(event) => {
                  setStatusFilter(event.target.value as UserAccountStatus | '');
                  setPage(1);
                }}
                className="flex h-10 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-brand-primary focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-accent"
              >
                <option value="">All</option>
                <option value="active">Active</option>
                <option value="invited">Invited</option>
                <option value="inactive">Inactive</option>
                <option value="locked">Locked</option>
              </select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="users-sort-by">Sort</Label>
              <div className="flex gap-2">
                <select
                  id="users-sort-by"
                  value={sortBy}
                  onChange={(event) => {
                    setSortBy(event.target.value as UserSortField);
                    setPage(1);
                  }}
                  className="flex h-10 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-brand-primary focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-accent"
                >
                  {USER_SORT_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <Button
                  variant="secondary"
                  size="md"
                  aria-label={`Sort order: ${sortOrder === 'asc' ? 'Ascending' : 'Descending'}`}
                  onClick={() => {
                    setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
                    setPage(1);
                  }}
                >
                  {sortOrder === 'asc' ? 'Asc' : 'Desc'}
                </Button>
              </div>
            </div>
          </section>

          {error ? (
            <section
              role="alert"
              data-testid="users-error-state"
              className="rounded-lg border border-brand-primary bg-surface p-6"
            >
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-3">
                  <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                  <div className="space-y-1">
                    <h2 className="text-base font-semibold text-brand-primary">
                      Unable to load Users &amp; Staff
                    </h2>
                    <p className="text-sm text-muted-readable">{error.message}</p>
                    {error.requestId ? (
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
          ) : loading ? (
            <section
              aria-label="Loading users"
              data-testid="users-loading-skeleton"
              className="overflow-hidden rounded-lg border border-border bg-surface"
            >
              <div className="h-11 bg-brand-primary" />
              <div className="divide-y divide-border p-4">
                {[0, 1, 2, 3].map((rowIdx) => (
                  <div key={rowIdx} className="flex items-center gap-4 py-3">
                    <div className="h-4 flex-1 animate-pulse rounded bg-border" />
                    <div className="h-6 w-24 animate-pulse rounded-full bg-border" />
                    <div className="h-6 w-20 animate-pulse rounded-full bg-border" />
                    <div className="h-4 w-28 animate-pulse rounded bg-border" />
                    <div className="h-4 w-24 animate-pulse rounded bg-border" />
                  </div>
                ))}
              </div>
            </section>
          ) : users.length === 0 ? (
            <section
              data-testid="users-empty-state"
              className="rounded-lg border border-border bg-surface p-10 text-center"
            >
              <Users className="mx-auto h-8 w-8 text-muted-readable" aria-hidden="true" />
              <h2 className="mt-3 text-base font-semibold text-brand-primary">
                {hasFilters ? 'No users match your filters' : 'No team members added yet'}
              </h2>
              <p className="mx-auto mt-1 max-w-md text-sm text-muted-readable">
                {hasFilters
                  ? 'Try adjusting the search text, role, or status filters.'
                  : 'Invite or create associates and clerks inside this firm workspace.'}
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                {hasFilters ? (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setRoleFilter('');
                      setStatusFilter('');
                      setSearchInput('');
                      setPage(1);
                    }}
                  >
                    Clear Filters
                  </Button>
                ) : null}
                <Button variant="accent" onClick={() => setCreateOpen(true)}>
                  + Add / Invite User
                </Button>
              </div>
            </section>
          ) : (
            <section className="overflow-hidden rounded-lg border border-border bg-surface">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] border-collapse text-left text-sm">
                  <thead className="sticky top-0 bg-brand-primary text-xs tracking-wide text-surface uppercase">
                    <tr>
                      <th scope="col" className="px-4 py-3 font-semibold">
                        Name &amp; Contact
                      </th>
                      <th scope="col" className="px-4 py-3 font-semibold">
                        Role
                      </th>
                      <th scope="col" className="px-4 py-3 font-semibold">
                        Status
                      </th>
                      <th scope="col" className="px-4 py-3 font-semibold">
                        Last Login
                      </th>
                      <th scope="col" className="px-4 py-3 font-semibold">
                        Project Access
                      </th>
                      <th scope="col" className="px-4 py-3 text-right font-semibold">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {users.map((item) => (
                      <tr key={item.id} className="hover:bg-canvas/60">
                        <td className="px-4 py-3">
                          <p className="font-medium text-brand-primary">{item.fullName}</p>
                          <p className="text-xs text-muted-readable">
                            {item.email ?? 'No email'}
                            {item.mobile ? ` · ${item.mobile}` : ''}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <UserRoleBadge userType={item.userType} />
                        </td>
                        <td className="px-4 py-3">
                          <UserStatusBadge status={item.status} />
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-readable tabular-nums">
                          {formatLastLogin(item.lastLoginAt)}
                        </td>
                        <td className="px-4 py-3">
                          {item.userType === 'firmAdmin' ? (
                            <Badge variant="default">All Firm Projects</Badge>
                          ) : (
                            <Badge variant="outline" className="tabular-nums">
                              {item.assignedProjectIdsCache.length} assigned
                            </Badge>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Button asChild variant="secondary" size="sm">
                            <Link to={`/firm/users/${item.id}`}>View Details</Link>
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-col gap-3 border-t border-border bg-surface px-4 py-3 text-xs text-muted-readable sm:flex-row sm:items-center sm:justify-between">
                <p className="tabular-nums">
                  Page {meta.page} of {Math.max(1, meta.totalPages)} · {meta.total} account
                  {meta.total === 1 ? '' : 's'}
                </p>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={page <= 1 || loading}
                    onClick={() => setPage((prev) => Math.max(1, prev - 1))}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={meta.totalPages === 0 || page >= meta.totalPages || loading}
                    onClick={() => setPage((prev) => prev + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            </section>
          )}
        </>
      )}

      <CreateUserDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={handleCreated}
      />
    </div>
  );
}
