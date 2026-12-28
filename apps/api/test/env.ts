import { existsSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const envFile = join(__dirname, '..', '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5433/chapter_os_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-test-secret';
process.env.LOGIN_RATE_LIMIT = '1000';
process.env.COOKIE_SECURE = 'false';
// Uploaded files go to a throwaway folder, never the dev storage directory or a cloud account.
process.env.STORAGE_DRIVER = 'local';
process.env.STORAGE_DIR = join(tmpdir(), 'chapter-os-test-storage');
