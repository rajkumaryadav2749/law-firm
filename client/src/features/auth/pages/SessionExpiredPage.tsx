import { Clock } from 'lucide-react';
import { Link } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { AuthLayout } from '@/layouts/AuthLayout';
import { useAuthStore } from '@/store/authStore';

export function SessionExpiredPage() {
  const statusMessage = useAuthStore((state) => state.statusMessage);

  return (
    <AuthLayout>
      <CardHeader>
        <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-full border border-accent bg-canvas">
          <Clock className="h-5 w-5 text-brand-primary" aria-hidden="true" />
        </div>
        <CardTitle>Session Expired</CardTitle>
        <CardDescription>
          {statusMessage ??
            'Your session timed out or was revoked (due to inactivity, absolute session expiry, or a password change). Please sign in again.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Button asChild className="w-full">
          <Link to="/login">Sign in to Firm Portal</Link>
        </Button>
        <Button asChild variant="secondary" className="w-full">
          <Link to="/platform/login">Sign in to Super Admin Portal</Link>
        </Button>
      </CardContent>
    </AuthLayout>
  );
}
