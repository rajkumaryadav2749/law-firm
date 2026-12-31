import { ShieldAlert } from 'lucide-react';

import {
  PERMISSION_ACTION_LABELS,
  type PermissionActionCode,
  type PermissionModuleCode,
} from '@/config/permissions';
import {
  type DeniedCellsMap,
  RESTRICT_ONLY_MODULE_OPTIONS,
} from '@/features/project-assignments/projectAssignmentSchemas';

export interface RestrictOnlyOverridesPickerProps {
  idPrefix: string;
  deniedCells: DeniedCellsMap;
  disabled?: boolean;
  onToggleCell: (
    module: PermissionModuleCode,
    action: PermissionActionCode,
    denied: boolean,
  ) => void;
}

/**
 * Accessible restrict-only denial checklist for project assignments.
 * Shows strictly applicable actions (`N/A` omitted) and NEVER renders allow/true
 * elevation grants (ERD 5.5).
 */
export function RestrictOnlyOverridesPicker({
  idPrefix,
  deniedCells,
  disabled = false,
  onToggleCell,
}: RestrictOnlyOverridesPickerProps) {
  return (
    <div className="space-y-3 rounded-md border border-border bg-canvas/50 p-3.5">
      <div className="flex items-start gap-2">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-brand-primary" aria-hidden="true" />
        <p className="text-xs text-muted-readable">
          Project-level overrides may only restrict (deny) actions for this matter and can never
          elevate role permissions. Checked boxes explicitly block that action on this project.
        </p>
      </div>

      <div className="space-y-2.5">
        {RESTRICT_ONLY_MODULE_OPTIONS.map((group) => (
          <fieldset
            key={group.module}
            disabled={disabled}
            className="rounded border border-border bg-surface px-3 py-2"
          >
            <legend className="px-1 text-xs font-semibold text-brand-primary">{group.label}</legend>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-2">
              {group.actions.map((action) => {
                const inputId = `${idPrefix}-${group.module}-${action}`;
                const checked = Boolean(deniedCells[group.module]?.[action]);
                return (
                  <label
                    key={action}
                    htmlFor={inputId}
                    className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-brand-primary"
                  >
                    <input
                      id={inputId}
                      type="checkbox"
                      checked={checked}
                      onChange={(event) => onToggleCell(group.module, action, event.target.checked)}
                      className="h-3.5 w-3.5 rounded border-border accent-brand-primary focus-visible:outline-2 focus-visible:outline-accent"
                    />
                    <span>Deny {PERMISSION_ACTION_LABELS[action]}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        ))}
      </div>
    </div>
  );
}
