import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { createApp } from '../src/app.factory';
import { JsonLogger } from '../src/common/logging';
import { makeChapter, PASSWORD, uniquePhone } from './helpers';

describe('Logs never carry personal data (M1 acceptance)', () => {
  it('logs a login, a failed login and a member update without phone, email, DOB or secrets', async () => {
    const lines: string[] = [];
    const app = await createApp({
      logger: new JsonLogger('json', ['log', 'warn', 'error'], (l) => lines.push(l)),
    });
    await app.init();
    const prisma = new PrismaClient();
    try {
      const c = await makeChapter(prisma, app);
      const phone = uniquePhone();
      const email = `ama.${Date.now()}@example.com`;
      const http = request(app.getHttpServer());

      await http
        .post('/api/v1/auth/login')
        .send({ identifier: c.president.phone, password: 'wrong-password' })
        .expect(401);
      const login = await http
        .post('/api/v1/auth/login')
        .send({ identifier: c.membershipLead.phone, password: PASSWORD })
        .expect(200);
      const cookies = ([] as string[]).concat(login.headers['set-cookie'] ?? []);
      const created = await c.membershipLead.agent
        .post('/api/v1/members')
        .send({ firstName: 'Ama', lastName: 'Mensah', phone, email, dob: '1991-04-05' })
        .expect(201);
      await c.membershipLead.agent
        .patch(`/api/v1/members/${created.body.id}`)
        .send({ residentialAddress: 'House 7, Labone' })
        .expect(200);
      await c.membershipLead.agent.get(`/api/v1/members?search=${encodeURIComponent(phone)}`);

      const out = lines.join('\n');
      expect(lines.some((l) => JSON.parse(l).msg === 'request')).toBe(true);
      for (const secret of [
        phone,
        phone.slice(4),
        c.president.phone,
        c.membershipLead.phone,
        email,
        '1991-04-05',
        'Labone',
        PASSWORD,
        'wrong-password',
        ...cookies.map((k) => k.split(';')[0].split('=')[1]).filter((v) => v && v.length > 10),
      ])
        expect(out).not.toContain(secret);
    } finally {
      await prisma.$disconnect();
      await app.close();
    }
  });
});
