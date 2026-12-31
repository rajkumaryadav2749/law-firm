import { zodResolver } from '@hookform/resolvers/zod';
import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';

import { PermissionMatrixGrid } from '@/components/permissions/PermissionMatrixGrid';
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
import { createRoleTemplate, type RoleTemplateDto } from '@/features/roles/roleTemplatesApi';
import {
  roleTemplateMetadataFormSchema,
  type RoleTemplateMetadataFormValues,
} from '@/features/roles/roleTemplateSchemas';
import { type ApiClientError, extractApiError } from '@/lib/apiClient';

export interface CreateRoleTemplateDialogProps {
  open: boolean;
  onClose: () => void;
  onCreated: (template: RoleTemplateDto) => void;
}

export function CreateRoleTemplateDialog({
  open,
  onClose,
  onCreated,
}: CreateRoleTemplateDialogProps) {
  const [matrix, setMatrix] = useState<PermissionMatrix>(() => createEmptyPermissionMatrix());
  const [fieldFlags, setFieldFlags] = useState<FieldVisibilityFlags>(() =>
    createDefaultFieldVisibilityFlags(),
  );
  const [apiError, setApiError] = useState<ApiClientError | null>(null);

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

  useEffect(() => {
    if (!open) return undefined;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, isSubmitting, onClose]);

  const handleClose = () => {
    if (isSubmitting) return;
    reset({ name: '', description: '', targetUserType: 'user' });
    setMatrix(createEmptyPermissionMatrix());
    setFieldFlags(createDefaultFieldVisibilityFlags());
    setApiError(null);
    onClose();
  };

  if (!open) return null;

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

  const onSubmit = async (values: RoleTemplateMetadataFormValues) => {
    setApiError(null);
    try {
      const created = await createRoleTemplate({
        name: values.name,
        description: values.description.length > 0 ? values.description : undefined,
        targetUserType: values.targetUserType,
        permissions: matrix,
        fieldVisibilityDefaults: fieldFlags,
      });
      reset({ name: '', description: '', targetUserType: 'user' });
      setMatrix(createEmptyPermissionMatrix());
      setFieldFlags(createDefaultFieldVisibilityFlags());
      onCreated(created);
    } catch (err) {
      setApiError(extractApiError(err));
    }
  };

  const enabledCount = countGrantedMatrixCells(matrix);
  const visibleFieldCount = countVisibleSensitiveFields(fieldFlags);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-role-template-title"
    >
      <div className="fixed inset-0 bg-brand-primary/40" aria-hidden="true" onClick={handleClose} />

      <div className="relative z-10 flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-lg border border-border bg-surface">
        <div className="flex items-start justify-between gap-4 border-b border-border px-6 py-4">
          <div>
            <h2
              id="create-role-template-title"
              className="text-lg font-semibold text-brand-primary"
            >
              New Role Template
            </h2>
            <p className="mt-0.5 text-xs text-muted-readable">
              Configure the 16×6 permission matrix (80 toggles; 16 N/A cells locked server-side) and
              default sensitive-field visibility flags.
            </p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Close dialog"
            disabled={isSubmitting}
            onClick={handleClose}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>

        <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
            {apiError ? (
              <div
                role="alert"
                aria-live="assertive"
                data-testid="create-template-error"
                className="rounded-md border border-brand-primary bg-canvas px-4 py-3 text-sm text-brand-primary"
              >
                <p className="font-semibold">
                  {apiError.status === 409
                    ? 'Duplicate Template Name'
                    : 'Unable to Create Template'}
                </p>
                <p className="mt-0.5 text-xs text-muted-readable">{apiError.message}</p>
                {apiError.requestId ? (
                  <p className="mt-1 font-mono text-xs text-muted-readable">
                    Request ID: {apiError.requestId}
                  </p>
                ) : null}
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div className="space-y-1.5 md:col-span-2">
                <Label htmlFor="create-tpl-name">Template Name</Label>
                <Input
                  id="create-tpl-name"
                  placeholder="e.g., Litigation Senior Associate"
                  hasError={Boolean(errors.name)}
                  aria-describedby={errors.name ? 'create-tpl-name-err' : undefined}
                  {...register('name')}
                />
                {errors.name ? (
                  <p id="create-tpl-name-err" className="text-xs font-medium text-brand-primary">
                    {errors.name.message}
                  </p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="create-tpl-target">Target Role</Label>
                <select
                  id="create-tpl-target"
                  className="flex h-10 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-brand-primary focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-accent"
                  {...register('targetUserType')}
                >
                  <option value="firmAdmin">Firm Admin</option>
                  <option value="user">User (Associate)</option>
                  <option value="staff">Staff (Clerk)</option>
                </select>
              </div>

              <div className="space-y-1.5 md:col-span-3">
                <Label htmlFor="create-tpl-desc">Description (Optional)</Label>
                <Input
                  id="create-tpl-desc"
                  placeholder="Short note describing who uses this template"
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

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-brand-primary">16×6 Permission Matrix</h3>
                <span className="text-xs text-muted-readable tabular-nums">
                  {enabledCount} / 80 actions enabled
                </span>
              </div>
              <PermissionMatrixGrid mode="template" value={matrix} onChange={handleCellChange} />
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-brand-primary">
                  Default Sensitive Field Visibility
                </h3>
                <span className="text-xs text-muted-readable tabular-nums">
                  {visibleFieldCount} / 6 fields visible
                </span>
              </div>
              <FieldVisibilityToggles
                value={fieldFlags}
                idPrefix="create-tpl-fv"
                onChange={handleFieldFlagChange}
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-border bg-surface px-6 py-4">
            <Button type="button" variant="secondary" disabled={isSubmitting} onClick={handleClose}>
              Cancel
            </Button>
            <Button type="submit" variant="accent" disabled={isSubmitting}>
              {isSubmitting ? 'Creating...' : 'Create Role Template'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
