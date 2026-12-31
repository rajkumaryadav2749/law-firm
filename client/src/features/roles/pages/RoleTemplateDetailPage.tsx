import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, ArrowLeft, CheckCircle2, Lock, RefreshCw, X, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useParams } from 'react-router-dom';

import { PermissionMatrixGrid } from '@/components/permissions/PermissionMatrixGrid';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  countGrantedMatrixCells,
  countVisibleSensitiveFields,
  createDefaultFieldVisibilityFlags,
  createEmptyPermissionMatrix,
  type FieldVisibilityFlags,
  type PermissionActionCode,
  type PermissionMatrix,
  type PermissionModuleCode,
  type SensitiveFieldFlagKey,
} from '@/config/permissions';
import { FieldVisibilityToggles } from '@/features/roles/components/FieldVisibilityToggles';
import {
  activateRoleTemplate,
  deactivateRoleTemplate,
  getRoleTemplate,
  type RoleTemplateDto,
  updateRoleTemplate,
} from '@/features/roles/roleTemplatesApi';
import {
  deactivateRoleTemplateReasonSchema,
  type DeactivateRoleTemplateReasonValues,
  roleTemplateMetadataFormSchema,
  type RoleTemplateMetadataFormValues,
} from '@/features/roles/roleTemplateSchemas';
import { UserRoleBadge } from '@/features/users/components/UserRoleBadge';
import { type ApiClientError, extractApiError } from '@/lib/apiClient';

