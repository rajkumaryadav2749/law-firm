import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { Link, useSearchParams } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { requestPasswordReset } from '@/features/auth/authApi';
import {
  forgotPasswordFormSchema,
  type ForgotPasswordFormValues,
} from '@/features/auth/authSchemas';
import { AuthLayout } from '@/layouts/AuthLayout';
import { extractApiError } from '@/lib/apiClient';

export function ForgotPasswordPage() {
  const [searchParams] = useSearchParams();
  const initialActor = searchParams.get('actor') === 'platformAdmin' ? 'platformAdmin' : 'firmUser';

  const [submitted, setSubmitted] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setValue,
    control,
    formState: { errors, isSubmitting },
  } = useForm<ForgotPasswordFormValues>({
    resolver: zodResolver(forgotPasswordFormSchema),
    defaultValues: {
      actorType: initialActor,
      firmCode: '',
      identifier: '',
    },
  });

  const actorType = useWatch({ control, name: 'actorType' });

  const onSubmit = async (values: ForgotPasswordFormValues) => {
    setServerError(null);
    try {
      await requestPasswordReset(
        values.actorType === 'firmUser'
          ? {
              actorType: 'firmUser',
              firmCode: values.firmCode?.trim().toUpperCase(),
              identifier: values.identifier.trim(),
            }
          : {
              actorType: 'platformAdmin',
              identifier: values.identifier.trim(),
            },
      );
      setSubmitted(true);
    } catch (err) {
      setServerError(extractApiError(err).message);
    }
  };

  return (
    <AuthLayout>
      <CardHeader>
        <CardTitle>Forgot Password</CardTitle>
        <CardDescription>
          Request a single-use password reset token for your firm or platform administrator account.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {submitted ? (
          <div className="space-y-4">
            <div
              role="status"
              aria-live="polite"
              className="flex items-start gap-2 rounded-md border border-accent bg-canvas px-3 py-3 text-sm text-brand-primary"
            >
              <CheckCircle2
                className="mt-0.5 h-4 w-4 shrink-0 text-brand-primary"
                aria-hidden="true"
              />
              <span>
                If an eligible account exists, password reset instructions have been issued.
              </span>
            </div>
            <Button asChild className="w-full">
              <Link
                to={
                  actorType === 'platformAdmin'
                    ? '/reset-password?actor=platformAdmin'
                    : '/reset-password'
                }
              >
                Enter Reset Token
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
                  <Label htmlFor="forgot-firm-code">Firm Code</Label>
                  <Input
                    id="forgot-firm-code"
                    placeholder="e.g. FA"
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
                <Label htmlFor="forgot-identifier">
                  {actorType === 'firmUser' ? 'Email or Mobile' : 'Administrator Email'}
                </Label>
                <Input
                  id="forgot-identifier"
                  placeholder={
                    actorType === 'firmUser' ? 'name@firm.in or +919876543210' : 'admin@platform.in'
                  }
                  hasError={Boolean(errors.identifier)}
                  {...register('identifier')}
                />
                {errors.identifier ? (
                  <p className="text-xs font-medium text-brand-primary">
                    {errors.identifier.message}
                  </p>
                ) : null}
              </div>

              <Button type="submit" disabled={isSubmitting} className="w-full">
                {isSubmitting ? 'Submitting...' : 'Request Reset Token'}
              </Button>
            </form>
          </>
        )}

        <div className="mt-6 flex items-center justify-between border-t border-border pt-4 text-xs text-muted-readable">
          <Link to="/login" className="font-medium text-brand-primary underline underline-offset-2">
            Firm Sign In
          </Link>
          <Link
            to="/reset-password"
            className="font-medium text-brand-primary underline underline-offset-2"
          >
            Have a token?
          </Link>
        </div>
      </CardContent>
    </AuthLayout>
  );
}
