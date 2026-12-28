import { existsSync } from 'fs';
import { join } from 'path';
import sharp from 'sharp';
import request from 'supertest';
import { FilesService } from '../src/files/files.service';
import type { StorageDriver } from '../src/files/storage';
import { makeChapter, setup, teardown, TestContext, uniquePhone } from './helpers';

const photo = (w = 1200, h = 1600) =>
  sharp({ create: { width: w, height: h, channels: 3, background: '#aa3355' } })
    .jpeg()
    .toBuffer();

describe('Member photos and file storage (M1)', () => {
  let ctx: TestContext;
  let a: Awaited<ReturnType<typeof makeChapter>>;
  let b: Awaited<ReturnType<typeof makeChapter>>;
  let files: FilesService;

  beforeAll(async () => {
    ctx = await setup();
    a = await makeChapter(ctx.prisma, ctx.app);
    b = await makeChapter(ctx.prisma, ctx.app);
    files = ctx.app.get(FilesService);
  });
  afterAll(() => teardown(ctx));

  const newMember = async () =>
    (
      await a.membershipLead.agent
        .post('/api/v1/members')
        .send({ firstName: 'Esi', lastName: 'Owusu', phone: uniquePhone() })
        .expect(201)
    ).body as { id: string };
  const upload = (agent: typeof a.membershipLead.agent, id: string, body: Buffer, name = 'p.jpg') =>
    agent.put(`/api/v1/members/${id}/photo`).attach('file', body, name);
  const stored = (key: string) => existsSync(join(process.env.STORAGE_DIR!, key));

  it('uploads, resizes, serves and audits a photo', async () => {
    const m = await newMember();
    const res = await upload(a.membershipLead.agent, m.id, await photo()).expect(200);
    expect(res.body.photoUrl).toMatch(new RegExp(`^/api/v1/members/${m.id}/photo\\?v=`));

    const row = await ctx.prisma.member.findUniqueOrThrow({ where: { id: m.id } });
    const file = await ctx.prisma.storedFile.findUniqueOrThrow({ where: { id: row.photoFileId! } });
    expect(file).toMatchObject({ tenantId: a.tenant.id, width: 600, height: 800 });
    expect(stored(file.storageKey)).toBe(true);

    const img = await a.membershipLead.agent
      .get(`/api/v1/members/${m.id}/photo`)
      .buffer(true)
      .expect(200);
    expect(img.headers['content-type']).toBe('image/jpeg');
    expect(img.headers['cache-control']).toBe('private, max-age=3600');
    expect((await sharp(img.body as Buffer).metadata()).width).toBe(600);

    expect(
      await ctx.prisma.auditLog.count({ where: { entityId: m.id, action: 'member.photo_set' } }),
    ).toBe(1);
  });

  it('replaces the old photo and deletes its bytes', async () => {
    const m = await newMember();
    await upload(a.membershipLead.agent, m.id, await photo()).expect(200);
    const first = (await ctx.prisma.member.findUniqueOrThrow({ where: { id: m.id } })).photoFileId!;
    const oldFile = await ctx.prisma.storedFile.findUniqueOrThrow({ where: { id: first } });
    await upload(a.membershipLead.agent, m.id, await photo(500, 500)).expect(200);
    const after = await ctx.prisma.storedFile.findUniqueOrThrow({ where: { id: first } });
    expect(after.deletedAt).not.toBeNull();
    expect(stored(oldFile.storageKey)).toBe(false);
  });

  it('removes a photo', async () => {
    const m = await newMember();
    await upload(a.membershipLead.agent, m.id, await photo()).expect(200);
    const res = await a.membershipLead.agent.delete(`/api/v1/members/${m.id}/photo`).expect(200);
    expect(res.body.photoUrl).toBeNull();
    await a.membershipLead.agent.get(`/api/v1/members/${m.id}/photo`).expect(404);
  });

  it('refuses files that are not usable photos', async () => {
    const m = await newMember();
    const bad = await upload(
      a.membershipLead.agent,
      m.id,
      Buffer.from('<html><script>alert(1)</script></html>'),
      'evil.jpg',
    ).expect(400);
    expect(bad.body.error.code).toBe('UNSUPPORTED_IMAGE');
    await a.membershipLead.agent.put(`/api/v1/members/${m.id}/photo`).expect(400);
    await upload(a.membershipLead.agent, m.id, Buffer.alloc(11 * 1024 * 1024, 1)).expect(413);
    expect(
      await ctx.prisma.storedFile.count({
        where: { tenantId: a.tenant.id, photoOf: { id: m.id } },
      }),
    ).toBe(0);
  });

  it('applies the PII rule to reading and the update rule to changing', async () => {
    const m = await newMember();
    await upload(a.membershipLead.agent, m.id, await photo()).expect(200);
    // Finance can read members but not their personal data.
    await a.financeLead.agent.get(`/api/v1/members/${m.id}/photo`).expect(403);
    const detail = await a.financeLead.agent.get(`/api/v1/members/${m.id}`).expect(200);
    expect(detail.body.photoUrl).toBeUndefined();
    await a.president.agent.get(`/api/v1/members/${m.id}/photo`).expect(200);
    await upload(a.officer.agent, m.id, await photo()).expect(403);
    await upload(a.plainMember.agent, a.plainMember.member.id, await photo()).expect(403);
  });

  it('lets a member see their own photo', async () => {
    await upload(a.membershipLead.agent, a.plainMember.member.id, await photo()).expect(200);
    await a.plainMember.agent.get(`/api/v1/members/${a.plainMember.member.id}/photo`).expect(200);
  });

  it("never serves or changes another chapter's photo", async () => {
    const m = await newMember();
    await upload(a.membershipLead.agent, m.id, await photo()).expect(200);
    await b.president.agent.get(`/api/v1/members/${m.id}/photo`).expect(404);
    await upload(b.membershipLead.agent, m.id, await photo()).expect(404);
    await b.membershipLead.agent.delete(`/api/v1/members/${m.id}/photo`).expect(404);
  });

  it('deletes the photo when a member is erased', async () => {
    const m = await newMember();
    await upload(a.membershipLead.agent, m.id, await photo()).expect(200);
    const fileId = (await ctx.prisma.member.findUniqueOrThrow({ where: { id: m.id } }))
      .photoFileId!;
    const file = await ctx.prisma.storedFile.findUniqueOrThrow({ where: { id: fileId } });
    await a.membershipLead.agent.post(`/api/v1/members/${m.id}/erase`).expect(200);
    expect(
      (await ctx.prisma.member.findUniqueOrThrow({ where: { id: m.id } })).photoFileId,
    ).toBeNull();
    expect(stored(file.storageKey)).toBe(false);
  });

  it('says so when storage is down, and leaves no half-saved photo', async () => {
    const m = await newMember();
    const { storage } = files as unknown as { storage: StorageDriver };
    const outage = () => Promise.reject(new Error('storage is down'));
    const put = jest.spyOn(storage, 'put').mockImplementation(outage);
    const res = await upload(a.membershipLead.agent, m.id, await photo()).expect(503);
    put.mockRestore();
    expect(res.body.error.code).toBe('STORAGE_UNAVAILABLE');
    const row = await ctx.prisma.member.findUniqueOrThrow({ where: { id: m.id } });
    expect(row.photoFileId).toBeNull();

    await upload(a.membershipLead.agent, m.id, await photo()).expect(200);
    const read = jest.spyOn(storage, 'read').mockImplementation(outage);
    await a.membershipLead.agent.get(`/api/v1/members/${m.id}/photo`).expect(503);
    read.mockRestore();
  });

  it('retries removing a deleted photo until storage has really let go of it', async () => {
    const m = await newMember();
    await upload(a.membershipLead.agent, m.id, await photo()).expect(200);
    const id = (await ctx.prisma.member.findUniqueOrThrow({ where: { id: m.id } })).photoFileId!;
    const file = () => ctx.prisma.storedFile.findUniqueOrThrow({ where: { id } });
    const { storage } = files as unknown as { storage: StorageDriver };
    const remove = jest
      .spyOn(storage, 'remove')
      .mockImplementation(() => Promise.reject(new Error('storage is down')));
    await a.membershipLead.agent.delete(`/api/v1/members/${m.id}/photo`).expect(200);
    remove.mockRestore();
    const { storageKey, bytesRemovedAt } = await file();
    expect(bytesRemovedAt).toBeNull();
    expect(stored(storageKey)).toBe(true);

    await files.removeDeletedBytes();
    expect(stored(storageKey)).toBe(false);
    expect((await file()).bytesRemovedAt).not.toBeNull();
  });

  it('serves signed links without a login until they expire, and nothing else', async () => {
    const m = await newMember();
    await upload(a.membershipLead.agent, m.id, await photo()).expect(200);
    const fileId = (await ctx.prisma.member.findUniqueOrThrow({ where: { id: m.id } }))
      .photoFileId!;
    const anon = request(ctx.app.getHttpServer());

    const path = files.signedPath(fileId, 60);
    const ok = await anon.get(path).expect(200);
    expect(ok.headers['content-type']).toBe('image/jpeg');
    expect(ok.headers['cache-control']).toBe('private, no-store');

    const expired = files.signedPath(fileId, -1);
    await anon.get(expired).expect(404);
    const tampered = path.replace(/exp=(\d+)/, (_, n) => `exp=${Number(n) + 3600}`);
    await anon.get(tampered).expect(404);
    const other = files.signedPath(fileId, 60).replace(fileId, a.tenant.id);
    await anon.get(other).expect(404);
    await anon.get(`/api/v1/files/${fileId}`).expect(400);
  });
});
