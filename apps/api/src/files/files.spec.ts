import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import sharp from 'sharp';
import { processPhoto } from './files.service';
import { LocalDiskStorage } from './storage';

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
    expect(await store.exists('t1/member-photo/abc.jpg')).toBe(true);
    const chunks: Buffer[] = [];
    for await (const c of await store.read('t1/member-photo/abc.jpg')) chunks.push(c as Buffer);
    expect(Buffer.concat(chunks).toString()).toBe('hello');
    await store.remove('t1/member-photo/abc.jpg');
    expect(await store.exists('t1/member-photo/abc.jpg')).toBe(false);
  });

  it('refuses keys that could escape the storage folder', async () => {
    for (const key of ['../x.jpg', 't1/../../x.jpg', '/etc/passwd', 'a\\b.jpg', 'A/B.jpg'])
      await expect(store.put(key, Buffer.from('x'))).rejects.toThrow();
  });
});
