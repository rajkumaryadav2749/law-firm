import {
  isActionApplicable,
  PERMISSION_ACTION_LABELS,
  PERMISSION_ACTIONS,
  PERMISSION_MODULE_META,
  PERMISSION_MODULES,
  type PermissionActionCode,
  type PermissionMatrix,
  type PermissionModuleCode,
  type PermissionOverrides,
  type PermissionOverrideValue,
} from '@/config/permissions';

export interface PermissionMatrixTemplateProps {
  mode: 'template';
  value: PermissionMatrix;
  readOnly?: boolean;
  onChange?: (
    module: PermissionModuleCode,
    action: PermissionActionCode,
    nextValue: boolean,
  ) => void;
}

export interface PermissionMatrixOverrideProps {
  mode: 'override';
  value: PermissionOverrides;
  templateValue?: PermissionMatrix;
  readOnly?: boolean;
  onChange?: (
    module: PermissionModuleCode,
    action: PermissionActionCode,
    nextValue: PermissionOverrideValue,
  ) => void;
}

export type PermissionMatrixGridProps =
  PermissionMatrixTemplateProps | PermissionMatrixOverrideProps;

function encodeOverrideValue(
  value: PermissionOverrideValue | undefined,
): 'inherit' | 'allow' | 'deny' {
  if (value === true) return 'allow';
  if (value === false) return 'deny';
  return 'inherit';
}

function decodeOverrideValue(raw: string): PermissionOverrideValue {
  if (raw === 'allow') return true;
  if (raw === 'deny') return false;
  return null;
}

/**
 * Reusable 16×6 permission matrix table (`tokens.css` palette only).
 * All 16 `'na'` cells render strictly as non-interactive `—` markers with zero
 * checkboxes or clickable inputs (`RBAC-006` / `docs/05` Sec. C #12).
 */
export function PermissionMatrixGrid(props: PermissionMatrixGridProps) {
  const { mode, readOnly = false } = props;

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-surface">
      <div className="overflow-x-auto">
        <table
          aria-label="16 by 6 role permission matrix"
          className="w-full min-w-[780px] border-collapse text-left text-sm"
        >
          <thead className="sticky top-0 z-10 bg-brand-primary text-xs tracking-wide text-surface uppercase">
            <tr>
              <th
                scope="col"
                className="sticky left-0 z-20 min-w-[230px] border-r border-brand-secondary bg-brand-primary px-4 py-3 font-semibold"
              >
                Module
              </th>
              {PERMISSION_ACTIONS.map((action) => (
                <th key={action} scope="col" className="px-3 py-3 text-center font-semibold">
                  {PERMISSION_ACTION_LABELS[action]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {PERMISSION_MODULES.map((mod) => {
              const meta = PERMISSION_MODULE_META[mod];
              return (
                <tr key={mod} data-module={mod} className="hover:bg-canvas/60">
                  <th
                    scope="row"
                    className="sticky left-0 z-10 border-r border-border bg-surface px-4 py-3 font-normal"
                  >
                    <p className="text-sm font-medium text-brand-primary">{meta.label}</p>
                    <p className="text-xs text-muted-readable">{meta.description}</p>
                  </th>

                  {PERMISSION_ACTIONS.map((action) => {
                    const applicable = isActionApplicable(mod, action);
                    const actionLabel = PERMISSION_ACTION_LABELS[action];

                    if (!applicable) {
                      return (
                        <td
                          key={action}
                          data-cell-state="na"
                          data-module={mod}
                          data-action={action}
                          aria-label={`${meta.label} ${actionLabel} not applicable`}
                          className="px-3 py-3 text-center align-middle"
                        >
                          <span
                            aria-hidden="true"
                            className="inline-block select-none text-sm font-medium text-muted"
                          >
                            —
                          </span>
                        </td>
                      );
                    }

                    if (mode === 'template') {
                      const checked = props.value[mod][action];
                      return (
                        <td
                          key={action}
                          data-cell-state="toggle"
                          data-module={mod}
                          data-action={action}
                          className="px-3 py-3 text-center align-middle"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={readOnly}
                            aria-label={`${meta.label} ${actionLabel}`}
                            onChange={(event) => {
                              props.onChange?.(mod, action, event.target.checked);
                            }}
                            className="h-4 w-4 cursor-pointer accent-brand-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
                          />
                        </td>
                      );
                    }

                    const overrideVal = props.value[mod]?.[action];
                    const templateHint = props.templateValue
                      ? props.templateValue[mod][action]
                        ? 'Template: Allow'
                        : 'Template: Deny'
                      : undefined;

                    return (
                      <td
                        key={action}
                        data-cell-state="toggle"
                        data-module={mod}
                        data-action={action}
                        className="px-2 py-2.5 text-center align-middle"
                      >
                        <select
                          aria-label={`${meta.label} ${actionLabel} override`}
                          title={templateHint}
                          disabled={readOnly}
                          value={encodeOverrideValue(overrideVal)}
                          onChange={(event) => {
                            props.onChange?.(mod, action, decodeOverrideValue(event.target.value));
                          }}
                          className="h-8 w-[90px] rounded-md border border-border bg-surface px-2 text-xs text-brand-primary focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent disabled:cursor-not-allowed disabled:bg-canvas disabled:opacity-60"
                        >
                          <option value="inherit">Inherit</option>
                          <option value="allow">Allow</option>
                          <option value="deny">Deny</option>
                        </select>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
