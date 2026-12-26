'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { PAYMENT_METHODS, toMinor, type SubscriptionRow } from '@chapter-os/shared';
import { api, newIdempotencyKey } from '@/lib/api';
import { formatMoney, fullName } from '@/lib/format';
import { Button, Dialog, ErrorNote, Field, Input, Select } from './ui';

const METHOD_LABEL: Record<string, string> = {
  cash: 'Cash',
  mobile_money: 'Mobile money',
  bank_transfer: 'Bank transfer',
  other: 'Other',
};

/** What a payment is recorded against: dues or a breakfast ticket. */
export interface PaymentTarget {
  /** POST endpoint, e.g. `/subscriptions/:id/payments`. */
  url: string;
  description: string;
  outstandingMinor: number;
  /** Query keys to refresh after saving. */
  invalidate: readonly (readonly unknown[])[];
}

export const duesTarget = (sub: SubscriptionRow | null): PaymentTarget | null =>
  sub && {
    url: `/subscriptions/${sub.id}/payments`,
    description: `${fullName(sub.member)} · ${sub.plan.name}`,
    outstandingMinor: Math.max(0, sub.amountDueMinor - sub.amountPaidMinor),
    invalidate: [['subscriptions'], ['member-subs']],
  };

/** Record a manual payment. The idempotency key is fixed per dialog, so a double tap or a
 *  retry on a flaky connection records the payment once. */
export function PaymentDialog({
  target,
  open,
  onOpenChange,
}: {
  target: PaymentTarget | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const qc = useQueryClient();
  const outstanding = target?.outstandingMinor ?? 0;
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<string>('mobile_money');
  const [reference, setReference] = useState('');
  const [amountError, setAmountError] = useState<string>();
  // One key per payment attempt; rotated only after a successful save.
  const [key, setKey] = useState(newIdempotencyKey);

  const mutation = useMutation({
    mutationFn: (amountMinor: number) =>
      api(target!.url, {
        method: 'POST',
        body: { amountMinor, method, reference: reference || null, idempotencyKey: key },
      }),
    onSuccess: async () => {
      for (const queryKey of target?.invalidate ?? []) await qc.invalidateQueries({ queryKey });
      onOpenChange(false);
      setKey(newIdempotencyKey());
      setAmount('');
      setReference('');
    },
  });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setAmountError(undefined);
    let minor: number;
    try {
      minor = toMinor(amount || String(outstanding / 100));
    } catch {
      return setAmountError('Enter an amount like 120 or 120.50');
    }
    if (minor <= 0) return setAmountError('Amount must be more than zero');
    mutation.mutate(minor);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Record payment"
      description={
        target ? `${target.description} · outstanding ${formatMoney(outstanding)}` : undefined
      }
    >
      <form onSubmit={submit} className="space-y-4">
        <Field
          label="Amount (GH₵)"
          htmlFor="amount"
          error={amountError}
          hint={`Leave empty to record the full ${formatMoney(outstanding)}`}
        >
          <Input
            id="amount"
            inputMode="decimal"
            placeholder={(outstanding / 100).toFixed(2)}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
        <Field label="Method" htmlFor="method">
          <Select id="method" value={method} onChange={(e) => setMethod(e.target.value)}>
            {PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>
                {METHOD_LABEL[m]}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="Reference (optional)"
          htmlFor="reference"
          hint="Mobile money transaction ID or receipt number"
        >
          <Input id="reference" value={reference} onChange={(e) => setReference(e.target.value)} />
        </Field>
        <ErrorNote error={mutation.error} />
        <Button type="submit" className="w-full" loading={mutation.isPending}>
          Save payment
        </Button>
        <p className="text-xs text-ink-muted">
          This records money already received. Chapter OS never collects or moves money.
        </p>
      </form>
    </Dialog>
  );
}
