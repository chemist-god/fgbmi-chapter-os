/**
 * Create the first chapter and its President, or a new link for the President of a chapter that
 * exists. Asks its questions in the terminal.
 *
 *   pnpm --filter @chapter-os/api chapter:create           the database in apps/api/.env
 *   pnpm --filter @chapter-os/api chapter:create --live    the database in the root .env.local (Neon)
 */
import '../src/env';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { createInterface } from 'readline';
import { parseEnv } from 'util';
import { PrismaClient } from '@prisma/client';
import { memberCreateSchema, normalizePhone } from '@chapter-os/shared';
import { ZodError } from 'zod';
import {
  chapterSlug,
  createFirstChapter,
  findPresidents,
  renewPresidentLink,
} from '../src/tenancy/bootstrap';

const live = process.argv.includes('--live');

/** With --live only the root .env.local counts, so a local address can never be used by mistake. */
function databaseUrl(): string {
  if (!live) {
    if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set in apps/api/.env');
    return process.env.DATABASE_URL;
  }
  const file = join(__dirname, '..', '..', '..', '.env.local');
  const url = existsSync(file) && parseEnv(readFileSync(file, 'utf8')).DATABASE_URL_UNPOOLED;
  if (!url) throw new Error('DATABASE_URL_UNPOOLED is not in the .env.local of the project folder');
  return url;
}

const rl = createInterface({ input: process.stdin });
const lines = rl[Symbol.asyncIterator]();
async function ask(question: string, fallback = ''): Promise<string> {
  process.stdout.write(fallback ? `${question} [${fallback}]: ` : `${question}: `);
  const { value, done } = await lines.next();
  if (done) throw new Error('Stopped: no answer');
  return value.trim() || fallback;
}
const yes = async (question: string) => /^y(es)?$/i.test(await ask(`${question} (yes/no)`));

/** Asks again until the answer is usable, so a typo never costs the answers before it. */
async function askUntil(question: string, ok: (answer: string) => boolean, hint: string) {
  for (;;) {
    const answer = await ask(question);
    if (ok(answer)) return answer;
    console.log(`  ${hint}`);
  }
}
const { firstName, lastName, email } = memberCreateSchema.shape;

/** Accepts a pasted page address such as https://site/login. */
async function askWebOrigin(): Promise<string> {
  for (;;) {
    const raw = await ask(
      'Address of the web app',
      live ? '' : process.env.WEB_ORIGIN || 'http://localhost:3000',
    );
    const url = URL.canParse(raw) ? new URL(raw) : null;
    if (url && (url.protocol === 'https:' || (!live && url.protocol === 'http:')))
      return url.origin;
    console.log('  Enter the full address, starting with https://');
  }
}

async function main(prisma: PrismaClient, address: string) {
  const db = new URL(address);
  console.log(`Database: ${live ? 'LIVE' : 'local'} (${db.hostname}${db.pathname})\n`);

  const webOrigin = await askWebOrigin();
  const name = await askUntil(
    'Chapter name',
    (a) => a.length <= 150 && chapterSlug(a).length >= 3,
    'Enter a name of at least 3 letters.',
  );
  let result;
  const presidents = await findPresidents(prisma, chapterSlug(name));
  if (presidents) {
    const [p] = presidents;
    if (!p) throw new Error('This chapter exists but has no President who can log in');
    if (presidents.length > 1) throw new Error('This chapter has more than one President');
    console.log(`\nThis chapter already exists. Its President is ${p.firstName} ${p.lastName}.`);
    if (!(await yes('Make a new set-password link for them?'))) return console.log('Nothing done.');
    result = await renewPresidentLink(prisma, p, webOrigin);
  } else {
    const memberNumberPrefix = (
      await askUntil(
        'Member number letters (YEA gives YEA-0001, YEA-0002 and so on)',
        (a) => /^[a-z]{2,6}$/i.test(a),
        'Use 2 to 6 letters only, without digits or dashes. The numbers are added for you.',
      )
    ).toUpperCase();
    console.log('\nThe President:');
    const president = {
      firstName: await askUntil(
        '  First name',
        (a) => firstName.safeParse(a).success,
        'Enter a first name.',
      ),
      lastName: await askUntil(
        '  Last name',
        (a) => lastName.safeParse(a).success,
        'Enter a last name.',
      ),
      phone: await askUntil(
        '  Phone number',
        (a) => normalizePhone(a) !== null,
        'Enter a valid phone number, for example 024 123 4567.',
      ),
      email: await askUntil(
        '  Email (Enter to skip)',
        (a) => email.safeParse(a).success,
        'Enter a valid email, or press Enter to skip.',
      ),
    };
    console.log(
      `\n${name} (${memberNumberPrefix}-0001), President: ${president.firstName} ${president.lastName}, ${[president.phone, president.email].filter(Boolean).join(', ')}`,
    );
    if (!(await yes('Create this?'))) return console.log('Nothing done.');
    result = await createFirstChapter(prisma, { name, memberNumberPrefix, president }, webOrigin);
  }
  console.log(`
Done. Open this link to choose the President's password. It works once, until ${result.expiresAt.toLocaleString()}.
Anyone who has it can set the password, so send it only to the President:

${result.link}
`);
  if (!presidents)
    console.log(`Next, after logging in: a President does not register members. Until there is a Membership Lead,
open Units, choose Membership, and give yourself the Membership Lead role.
`);
}

const address = databaseUrl();
const prisma = new PrismaClient({ datasourceUrl: address });
main(prisma, address)
  .catch((e: unknown) => {
    const text =
      e instanceof ZodError
        ? e.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n  ')
        : e instanceof Error
          ? e.message
          : String(e);
    console.error(`\nNothing was saved.\n  ${text}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    rl.close();
    await prisma.$disconnect();
  });
