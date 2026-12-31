import { CheckCircle2, Clock, Lock, type LucideIcon, UserX } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import type { UserAccountStatus } from '@/features/users/userSchemas';

interface StatusMeta {
  label: string;
  Icon: LucideIcon;
  variant: 'default' | 'accent' | 'outline' | 'navy' | 'shared';
  className: string;
}

const USER_STATUS_META: Record<UserAccountStatus, StatusMeta> = {
  active: {
    label: 'Active',
    Icon: CheckCircle2,
    variant: 'navy',
    className: 'bg-brand-primary text-surface border-brand-primary',
  },
  invited: {
    label: 'Invited',
    Icon: Clock,
    variant: 'shared',
    className: 'bg-canvas text-brand-primary border-accent',
  },
  locked: {
    label: 'Locked',
    Icon: Lock,
    variant: 'accent',
    className: 'bg-accent text-brand-primary border-accent font-semibold',
  },
  inactive: {
    label: 'Inactive',
    Icon: UserX,
    variant: 'outline',
    className: 'bg-canvas text-muted-readable border-border',
  },
};

export interface UserStatusBadgeProps {
  status: UserAccountStatus;
}

/**
 * Renders user account lifecycle status strictly with `tokens.css` colors and
 * ALWAYS pairs an icon with a readable word label (never color alone).
 */
export function UserStatusBadge({ status }: UserStatusBadgeProps) {
  const { label, Icon, variant, className } = USER_STATUS_META[status];
  return (
    <Badge variant={variant} className={className} data-testid={`user-status-${status}`}>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </Badge>
  );
}
