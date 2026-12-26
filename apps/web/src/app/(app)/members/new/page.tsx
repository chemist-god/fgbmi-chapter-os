'use client';

import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import type { MemberDetail } from '@chapter-os/shared';
import { api } from '@/lib/api';
import { MemberForm } from '@/components/member-form';
import { Card, PageHeader } from '@/components/ui';

export default function NewMemberPage() {
  const router = useRouter();
  const qc = useQueryClient();
  return (
    <>
      <PageHeader title="Add member" description="A member number is assigned automatically." />
      <Card className="p-4 sm:p-6">
        <MemberForm
          submitLabel="Add member"
          onCancel={() => router.back()}
          onSubmit={async (values) => {
            const m = await api<MemberDetail>('/members', { method: 'POST', body: values });
            await qc.invalidateQueries({ queryKey: ['members'] });
            router.replace(`/members/${m.id}`);
          }}
        />
      </Card>
    </>
  );
}
