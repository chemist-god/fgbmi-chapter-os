/**
 * The app's shared building blocks. They sit on the shadcn/ui and ReUI components in ./ui and
 * ./reui, and take every colour and size from globals.css (rules in apps/web/DESIGN.md).
 */
'use client';

import { type VariantProps } from 'class-variance-authority';
import { CircleAlert, Eye, EyeOff, Inbox, Loader2, X } from 'lucide-react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { forwardRef, useState } from 'react';
import {
  SUBSCRIPTION_STATUS_LABELS,
  TICKET_STATUS_LABELS,
  type SubscriptionStatus,
  type TicketStatus,
} from '@chapter-os/shared';
import { cn } from '@/lib/utils';
import { DateInput } from './date-input';
import { Badge as ReuiBadge, type BadgeProps } from './reui/badge';
import { Button as BaseButton, type buttonVariants } from './ui/button';

const BUTTON_VARIANT = {
  primary: 'default',
  secondary: 'outline',
  ghost: 'ghost',
  danger: 'destructive',
} as const;
const BUTTON_SIZE = { sm: 'sm', md: 'default', lg: 'lg', icon: 'icon' } as const satisfies Record<
  string,
  VariantProps<typeof buttonVariants>['size']
>;

export interface ButtonProps extends React.ComponentPropsWithRef<'button'> {
  variant?: keyof typeof BUTTON_VARIANT;
  size?: keyof typeof BUTTON_SIZE;
  asChild?: boolean;
  loading?: boolean;
}

export function Button({
  variant = 'primary',
  size = 'md',
  asChild,
  loading,
  disabled,
  children,
  ...props
}: ButtonProps) {
  return (
    <BaseButton
      variant={BUTTON_VARIANT[variant]}
      size={BUTTON_SIZE[size]}
      asChild={asChild}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {asChild ? (
        children
      ) : (
        <>
          {loading && <Loader2 className="animate-spin" aria-hidden />}
          {children}
        </>
      )}
    </BaseButton>
  );
}

/*
 * 44px tall with 16px text under a finger (smaller text makes iPhones zoom in), tighter for a
 * mouse.
 */
const fieldClass =
  'w-full min-w-0 rounded-lg border border-control bg-surface px-3 text-base text-ink transition-[border-color,box-shadow] placeholder:text-ink-muted hover:border-ink-muted focus:border-brand-600 focus:ring-3 focus:ring-brand-500/25 focus:outline-none disabled:cursor-not-allowed disabled:border-line disabled:bg-canvas disabled:text-ink-muted aria-[invalid=true]:border-critical aria-[invalid=true]:focus:ring-critical/20 pointer-fine:text-sm';
const controlHeight = 'h-11 pointer-fine:h-10';

export const Input = forwardRef<HTMLInputElement, React.ComponentPropsWithoutRef<'input'>>(
  ({ className, ...props }, ref) => {
    const Comp = props.type === 'date' ? DateInput : 'input';
    return <Comp ref={ref} className={cn(fieldClass, controlHeight, className)} {...props} />;
  },
);
Input.displayName = 'Input';

export const Textarea = forwardRef<HTMLTextAreaElement, React.ComponentPropsWithoutRef<'textarea'>>(
  ({ className, ...props }, ref) => (
    <textarea ref={ref} className={cn(fieldClass, 'min-h-24 py-2.5', className)} {...props} />
  ),
);
Textarea.displayName = 'Textarea';

/** A password box that can be shown while typing, so a stray character is easy to spot. */
export const PasswordInput = forwardRef<
  HTMLInputElement,
  Omit<React.ComponentPropsWithoutRef<'input'>, 'type'>
