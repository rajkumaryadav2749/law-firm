import type { HTMLAttributes } from 'react';

type BadgeVariant = 'default' | 'accent' | 'outline' | 'navy' | 'shared';

const VARIANT_CLASSES: Record<BadgeVariant, string> = {
  default: 'bg-canvas text-brand-primary border-border',
  accent: 'bg-accent text-brand-primary border-accent',
  outline: 'bg-surface text-muted-readable border-border',
  navy: 'bg-brand-primary text-surface border-brand-primary',
  shared: 'bg-surface text-brand-primary border-accent',
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

export function Badge({ className = '', variant = 'default', ...props }: BadgeProps) {
  const classes = [
    'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap',
    VARIANT_CLASSES[variant],
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return <span className={classes} {...props} />;
}
