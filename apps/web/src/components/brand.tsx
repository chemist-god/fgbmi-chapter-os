import { cn } from '@/lib/utils';

/**
 * The chapter's logo, used everywhere a logo appears. To use the official one, replace
 * public/icon.svg (a square SVG); nothing else needs to change.
 */
export function Logo({ className }: { className?: string }) {
  return <img src="/icon.svg" alt="" className={cn('size-9 shrink-0', className)} />;
}