>(({ className, ...props }, ref) => {
  const [shown, setShown] = useState(false);
  const Icon = shown ? EyeOff : Eye;
  return (
    <div className="relative">
      <Input
        ref={ref}
        type={shown ? 'text' : 'password'}
        className={cn('pr-11', className)}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        {...props}
      />
      <button
        type="button"
        onClick={() => setShown((s) => !s)}
        className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-lg text-ink-muted transition-colors hover:text-brand-600 focus-visible:-outline-offset-2"
      >
        <Icon className="size-4" aria-hidden />
        <span className="sr-only">{shown ? 'Hide password' : 'Show password'}</span>
      </button>
    </div>
  );
});
PasswordInput.displayName = 'PasswordInput';

/** A real select element, so forms and phone pickers keep working; globals.css styles its list. */
export const Select = forwardRef<HTMLSelectElement, React.ComponentPropsWithoutRef<'select'>>(
  ({ className, ...props }, ref) => (
    <select
      ref={ref}
      data-slot="select"
      className={cn(fieldClass, controlHeight, 'truncate pr-9', className)}
      {...props}
    />
  ),
);
Select.displayName = 'Select';

export function Field({
  label,
  error,
  hint,
  children,
  htmlFor,
  className,
}: {
  label: string;
  error?: string;
  hint?: string;
  children: React.ReactNode;
  htmlFor?: string;
  className?: string;
}) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <label htmlFor={htmlFor} className="block text-sm font-medium text-ink">
        {label}
      </label>
      {children}
      {error ? (
        <p className="flex items-start gap-1.5 text-sm text-critical" role="alert">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      ) : hint ? (
        <p className="text-sm text-ink-muted">{hint}</p>
      ) : null}
    </div>
  );
}

