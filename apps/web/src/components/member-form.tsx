'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import {
  GENDERS,
  INITIAL_MEMBER_STATUSES,
  memberCreateSchema,
  type MemberCreateInput,
  type MemberDetail,
} from '@chapter-os/shared';
import { ApiError } from '@/lib/api';
import { formatPhone } from '@/lib/format';
import { Button, ErrorNote, Field, Input, Select } from './ui';

/** An empty date input means "not given", not an invalid date. */
const emptyToNull = (v: unknown) => (v === '' || v === undefined ? null : v);

export function MemberForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial?: MemberDetail;
  submitLabel: string;
  onSubmit: (values: MemberCreateInput) => Promise<void>;
  onCancel?: () => void;
}) {
  const [error, setError] = useState<unknown>(null);
  const form = useForm<MemberCreateInput>({
    resolver: zodResolver(memberCreateSchema),
    defaultValues: initial
      ? {
          firstName: initial.firstName,
          middleName: initial.middleName ?? '',
          lastName: initial.lastName,
          gender: initial.gender ?? undefined,
          dob: initial.dob ?? undefined,
          phone: initial.phone ? formatPhone(initial.phone) : '',
          email: initial.email ?? '',
          profession: initial.profession ?? '',
          professionalCategory: initial.professionalCategory ?? '',
          employer: initial.employer ?? '',
          residentialAddress: initial.residentialAddress ?? '',
          joinDate: initial.joinDate ?? undefined,
        }
      : { status: 'active' },
  });
  const { errors, isSubmitting } = form.formState;

  async function submit(values: MemberCreateInput) {
    setError(null);
    const clean = {
      ...values,
      dob: values.dob || null,
      joinDate: values.joinDate || null,
      gender: values.gender || null,
    };
    // Status is set once at registration; later changes go through "Change status".
    if (initial) delete clean.status;
    try {
      await onSubmit(clean);
    } catch (e) {
      if (e instanceof ApiError) {
        for (const [path, message] of Object.entries(e.fieldErrors)) {
          form.setError(path as keyof MemberCreateInput, { message });
        }
        if (e.code === 'DUPLICATE_PHONE') form.setError('phone', { message: e.message });
      }
      setError(e);
    }
  }

  const reg = form.register;
  return (
    <form onSubmit={form.handleSubmit(submit)} className="space-y-5" noValidate>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="First name" htmlFor="firstName" error={errors.firstName?.message}>
          <Input
            id="firstName"
            autoComplete="given-name"
            aria-invalid={!!errors.firstName}
            {...reg('firstName')}
          />
        </Field>
        <Field label="Middle name (optional)" htmlFor="middleName">
          <Input id="middleName" autoComplete="additional-name" {...reg('middleName')} />
        </Field>
        <Field label="Last name" htmlFor="lastName" error={errors.lastName?.message}>
          <Input
            id="lastName"
            autoComplete="family-name"
            aria-invalid={!!errors.lastName}
            {...reg('lastName')}
          />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Phone"
          htmlFor="phone"
          error={errors.phone?.message}
          hint="Ghana numbers like 024 123 4567 are fine"
        >
          <Input
            id="phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            aria-invalid={!!errors.phone}
            {...reg('phone')}
          />
        </Field>
        <Field label="Email (optional)" htmlFor="email" error={errors.email?.message}>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            aria-invalid={!!errors.email}
            {...reg('email')}
          />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Gender" htmlFor="gender" error={errors.gender?.message}>
          <Select id="gender" {...reg('gender', { setValueAs: emptyToNull })}>
            <option value="">Not stated</option>
            {GENDERS.map((g) => (
              <option key={g} value={g}>
                {g[0].toUpperCase() + g.slice(1)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Date of birth" htmlFor="dob" error={errors.dob?.message}>
          <Input id="dob" type="date" {...reg('dob', { setValueAs: emptyToNull })} />
        </Field>
        <Field label="Join date" htmlFor="joinDate" error={errors.joinDate?.message}>
          <Input id="joinDate" type="date" {...reg('joinDate', { setValueAs: emptyToNull })} />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Profession" htmlFor="profession">
          <Input id="profession" {...reg('profession')} />
        </Field>
        <Field label="Professional category" htmlFor="professionalCategory">
          <Input id="professionalCategory" {...reg('professionalCategory')} />
        </Field>
        <Field label="Employer / business" htmlFor="employer">
          <Input id="employer" autoComplete="organization" {...reg('employer')} />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <Field label="Residential address (optional)" htmlFor="residentialAddress">
            <Input
              id="residentialAddress"
              autoComplete="street-address"
              {...reg('residentialAddress')}
            />
          </Field>
        </div>
        {!initial && (
          <Field label="Starting status" htmlFor="status">
            <Select id="status" {...reg('status')}>
              {INITIAL_MEMBER_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s === 'pending' ? 'Pending approval' : 'Active'}
                </option>
              ))}
            </Select>
          </Field>
        )}
      </div>
      <ErrorNote error={error} />
      <div className="flex gap-2">
        <Button type="submit" loading={isSubmitting}>
          {submitLabel}
        </Button>
        {onCancel && (
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
