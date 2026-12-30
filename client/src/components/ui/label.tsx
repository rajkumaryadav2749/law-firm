import type { LabelHTMLAttributes } from 'react';

export type LabelProps = LabelHTMLAttributes<HTMLLabelElement>;

export function Label({ className = '', ...props }: LabelProps) {
  const classes = ['block text-sm font-medium text-brand-primary', className]
    .filter(Boolean)
    .join(' ');
  return <label className={classes} {...props} />;
}
