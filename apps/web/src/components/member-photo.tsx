'use client';

import { useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Camera, Trash2 } from 'lucide-react';
import type { MemberDetail } from '@chapter-os/shared';
import { api } from '@/lib/api';
import { Button, ErrorNote } from './ui';

const MAX_BYTES = 10 * 1024 * 1024;

/**
 * The member's photo, shown only to people allowed to see personal data (the API omits
 * `photoUrl` otherwise). Staff with members.update can upload, replace or remove it.
 */
export function MemberPhoto({ member, canEdit }: { member: MemberDetail; canEdit: boolean }) {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const done = (data: MemberDetail) => {
    qc.setQueryData(['member', member.id], data);
    qc.invalidateQueries({ queryKey: ['member-history', member.id] });
  };
  const upload = useMutation({
    mutationFn: (file: File) => {
      if (file.size > MAX_BYTES) throw new Error('That photo is larger than 10 MB');
      const fd = new FormData();
      fd.append('file', file);
      return api<MemberDetail>(`/members/${member.id}/photo`, { method: 'PUT', body: fd });
    },
    onSuccess: done,
  });
  const remove = useMutation({
    mutationFn: () => api<MemberDetail>(`/members/${member.id}/photo`, { method: 'DELETE' }),
    onSuccess: done,
  });

  const initials = `${member.firstName[0] ?? ''}${member.lastName[0] ?? ''}`.toUpperCase();
  return (
    <div className="flex w-32 shrink-0 flex-col items-center gap-2">
      {member.photoUrl ? (
        // Plain <img>: the bytes are cookie-authenticated, so next/image optimisation cannot fetch them.
        <img
          src={member.photoUrl}
          alt={`Photo of ${member.firstName} ${member.lastName}`}
          className="h-40 w-32 rounded-lg border border-line object-cover"
        />
      ) : (
        <div
          className="flex h-40 w-32 items-center justify-center rounded-lg border border-dashed border-line bg-canvas text-2xl font-semibold text-ink-muted"
          aria-label="No photo"
        >
          {initials}
        </div>
      )}
      {canEdit && (
        <>
          <input
            ref={input}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/avif"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) upload.mutate(file);
            }}
          />
          <Button
            variant="secondary"
            size="sm"
            loading={upload.isPending}
            onClick={() => input.current?.click()}
          >
            <Camera className="h-4 w-4" /> {member.photoUrl ? 'Replace' : 'Add photo'}
          </Button>
          {member.photoUrl && (
            <Button
              variant="ghost"
              size="sm"
              loading={remove.isPending}
              onClick={() => {
                if (confirm('Remove this photo? It is deleted, not archived.')) remove.mutate();
              }}
            >
              <Trash2 className="h-4 w-4" /> Remove
            </Button>
          )}
          {(upload.error || remove.error) && <ErrorNote error={upload.error ?? remove.error} />}
        </>
      )}
    </div>
  );
}
