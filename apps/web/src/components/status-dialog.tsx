'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  MEMBER_STATUS_TRANSITIONS,
  todayInZone,
  type MemberDetail,
  type MemberStatus,
} from '@chapter-os/shared';
import { api } from '@/lib/api';
import { fullName } from '@/lib/format';
import { Button, Dialog, ErrorNote, Field, Input, Select } from './ui';

const LABEL: Record<MemberStatus, string> = {
  pending: 'Pending approval',
  active: 'Active',
  inactive: 'Inactive',
  suspended: 'Suspended',
  transferred: 'Transferred to another chapter',
  archived: 'Archived',
};

/** Change a member's status. Only the transitions the workflow allows are offered. */
export function StatusDialog({
  member,
  open,
  onOpenChange,
}: {
  member: MemberDetail;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const qc = useQueryClient();
  const options = MEMBER_STATUS_TRANSITIONS[member.status];
  const [status, setStatus] = useState<MemberStatus>(options[0]);
  const [reason, setReason] = useState('');
  const [effectiveDate, setEffectiveDate] = useState(() => todayInZone());
  const [reasonError, setReasonError] = useState<string>();

  useEffect(() => {
    if (open) {
      setStatus(MEMBER_STATUS_TRANSITIONS[member.status][0]);
      setReason('');
      setReasonError(undefined);
      setEffectiveDate(todayInZone());
    }
  }, [open, member.status]);

  const mutation = useMutation({
    mutationFn: () =>
      api(`/members/${member.id}/status`, {
        method: 'POST',
        body: { status, reason: reason.trim(), effectiveDate },
      }),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['member', member.id] }),
        qc.invalidateQueries({ queryKey: ['member-status-history', member.id] }),
        qc.invalidateQueries({ queryKey: ['member-history', member.id] }),
        qc.invalidateQueries({ queryKey: ['members'] }),
      ]);
      onOpenChange(false);
    },
  });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (reason.trim().length < 3) return setReasonError('Give a reason (at least 3 characters)');
    setReasonError(undefined);
    mutation.mutate();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Change membership status"
      description={`${fullName(member)} is currently ${LABEL[member.status].toLowerCase()}.`}
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="New status" htmlFor="newStatus">
          <Select
            id="newStatus"
            value={status}
            onChange={(e) => setStatus(e.target.value as MemberStatus)}
          >
            {options.map((s) => (
              <option key={s} value={s}>
                {LABEL[s]}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="Reason"
          htmlFor="reason"
          error={reasonError}
          hint="Kept in the member's status history"
        >
          <Input
            id="reason"
            value={reason}
            maxLength={500}
            aria-invalid={!!reasonError}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <Field label="Effective date" htmlFor="effectiveDate">
          <Input
            id="effectiveDate"
            type="date"
            value={effectiveDate}
            onChange={(e) => setEffectiveDate(e.target.value)}
          />
        </Field>
        <ErrorNote error={mutation.error} />
        <div className="flex gap-2">
          <Button
            type="submit"
            loading={mutation.isPending}
            variant={status === 'archived' || status === 'suspended' ? 'danger' : 'primary'}
          >
            Change to {LABEL[status].toLowerCase()}
          </Button>
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
