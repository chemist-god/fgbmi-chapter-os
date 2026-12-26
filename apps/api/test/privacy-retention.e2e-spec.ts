import { randomUUID } from 'crypto';
import { RETENTION, RetentionService } from '../src/retention/retention.service';
import { makeChapter, setup, teardown, TestContext } from './helpers';

const DAY_MS = 86_400_000;

/** Erasure reaches the audit trail and import rows; retention purges old data (DL-078). */
describe('Privacy and retention (M6: DL-078)', () => {
  let ctx: TestContext;
  let c: Awaited<ReturnType<typeof makeChapter>>;

  beforeAll(async () => {
    ctx = await setup();
    c = await makeChapter(ctx.prisma, ctx.app);
  });
  afterAll(() => teardown(ctx));

  it('erasing a member redacts personal values in their audit entries and import rows', async () => {
    const created = await c.membershipLead.agent
      .post('/api/v1/members')
      .send({ firstName: 'Ama', lastName: 'Secret', phone: '0265550001', employer: 'Acme Ltd' })
      .expect(201);
    const id: string = created.body.id;
    await c.membershipLead.agent
      .patch(`/api/v1/members/${id}`)
      .send({ lastName: 'Secretive' })
      .expect(200);
    const imp = await ctx.prisma.import.create({
      data: {
        tenantId: c.tenant.id,
        kind: 'members',
        fileName: 'members.xlsx',
        fileSha256: randomUUID(),
        runBy: c.membershipLead.member.userId!,
        status: 'committed',
        committedAt: new Date(),
      },
    });
    await ctx.prisma.importRow.create({
      data: {
        tenantId: c.tenant.id,
        importId: imp.id,
        rowNumber: 1,
        raw: { Name: 'Ama Secret', Phone: '0265550001' },
        normalised: { firstName: 'Ama' },
        createdEntityId: id,
      },
    });
    const before = await ctx.prisma.auditLog.findMany({ where: { entityId: id } });
    expect(JSON.stringify(before)).toContain('Secret');

    await c.membershipLead.agent.post(`/api/v1/members/${id}/erase`).expect(200);

    const logs = await ctx.prisma.auditLog.findMany({ where: { entityId: id } });
    const text = JSON.stringify(logs.map((l) => [l.before, l.after]));
    for (const value of ['Ama', 'Secret', '0265550001', 'Acme']) expect(text).not.toContain(value);
    expect(text).toContain('[erased]');
    expect(logs.filter((l) => l.action !== 'member.erase').every((l) => l.redactedAt)).toBe(true);
    expect(logs.map((l) => l.action)).toEqual(
      expect.arrayContaining(['member.create', 'member.update']),
    );
    const row = await ctx.prisma.importRow.findFirstOrThrow({ where: { importId: imp.id } });
    expect(row.raw).toEqual({});
    expect(row.normalised).toBeNull();
  });

  it('the database still refuses any other change to an audit entry', async () => {
    const log = await ctx.prisma.auditLog.findFirstOrThrow({
      where: { tenantId: c.tenant.id, redactedAt: { not: null } },
    });
    await expect(
      ctx.prisma.auditLog.update({ where: { id: log.id }, data: { action: 'tampered' } }),
    ).rejects.toThrow();
    await expect(
      ctx.prisma.auditLog.update({ where: { id: log.id }, data: { redactedAt: null } }),
    ).rejects.toThrow();
    const fresh = await ctx.prisma.auditLog.findFirstOrThrow({
      where: { tenantId: c.tenant.id, redactedAt: null },
    });
    // Rewriting before/after to anything but their redaction is refused, as is deleting.
    await expect(
      ctx.prisma.auditLog.update({
        where: { id: fresh.id },
        data: { after: { firstName: 'Forged' }, redactedAt: new Date() },
      }),
    ).rejects.toThrow();
    await expect(ctx.prisma.auditLog.delete({ where: { id: fresh.id } })).rejects.toThrow();
  });

  it('purge removes only data past its retention period', async () => {
    const userId = c.plainMember.member.userId!;
    const old = new Date(Date.now() - (RETENTION.sessionDays + 1) * DAY_MS);
    const recent = new Date(Date.now() - DAY_MS);
    const mkSession = (expiresAt: Date, revokedAt: Date | null = null) =>
      ctx.prisma.session.create({
        data: {
          userId,
          tenantId: c.tenant.id,
          familyId: randomUUID(),
          refreshTokenHash: randomUUID(),
          expiresAt,
          revokedAt,
        },
      });
    const expiredLongAgo = await mkSession(old);
    const revokedLongAgo = await mkSession(new Date(Date.now() + DAY_MS), old);
    const expiredRecently = await mkSession(recent);
    const oldFailure = await ctx.prisma.loginFailure.create({
      data: { identifierHash: randomUUID(), createdAt: new Date(Date.now() - 25 * 3_600_000) },
    });
    const newFailure = await ctx.prisma.loginFailure.create({
      data: { identifierHash: randomUUID() },
    });
    const mkImport = (status: 'uploaded' | 'committed', at: Date) =>
      ctx.prisma.import.create({
        data: {
          tenantId: c.tenant.id,
          kind: 'members',
          fileName: 'x.xlsx',
          fileSha256: randomUUID(),
          runBy: userId,
          status,
          committedAt: status === 'committed' ? at : null,
          createdAt: at,
          rows: {
            create: { tenantId: c.tenant.id, rowNumber: 1, raw: { Name: 'Kofi' }, normalised: {} },
          },
        },
      });
    const longAgo = new Date(Date.now() - (RETENTION.importRowDays + 1) * DAY_MS);
    const abandoned = await mkImport('uploaded', longAgo);
    const oldCommitted = await mkImport('committed', longAgo);
    const newCommitted = await mkImport('committed', recent);

    const result = await ctx.app.get(RetentionService).purge();
    expect(result.sessions).toBeGreaterThanOrEqual(2);

    const ids = (await ctx.prisma.session.findMany({ where: { userId } })).map((s) => s.id);
    expect(ids).not.toContain(expiredLongAgo.id);
    expect(ids).not.toContain(revokedLongAgo.id);
    expect(ids).toContain(expiredRecently.id);
    expect(await ctx.prisma.loginFailure.findUnique({ where: { id: oldFailure.id } })).toBeNull();
    expect(
      await ctx.prisma.loginFailure.findUnique({ where: { id: newFailure.id } }),
    ).not.toBeNull();
    expect(await ctx.prisma.import.findUnique({ where: { id: abandoned.id } })).toBeNull();
    const rowOf = (importId: string) =>
      ctx.prisma.importRow.findFirstOrThrow({ where: { importId } });
    expect((await rowOf(oldCommitted.id)).raw).toEqual({});
    expect((await rowOf(newCommitted.id)).raw).toEqual({ Name: 'Kofi' });
    // The import itself, and its counts, stay as the record of what was imported.
    expect(await ctx.prisma.import.findUnique({ where: { id: oldCommitted.id } })).not.toBeNull();
  });
});
