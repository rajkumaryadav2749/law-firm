import { CheckCircle2, History } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import type { ProjectAssignmentStatus } from '@/features/project-assignments/projectAssignmentsApi';

export interface AssignmentStatusBadgeProps {
  status: ProjectAssignmentStatus;
}

/**
 * Palette-compliant status pill combining icon + label (never color alone).
 */
export function AssignmentStatusBadge({ status }: AssignmentStatusBadgeProps) {
  if (status === 'active') {
    return (
      <Badge
        variant="default"
        data-testid="assignment-status-active"
        className="border-brand-primary/30 bg-canvas text-brand-primary"
      >
        <CheckCircle2 className="h-3.5 w-3.5 text-brand-primary" aria-hidden="true" />
        <span>Active</span>
      </Badge>
    );
  }

  return (
    <Badge
      variant="outline"
      data-testid="assignment-status-ended"
      className="border-border bg-surface text-muted-readable"
    >
      <History className="h-3.5 w-3.5 text-muted-readable" aria-hidden="true" />
      <span>Ended</span>
    </Badge>
  );
}
