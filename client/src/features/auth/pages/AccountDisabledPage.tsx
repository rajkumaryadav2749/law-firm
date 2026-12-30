import { Ban } from 'lucide-react';
import { Link } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { AuthLayout } from '@/layouts/AuthLayout';
import { useAuthStore } from '@/store/authStore';

export function AccountDisabledPage() {
  const status = useAuthStore((state) => state.status);
  const statusMessage = useAuthStore((state) => state.statusMessage);

  const isFirmSuspended = status === 'firmSuspended';

  return (
    <AuthLayout>
      <CardHeader>
        <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-full border border-brand-primary bg-canvas">
          <Ban className="h-5 w-5 text-brand-primary" aria-hidden="true" />
        </div>
        <CardTitle>
          {isFirmSuspended ? 'Firm Workspace Suspended' : 'Account Unavailable'}
        </CardTitle>
        <CardDescription>
          {statusMessage ??
            (isFirmSuspended
              ? 'Access to this law firm workspace is currently suspended or archived. Please contact the Platform Super Admin.'
              : 'Your account is currently inactive or locked. Please contact your Firm Administrator or Platform Super Admin.')}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Button asChild className="w-full">
          <Link to="/login">Return to Firm Sign In</Link>
        </Button>
        <Button asChild variant="secondary" className="w-full">
          <Link to="/platform/login">Super Admin Portal</Link>
        </Button>
      </CardContent>
    </AuthLayout>
  );
}