/** Switches between two or more views of the same content. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string, ...unknown[]])[];
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        'flex w-fit max-w-full gap-0.5 overflow-x-auto rounded-lg bg-brand-100/70 p-1 text-sm font-medium',
        className,
      )}
    >
      {options.map(([v, text]) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className="h-9 shrink-0 rounded-md px-3 text-ink-muted transition-colors hover:text-ink focus-visible:-outline-offset-2 aria-pressed:bg-surface aria-pressed:text-brand-700 aria-pressed:shadow-card pointer-fine:h-8"
        >
          {text}
        </button>
      ))}
    </div>
  );
}

export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('rounded-xl border border-line bg-surface shadow-card', className)}
      {...props}
    />
  );
}

export function CardHeader({
  title,
  description,
  action,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
      <div>
        <h2 className="text-base font-semibold text-ink">{title}</h2>
        {description && <p className="mt-0.5 text-sm text-ink-muted">{description}</p>}
      </div>
      {action}
    </div>
  );
}

const BADGE_VARIANT = {
  neutral: 'outline',
  brand: 'primary-light',
  good: 'success-light',
  warning: 'warning-light',
  critical: 'destructive-light',
} as const satisfies Record<string, BadgeProps['variant']>;
type Tone = keyof typeof BADGE_VARIANT;

export function Badge({
  tone = 'neutral',
  className,
  ...props
}: Omit<BadgeProps, 'variant' | 'size' | 'radius'> & { tone?: Tone }) {
  return (
    <ReuiBadge
      variant={BADGE_VARIANT[tone]}
      size="xl"
      radius="full"
      className={cn('text-xs', tone === 'neutral' && 'bg-canvas text-ink-muted', className)}
      {...props}
    />
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-md bg-line', className)} aria-hidden />;
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
        {description && <p className="mt-1 text-sm text-ink-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-md px-4 py-10 text-center">
      <Inbox className="mx-auto mb-3 size-6 text-brand-300" aria-hidden />
      <p className="font-medium text-ink">{title}</p>
      {children && <div className="mt-1 text-sm text-ink-muted">{children}</div>}
    </div>
  );
}

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  const message = error instanceof Error ? error.message : 'Something went wrong';
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-lg border border-critical-line bg-critical-soft px-3 py-2.5 text-sm text-critical"
    >
      <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      {message}
    </div>
  );
}

export function Table({ className, ...props }: React.TableHTMLAttributes<HTMLTableElement>) {
  return (
    <div className="overflow-x-auto">
      <table className={cn('w-full text-left text-sm', className)} {...props} />
    </div>
  );
}
export const Th = ({ className, ...p }: React.ThHTMLAttributes<HTMLTableCellElement>) => (
  <th
    className={cn(
      'whitespace-nowrap border-b border-line bg-canvas/60 px-4 py-2.5 text-sm font-medium text-ink-muted',
      className,
    )}
    {...p}
  />
);
export const Td = ({ className, ...p }: React.TdHTMLAttributes<HTMLTableCellElement>) => (
  <td className={cn('border-b border-line/70 px-4 py-3 align-middle', className)} {...p} />
);

export function Pagination({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (p: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex items-center justify-between px-4 py-3 text-sm text-ink-muted">
      <span>
        {total === 0
          ? 'No results'
          : `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} of ${total}`}
      </span>
      <div className="flex gap-2">
        <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Previous
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={page >= pages}
          onClick={() => onPage(page + 1)}
        >
          Next
        </Button>
      </div>
    </div>
  );
}

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-brand-950/50 data-closed:animate-out data-closed:fade-out-0 data-open:animate-in data-open:fade-in-0" />
        <DialogPrimitive.Content className="fixed inset-x-0 bottom-0 z-50 max-h-[90dvh] overflow-y-auto rounded-t-2xl bg-surface p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-float duration-200 outline-none data-closed:animate-out data-closed:slide-out-to-bottom data-open:animate-in data-open:slide-in-from-bottom sm:inset-0 sm:m-auto sm:h-fit sm:w-full sm:max-w-lg sm:rounded-2xl sm:p-6 sm:data-closed:fade-out-0 sm:data-closed:slide-out-to-bottom-2 sm:data-open:fade-in-0 sm:data-open:slide-in-from-bottom-2">
          <div className="mb-4 flex items-start justify-between gap-4">
            <div>
              <DialogPrimitive.Title className="text-lg font-semibold">
                {title}
              </DialogPrimitive.Title>
              {description ? (
                <DialogPrimitive.Description className="mt-1 text-sm text-ink-muted">
                  {description}
                </DialogPrimitive.Description>
              ) : (
                <DialogPrimitive.Description className="sr-only">
                  {title}
                </DialogPrimitive.Description>
              )}
            </div>
            <DialogPrimitive.Close
              className="-mt-2 -mr-2 flex size-11 shrink-0 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-canvas hover:text-ink"
              aria-label="Close"
            >
              <X className="size-5" />
            </DialogPrimitive.Close>
          </div>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export const STATUS_TONE: Record<string, Tone> = {
  active: 'good',
  paid: 'good',
  issued: 'good',
  held: 'good',
  partial: 'warning',
  pending: 'warning',
  scheduled: 'brand',
  unpaid: 'critical',
  lost: 'critical',
  revoked: 'critical',
  cancelled: 'critical',
  inactive: 'neutral',
  archived: 'neutral',
  waived: 'neutral',
  transferred: 'neutral',
  suspended: 'critical',
  pending_verification: 'warning',
  assigned: 'brand',
  in_progress: 'brand',
  rescheduled: 'warning',
  completed: 'good',
  unsuccessful: 'critical',
  todo: 'neutral',
  under_review: 'warning',
};

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  const text = label ?? status.replace(/_/g, ' ');
  return (
    <Badge tone={STATUS_TONE[status] ?? 'neutral'}>
      {text.charAt(0).toUpperCase() + text.slice(1)}
    </Badge>
  );
}

/** Dues status with Brief-2 labels (Outstanding, Partially paid, Pending verification…). */
export function DuesStatusBadge({ status }: { status: SubscriptionStatus }) {
  return <StatusBadge status={status} label={SUBSCRIPTION_STATUS_LABELS[status]} />;
}

export function TicketStatusBadge({ status }: { status: TicketStatus }) {
  return <StatusBadge status={status} label={TICKET_STATUS_LABELS[status]} />;
}
