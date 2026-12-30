import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, CheckCircle2, Circle } from 'lucide-react';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { Link, useSearchParams } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { confirmPasswordReset } from '@/features/auth/authApi';
import {
  evaluatePasswordRequirements,
  tokenPasswordFormSchema,
  type TokenPasswordFormValues,
} from '@/features/auth/authSchemas';
import { AuthLayout } from '@/layouts/AuthLayout';
import { extractApiError } from '@/lib/apiClient';

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const initialActor = searchParams.get('actor') === 'platformAdmin' ? 'platformAdmin' : 'firmUser';
  const initialFirmCode = (searchParams.get('firmCode') ?? '').toUpperCase();
  const initialToken = searchParams.get('token') ?? '';

  const [completed, setCompleted] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setValue,
    control,
    formState: { errors, isSubmitting },
  } = useForm<TokenPasswordFormValues>({
    resolver: zodResolver(tokenPasswordFormSchema),
    defaultValues: {
      actorType: initialActor,
      firmCode: initialFirmCode,
      token: initialToken,
      newPassword: '',
      confirmPassword: '',
    },
  });

  const actorType = useWatch({ control, name: 'actorType' });
  const newPassword = useWatch({ control, name: 'newPassword' }) ?? '';
  const requirements = evaluatePasswordRequirements(newPassword);

  const onSubmit = async (values: TokenPasswordFormValues) => {
    setServerError(null);
    try {
      await confirmPasswordReset(
        values.actorType === 'firmUser'
          ? {
              actorType: 'firmUser',
              firmCode: values.firmCode?.trim().toUpperCase(),
              token: values.token.trim(),
              newPassword: values.newPassword,
            }
          : {
              actorType: 'platformAdmin',
              token: values.token.trim(),
              newPassword: values.newPassword,
            },
      );
      setCompleted(true);
    } catch (err) {
      setServerError(extractApiError(err).message);
    }
  };

  return (
    <AuthLayout>
      <CardHeader>
        <CardTitle>Reset Password</CardTitle>
        <CardDescription>
          Enter your single-use reset token and choose a strong new password.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {completed ? (
          <div className="space-y-4">
            <div
              role="status"
              aria-live="polite"
              className="flex items-start gap-2 rounded-md border border-accent bg-canvas px-3 py-3 text-sm text-brand-primary"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Your password has been updated and previous active sessions were signed out.
              </span>
            </div>
            <Button asChild className="w-full">
              <Link to={actorType === 'platformAdmin' ? '/platform/login' : '/login'}>
                Return to Sign In
              </Link>
            </Button>
          </div>
        ) : (
          <>
            <div className="mb-4 grid grid-cols-2 gap-2" role="group" aria-label="Account type">
              <Button
                variant={actorType === 'firmUser' ? 'accent' : 'secondary'}
                size="sm"
                aria-pressed={actorType === 'firmUser'}
                onClick={() => setValue('actorType', 'firmUser')}
              >
                Firm Account
              </Button>
              <Button
                variant={actorType === 'platformAdmin' ? 'accent' : 'secondary'}
                size="sm"
                aria-pressed={actorType === 'platformAdmin'}
                onClick={() => {
                  setValue('actorType', 'platformAdmin');
                  setValue('firmCode', '');
                }}
              >
                Super Admin
              </Button>
            </div>

            {serverError ? (
              <div
                role="alert"
                aria-live="assertive"
                className="mb-4 flex items-start gap-2 rounded-md border border-brand-primary bg-canvas px-3 py-2.5 text-sm text-brand-primary"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{serverError}</span>
              </div>
            ) : null}

            <form noValidate onSubmit={handleSubmit(onSubmit)} className="space-y-4">
              {actorType === 'firmUser' ? (
                <div className="space-y-1.5">
                  <Label htmlFor="reset-firm-code">Firm Code</Label>
                  <Input
                    id="reset-firm-code"
                    hasError={Boolean(errors.firmCode)}
                    {...register('firmCode', {
                      onChange: (event: { target: { value: string } }) => {
                        event.target.value = event.target.value.toUpperCase();
                      },
                    })}
                  />
                  {errors.firmCode ? (
                    <p className="text-xs font-medium text-brand-primary">
                      {errors.firmCode.message}
                    </p>
                  ) : null}
                </div>
              ) : null}

              <div className="space-y-1.5">
                <Label htmlFor="reset-token">Reset Token</Label>
                <Input id="reset-token" hasError={Boolean(errors.token)} {...register('token')} />
                {errors.token ? (
                  <p className="text-xs font-medium text-brand-primary">{errors.token.message}</p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reset-new-password">New Password</Label>
                <Input
                  id="reset-new-password"
                  type="password"
                  autoComplete="new-password"
                  hasError={Boolean(errors.newPassword)}
                  {...register('newPassword')}
                />
                {errors.newPassword ? (
                  <p className="text-xs font-medium text-brand-primary">
                    {errors.newPassword.message}
                  </p>
                ) : null}
              </div>

              <ul className="space-y-1 rounded-md border border-border bg-canvas px-3 py-2 text-xs">
                {requirements.map((item) => (
                  <li key={item.id} className="flex items-center gap-2 text-muted-readable">
                    {item.met ? (
                      <CheckCircle2
                        className="h-3.5 w-3.5 shrink-0 text-brand-primary"
                        aria-hidden="true"
                      />
                    ) : (
                      <Circle className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden="true" />
                    )}
                    <span className={item.met ? 'font-medium text-brand-primary' : ''}>
                      {item.label}
                    </span>
                  </li>
                ))}
              </ul>

              <div className="space-y-1.5">
                <Label htmlFor="reset-confirm-password">Confirm New Password</Label>
                <Input
                  id="reset-confirm-password"
                  type="password"
                  autoComplete="new-password"
                  hasError={Boolean(errors.confirmPassword)}
                  {...register('confirmPassword')}
                />
                {errors.confirmPassword ? (
                  <p className="text-xs font-medium text-brand-primary">
                    {errors.confirmPassword.message}
                  </p>
                ) : null}
              </div>

              <Button type="submit" disabled={isSubmitting} className="w-full">
                {isSubmitting ? 'Updating password...' : 'Reset Password'}
              </Button>
            </form>
          </>
        )}
      </CardContent>
    </AuthLayout>
  );
}
