import { existsSync } from 'fs';
import { join } from 'path';

// Load apps/api/.env for local development (production injects real environment variables).
// Imported first in main.ts so config is present before any module reads it.
const envFile = join(__dirname, '..', '.env');
if (existsSync(envFile) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envFile);
}
