'use client';

import { useQuery } from '@tanstack/react-query';
import type { MeResponse, PermissionKey, SelfPermission } from '@chapter-os/shared';
import { api } from './api';

export function useMe() {
  return useQuery({
    queryKey: ['me'],
    queryFn: () => api<MeResponse>('/auth/me'),
    staleTime: 5 * 60_000,
  });
}

/** UI-only permission check (the API enforces everything; this just hides what you can't use). */
export function useCan() {
  const { data } = useMe();
  const perms = new Set(data?.permissions ?? []);
  return (p: PermissionKey | SelfPermission) => perms.has(p);
}
