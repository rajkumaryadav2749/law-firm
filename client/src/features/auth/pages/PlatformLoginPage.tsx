import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router-dom';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { loginPlatformAdmin } from '@/features/auth/authApi';
import { platformLoginFormSchema, type PlatformLoginFormValues } from '@/features/auth/authSchemas';
import { AuthLayout } from '@/layouts/AuthLayout';
import { extractApiError } from '@/lib/apiClient';
import { useAuthStore } from '@/store/authStore';

export function PlatformLoginPage() {
  const navigate = useNavigate();
  const setAuthenticated = useAuthStore((state) => state.setAuthenticated);
  const clearSession = useAuthStore((state) => state.clearSession);

  const [showPassword, setShowPassword] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<PlatformLoginFormValues>({
    resolver: zodResolver(platformLoginFormSchema),
    defaultValues: {
      email: '',
      password: '',
    },
  });

  const onSubmit = async (values: PlatformLoginFormValues) => {
    setServerError(null);
    try {
      const result = await loginPlatformAdmin({
        email: values.email.trim(),
        password: values.password,
      });
      setAuthenticated(result);
      navigate('/platform', { replace: true });
    } catch (err) {
      const apiErr = extractApiError(err);
      if (apiErr.code === 'ACCOUNT_INACTIVE') {
        clearSession('disabled', apiErr.message);
        navigate('/account-disabled', { replace: true });
        return;
      }
      setServerError(apiErr.message);
    }
  };

  return (
    <AuthLayout>
      <CardHeader>
        <div className="mb-1">
          <Badge variant="navy">
            <ShieldCheck className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
            <span>Super Admin Platform Portal</span>
          </Badge>
        </div>
        <CardTitle>Platform Administrator Sign In</CardTitle>
        <CardDescription>
          Global platform governance only. Private firm data remains strictly isolated.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {serverError ? (
          <div
            role="alert"
            aria-live="assertive"
            data-testid="auth-error-banner"
            className="mb-4 flex items-start gap-2 rounded-md border border-brand-primary bg-canvas px-3 py-2.5 text-sm text-brand-primary"
          >
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-brand-primary"
              aria-hidden="true"
            />
            <span>{serverError}</span>
          </div>
        ) : null}

        <form noValidate onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="platform-email">Administrator Email</Label>
            <Input
              id="platform-email"
              type="email"
              autoComplete="username"
              placeholder="admin@platform.in"
              hasError={Boolean(errors.email)}
              aria-describedby={errors.email ? 'platform-email-error' : undefined}
              {...register('email')}
            />
            {errors.email ? (
              <p id="platform-email-error" className="text-xs font-medium text-brand-primary">
                {errors.email.message}
              </p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="platform-password">Password</Label>
              <Link
                to="/forgot-password?actor=platformAdmin"
                className="text-xs font-medium text-muted-readable underline underline-offset-2 hover:text-brand-primary"
              >
                Forgot password?
              </Link>
            </div>
            <div className="relative">
              <Input
                id="platform-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                className="pr-10"
                hasError={Boolean(errors.password)}
                aria-describedby={errors.password ? 'platform-password-error' : undefined}
                {...register('password')}
              />
              <button
                type="button"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-1 text-muted-readable hover:text-brand-primary focus-visible:outline-2 focus-visible:outline-accent"
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
            {errors.password ? (
              <p id="platform-password-error" className="text-xs font-medium text-brand-primary">
                {errors.password.message}
              </p>
            ) : null}
          </div>

          <Button type="submit" disabled={isSubmitting} className="w-full">
            {isSubmitting ? 'Signing in...' : 'Sign in to Platform Portal'}
          </Button>
        </form>

        <div className="mt-6 border-t border-border pt-4 text-center text-xs text-muted-readable">
          Law firm user?{' '}
          <Link to="/login" className="font-medium text-brand-primary underline underline-offset-2">
            Back to Firm Sign In
          </Link>
        </div>
      </CardContent>
    </AuthLayout>
  );
}
