import { ShieldAlert } from 'lucide-react';
import { Link } from 'react-router-dom';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { AuthLayout } from '@/layouts/AuthLayout';
import { useAuthStore } from '@/store/authStore';

export function UnauthorizedPage() {
  const status = useAuthStore((state) => state.status);
  const actor = useAuthStore((state) => state.actor);

  const workspacePath =
    status === 'authenticated' && actor
      ? actor.actorType === 'platformAdmin'
        ? '/platform'
        : '/firm'
      : null;

  return (
    <AuthLayout>
      <CardHeader>
        <div className="mb-2 flex items-center gap-2">
          <Badge variant="navy">403 · Access Denied</Badge>
        </div>
        <div className="mb-1 flex h-10 w-10 items-center justify-center rounded-full border border-brand-primary bg-canvas">
          <ShieldAlert className="h-5 w-5 text-brand-primary" aria-hidden="true" />
        </div>
        <CardTitle>Unauthorized Route</CardTitle>
        <CardDescription>
          Your current account scope does not permit access to this workspace or administrative
          route. Authority boundaries are enforced strictly on the server.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {workspacePath ? (
          <Button asChild className="w-full">
            <Link to={workspacePath}>Return to My Workspace</Link>
          </Button>
        ) : (
          <Button asChild className="w-full">
            <Link to="/login">Sign In</Link>
          </Button>
        )}
      </CardContent>
    </AuthLayout>
  );
}
