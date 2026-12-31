'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useQueryClient } from '@tanstack/react-query';
import { loginSchema, type LoginInput } from '@chapter-os/shared';
import { api, ApiError } from '@/lib/api';
import { Logo } from '@/components/brand';
import { Button, Card, Field, Input, PasswordInput } from '@/components/ui';

/** Only paths inside this app; browsers read "//host" and "/\\host" as another website. */
const safeNext = (next: string | null) => (next && /^\/(?![/\\])/.test(next) ? next : '/');

function loginError(e: unknown): string {
  if (!(e instanceof ApiError))
    return 'Could not reach the server. Check your connection and try again.';
  if (e.code === 'RATE_LIMITED') return 'Too many attempts. Please wait 15 minutes and try again.';
  if (e.status === 401) return 'Phone/email or password is incorrect.';
  if (e.status >= 500) return 'Chapter OS is not available right now. Please try again shortly.';
  return e.message;
}

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const form = useForm<LoginInput>({ resolver: zodResolver(loginSchema) });

  async function onSubmit(values: LoginInput) {
    setError(null);
    try {
      await api('/auth/login', { method: 'POST', body: values });
      queryClient.clear();
      router.replace(safeNext(params.get('next')));
    } catch (e) {
      setError(loginError(e));
    }
  }

  const { errors, isSubmitting } = form.formState;
  return (
    <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
      <Field label="Phone number or email" htmlFor="identifier" error={errors.identifier?.message}>
        <Input
          id="identifier"
          autoComplete="username"
          inputMode="email"
          placeholder="024 123 4567"
          aria-invalid={!!errors.identifier}
          {...form.register('identifier')}
        />
      </Field>
      <Field label="Password" htmlFor="password" error={errors.password?.message}>
        <PasswordInput
          id="password"
          autoComplete="current-password"
          aria-invalid={!!errors.password}
          {...form.register('password')}
        />
      </Field>
      {error && (
        <p role="alert" className="rounded-lg bg-critical-soft px-3 py-2 text-sm text-critical">
          {error}
        </p>
      )}
      <Button type="submit" size="lg" className="w-full" loading={isSubmitting}>
        Log in
      </Button>
      <p className="text-center text-xs text-ink-muted">
        Forgot your password? Ask your department lead for a reset link.
      </p>
    </form>
  );
}

export default function LoginPage() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-brand-800 px-4 py-10">
      <Card className="w-full max-w-sm p-6 sm:p-8">
        <div className="mb-6 text-center">
          <Logo className="mx-auto mb-3 size-12" />
          <h1 className="text-xl font-semibold">Chapter OS</h1>
          <p className="mt-1 text-sm text-ink-muted">FGBMI Young Executives — Accra</p>
        </div>
        <Suspense>
          <LoginForm />
        </Suspense>
      </Card>
    </main>
  );
}
