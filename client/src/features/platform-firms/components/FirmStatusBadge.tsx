import { Archive, CheckCircle2, Clock, type LucideIcon, PauseCircle } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import type { FirmStatus } from '@/features/platform-firms/platformFirmsApi';

interface StatusMeta {
  label: string;
  Icon: LucideIcon;
  className: string;
  variant: 'default' | 'accent' | 'outline' | 'navy' | 'shared';
}

const STATUS_META: Record<FirmStatus, StatusMeta> = {
  pending: {
    label: 'Pending',
    Icon: Clock,
    variant: 'shared',
    className: 'bg-canvas text-brand-primary border-accent',
  },
  active: {
    label: 'Active',
    Icon: CheckCircle2,
    variant: 'navy',
    className: 'bg-brand-primary text-surface border-brand-primary',
  },
  suspended: {
    label: 'Suspended',
    Icon: PauseCircle,
    variant: 'accent',
    className: 'bg-accent text-brand-primary border-accent font-semibold',
  },
  archived: {
    label: 'Archived',
    Icon: Archive,
    variant: 'outline',
    className: 'bg-canvas text-muted-readable border-border',
  },
};

export interface FirmStatusBadgeProps {
  status: FirmStatus;
}

/**
 * Renders firm lifecycle status strictly using `tokens.css` colors and
 * ALWAYS pairing an icon with a readable word label (never color alone).
 */
export function FirmStatusBadge({ status }: FirmStatusBadgeProps) {
  const { label, Icon, variant, className } = STATUS_META[status];
  return (
    <Badge variant={variant} className={className} data-testid={`firm-status-${status}`}>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </Badge>
  );
}
