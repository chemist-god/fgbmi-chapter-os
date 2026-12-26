import sharp from 'sharp';
import request from 'supertest';
import { csvCell } from '../src/common/csv';
import { makeChapter, makeMember, setup, teardown, TestContext } from './helpers';

describe('Membership cards: replacement, print log, list and export (DL-038)', () => {
  let ctx: TestContext;
  let a: Awaited<ReturnType<typeof makeChapter>>;
  let b: Awaited<ReturnType<typeof makeChapter>>;

  beforeAll(async () => {
    ctx = await setup();
    a = await makeChapter(ctx.prisma, ctx.app);
    b = await makeChapter(ctx.prisma, ctx.app);
  });
  afterAll(() => teardown(ctx));

  const lead = () => a.membershipLead.agent;
  const newCard = async (opts: { issue?: boolean; first?: string } = {}) => {
    const { member } = await makeMember(ctx.prisma, a.tenant.id, { first: opts.first });
    const card = (await lead().post(`/api/v1/members/${member.id}/cards`).expect(201)).body;
    if (opts.issue)
      await lead().patch(`/api/v1/cards/${card.id}`).send({ action: 'issue' }).expect(200);
    return { member, card };
  };

  it('replaces a lost issued card: old one lost with a dead QR, new one pending and linked', async () => {
    const { member, card } = await newCard({ issue: true });
    const res = await lead()
      .post(`/api/v1/cards/${card.id}/replace`)
      .send({ reason: 'lost' })
      .expect(201);
    expect(res.body).toMatchObject({
      status: 'pending',
      replacesCardId: card.id,
      printCount: 0,
      cardNumber: `${member.memberNumber}-02`,
    });
    const old = await ctx.prisma.membershipCard.findUniqueOrThrow({ where: { id: card.id } });
    expect(old.status).toBe('lost');
    expect(old.qrToken).not.toBe(card.qrToken);
    await a.officer.agent.get(`/api/v1/cards/lookup?token=${card.qrToken}`).expect(404);
    const audit = await ctx.prisma.auditLog.findFirst({
      where: { entityId: card.id, action: 'card.replace' },
    });
    expect(audit?.after).toMatchObject({ status: 'lost', reason: 'lost' });
  });

  it('revokes a damaged card, and a pending card whatever the reason', async () => {
    const issued = await newCard({ issue: true });
    await lead().post(`/api/v1/cards/${issued.card.id}/replace`).send({ reason: 'damaged' });
    expect(
      (await ctx.prisma.membershipCard.findUniqueOrThrow({ where: { id: issued.card.id } })).status,
    ).toBe('revoked');
    const pending = await newCard();
    await lead()
      .post(`/api/v1/cards/${pending.card.id}/replace`)
      .send({ reason: 'lost' })
      .expect(201);
    expect(
      (await ctx.prisma.membershipCard.findUniqueOrThrow({ where: { id: pending.card.id } }))
        .status,
    ).toBe('revoked');
  });

  it('replaces a card only once, and never a lost or revoked one', async () => {
    const { card } = await newCard({ issue: true });
    await lead().post(`/api/v1/cards/${card.id}/replace`).send({ reason: 'lost' }).expect(201);
    const again = await lead()
      .post(`/api/v1/cards/${card.id}/replace`)
      .send({ reason: 'lost' })
      .expect(409);
    expect(again.body.error.code).toBe('INVALID_TRANSITION');
    await lead().post(`/api/v1/cards/${card.id}/replace`).send({ reason: 'stolen' }).expect(400);
  });

  it('refuses a replacement pointing at another member (database trigger)', async () => {
    const one = await newCard();
    const two = await newCard();
    await expect(
      ctx.prisma.membershipCard.update({
        where: { id: two.card.id },
        data: { replacesCardId: one.card.id },
      }),
    ).rejects.toThrow(/same member/);
  });

  it('records print runs, counting reprints', async () => {
    const one = await newCard();
    const two = await newCard({ issue: true });
    const res = await lead()
      .post('/api/v1/cards/print-log')
      .send({ cardIds: [one.card.id, two.card.id, one.card.id] })
      .expect(200);
    expect(res.body.printed).toBe(2);
    await lead()
      .post('/api/v1/cards/print-log')
      .send({ cardIds: [one.card.id] })
      .expect(200);
    const after = await ctx.prisma.membershipCard.findUniqueOrThrow({ where: { id: one.card.id } });
    expect(after.printCount).toBe(2);
    expect(after.lastPrintedAt).not.toBeNull();
    expect(
      await ctx.prisma.auditLog.count({ where: { entityId: one.card.id, action: 'card.print' } }),
    ).toBe(2);
  });

  it('refuses to log lost cards or cards from another chapter, changing nothing', async () => {
    const ok = await newCard();
    const lost = await newCard({ issue: true });
    await lead().patch(`/api/v1/cards/${lost.card.id}`).send({ action: 'mark_lost' }).expect(200);
    const { member: other } = await makeMember(ctx.prisma, b.tenant.id);
    const foreign = (
      await b.membershipLead.agent.post(`/api/v1/members/${other.id}/cards`).expect(201)
    ).body;
    const res = await lead()
      .post('/api/v1/cards/print-log')
      .send({ cardIds: [ok.card.id, lost.card.id, foreign.id] })
      .expect(409);
    expect(res.body.error.details.cardIds.sort()).toEqual([lost.card.id, foreign.id].sort());
    expect(
      (await ctx.prisma.membershipCard.findUniqueOrThrow({ where: { id: ok.card.id } })).printCount,
    ).toBe(0);
  });

  it('lists cards with filters, and only within the chapter', async () => {
    const { card } = await newCard({ first: 'Zebulon' });
    const res = await lead().get('/api/v1/cards?search=zebulon').expect(200);
    expect(res.body.data.map((c: { id: string }) => c.id)).toEqual([card.id]);
    expect(res.body.data[0].member).toMatchObject({ firstName: 'Zebulon', hasPhoto: false });
    expect(res.body.data[0].member.phone).toBeUndefined();
    const unprinted = await lead().get('/api/v1/cards?printed=no&status=pending').expect(200);
    expect(unprinted.body.data.every((c: { printCount: number }) => c.printCount === 0)).toBe(true);
    const other = await b.membershipLead.agent.get('/api/v1/cards?search=zebulon').expect(200);
    expect(other.body.data).toEqual([]);
  });

  it('keeps card management to cards.manage', async () => {
    const { card } = await newCard();
    await a.officer.agent.get('/api/v1/cards').expect(200); // cards.read
    await a.officer.agent
      .post(`/api/v1/cards/${card.id}/replace`)
      .send({ reason: 'lost' })
      .expect(403);
    await a.officer.agent
      .post('/api/v1/cards/print-log')
      .send({ cardIds: [card.id] })
      .expect(403);
    await a.financeLead.agent.get('/api/v1/cards').expect(403);
    await a.plainMember.agent.get('/api/v1/cards/print-export.csv').expect(403);
    await b.membershipLead.agent
      .post(`/api/v1/cards/${card.id}/replace`)
      .send({ reason: 'lost' })
      .expect(404);
  });

  it('exports printable cards with working, expiring photo links', async () => {
    const { member, card } = await newCard({ first: '=HYPERLINK("x")' });
    const jpeg = await sharp({
      create: { width: 300, height: 400, channels: 3, background: '#123456' },
    })
      .jpeg()
      .toBuffer();
    await lead()
      .put(`/api/v1/members/${member.id}/photo`)
      .attach('file', jpeg, 'p.jpg')
      .expect(200);

    const res = await lead()
      .get('/api/v1/cards/print-export.csv?status=pending&printed=no')
      .expect(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    const [header, ...rows] = res.text.trim().split('\n');
    expect(header).toBe(
      'member_number,first_name,last_name,card_number,qr_token,status,photo_url,print_count,replaces_card_number',
    );
    const row = rows.find((r) => r.includes(card.cardNumber))!;
    expect(row).toContain(`"'=HYPERLINK(""x"")"`); // formula defused
    const url = /"(http[^"]+\/api\/v1\/files\/[^"]+)"/.exec(row)![1];
    const path = url.replace(/^https?:\/\/[^/]+/, '');
    await request(ctx.app.getHttpServer()).get(path).expect(200);

    // Lost cards never appear.
    await lead().post(`/api/v1/cards/${card.id}/replace`).send({ reason: 'damaged' }).expect(201);
    const all = await lead().get('/api/v1/cards/print-export.csv?status=all').expect(200);
    const lines = all.text.split('\n').filter((l) => l.includes(`"${card.cardNumber}"`));
    expect(lines).toHaveLength(1); // only as the replacement's "replaces" column
    expect(lines[0]).toContain(',"pending",');
  });

  it('defuses spreadsheet formulas in CSV cells', () => {
    expect(csvCell('=1+1')).toBe(`"'=1+1"`);
    expect(csvCell('+233241234567')).toBe('"+233241234567"');
    expect(csvCell('+1+cmd|calc')).toBe(`"'+1+cmd|calc"`);
    expect(csvCell('@SUM(A1)')).toBe(`"'@SUM(A1)"`);
    expect(csvCell('Ama "AJ" Mensah')).toBe('"Ama ""AJ"" Mensah"');
    expect(csvCell(null)).toBe('""');
    expect(csvCell(3)).toBe('"3"');
  });
});