export function RoleTemplateDetailPage() {
  const { templateId = '' } = useParams<{ templateId: string }>();

  const [template, setTemplate] = useState<RoleTemplateDto | null>(null);
  const [matrix, setMatrix] = useState<PermissionMatrix>(() => createEmptyPermissionMatrix());
  const [fieldFlags, setFieldFlags] = useState<FieldVisibilityFlags>(() =>
    createDefaultFieldVisibilityFlags(),
  );
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState<ApiClientError | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [saveError, setSaveError] = useState<ApiClientError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lifecycleMode, setLifecycleMode] = useState<'activate' | 'deactivate' | null>(null);
  const [lifecycleError, setLifecycleError] = useState<ApiClientError | null>(null);
  const [lifecycleBusy, setLifecycleBusy] = useState(false);

  const requestKey = `${templateId}|${reloadTick}`;
  const loading = loadedKey !== requestKey;

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<RoleTemplateMetadataFormValues>({
    resolver: zodResolver(roleTemplateMetadataFormSchema),
    defaultValues: {
      name: '',
      description: '',
      targetUserType: 'user',
    },
  });

  const deactivateForm = useForm<DeactivateRoleTemplateReasonValues>({
    resolver: zodResolver(deactivateRoleTemplateReasonSchema),
    defaultValues: { reason: '' },
  });

  useEffect(() => {
    let cancelled = false;

    getRoleTemplate(templateId)
      .then((data) => {
        if (cancelled) return;
        setTemplate(data);
        setMatrix(structuredClone(data.permissions));
        setFieldFlags({ ...data.fieldVisibilityDefaults });
        reset({
          name: data.name,
          description: data.description,
          targetUserType: data.targetUserType,
        });
        setError(null);
        setLoadedKey(requestKey);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(extractApiError(err));
        setTemplate(null);
        setLoadedKey(requestKey);
      });

    return () => {
      cancelled = true;
    };
  }, [requestKey, templateId, reset]);

  useEffect(() => {
    if (!lifecycleMode) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !lifecycleBusy) {
        setLifecycleMode(null);
        setLifecycleError(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lifecycleMode, lifecycleBusy]);

  const handleCellChange = (
    moduleCode: PermissionModuleCode,
    action: PermissionActionCode,
    nextValue: boolean,
  ) => {
    setMatrix((prev) => ({
      ...prev,
      [moduleCode]: {
        ...prev[moduleCode],
        [action]: nextValue,
      },
    }));
  };

  const handleFieldFlagChange = (key: SensitiveFieldFlagKey, nextValue: boolean) => {
    setFieldFlags((prev) => ({
      ...prev,
      [key]: nextValue,
    }));
  };

  const handleSave = async (values: RoleTemplateMetadataFormValues) => {
    if (!template) return;
    setSaveError(null);
    setNotice(null);
    try {
      const result = await updateRoleTemplate(template.id, {
        name: values.name,
        description: values.description,
        targetUserType: values.targetUserType,
        permissions: matrix,
        fieldVisibilityDefaults: fieldFlags,
      });
      setTemplate(result.template);
      setMatrix(structuredClone(result.template.permissions));
      setFieldFlags({ ...result.template.fieldVisibilityDefaults });
      reset({
        name: result.template.name,
        description: result.template.description,
        targetUserType: result.template.targetUserType,
      });
      setNotice(
        `Saved "${result.template.name}". ${result.affectedUsersCount} assigned user session(s) refreshed via authzVersion.`,
      );
    } catch (err) {
      setSaveError(extractApiError(err));
    }
  };

  const handleConfirmActivate = async () => {
    if (!template) return;
    setLifecycleBusy(true);
    setLifecycleError(null);
    setNotice(null);
    try {
      const res = await activateRoleTemplate(template.id, {});
      setTemplate(res.template);
      setLifecycleMode(null);
      setNotice(`Role template "${res.template.name}" activated.`);
    } catch (err) {
      setLifecycleError(extractApiError(err));
    } finally {
      setLifecycleBusy(false);
    }
  };

  const handleConfirmDeactivate = async (values: DeactivateRoleTemplateReasonValues) => {
    if (!template) return;
    setLifecycleBusy(true);
    setLifecycleError(null);
    setNotice(null);
    try {
      const res = await deactivateRoleTemplate(template.id, { reason: values.reason });
      setTemplate(res.template);
      setLifecycleMode(null);
      deactivateForm.reset({ reason: '' });
      setNotice(`Role template "${res.template.name}" deactivated.`);
    } catch (err) {
      setLifecycleError(extractApiError(err));
    } finally {
      setLifecycleBusy(false);
    }
  };

  const backLink = (
    <Link
      to="/firm/roles"
      className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-primary hover:underline focus-visible:outline-2 focus-visible:outline-accent"
    >
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
      <span>Back to Role Templates</span>
    </Link>
  );

  if (loading) {
    return (
      <div className="space-y-6">
        {backLink}
        <section
          data-testid="role-detail-loading"
          className="space-y-4 rounded-lg border border-border bg-surface p-6"
        >
          <div className="h-7 w-64 animate-pulse rounded bg-border" />
          <div className="h-40 animate-pulse rounded bg-border" />
        </section>
      </div>
    );
  }

  if (error?.status === 403) {
    return (
      <div className="space-y-6">
        {backLink}
        <section
          role="alert"
          data-testid="role-detail-permission-denied"
          className="rounded-lg border border-border bg-surface p-8 text-center"
        >
          <Lock className="mx-auto h-8 w-8 text-muted-readable" aria-hidden="true" />
          <h1 className="mt-3 text-lg font-semibold text-brand-primary">Access Restricted (403)</h1>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-readable">
            Firm administrator access is required to manage role templates.
          </p>
          {error.requestId ? (
            <p className="mt-3 font-mono text-xs text-muted-readable">
              Request ID: {error.requestId}
            </p>
          ) : null}
        </section>
      </div>
    );
  }

  if (error?.status === 404) {
    return (
      <div className="space-y-6">
        {backLink}
        <section
          data-testid="role-detail-not-found"
          className="rounded-lg border border-border bg-surface p-8 text-center"
        >
          <AlertCircle className="mx-auto h-8 w-8 text-muted-readable" aria-hidden="true" />
          <h1 className="mt-3 text-lg font-semibold text-brand-primary">
            Role Template Not Found (404)
          </h1>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-readable">
            No role template exists for the requested identifier inside this firm.
          </p>
          <div className="mt-4">
            <Button asChild variant="secondary">
              <Link to="/firm/roles">Return to Role Templates</Link>
            </Button>
          </div>
        </section>
      </div>
    );
  }

  if (error || !template) {
    return (
      <div className="space-y-6">
        {backLink}
        <section
          role="alert"
          data-testid="role-detail-error"
          className="rounded-lg border border-brand-primary bg-surface p-6"
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <h1 className="text-base font-semibold text-brand-primary">
                Unable to load role template
              </h1>
              <p className="text-sm text-muted-readable">
                {error?.message ?? 'Unexpected error loading role template.'}
              </p>
              {error?.requestId ? (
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
      </div>
    );
  }

  const enabledCount = countGrantedMatrixCells(matrix);
  const visibleFieldsCount = countVisibleSensitiveFields(fieldFlags);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        {backLink}
        <Button variant="secondary" size="sm" onClick={() => setReloadTick((tick) => tick + 1)}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Refresh</span>
        </Button>
      </div>

      {notice ? (
        <div
          role="status"
          aria-live="polite"
          data-testid="role-detail-notice"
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

      <section className="rounded-lg border border-border bg-surface p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-semibold tracking-tight text-brand-primary">
                {template.name}
              </h1>
              <UserRoleBadge userType={template.targetUserType} />
              {template.isActive ? (
                <Badge
                  variant="default"
                  data-testid="role-detail-status-active"
                  className="border-brand-primary/30 bg-canvas text-brand-primary"
                >
                  <CheckCircle2 className="h-3.5 w-3.5 text-brand-primary" aria-hidden="true" />
                  <span>Active</span>
                </Badge>
              ) : (
                <Badge variant="outline" data-testid="role-detail-status-inactive">
                  <XCircle className="h-3.5 w-3.5 text-muted-readable" aria-hidden="true" />
                  <span>Inactive</span>
                </Badge>
              )}
              {template.isSystemDefault ? <Badge variant="shared">Starter Default</Badge> : null}
            </div>
            <p className="text-xs text-muted-readable">
              Saving permission or field-visibility updates immediately increments{' '}
              <code className="font-mono text-brand-primary">authzVersion</code> on assigned users
              so active sessions refresh without stale grants.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {template.isActive ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setLifecycleError(null);
                  deactivateForm.reset({ reason: '' });
                  setLifecycleMode('deactivate');
                }}
              >
                Deactivate
              </Button>
            ) : (
              <Button
                variant="primary"
                onClick={() => {
                  setLifecycleError(null);
                  setLifecycleMode('activate');
                }}
              >
                Activate
              </Button>
            )}
          </div>
        </div>
      </section>

      <form onSubmit={handleSubmit(handleSave)} noValidate className="space-y-6">
        {saveError ? (
          <div
            role="alert"
            aria-live="assertive"
            data-testid="role-detail-save-error"
            className="flex flex-col gap-3 rounded-lg border border-brand-primary bg-surface px-4 py-3 text-sm text-brand-primary sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="space-y-0.5">
              <p className="font-semibold">
                {saveError.status === 409 ? 'Conflict — Template Update Blocked' : 'Save Failed'}
              </p>
              <p className="text-xs text-muted-readable">{saveError.message}</p>
              {saveError.requestId ? (
                <p className="font-mono text-xs text-muted-readable">
                  Request ID: {saveError.requestId}
                </p>
              ) : null}
            </div>
            {saveError.status === 409 ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setSaveError(null);
                  setReloadTick((tick) => tick + 1);
                }}
              >
                Reload Latest
              </Button>
            ) : null}
          </div>
        ) : null}

        <section className="rounded-lg border border-border bg-surface p-6">
          <h2 className="text-lg font-semibold text-brand-primary">Template Metadata</h2>
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor="detail-tpl-name">Template Name</Label>
              <Input id="detail-tpl-name" hasError={Boolean(errors.name)} {...register('name')} />
              {errors.name ? (
                <p className="text-xs font-medium text-brand-primary">{errors.name.message}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="detail-tpl-target">Target Role</Label>
              <select
                id="detail-tpl-target"
                className="flex h-10 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-brand-primary focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-accent"
                {...register('targetUserType')}
              >
                <option value="firmAdmin">Firm Admin</option>
                <option value="user">User (Associate)</option>
                <option value="staff">Staff (Clerk)</option>
              </select>
            </div>

            <div className="space-y-1.5 md:col-span-3">
              <Label htmlFor="detail-tpl-desc">Description</Label>
              <Input
                id="detail-tpl-desc"
                hasError={Boolean(errors.description)}
                {...register('description')}
              />
              {errors.description ? (
                <p className="text-xs font-medium text-brand-primary">
                  {errors.description.message}
                </p>
              ) : null}
            </div>
          </div>
        </section>

        <section className="space-y-3 rounded-lg border border-border bg-surface p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold text-brand-primary">16×6 Permission Matrix</h2>
              <p className="text-xs text-muted-readable">
                80 interactive actions; 16 N/A cells render as non-interactive — markers.
              </p>
            </div>
            <span className="text-xs font-medium text-brand-primary tabular-nums">
              {enabledCount} / 80 enabled
            </span>
          </div>
          <PermissionMatrixGrid mode="template" value={matrix} onChange={handleCellChange} />
        </section>

        <section className="space-y-3 rounded-lg border border-border bg-surface p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold text-brand-primary">
                Default Sensitive Field Visibility
              </h2>
              <p className="text-xs text-muted-readable">
                Applied when resetting a user&apos;s field visibility to template defaults.
              </p>
            </div>
            <span className="text-xs font-medium text-brand-primary tabular-nums">
              {visibleFieldsCount} / 6 visible
            </span>
          </div>
          <FieldVisibilityToggles
            value={fieldFlags}
            idPrefix="detail-tpl-fv"
            onChange={handleFieldFlagChange}
          />
        </section>

        <div className="flex justify-end">
          <Button type="submit" variant="accent" disabled={isSubmitting}>
            {isSubmitting ? 'Saving...' : 'Save Template Changes'}
          </Button>
        </div>
      </form>

      {lifecycleMode ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="role-lifecycle-dialog-title"
        >
          <div
            className="fixed inset-0 bg-brand-primary/40"
            aria-hidden="true"
            onClick={() => {
              if (!lifecycleBusy) setLifecycleMode(null);
            }}
          />
          <div className="relative z-10 w-full max-w-md rounded-lg border border-border bg-surface p-6">
            <div className="flex items-start justify-between gap-3">
              <h2
                id="role-lifecycle-dialog-title"
                className="text-lg font-semibold text-brand-primary"
              >
                {lifecycleMode === 'deactivate'
                  ? 'Deactivate Role Template'
                  : 'Activate Role Template'}
              </h2>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Close dialog"
                disabled={lifecycleBusy}
                onClick={() => setLifecycleMode(null)}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>

            {lifecycleError ? (
              <div
                role="alert"
                data-testid="role-lifecycle-error"
                className="mt-4 rounded-md border border-brand-primary bg-canvas px-3 py-2.5 text-xs text-brand-primary"
              >
                <p className="font-semibold">
                  {lifecycleError.status === 409 ? 'Action Blocked (409)' : 'Action Failed'}
                </p>
                <p className="mt-0.5 text-muted-readable">{lifecycleError.message}</p>
                {lifecycleError.requestId ? (
                  <p className="mt-1 font-mono text-muted-readable">
                    Request ID: {lifecycleError.requestId}
                  </p>
                ) : null}
              </div>
            ) : null}

            {lifecycleMode === 'deactivate' ? (
              <form
                onSubmit={deactivateForm.handleSubmit(handleConfirmDeactivate)}
                noValidate
                className="mt-4 space-y-4"
              >
                <p className="text-sm text-muted-readable">
                  Deactivating <strong>{template.name}</strong> prevents assigning it to users.
                  Templates still assigned to active, invited, or locked users cannot be
                  deactivated.
                </p>
                <div className="space-y-1.5">
                  <Label htmlFor="deactivate-role-reason">Reason (Required)</Label>
                  <Input
                    id="deactivate-role-reason"
                    placeholder="e.g., Replaced by updated associate template"
                    hasError={Boolean(deactivateForm.formState.errors.reason)}
                    {...deactivateForm.register('reason')}
                  />
                  {deactivateForm.formState.errors.reason ? (
                    <p className="text-xs font-medium text-brand-primary">
                      {deactivateForm.formState.errors.reason.message}
                    </p>
                  ) : null}
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={lifecycleBusy}
                    onClick={() => setLifecycleMode(null)}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" variant="primary" disabled={lifecycleBusy}>
                    {lifecycleBusy ? 'Deactivating...' : 'Confirm Deactivation'}
                  </Button>
                </div>
              </form>
            ) : (
              <div className="mt-4 space-y-4">
                <p className="text-sm text-muted-readable">
                  Reactivate <strong>{template.name}</strong> so it can be assigned to firm users.
                </p>
                <div className="flex justify-end gap-2 pt-2">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={lifecycleBusy}
                    onClick={() => setLifecycleMode(null)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    disabled={lifecycleBusy}
                    onClick={handleConfirmActivate}
                  >
                    {lifecycleBusy ? 'Activating...' : 'Confirm Activation'}
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
