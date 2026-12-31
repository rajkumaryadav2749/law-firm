import { CheckCircle2, Lock, RotateCcw, ShieldAlert } from 'lucide-react';
import { useEffect, useState } from 'react';

import { PermissionMatrixGrid } from '@/components/permissions/PermissionMatrixGrid';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  createDefaultFieldVisibilityFlags,
  type FieldVisibilityFlags,
  type PermissionActionCode,
  type PermissionModuleCode,
  type PermissionOverrides,
  type PermissionOverrideValue,
  type SensitiveFieldFlagKey,
} from '@/config/permissions';
import { FieldVisibilityToggles } from '@/features/roles/components/FieldVisibilityToggles';
import {
  getUserPermissions,
  listRoleTemplates,
  type RoleTemplateDto,
  updateUserPermissions,
  type UserEffectivePermissionsDto,
} from '@/features/roles/roleTemplatesApi';
import { type ApiClientError, extractApiError } from '@/lib/apiClient';
import type { FirmUserType } from '@/store/authStore';

export interface UserPermissionsSectionProps {
  userId: string;
  userType: FirmUserType;
  onAuthzVersionChanged?: (nextVersion: number) => void;
}

function toSparseOverrides(raw: Record<string, Record<string, boolean>>): PermissionOverrides {
  const next: PermissionOverrides = {};
  for (const [mod, row] of Object.entries(raw)) {
    const bucket: Partial<Record<PermissionActionCode, PermissionOverrideValue>> = {};
    for (const [action, val] of Object.entries(row)) {
      if (typeof val === 'boolean') {
        bucket[action as PermissionActionCode] = val;
      }
    }
    if (Object.keys(bucket).length > 0) {
      next[mod as PermissionModuleCode] = bucket;
    }
  }
  return next;
}

/**
 * Embedded Firm Admin panel inside `FirmUserDetailPage` for:
 * - Assigning exactly ONE active Role Template (`RBAC-001`)
 * - Managing sparse 16×6 individual overrides (`RBAC-002`)
 * - Managing the 6 sensitive-field visibility flags (`RBAC-007`)
 */
