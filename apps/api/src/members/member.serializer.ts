import type { Member } from '@prisma/client';
import type { MemberBasic, MemberDetail } from '@chapter-os/shared';
import { dateOut } from '../common/util';
import { Actor, canReadMember } from '../policy/policy';

export function toBasic(m: Member): MemberBasic {
  return {
    id: m.id,
    memberNumber: m.memberNumber,
    firstName: m.firstName,
    middleName: m.middleName,
    lastName: m.lastName,
    phone: m.phone,
    status: m.status,
    profession: m.profession,
    professionalCategory: m.professionalCategory,
    joinDate: dateOut(m.joinDate),
    hasLogin: !!m.userId,
  };
}

/** Field-level privacy: sensitive fields only for members.read_pii or the member themself. */
export function toDetail(m: Member, actor: Actor): MemberDetail {
  const base: MemberDetail = {
    ...toBasic(m),
    createdAt: m.createdAt.toISOString(),
    updatedAt: m.updatedAt.toISOString(),
  };
  if (!canReadMember(actor, m.id, true)) return base;
  return {
    ...base,
    gender: m.gender,
    dob: dateOut(m.dob),
    email: m.email,
    employer: m.employer,
    residentialAddress: m.residentialAddress,
    // Same-origin, cookie-authenticated; `v` changes with each new photo so caches refresh.
    photoUrl: m.photoFileId ? `/api/v1/members/${m.id}/photo?v=${m.photoFileId}` : null,
    customFields: (m.customFields ?? {}) as Record<string, unknown>,
  };
}
