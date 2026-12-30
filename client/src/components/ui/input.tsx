import type { InputHTMLAttributes } from 'react';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  hasError?: boolean;
}

export function Input({ className = '', hasError = false, type = 'text', ...props }: InputProps) {
  const classes = [
    'flex h-10 w-full rounded-md border bg-surface px-3 py-2 text-sm text-brand-primary',
    'placeholder:text-muted',
    'focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent',
    'disabled:cursor-not-allowed disabled:bg-canvas disabled:opacity-60',
    hasError ? 'border-brand-primary ring-1 ring-brand-primary' : 'border-border',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return <input type={type} aria-invalid={hasError || undefined} className={classes} {...props} />;
}
