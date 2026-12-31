import {
  type FieldVisibilityFlags,
  SENSITIVE_FIELD_FLAGS,
  type SensitiveFieldFlagKey,
} from '@/config/permissions';

export interface FieldVisibilityTogglesProps {
  value: FieldVisibilityFlags;
  readOnly?: boolean;
  idPrefix?: string;
  onChange?: (key: SensitiveFieldFlagKey, nextValue: boolean) => void;
}

/**
 * Accessible toggle list for all 6 canonical sensitive-field visibility flags (`RBAC-007`).
 * Strictly styled with locked `tokens.css` variables.
 */
export function FieldVisibilityToggles({
  value,
  readOnly = false,
  idPrefix = 'field-vis',
  onChange,
}: FieldVisibilityTogglesProps) {
  return (
    <div
      role="group"
      aria-label="Sensitive field visibility flags"
      className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface"
    >
      {SENSITIVE_FIELD_FLAGS.map((flag) => {
        const inputId = `${idPrefix}-${flag.key}`;
        const descId = `${inputId}-desc`;
        const checked = Boolean(value[flag.key]);

        return (
          <label
            key={flag.key}
            htmlFor={inputId}
            className={[
              'flex items-start gap-3 px-4 py-3.5 transition-colors',
              readOnly ? 'cursor-default opacity-80' : 'cursor-pointer hover:bg-canvas/60',
            ].join(' ')}
          >
            <input
              id={inputId}
              type="checkbox"
              checked={checked}
              disabled={readOnly}
              aria-describedby={descId}
              onChange={(event) => onChange?.(flag.key, event.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-brand-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
            />
            <span className="min-w-0 flex-1 space-y-0.5">
              <span className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium text-brand-primary">{flag.label}</span>
                <span className="rounded border border-border bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-muted-readable">
                  {checked ? 'Visible' : 'Redacted / Masked'}
                </span>
              </span>
              <span id={descId} className="block text-xs text-muted-readable">
                {flag.description}{' '}
                <span className="text-muted-readable">({flag.defaultAudience})</span>
              </span>
            </span>
          </label>
        );
      })}
    </div>
  );
}
