'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { use, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { acceptInvitationSchema } from '@chapter-os/shared';
import { api } from '@/lib/api';
import { formatPhone } from '@/lib/format';
import { Button, Card, ErrorNote, Field, Input, Skeleton } from '@/components/ui';

const schema = acceptInvitationSchema
  .extend({ confirm: z.string() })
  .refine((v) => v.password === v.confirm, {
    message: 'Passwords do not match',
    path: ['confirm'],
  });
type Values = z.infer<typeof schema>;

export default function AcceptInvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [done, setDone] = useState<string | null>(null);
  const info = useQuery({
    queryKey: ['invitation', token],
    queryFn: () =>
      api<{ purpose: 'invite' | 'reset'; firstName: string; loginIdentifier: string | null }>(
        `/auth/invitations/${token}`,
      ),
    retry: false,
  });
  const form = useForm<Values>({ resolver: zodResolver(schema) });
  const [error, setError] = useState<unknown>(null);

  async function onSubmit(v: Values) {
    setError(null);
    try {
      const r = await api<{ loginIdentifier: string }>(`/auth/invitations/${token}/accept`, {
        method: 'POST',
        body: { password: v.password },
      });
      setDone(r.loginIdentifier);
    } catch (e) {
      setError(e);
    }
  }

  const reset = info.data?.purpose === 'reset';
  return (
    <main className="flex min-h-dvh items-center justify-center bg-brand-800 px-4 py-10">
      <Card className="w-full max-w-sm p-6 sm:p-8">
        {info.isLoading ? (
          <Skeleton className="h-40" />
        ) : info.error ? (
          <div className="space-y-4 text-center">
            <h1 className="text-lg font-semibold">This link no longer works</h1>
            <p className="text-sm text-ink-muted">
              It may have expired or already been used. Ask your department lead for a new link.
            </p>
          </div>
        ) : done ? (
          <div className="space-y-4 text-center">
            <h1 className="text-lg font-semibold">You’re all set</h1>
            <p className="text-sm text-ink-muted">
              Log in with <strong>{done.startsWith('+') ? formatPhone(done) : done}</strong> and
              your new password.
            </p>
            <Button asChild className="w-full">
              <Link href="/login">Go to login</Link>
            </Button>
          </div>
        ) : (
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <div>
              <h1 className="text-lg font-semibold">
                {reset ? 'Choose a new password' : `Welcome, ${info.data?.firstName}`}
              </h1>
              <p className="mt-1 text-sm text-ink-muted">
                {reset
                  ? 'Your old password will stop working.'
                  : 'Set a password to activate your Chapter OS login.'}
              </p>
            </div>
            <Field
              label="New password"
              htmlFor="password"
              error={form.formState.errors.password?.message}
            >
              <Input
                id="password"
                type="password"
                autoComplete="new-password"
                {...form.register('password')}
              />
            </Field>
            <Field
              label="Confirm password"
              htmlFor="confirm"
              error={form.formState.errors.confirm?.message}
            >
              <Input
                id="confirm"
                type="password"
                autoComplete="new-password"
                {...form.register('confirm')}
              />
            </Field>
            <ErrorNote error={error} />
            <Button
              type="submit"
              className="w-full"
              size="lg"
              loading={form.formState.isSubmitting}
            >
              Save password
            </Button>
          </form>
        )}
      </Card>
    </main>
  );
}
