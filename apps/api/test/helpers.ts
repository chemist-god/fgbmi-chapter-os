import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'crypto';
import request from 'supertest';
import TestAgent from 'supertest/lib/agent';
import { RoleKey } from '@chapter-os/shared';
import { createApp } from '../src/app.factory';
import { provisionTenant } from '../src/tenancy/provision';
import { AuthService } from '../src/auth/auth.service';

export const PASSWORD = 'Password123!';
let passwordHash: Promise<string> | undefined;

export interface TestContext {
  app: INestApplication;
  prisma: PrismaClient;
}

export async function setup(): Promise<TestContext> {
  const app = await createApp({ logger: false });
  await app.init();
  return { app, prisma: new PrismaClient() };
}

export async function teardown(ctx: TestContext) {
  await ctx.prisma.$disconnect();
  await ctx.app.close();
}

let phoneCounter = Math.floor(Math.random() * 1_000_000);
export const uniquePhone = () => `+23324${String(++phoneCounter).padStart(7, '0')}`;

export async function makeTenant(prisma: PrismaClient) {
  const slug = `t-${randomUUID().slice(0, 8)}`;
  return provisionTenant(prisma, { name: `Test ${slug}`, slug, memberNumberPrefix: 'TST' });
}

let memberCounter = 0;
export async function makeMember(
  prisma: PrismaClient,
  tenantId: string,
  opts: {
    first?: string;
    last?: string;
    login?: boolean;
    role?: RoleKey;
    unitId?: string;
    phone?: string;
    dob?: string;
  } = {},
) {
  const phone = opts.phone ?? uniquePhone();
  let userId: string | undefined;
  if (opts.login) {
    passwordHash ??= AuthService.hashPassword(PASSWORD);
    const user = await prisma.user.create({ data: { phone, passwordHash: await passwordHash } });
    userId = user.id;
  }
  const member = await prisma.member.create({
    data: {
      tenantId,
      userId,
      memberNumber: `TST-${String(++memberCounter).padStart(5, '0')}-${randomUUID().slice(0, 4)}`,
      firstName: opts.first ?? 'Test',
      lastName: opts.last ?? `Member${memberCounter}`,
      phone,
      dob: opts.dob ? new Date(`${opts.dob}T00:00:00Z`) : new Date('1990-05-05T00:00:00Z'),
    },
  });
  if (opts.role) {
    const role = await prisma.role.findFirstOrThrow({ where: { key: opts.role, tenantId: null } });
    await prisma.unitAssignment.create({
      data: {
        tenantId,
        memberId: member.id,
        unitId: opts.unitId!,
        roleId: role.id,
        startDate: new Date('2020-01-01T00:00:00Z'),
      },
    });
  }
  return { member, phone };
}

/** Log in and return a cookie-carrying agent. */
export async function loginAs(
  app: INestApplication,
  identifier: string,
  password = PASSWORD,
): Promise<TestAgent> {
  const agent = request.agent(app.getHttpServer());
  const res = await agent.post('/api/v1/auth/login').send({ identifier, password });
  if (res.status !== 200)
    throw new Error(`login failed for ${identifier}: ${res.status} ${JSON.stringify(res.body)}`);
  return agent;
}

/** A tenant with the standard departments and one user per common role. */
export async function makeChapter(prisma: PrismaClient, app: INestApplication) {
  const { tenant, root, departments } = await makeTenant(prisma);
  const mk = async (role: RoleKey | null, unitId?: string) => {
    const { member, phone } = await makeMember(prisma, tenant.id, {
      login: true,
      role: role ?? undefined,
      unitId,
    });
    return { member, phone, agent: await loginAs(app, phone) };
  };
  return {
    tenant,
    root,
    departments,
    president: await mk('president', root.id),
    membershipLead: await mk('membership_lead', departments.Membership.id),
    officer: await mk('membership_officer', departments.Membership.id),
    financeLead: await mk('finance_lead', departments.Finance.id),
    financeOfficer: await mk('finance_officer', departments.Finance.id),
    plainMember: await mk(null),
  };
}
