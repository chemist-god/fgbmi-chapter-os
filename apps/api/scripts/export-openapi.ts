/** Writes docs/openapi.json from the NestJS route metadata (no database needed). */
import '../src/env';
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { buildOpenApi, createApp } from '../src/app.factory';

async function main() {
  process.env.JWT_SECRET ??= 'openapi-export-only';
  const app = await createApp({ logger: false });
  const doc = buildOpenApi(app);
  const out = join(__dirname, '..', '..', '..', 'docs', 'openapi.json');
  mkdirSync(join(out, '..'), { recursive: true });
  writeFileSync(out, JSON.stringify(doc, null, 2) + '\n');
  await app.close();
  console.log(`Wrote ${out} (${Object.keys(doc.paths).length} paths)`);
}

void main();
