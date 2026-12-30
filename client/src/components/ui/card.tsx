import type { HTMLAttributes } from 'react';

export type CardProps = HTMLAttributes<HTMLDivElement>;

export function Card({ className = '', ...props }: CardProps) {
  const classes = ['rounded-lg border border-border bg-surface text-brand-primary', className]
    .filter(Boolean)
    .join(' ');
  return <div className={classes} {...props} />;
}

export function CardHeader({ className = '', ...props }: CardProps) {
  const classes = ['space-y-1.5 border-b border-border px-6 py-5', className]
    .filter(Boolean)
    .join(' ');
  return <div className={classes} {...props} />;
}

export function CardTitle({ className = '', ...props }: HTMLAttributes<HTMLHeadingElement>) {
  const classes = ['text-xl font-semibold tracking-tight text-brand-primary', className]
    .filter(Boolean)
    .join(' ');
  return <h1 className={classes} {...props} />;
}

export function CardDescription({
  className = '',
  ...props
}: HTMLAttributes<HTMLParagraphElement>) {
  const classes = ['text-sm text-muted-readable', className].filter(Boolean).join(' ');
  return <p className={classes} {...props} />;
}

export function CardContent({ className = '', ...props }: CardProps) {
  const classes = ['px-6 py-5', className].filter(Boolean).join(' ');
  return <div className={classes} {...props} />;
}
