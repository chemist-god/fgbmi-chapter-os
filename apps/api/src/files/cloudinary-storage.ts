import { v2 as cloudinary } from 'cloudinary';
import { Readable } from 'stream';
import type { ReadableStream } from 'stream/web';
import { KEY_PATTERN, StorageDriver, StoredObjectMissing } from './storage';

export interface CloudinaryOptions {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  /** Folder in the Cloudinary account, so one account can hold several environments. */
  folder: string;
  /** Another API address (tests, or Cloudinary's EU and AP data centres). */
  apiUrl?: string;
}

const TIMEOUT_MS = 30_000;
const DOWNLOAD_LINK_SECONDS = 60;

/**
 * Cloudinary, used as private storage. Files are `authenticated`, so Cloudinary refuses anyone
 * without a signature, and `raw`, so photos and PDF receipts are kept byte for byte (photos are
 * already resized and stripped of metadata by the API). Links to Cloudinary never leave the API.
 */
export class CloudinaryStorage implements StorageDriver {
  private readonly account;

  constructor(private readonly options: CloudinaryOptions) {
    this.account = {
      cloud_name: options.cloudName,
      api_key: options.apiKey,
      api_secret: options.apiSecret,
      resource_type: 'raw' as const,
      type: 'authenticated' as const,
      ...(options.apiUrl ? { upload_prefix: options.apiUrl } : {}),
    };
  }

  private publicId(key: string): string {
    if (!KEY_PATTERN.test(key)) throw new Error(`Invalid storage key "${key}"`);
    return `${this.options.folder}/${key}`;
  }

  async put(key: string, body: Buffer): Promise<void> {
    const public_id = this.publicId(key);
    await new Promise<void>((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        // Keys are unique per upload, so an existing file is never replaced.
        {
          ...this.account,
          public_id,
          overwrite: false,
          timeout: TIMEOUT_MS,
          disable_promises: true,
        },
        (error, result) =>
          error || !result
            ? reject(new Error(`Cloudinary upload failed: ${error?.message ?? 'no response'}`))
            : resolve(),
      );
      stream.on('error', reject);
      stream.end(body);
    });
  }

  async read(key: string): Promise<Readable> {
    const url = cloudinary.utils.private_download_url(this.publicId(key), '', {
      ...this.account,
      expires_at: Math.floor(Date.now() / 1000) + DOWNLOAD_LINK_SECONDS,
    });
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.ok && res.body) return Readable.fromWeb(res.body as ReadableStream);
    await res.body?.cancel();
    if (res.status === 404) throw new StoredObjectMissing(key);
    throw new Error(`Cloudinary download failed with status ${res.status}`);
  }

  async remove(key: string): Promise<void> {
    // `invalidate` also clears copies on Cloudinary's delivery network.
    const options = { ...this.account, invalidate: true, timeout: TIMEOUT_MS };
    const res = (await cloudinary.uploader.destroy(this.publicId(key), options)) as {
      result?: string;
    };
    if (res.result !== 'ok' && res.result !== 'not found')
      throw new Error(`Cloudinary removal failed: ${res.result ?? 'no response'}`);
  }
}
