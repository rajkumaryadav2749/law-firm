import { Badge } from '@/components/ui/badge';
import type { FirmUserType } from '@/store/authStore';

const ROLE_LABEL: Record<FirmUserType, string> = {
  firmAdmin: 'Firm Admin',
  user: 'User (Associate)',
  staff: 'Staff (Clerk)',
};

const ROLE_VARIANT: Record<FirmUserType, 'navy' | 'default' | 'outline'> = {
  firmAdmin: 'navy',
  user: 'default',
  staff: 'outline',
};

export interface UserRoleBadgeProps {
  userType: FirmUserType;
}

export function UserRoleBadge({ userType }: UserRoleBadgeProps) {
  return (
    <Badge variant={ROLE_VARIANT[userType]} data-testid={`user-role-${userType}`}>
      {ROLE_LABEL[userType]}
    </Badge>
  );
}
