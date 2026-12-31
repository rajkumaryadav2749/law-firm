import { CheckCircle2, Lock, Plus, RefreshCw, ShieldCheck, Sparkles, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { countGrantedMatrixCells, countVisibleSensitiveFields } from '@/config/permissions';
import { CreateRoleTemplateDialog } from '@/features/roles/components/CreateRoleTemplateDialog';
import {
  listRoleTemplates,
  type RoleTemplateDto,
  type RoleTemplatePaginatedMeta,
  seedDefaultRoleTemplates,
} from '@/features/roles/roleTemplatesApi';
import { UserRoleBadge } from '@/features/users/components/UserRoleBadge';
import { type ApiClientError, extractApiError } from '@/lib/apiClient';
import type { FirmUserType } from '@/store/authStore';

const DEFAULT_META: RoleTemplatePaginatedMeta = {
  page: 1,
  limit: 20,
  total: 0,
  totalPages: 0,
};

function TemplateStatusBadge({ isActive }: { isActive: boolean }) {
  return isActive ? (
    <Badge
      variant="default"
      data-testid="template-status-active"
      className="border-brand-primary/30 bg-canvas text-brand-primary"
    >
      <CheckCircle2 className="h-3.5 w-3.5 text-brand-primary" aria-hidden="true" />
      <span>Active</span>
    </Badge>
  ) : (
    <Badge
      variant="outline"
      data-testid="template-status-inactive"
      className="border-border bg-surface text-muted-readable"
    >
      <XCircle className="h-3.5 w-3.5 text-muted-readable" aria-hidden="true" />
      <span>Inactive</span>
    </Badge>
  );
}

export function RoleTemplatesPage() {
  const [items, setItems] = useState<RoleTemplateDto[]>([]);
  const [meta, setMeta] = useState<RoleTemplatePaginatedMeta>(DEFAULT_META);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState<ApiClientError | null>(null);

  const [statusFilter, setStatusFilter] = useState<'' | 'active' | 'inactive'>('');
  const [targetRoleFilter, setTargetRoleFilter] = useState<'' | FirmUserType>('');
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [reloadTick, setReloadTick] = useState(0);

  const [createOpen, setCreateOpen] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [seedError, setSeedError] = useState<ApiClientError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const requestKey = `${page}|${statusFilter}|${targetRoleFilter}|${appliedSearch}|${reloadTick}`;
  const loading = loadedKey !== requestKey;

  useEffect(() => {
    let cancelled = false;
    const isActiveParam =
      statusFilter === 'active' ? true : statusFilter === 'inactive' ? false : '';

    listRoleTemplates({
      page,
      limit: 20,
      isActive: isActiveParam,
      targetUserType: targetRoleFilter,
      search: appliedSearch,
      sortBy: 'name',
      sortOrder: 'asc',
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
  }, [requestKey, page, statusFilter, targetRoleFilter, appliedSearch]);

  const handleSearchSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setPage(1);
    setAppliedSearch(searchInput.trim());
  };

  const handleSeedDefaults = async () => {
    setSeeding(true);
    setSeedError(null);
    setNotice(null);
    try {
      const result = await seedDefaultRoleTemplates();
      setNotice(
        `Seeded ${result.created.length} starter role template${
          result.created.length === 1 ? '' : 's'
        } (${result.skipped.length} already present, D-05 defaults).`,
      );
      setPage(1);
      setReloadTick((tick) => tick + 1);
    } catch (err) {
      setSeedError(extractApiError(err));
    } finally {
      setSeeding(false);
    }
  };

  const handleTemplateCreated = (created: RoleTemplateDto) => {
    setCreateOpen(false);
    setNotice(`Created role template "${created.name}".`);
    setPage(1);
    setReloadTick((tick) => tick + 1);
  };

  const activeCount = items.filter((item) => item.isActive).length;
  const inactiveCount = items.filter((item) => !item.isActive).length;
  const defaultsCount = items.filter((item) => item.isSystemDefault).length;

  const hasActiveFilters = Boolean(statusFilter || targetRoleFilter || appliedSearch);

  if (!loading && error?.status === 403) {
    return (
      <section
        role="alert"
        data-testid="roles-permission-denied"
        className="rounded-lg border border-border bg-surface p-8 text-center"
      >
        <Lock className="mx-auto h-8 w-8 text-muted-readable" aria-hidden="true" />
        <h1 className="mt-3 text-lg font-semibold text-brand-primary">Access Restricted (403)</h1>
        <p className="mx-auto mt-1 max-w-md text-sm text-muted-readable">
          Firm administrator access is required to view or configure role templates.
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
            Role Templates
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-readable">
            Configure firm-scoped 16×6 permission matrices (80 applicable actions, 16 N/A locked)
            and default sensitive-field visibility flags.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={seeding} onClick={handleSeedDefaults}>
            <Sparkles className="h-4 w-4" aria-hidden="true" />
            <span>{seeding ? 'Seeding...' : 'Seed Starter Templates (D-05)'}</span>
          </Button>
          <Button variant="accent" onClick={() => setCreateOpen(true)}>
            <span>+ New Role Template</span>
          </Button>
        </div>
      </div>

      {notice ? (
        <div
          role="status"
          aria-live="polite"
          data-testid="roles-notice"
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

      {seedError ? (
        <div
          role="alert"
          data-testid="roles-seed-error"
          className="rounded-lg border border-brand-primary bg-surface px-4 py-3 text-sm text-brand-primary"
        >
          <p className="font-semibold">Unable to seed starter templates</p>
          <p className="text-xs text-muted-readable">{seedError.message}</p>
          {seedError.requestId ? (
            <p className="mt-1 font-mono text-xs text-muted-readable">
              Request ID: {seedError.requestId}
            </p>
          ) : null}
        </div>
      ) : null}

      <section aria-label="Role template summary" className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-lg border border-border bg-surface p-4">
          <p className="text-xs font-medium tracking-wide text-muted-readable uppercase">Total</p>
          <p className="mt-1 text-xl font-semibold text-brand-primary tabular-nums">{meta.total}</p>
        </div>
        <div className="rounded-lg border border-border bg-surface p-4">
          <p className="text-xs font-medium tracking-wide text-muted-readable uppercase">Active</p>
          <p className="mt-1 text-xl font-semibold text-brand-primary tabular-nums">
            {activeCount}
          </p>
        </div>
        <div className="rounded-lg border border-border bg-surface p-4">
          <p className="text-xs font-medium tracking-wide text-muted-readable uppercase">
            Inactive
          </p>
          <p className="mt-1 text-xl font-semibold text-brand-primary tabular-nums">
            {inactiveCount}
          </p>
        </div>
        <div className="rounded-lg border border-border bg-surface p-4">
          <p className="text-xs font-medium tracking-wide text-muted-readable uppercase">
            System Defaults
          </p>
          <p className="mt-1 text-xl font-semibold text-brand-primary tabular-nums">
            {defaultsCount}
          </p>
        </div>
      </section>

      <section className="rounded-lg border border-border bg-surface p-4">
        <form
          onSubmit={handleSearchSubmit}
          className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end"
        >
          <div className="space-y-1 md:col-span-5">
            <Label htmlFor="roles-search">Search Templates</Label>
            <Input
              id="roles-search"
              placeholder="Search by template name or description"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
            />
          </div>

          <div className="space-y-1 md:col-span-2">
            <Label htmlFor="roles-status-filter">Status</Label>
            <select
              id="roles-status-filter"
              value={statusFilter}
              onChange={(event) => {
                setPage(1);
                setStatusFilter(event.target.value as '' | 'active' | 'inactive');
              }}
              className="flex h-10 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-brand-primary focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-accent"
            >
              <option value="">All</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>

          <div className="space-y-1 md:col-span-3">
            <Label htmlFor="roles-target-filter">Target Role</Label>
            <select
              id="roles-target-filter"
              value={targetRoleFilter}
              onChange={(event) => {
                setPage(1);
                setTargetRoleFilter(event.target.value as '' | FirmUserType);
              }}
              className="flex h-10 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-brand-primary focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-accent"
            >
              <option value="">All</option>
              <option value="firmAdmin">Firm Admin</option>
              <option value="user">User (Associate)</option>
              <option value="staff">Staff (Clerk)</option>
            </select>
          </div>

          <div className="flex gap-2 md:col-span-2">
            <Button type="submit" variant="primary" className="flex-1">
              Search
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="icon"
              aria-label="Refresh templates"
              onClick={() => setReloadTick((tick) => tick + 1)}
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </form>
      </section>

      {error ? (
        <section
          role="alert"
          data-testid="roles-error"
          className="rounded-lg border border-brand-primary bg-surface p-6"
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-brand-primary">
                Unable to load role templates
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
          data-testid="roles-loading"
          className="space-y-3 rounded-lg border border-border bg-surface p-6"
        >
          {[0, 1, 2, 3].map((row) => (
            <div key={row} className="h-11 animate-pulse rounded bg-border" />
          ))}
        </section>
      ) : items.length === 0 ? (
        <section
          data-testid="roles-empty"
          className="rounded-lg border border-border bg-surface p-8 text-center"
        >
          <ShieldCheck className="mx-auto h-8 w-8 text-muted-readable" aria-hidden="true" />
          <h2 className="mt-3 text-lg font-semibold text-brand-primary">
            {hasActiveFilters ? 'No matching role templates' : 'No role templates configured yet'}
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-readable">
            {hasActiveFilters
              ? 'Try clearing your search or status filter.'
              : 'Seed the 5 least-privilege D-05 starter defaults or create a custom 16×6 template.'}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            {hasActiveFilters ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setStatusFilter('');
                  setTargetRoleFilter('');
                  setSearchInput('');
                  setAppliedSearch('');
                  setPage(1);
                }}
              >
                Clear Filters
              </Button>
            ) : (
              <>
                <Button variant="secondary" disabled={seeding} onClick={handleSeedDefaults}>
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  <span>Seed Starter Templates (D-05)</span>
                </Button>
                <Button variant="accent" onClick={() => setCreateOpen(true)}>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>New Role Template</span>
                </Button>
              </>
            )}
          </div>
        </section>
      ) : (
        <section className="overflow-hidden rounded-lg border border-border bg-surface">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] border-collapse text-left text-sm">
              <thead className="bg-brand-primary text-xs tracking-wide text-surface uppercase">
                <tr>
                  <th scope="col" className="px-4 py-3 font-semibold">
                    Template Name
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold">
                    Target Role
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold">
                    Status
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">
                    Enabled Actions
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">
                    Visible Sensitive Fields
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {items.map((tpl) => {
                  const enabledActions = countGrantedMatrixCells(tpl.permissions);
                  const visibleFields = countVisibleSensitiveFields(tpl.fieldVisibilityDefaults);
                  return (
                    <tr key={tpl.id} className="hover:bg-canvas/60">
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-brand-primary">{tpl.name}</span>
                          {tpl.isSystemDefault ? (
                            <Badge variant="shared">Starter Default</Badge>
                          ) : null}
                        </div>
                        {tpl.description ? (
                          <p className="mt-0.5 line-clamp-1 text-xs text-muted-readable">
                            {tpl.description}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">
                        <UserRoleBadge userType={tpl.targetUserType} />
                      </td>
                      <td className="px-4 py-3">
                        <TemplateStatusBadge isActive={tpl.isActive} />
                      </td>
                      <td className="px-4 py-3 text-right font-medium text-brand-primary tabular-nums">
                        {enabledActions} / 80
                      </td>
                      <td className="px-4 py-3 text-right font-medium text-brand-primary tabular-nums">
                        {visibleFields} / 6
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Button asChild variant="secondary" size="sm">
                          <Link to={`/firm/roles/${tpl.id}`}>Manage</Link>
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex flex-col gap-3 border-t border-border px-4 py-3 text-xs text-muted-readable sm:flex-row sm:items-center sm:justify-between">
            <span className="tabular-nums">
              Page {meta.page} of {Math.max(meta.totalPages, 1)} · {meta.total} template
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

      <CreateRoleTemplateDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={handleTemplateCreated}
      />
    </div>
  );
}
