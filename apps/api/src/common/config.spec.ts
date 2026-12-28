import { assertConfig } from './config';

describe('assertConfig', () => {
  const saved = process.env;
  const good = {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://x',
    JWT_SECRET: 'x'.repeat(40),
    COOKIE_SECURE: 'true',
    WEB_ORIGIN: 'https://chapter.example',
    STORAGE_DRIVER: 'cloudinary',
    CLOUDINARY_CLOUD_NAME: 'demo',
    CLOUDINARY_API_KEY: 'key',
    CLOUDINARY_API_SECRET: 'secret',
  };
  const run = (env: Record<string, string | undefined>) => {
    process.env = { ...env } as NodeJS.ProcessEnv;
    assertConfig();
  };
  afterEach(() => {
    process.env = saved;
  });

  it('accepts a complete production setup and a minimal local one', () => {
    expect(() => run(good)).not.toThrow();
    expect(() => run({ DATABASE_URL: 'postgresql://x', JWT_SECRET: 'dev' })).not.toThrow();
  });

  it('lists every production problem at once', () => {
    const broken = { NODE_ENV: 'production', JWT_SECRET: 'short', LOGIN_RATE_LIMIT: 'many' };
    expect(() => run(broken)).toThrow(
      /DATABASE_URL[^]*JWT_SECRET[^]*LOGIN_RATE_LIMIT[^]*COOKIE_SECURE[^]*WEB_ORIGIN[^]*STORAGE_DRIVER/,
    );
  });

  it('needs all three Cloudinary values, and a known driver', () => {
    expect(() => run({ ...good, CLOUDINARY_API_SECRET: undefined })).toThrow(
      'CLOUDINARY_API_SECRET',
    );
    expect(() => run({ ...good, STORAGE_DRIVER: 's3' })).toThrow('STORAGE_DRIVER must be one of');
  });
});
