import { Briefcase, ClipboardList, UserCheck } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import {
  PROJECT_ASSIGNMENT_ROLE_LABELS,
  type ProjectAssignmentRole,
} from '@/features/project-assignments/projectAssignmentSchemas';

export interface AssignmentRoleBadgeProps {
  role: ProjectAssignmentRole;
}

export function AssignmentRoleBadge({ role }: AssignmentRoleBadgeProps) {
  const Icon =
    role === 'caseManager' ? Briefcase : role === 'associate' ? UserCheck : ClipboardList;
  return (
    <Badge variant="outline" data-testid={`assignment-role-${role}`} className="text-brand-primary">
      <Icon className="h-3.5 w-3.5 text-muted-readable" aria-hidden="true" />
      <span>{PROJECT_ASSIGNMENT_ROLE_LABELS[role]}</span>
    </Badge>
  );
}
