import { createHash } from 'crypto';
import { mkdtempSync } from 'fs';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import sharp from 'sharp';
import { processPhoto } from './files.service';
import type { CloudinaryStorage } from './cloudinary-storage';
import { LocalDiskStorage, StoredObjectMissing } from './storage';

const image = (w: number, h: number, format: 'jpeg' | 'png' = 'jpeg', withExif = false) => {
  let s = sharp({ create: { width: w, height: h, channels: 3, background: '#336699' } });
  if (withExif)
    s = s.withExif({ IFD0: { Make: 'TestCam', Copyright: 'secret-owner' } }).withMetadata();
  return s.toFormat(format).toBuffer();
};

describe('processPhoto', () => {
  it('shrinks large photos to 800 px on the long edge, as JPEG', async () => {
    const out = await processPhoto(await image(2400, 1600, 'png'));
    expect([out.width, out.height]).toEqual([800, 533]);
    expect((await sharp(out.body).metadata()).format).toBe('jpeg');
  });

  it('keeps small photos at their size', async () => {
    const out = await processPhoto(await image(300, 400));
    expect([out.width, out.height]).toEqual([300, 400]);
  });

  it('strips camera metadata', async () => {
    const input = await image(400, 400, 'jpeg', true);
    expect((await sharp(input).metadata()).exif).toBeDefined();
    const out = await processPhoto(input);
    expect((await sharp(out.body).metadata()).exif).toBeUndefined();
  });

  it('refuses non-images, unsupported formats and tiny images', async () => {
    await expect(processPhoto(Buffer.from('%PDF-1.4 not an image'))).rejects.toMatchObject({
      code: 'UNSUPPORTED_IMAGE',
    });
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"/>');
    await expect(processPhoto(svg)).rejects.toMatchObject({ code: 'UNSUPPORTED_IMAGE' });
    await expect(processPhoto(await image(50, 400))).rejects.toMatchObject({
      code: 'IMAGE_TOO_SMALL',
    });
  });
});

describe('LocalDiskStorage', () => {
  const store = new LocalDiskStorage(mkdtempSync(join(tmpdir(), 'storage-spec-')));

  it('writes, reads and removes', async () => {
    await store.put('t1/member-photo/abc.jpg', Buffer.from('hello'));
    const chunks: Buffer[] = [];
    for await (const c of await store.read('t1/member-photo/abc.jpg')) chunks.push(c as Buffer);
    expect(Buffer.concat(chunks).toString()).toBe('hello');
    await store.remove('t1/member-photo/abc.jpg');
    await expect(store.read('t1/member-photo/abc.jpg')).rejects.toBeInstanceOf(StoredObjectMissing);
    await store.remove('t1/member-photo/abc.jpg'); // already gone: still fine
  });

  it('refuses keys that could escape the storage folder', async () => {
    for (const key of ['../x.jpg', 't1/../../x.jpg', '/etc/passwd', 'a\\b.jpg', 'A/B.jpg'])
      await expect(store.put(key, Buffer.from('x'))).rejects.toThrow();
  });
});

/** Runs the real SDK over HTTP against a small stand-in for Cloudinary's API. */
describe('CloudinaryStorage', () => {
  const KEY = 't1/member-photo/abc.jpg';
  const ID = `test-folder/${KEY}`;
  const SECRET = 'api-secret';
  const files = new Map<string, Buffer>();
  let server: Server;
  let store: CloudinaryStorage;
  let down = false;
  let Missing: typeof StoredObjectMissing;

  const signed = (params: Record<string, string>) => {
    const { signature, ...rest } = params;
    const text = Object.keys(rest)
      .filter((k) => !['api_key', 'file', 'resource_type', 'cloud_name'].includes(k))
      .sort()
      .map((k) => `${k}=${rest[k]}`)
      .join('&');
    return (
      createHash('sha1')
        .update(text + SECRET)
        .digest('hex') === signature
    );
  };

  beforeAll(async () => {
    server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const url = new URL(req.url!, 'http://x');
      const send = (status: number, body: object) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (down) return send(500, { error: { message: 'down' } });
      let params = Object.fromEntries(url.searchParams);
      let file: Buffer | undefined;
      if (req.method === 'POST') {
        const type = req.headers['content-type']!;
        const form = await new Response(Buffer.concat(chunks), {
          headers: { 'content-type': type },
        }).formData();
        params = {};
        for (const [k, v] of form.entries())
          if (typeof v === 'string') params[k] = v;
          else file = Buffer.from(await v.arrayBuffer());
      }
      if (!signed(params)) return send(401, { error: { message: 'Invalid Signature' } });
      if (params.type !== 'authenticated') return send(400, { error: { message: 'not private' } });
      const action = url.pathname.replace('/v1_1/demo/raw/', '');
      if (action === 'upload') {
        files.set(params.public_id, file!);
        return send(200, { public_id: params.public_id });
      }
      if (action === 'destroy')
        return send(200, { result: files.delete(params.public_id) ? 'ok' : 'not found' });
      const body = action === 'download' ? files.get(params.public_id) : undefined;
      if (!body) return send(404, { error: { message: 'Resource not found' } });
      res.end(body);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const apiUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    // The SDK insists on https unless a plain-http address is configured when it loads.
    process.env.CLOUDINARY_URL = `cloudinary://unused:unused@unused?upload_prefix=${apiUrl}`;
    jest.resetModules();
    const driver = await import('./cloudinary-storage');
    Missing = (await import('./storage')).StoredObjectMissing;
    delete process.env.CLOUDINARY_URL;
    store = new driver.CloudinaryStorage({
      cloudName: 'demo',
      apiKey: 'key',
      apiSecret: SECRET,
      folder: 'test-folder',
      apiUrl,
    });
  });
  afterAll(() => new Promise((r) => server.close(r)));

  it('stores private files byte for byte, reads them back and removes them', async () => {
    const body = await image(300, 300);
    await store.put(KEY, body);
    expect(files.get(ID)?.equals(body)).toBe(true);
    const chunks: Buffer[] = [];
    for await (const c of await store.read(KEY)) chunks.push(c as Buffer);
    expect(Buffer.concat(chunks).equals(body)).toBe(true);
    await store.remove(KEY);
    expect(files.size).toBe(0);
    await store.remove(KEY); // already gone: still fine
  });

  it('tells a missing file from an outage, and refuses unsafe keys', async () => {
    await expect(store.read(KEY)).rejects.toBeInstanceOf(Missing);
    down = true;
    try {
      await expect(store.put(KEY, Buffer.from('x'))).rejects.toThrow('upload failed');
      await expect(store.read(KEY)).rejects.toThrow('status 500');
      await expect(store.remove(KEY)).rejects.toBeDefined();
    } finally {
      down = false;
    }
    await expect(store.put('../x.jpg', Buffer.from('x'))).rejects.toThrow('Invalid storage key');
  });
});
