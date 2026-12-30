import { randomUUID } from 'crypto';
import request from 'supertest';
import {
  chapterSlug,
  createFirstChapter,
  findPresidents,
  renewPresidentLink,
} from '../src/tenancy/bootstrap';
import { loginAs, setup, teardown, TestContext, uniquePhone } from './helpers';

const WEB = 'https://chapter.example';

/** `pnpm --filter @chapter-os/api chapter:create`: the first login of a new installation (DL-083). */
describe('First chapter and President', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await setup();
  });
  afterAll(() => teardown(ctx));

  const input = (phone = uniquePhone()) => ({
    name: `Young Executives ${randomUUID().slice(0, 8)}`,
    memberNumberPrefix: 'YEA',
    president: { firstName: 'Ama', lastName: 'Mensah', phone, email: '' },
  });
  const accept = (link: string, password: string) =>
    request(ctx.app.getHttpServer())
      .post(`/api/v1/auth/invitations/${link.split('/').pop()}/accept`)
      .send({ password });

  it('gives a President who can log in and run the chapter', async () => {
    const chapter = input();
    const { link, purpose } = await createFirstChapter(ctx.prisma, chapter, WEB);
    expect(link).toMatch(/^https:\/\/chapter\.example\/accept-invite\/[\w-]{40,}$/);
    expect(purpose).toBe('invite');
    await accept(link, 'FirstPassword1!').expect(200);

    const agent = await loginAs(ctx.app, chapter.president.phone, 'FirstPassword1!');
    await agent.get('/api/v1/dashboards/executive').expect(200);
    const members = await agent.get('/api/v1/members').expect(200);
    expect(members.body.data).toMatchObject([{ memberNumber: 'YEA-0001', lastName: 'Mensah' }]);

    // Presidents do not register members, but alone in a new chapter they can take the role that does.
    const kofi = { firstName: 'Kofi', lastName: 'Osei', phone: uniquePhone() };
    await agent.post('/api/v1/members').send(kofi).expect(403);
    const unit = await ctx.prisma.orgUnit.findFirstOrThrow({
      where: { tenant: { slug: chapterSlug(chapter.name) }, name: 'Membership' },
    });
    await agent
      .post(`/api/v1/units/${unit.id}/assignments`)
      .send({ memberId: members.body.data[0].id, roleKey: 'membership_lead' })
      .expect(201);
    await agent.post('/api/v1/members').send(kofi).expect(201);
  });

  it('replaces a lost link, then resets the password once there is a login', async () => {
    const chapter = input();
    const slug = chapterSlug(chapter.name);
    const first = await createFirstChapter(ctx.prisma, chapter, WEB);
    const president = async () => (await findPresidents(ctx.prisma, slug))![0];

    const second = await renewPresidentLink(ctx.prisma, await president(), WEB);
    await accept(first.link, 'FirstPassword1!').expect(410);
    await accept(second.link, 'FirstPassword1!').expect(200);

    const reset = await renewPresidentLink(ctx.prisma, await president(), WEB);
    expect(reset.purpose).toBe('reset');
    await accept(reset.link, 'SecondPassword1!').expect(200);
    await loginAs(ctx.app, chapter.president.phone, 'SecondPassword1!');
  });

  it('saves nothing when a detail is wrong', async () => {
    const first = input();
    const { link } = await createFirstChapter(ctx.prisma, first, WEB);
    await accept(link, 'FirstPassword1!').expect(200);

    const sameLogin = input(first.president.phone);
    const badPhone = input('12345');
    const noContact = input('');
    await expect(createFirstChapter(ctx.prisma, sameLogin, WEB)).rejects.toThrow('another login');
    await expect(createFirstChapter(ctx.prisma, badPhone, WEB)).rejects.toThrow('not a valid');
    await expect(createFirstChapter(ctx.prisma, noContact, WEB)).rejects.toThrow('phone number');
    await expect(createFirstChapter(ctx.prisma, first, WEB)).rejects.toThrow();
    for (const c of [sameLogin, badPhone, noContact])
      expect(await findPresidents(ctx.prisma, chapterSlug(c.name))).toBeNull();
  });
});
