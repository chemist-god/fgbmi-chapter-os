'use client';

import dynamic from 'next/dynamic';
import { CalendarDays } from 'lucide-react';
import { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import { todayAccra } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from './ui/popover';

// Loaded when a calendar is first opened, to keep pages light on mobile data.
const Calendar = dynamic(() => import('./ui/calendar').then((m) => m.Calendar), {
  ssr: false,
  loading: () => <div className="h-80 w-72 animate-pulse rounded-md bg-canvas" aria-hidden />,
});

const toDate = (iso: unknown) => {
  const m = typeof iso === 'string' ? /^(\d{4})-(\d\d)-(\d\d)$/.exec(iso) : null;
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : undefined;
};
const toIso = (d: Date) =>
  `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Sets the value as if it had been typed, so onChange runs with or without react-hook-form. */
function typeValue(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

/** A date field that can be typed in, with the chapter's own calendar behind its button. */
export const DateInput = forwardRef<HTMLInputElement, React.ComponentPropsWithoutRef<'input'>>(
  ({ className, ...props }, ref) => {
    const input = useRef<HTMLInputElement>(null);
    useImperativeHandle(ref, () => input.current!);
    const [open, setOpen] = useState(false);
    const [selected, setSelected] = useState<Date>();

    const min = toDate(props.min);
    const max = toDate(props.max);
    const today = toDate(todayAccra())!;

    return (
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (next) setSelected(toDate(input.current?.value));
          setOpen(next);
        }}
      >
        <PopoverAnchor asChild>
          <div className="relative">
            <input
              ref={input}
              type="date"
              data-slot="date-input"
              className={cn(className, 'pr-9')}
              {...props}
            />
            <PopoverTrigger
              type="button"
              disabled={props.disabled || props.readOnly}
              className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-lg text-ink-muted transition-colors hover:text-brand-600 focus-visible:-outline-offset-2 disabled:pointer-events-none disabled:opacity-50"
            >
              <CalendarDays className="size-4" aria-hidden />
              <span className="sr-only">Open calendar</span>
            </PopoverTrigger>
          </div>
        </PopoverAnchor>
        <PopoverContent align="end" className="w-auto p-2" aria-label="Choose a date">
          <Calendar
            mode="single"
            autoFocus
            captionLayout="dropdown"
            weekStartsOn={1}
            selected={selected}
            defaultMonth={selected ?? (max && max < today ? max : min && min > today ? min : today)}
            today={today}
            startMonth={min ?? new Date(1930, 0)}
            endMonth={max ?? new Date(today.getFullYear() + 5, 11)}
            disabled={[...(min ? [{ before: min }] : []), ...(max ? [{ after: max }] : [])]}
            onSelect={(day) => {
              if (day && input.current) typeValue(input.current, toIso(day));
              setOpen(false);
            }}
          />
        </PopoverContent>
      </Popover>
    );
  },
);
DateInput.displayName = 'DateInput';
