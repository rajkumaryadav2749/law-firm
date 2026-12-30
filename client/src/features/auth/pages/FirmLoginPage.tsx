import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, CheckCircle2, Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useLocation, useNavigate } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { clientEnv } from '@/config/env';
import { loginFirm } from '@/features/auth/authApi';
import {
  firmLoginFormSchema,
  type FirmLoginFormValues,
  sanitizeRedirectPath,
} from '@/features/auth/authSchemas';
import { AuthLayout } from '@/layouts/AuthLayout';
import { extractApiError } from '@/lib/apiClient';
import { useAuthStore } from '@/store/authStore';

interface LocationState {
  from?: string;
  notice?: string;
}

export function FirmLoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const setAuthenticated = useAuthStore((state) => state.setAuthenticated);
  const clearSession = useAuthStore((state) => state.clearSession);

  const [showPassword, setShowPassword] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const locState = (location.state as LocationState | null) ?? null;

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FirmLoginFormValues>({
    resolver: zodResolver(firmLoginFormSchema),
    defaultValues: {
      firmCode: '',
      identifier: '',
      password: '',
    },
  });

  const onSubmit = async (values: FirmLoginFormValues) => {
    setServerError(null);
    try {
      const result = await loginFirm({
        firmCode: values.firmCode.trim().toUpperCase(),
        identifier: values.identifier.trim(),
        password: values.password,
      });
      setAuthenticated(result);
      const nextPath = sanitizeRedirectPath(locState?.from, '/firm');
      navigate(nextPath.startsWith('/platform') ? '/firm' : nextPath, { replace: true });
    } catch (err) {
      const apiErr = extractApiError(err);
      if (apiErr.code === 'ACCOUNT_INACTIVE') {
        clearSession('disabled', apiErr.message);
        navigate('/account-disabled', { replace: true });
        return;
      }
      if (apiErr.code === 'FIRM_SUSPENDED') {
        clearSession('firmSuspended', apiErr.message);
        navigate('/account-disabled', { replace: true });
        return;
      }
      setServerError(apiErr.message);
    }
  };

  return (
    <AuthLayout>
      <CardHeader>
        <CardTitle>Sign in to Law Firm Workspace</CardTitle>
        <CardDescription>
          Enter your Firm Code along with your registered email address or mobile number.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {locState?.notice ? (
          <div
            role="status"
            aria-live="polite"
            className="mb-4 flex items-start gap-2 rounded-md border border-accent bg-canvas px-3 py-2.5 text-sm text-brand-primary"
          >
            <CheckCircle2
              className="mt-0.5 h-4 w-4 shrink-0 text-brand-primary"
              aria-hidden="true"
            />
            <span>{locState.notice}</span>
          </div>
        ) : null}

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
            <Label htmlFor="firm-code">Firm Code</Label>
            <Input
              id="firm-code"
              autoComplete="organization"
              placeholder="e.g. FA"
              hasError={Boolean(errors.firmCode)}
              aria-describedby={errors.firmCode ? 'firm-code-error' : undefined}
              {...register('firmCode', {
                onChange: (event: { target: { value: string } }) => {
                  event.target.value = event.target.value.toUpperCase();
                },
              })}
            />
            {errors.firmCode ? (
              <p id="firm-code-error" className="text-xs font-medium text-brand-primary">
                {errors.firmCode.message}
              </p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="firm-identifier">Email or Mobile</Label>
            <Input
              id="firm-identifier"
              autoComplete="username"
              placeholder="name@firm.in or +919876543210"
              hasError={Boolean(errors.identifier)}
              aria-describedby={errors.identifier ? 'firm-identifier-error' : undefined}
              {...register('identifier')}
            />
            {errors.identifier ? (
              <p id="firm-identifier-error" className="text-xs font-medium text-brand-primary">
                {errors.identifier.message}
              </p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="firm-password">Password</Label>
              <Link
                to="/forgot-password"
                className="text-xs font-medium text-muted-readable underline underline-offset-2 hover:text-brand-primary"
              >
                Forgot password?
              </Link>
            </div>
            <div className="relative">
              <Input
                id="firm-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                className="pr-10"
                hasError={Boolean(errors.password)}
                aria-describedby={errors.password ? 'firm-password-error' : undefined}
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
              <p id="firm-password-error" className="text-xs font-medium text-brand-primary">
                {errors.password.message}
              </p>
            ) : null}
          </div>

          <Button type="submit" disabled={isSubmitting} className="w-full">
            {isSubmitting ? 'Signing in...' : 'Sign in'}
          </Button>
        </form>

        <div className="mt-6 space-y-2 border-t border-border pt-4 text-center text-xs text-muted-readable">
          <p>
            Platform administrator?{' '}
            <Link
              to="/platform/login"
              className="font-medium text-brand-primary underline underline-offset-2"
            >
              Super Admin Portal
            </Link>
          </p>
          {clientEnv.VITE_SHOW_PROTOTYPE_BANNER ? (
            <p>
              <Link
                to="/prototype"
                className="font-medium text-muted-readable underline underline-offset-2 hover:text-brand-primary"
              >
                Open DEMO 1 4-Panel Preview
              </Link>
            </p>
          ) : null}
        </div>
      </CardContent>
    </AuthLayout>
  );
}