export function UserPermissionsSection({
  userId,
  userType,
  onAuthzVersionChanged,
}: UserPermissionsSectionProps) {
  const [data, setData] = useState<UserEffectivePermissionsDto | null>(null);
  const [templates, setTemplates] = useState<RoleTemplateDto[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [overrides, setOverrides] = useState<PermissionOverrides>({});
  const [fieldFlags, setFieldFlags] = useState<FieldVisibilityFlags>(() =>
    createDefaultFieldVisibilityFlags(),
  );

  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<ApiClientError | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<ApiClientError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const requestKey = `${userId}|${reloadTick}`;
  const loading = loadedKey !== requestKey;

  useEffect(() => {
    let cancelled = false;

    Promise.all([
      getUserPermissions(userId),
      listRoleTemplates({ isActive: true, limit: 100, sortBy: 'name', sortOrder: 'asc' }),
    ])
      .then(([perms, tplList]) => {
        if (cancelled) return;
        setData(perms);
        setTemplates(tplList.items);
        setSelectedTemplateId(perms.roleTemplate.id);
        setOverrides(toSparseOverrides(perms.permissionOverrides));
        setFieldFlags({ ...perms.effectiveFieldVisibility });
        setLoadError(null);
        setLoadedKey(requestKey);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLoadError(extractApiError(err));
        setData(null);
        setLoadedKey(requestKey);
      });

    return () => {
      cancelled = true;
    };
  }, [requestKey, userId]);

  const handleOverrideChange = (
    moduleCode: PermissionModuleCode,
    action: PermissionActionCode,
    nextValue: PermissionOverrideValue,
  ) => {
    setOverrides((prev) => {
      const currentRow = { ...(prev[moduleCode] ?? {}) };
      if (nextValue === null) {
        delete currentRow[action];
      } else {
        currentRow[action] = nextValue;
      }
      const next: PermissionOverrides = { ...prev };
      if (Object.keys(currentRow).length === 0) {
        delete next[moduleCode];
      } else {
        next[moduleCode] = currentRow;
      }
      return next;
    });
  };

  const handleFieldFlagChange = (key: SensitiveFieldFlagKey, nextValue: boolean) => {
    setFieldFlags((prev) => ({
      ...prev,
      [key]: nextValue,
    }));
  };

  const applyServerResponse = (updated: UserEffectivePermissionsDto, message: string) => {
    setData(updated);
    setSelectedTemplateId(updated.roleTemplate.id);
    setOverrides(toSparseOverrides(updated.permissionOverrides));
    setFieldFlags({ ...updated.effectiveFieldVisibility });
    setNotice(`${message} (authzVersion v${updated.authzVersion}).`);
    onAuthzVersionChanged?.(updated.authzVersion);
  };

  const buildOverridePayload = (): PermissionOverrides => {
    // Include explicit nulls for keys cleared relative to server snapshot so PATCH removes them
    const payload: PermissionOverrides = {};
    const prevRaw = data?.permissionOverrides ?? {};
    const moduleKeys = new Set<string>([...Object.keys(prevRaw), ...Object.keys(overrides)]);

    for (const modKey of moduleKeys) {
      const mod = modKey as PermissionModuleCode;
      const prevRow = prevRaw[modKey] ?? {};
      const nextRow = overrides[mod] ?? {};
      const actionKeys = new Set<string>([...Object.keys(prevRow), ...Object.keys(nextRow)]);
      const patchRow: Partial<Record<PermissionActionCode, PermissionOverrideValue>> = {};

      for (const actKey of actionKeys) {
        const action = actKey as PermissionActionCode;
        const nextVal = nextRow[action];
        const prevVal = prevRow[actKey];
        if (nextVal === undefined && prevVal !== undefined) {
          patchRow[action] = null;
        } else if (nextVal !== undefined) {
          patchRow[action] = nextVal;
        }
      }

      if (Object.keys(patchRow).length > 0) {
        payload[mod] = patchRow;
      }
    }

    return payload;
  };

  const handleSave = async () => {
    if (!data) return;
    setSaving(true);
    setSaveError(null);
    setNotice(null);

    try {
      const overridePayload = buildOverridePayload();
      const updated = await updateUserPermissions(userId, {
        ...(selectedTemplateId ? { roleTemplateId: selectedTemplateId } : {}),
        ...(Object.keys(overridePayload).length > 0
          ? { permissionOverrides: overridePayload }
          : {}),
        fieldVisibility: fieldFlags,
      });
      applyServerResponse(updated, 'Saved role template, overrides, and sensitive field flags');
    } catch (err) {
      setSaveError(extractApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleResetAllOverrides = async () => {
    setSaving(true);
    setSaveError(null);
    setNotice(null);
    try {
      const updated = await updateUserPermissions(userId, { resetOverrides: true });
      applyServerResponse(updated, 'All individual overrides cleared back to template defaults');
    } catch (err) {
      setSaveError(extractApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleResetFieldVisibility = async () => {
    setSaving(true);
    setSaveError(null);
    setNotice(null);
    try {
      const updated = await updateUserPermissions(userId, {
        resetFieldVisibilityToTemplate: true,
      });
      applyServerResponse(updated, 'Sensitive field visibility reset to template defaults');
    } catch (err) {
      setSaveError(extractApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const selectedTemplate =
    templates.find((tpl) => tpl.id === selectedTemplateId) ?? data?.roleTemplate;

  const templateOptions = (() => {
    if (!data) return templates;
    const exists = templates.some((tpl) => tpl.id === data.roleTemplate.id);
    return exists ? templates : [data.roleTemplate, ...templates];
  })();

  if (loading) {
    return (
      <section
        data-testid="user-permissions-loading"
        className="space-y-3 rounded-lg border border-border bg-surface p-6"
      >
        <div className="h-6 w-56 animate-pulse rounded bg-border" />
        <div className="h-24 animate-pulse rounded bg-border" />
      </section>
    );
  }

  if (loadError?.status === 403) {
    return (
      <section
        role="alert"
        data-testid="user-permissions-permission-denied"
        className="rounded-lg border border-border bg-surface p-6 text-center"
      >
        <Lock className="mx-auto h-6 w-6 text-muted-readable" aria-hidden="true" />
        <p className="mt-2 text-sm font-semibold text-brand-primary">
          Permissions Panel Restricted (403)
        </p>
        <p className="mt-1 text-xs text-muted-readable">
          Firm administrator access is required to manage role templates and field visibility.
        </p>
      </section>
    );
  }

  if (loadError || !data) {
    return (
      <section
        role="alert"
        data-testid="user-permissions-error"
        className="rounded-lg border border-brand-primary bg-surface p-6"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-brand-primary">
              Unable to load role &amp; permissions
            </h2>
            <p className="text-xs text-muted-readable">
              {loadError?.message ?? 'Unexpected error loading permissions.'}
            </p>
            {loadError?.requestId ? (
              <p className="mt-1 font-mono text-xs text-muted-readable">
                Request ID: {loadError.requestId}
              </p>
            ) : null}
          </div>
          <Button variant="secondary" size="sm" onClick={() => setReloadTick((tick) => tick + 1)}>
            Retry
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section
      data-testid="user-permissions-section"
      className="space-y-6 rounded-lg border border-border bg-surface p-6"
    >
      <div className="flex flex-col gap-2 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-brand-primary">
            Role Template, Overrides &amp; Sensitive Field Visibility
          </h2>
          <p className="mt-0.5 text-xs text-muted-readable">
            Each user is assigned exactly one Role Template plus optional individual overrides.
          </p>
        </div>
        <Badge variant="outline" className="tabular-nums">
          authzVersion v{data.authzVersion}
        </Badge>
      </div>

      {notice ? (
        <div
          role="status"
          aria-live="polite"
          data-testid="user-permissions-notice"
          className="flex items-start justify-between gap-3 rounded-md border border-accent bg-canvas px-4 py-3 text-sm text-brand-primary"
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

      {saveError ? (
        <div
          role="alert"
          aria-live="assertive"
          data-testid="user-permissions-save-error"
          className="rounded-md border border-brand-primary bg-canvas px-4 py-3 text-sm text-brand-primary"
        >
          <p className="font-semibold">
            {saveError.status === 403
              ? 'Blocked by Panel Ceiling or Permission Rule (403)'
              : saveError.status === 409
                ? 'Conflict — Permission Update Rejected (409)'
                : 'Unable to Save Permissions'}
          </p>
          <p className="mt-0.5 text-xs text-muted-readable">{saveError.message}</p>
          {saveError.requestId ? (
            <p className="mt-1 font-mono text-xs text-muted-readable">
              Request ID: {saveError.requestId}
            </p>
          ) : null}
        </div>
      ) : null}

      {/* Single Role Template Selector (RBAC-001) */}
      <div className="max-w-lg space-y-1.5">
        <Label htmlFor="user-role-template-select">Assigned Role Template</Label>
        <select
          id="user-role-template-select"
          value={selectedTemplateId}
          disabled={saving}
          onChange={(event) => setSelectedTemplateId(event.target.value)}
          className="flex h-10 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-brand-primary focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:bg-canvas disabled:opacity-60"
        >
          {templateOptions.map((tpl) => (
            <option key={tpl.id} value={tpl.id}>
              {tpl.name}
              {tpl.isActive ? '' : ' (Inactive)'}
            </option>
          ))}
        </select>
        <p className="text-xs text-muted-readable">
          Each user is assigned exactly one Role Template plus optional individual overrides.
        </p>
      </div>

      {/* Panel Ceiling Notices (RBAC-005) */}
      {userType === 'staff' ? (
        <div
          data-testid="ceiling-notice-staff"
          className="flex items-start gap-2.5 rounded-md border border-accent bg-canvas px-4 py-3 text-xs text-brand-primary"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>
            <strong>Hard Panel Ceiling (RBAC-005):</strong> <strong>PAYMENT_PAY</strong> and{' '}
            <strong>USER_STAFF_MANAGEMENT</strong> are permanently locked by the Staff panel ceiling
            and cannot be granted via overrides.
          </p>
        </div>
      ) : userType !== 'firmAdmin' ? (
        <div
          data-testid="ceiling-notice-user"
          className="flex items-start gap-2.5 rounded-md border border-accent bg-canvas px-4 py-3 text-xs text-brand-primary"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>
            <strong>Hard Panel Ceiling (RBAC-005):</strong> <strong>USER_STAFF_MANAGEMENT</strong>{' '}
            is locked by the panel ceiling for non-admin roles and cannot be granted via overrides.
          </p>
        </div>
      ) : null}

      {/* Individual 16×6 Overrides Matrix (RBAC-002) */}
      <div className="space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-sm font-semibold text-brand-primary">
              Individual 16×6 Permission Overrides
            </h3>
            <p className="text-xs text-muted-readable">
              Explicit Deny always beats template allow. N/A cells render as — and cannot be set.
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={saving}
            onClick={handleResetAllOverrides}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Reset All Overrides</span>
          </Button>
        </div>
        <PermissionMatrixGrid
          mode="override"
          value={overrides}
          templateValue={selectedTemplate?.permissions}
          readOnly={saving}
          onChange={handleOverrideChange}
        />
      </div>

      {/* 6 Sensitive Field Visibility Flags (RBAC-007) */}
      <div className="space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-sm font-semibold text-brand-primary">
              Sensitive Field Visibility Flags (6)
            </h3>
            <p className="text-xs text-muted-readable">
              Enforced server-side across JSON APIs, timelines, PDF, and Excel exports (RBAC-007).
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={saving}
            onClick={handleResetFieldVisibility}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Reset to Template Defaults</span>
          </Button>
        </div>
        <FieldVisibilityToggles
          value={fieldFlags}
          readOnly={saving}
          idPrefix="user-perm-fv"
          onChange={handleFieldFlagChange}
        />
      </div>

      <div className="flex justify-end border-t border-border pt-4">
        <Button type="button" variant="accent" disabled={saving} onClick={handleSave}>
          {saving ? 'Saving Permissions...' : 'Save Permissions'}
        </Button>
      </div>
    </section>
  );
}
