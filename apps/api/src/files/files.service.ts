import { Injectable, Logger, StreamableFile } from '@nestjs/common';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'crypto';
import sharp from 'sharp';
import type { FilePurpose, Prisma, StoredFile } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { Tx } from '../prisma/tenant-scope';
import { config } from '../common/config';
import { AppError, badRequest, notFound } from '../common/errors';
import { CloudinaryStorage } from './cloudinary-storage';
import { LocalDiskStorage, StorageDriver, StoredObjectMissing } from './storage';

/** Largest upload accepted before processing (phone cameras produce 3–8 MB). */
const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'application/pdf': 'pdf',
};

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const ACCEPTED_FORMATS = new Set(['jpeg', 'png', 'webp', 'avif', 'heif']);
const PHOTO_MAX_EDGE = 800;
const PHOTO_MIN_EDGE = 100;

const storageUnavailable = () =>
  new AppError(503, 'STORAGE_UNAVAILABLE', 'File storage is not responding. Please try again.');

export interface ProcessedImage {
  body: Buffer;
  width: number;
  height: number;
}

/**
 * Decode, auto-rotate, shrink and re-encode a photo as JPEG. Re-encoding drops every metadata
 * block (EXIF GPS location, camera serials) and anything that is not image data. The file's
 * claimed type is ignored: only what sharp can decode is accepted.
 */
export async function processPhoto(input: Buffer): Promise<ProcessedImage> {
  let format: string | undefined;
  try {
    format = (await sharp(input, { limitInputPixels: 50_000_000 }).metadata()).format;
  } catch {
    throw badRequest('UNSUPPORTED_IMAGE', 'This file is not an image we can read');
  }
  if (!format || !ACCEPTED_FORMATS.has(format))
    throw badRequest('UNSUPPORTED_IMAGE', 'Upload a JPEG, PNG, WebP or AVIF photo');
  try {
    const { data, info } = await sharp(input, { limitInputPixels: 50_000_000, failOn: 'error' })
      .rotate()
      .resize(PHOTO_MAX_EDGE, PHOTO_MAX_EDGE, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 82, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
    if (Math.min(info.width, info.height) < PHOTO_MIN_EDGE)
      throw badRequest(
        'IMAGE_TOO_SMALL',
        `The photo must be at least ${PHOTO_MIN_EDGE} pixels on each side`,
      );
    return { body: data, width: info.width, height: info.height };
  } catch (e) {
    if (e instanceof AppError) throw e;
    // e.g. HEIC from iPhones: the bundled decoder can read the header but not the image.
    throw badRequest('UNSUPPORTED_IMAGE', 'This photo could not be read. Try a JPEG or PNG.');
  }
}

/** The driver chosen by STORAGE_DRIVER. Adding a provider means one class and one case here. */
export function createStorage(): StorageDriver {
  switch (config.storageDriver) {
    case 'cloudinary':
      return new CloudinaryStorage(config.cloudinary);
    case 'local':
      return new LocalDiskStorage(config.storageDir);
  }
}

export interface FileUpload {
  tenantId: string;
  purpose: FilePurpose;
  body: Buffer;
  contentType: string;
  extension: string;
  width?: number;
  height?: number;
  createdBy: string | null;
}

/** Bytes that are stored but not yet known to the database. */
export type PendingFile = Prisma.StoredFileUncheckedCreateInput & { storageKey: string };

@Injectable()
export class FilesService {
  private readonly log = new Logger(FilesService.name);
  readonly storage: StorageDriver;

  constructor(private readonly prisma: PrismaService) {
    this.storage = createStorage();
  }

  /**
   * Step 1: upload the bytes, before any transaction (an upload can take seconds). Then `record`
   * the result in the transaction; if that fails, `discard` the key so no orphan bytes remain.
   */
  async store(input: FileUpload): Promise<PendingFile> {
    const id = randomUUID();
    const storageKey = `${input.tenantId}/${input.purpose.replace('_', '-')}/${id}.${input.extension}`;
    try {
      await this.storage.put(storageKey, input.body);
    } catch (e) {
      this.log.error(`Could not store ${storageKey}: ${(e as Error).message}`);
      // A timed-out upload may still have arrived. Not awaited: the user is waiting for an answer.
      void this.discard(storageKey);
      throw storageUnavailable();
    }
    return {
      id,
      tenantId: input.tenantId,
      purpose: input.purpose,
      storageKey,
      contentType: input.contentType,
      sizeBytes: input.body.length,
      width: input.width ?? null,
      height: input.height ?? null,
      sha256: createHash('sha256').update(input.body).digest('hex'),
      createdBy: input.createdBy,
    };
  }

  /** Step 2: the row, inside the caller's transaction. */
  record(tx: Tx, file: PendingFile): Promise<StoredFile> {
    return tx.storedFile.create({ data: file });
  }

  /** Mark a file deleted inside the caller's transaction. Remove the bytes after commit. */
  async markDeleted(tx: Tx, id: string): Promise<StoredFile> {
    return tx.storedFile.update({ where: { id }, data: { deletedAt: new Date() } });
  }

  /**
   * Remove the bytes after commit. A failure never reaches the user: the file is already hidden by
   * `deletedAt`, and the daily retention job retries until `bytesRemovedAt` is set.
   */
  async discard(storageKey: string): Promise<boolean> {
    try {
      await this.storage.remove(storageKey);
      await this.prisma.storedFile.updateMany({
        where: { storageKey, deletedAt: { not: null } },
        data: { bytesRemovedAt: new Date() },
      });
      return true;
    } catch (e) {
      this.log.warn(`Could not remove stored file ${storageKey}: ${(e as Error).message}`);
      return false;
    }
  }

  /** Retry removals that failed earlier (an erased member's photo must really go). */
  async removeDeletedBytes(limit = 200): Promise<number> {
    const files = await this.prisma.storedFile.findMany({
      where: { deletedAt: { not: null }, bytesRemovedAt: null },
      orderBy: { deletedAt: 'asc' },
      take: limit,
      select: { storageKey: true },
    });
    let removed = 0;
    for (const f of files) if (await this.discard(f.storageKey)) removed++;
    return removed;
  }

  async open(file: StoredFile) {
    if (file.deletedAt) throw notFound('File');
    try {
      return await this.storage.read(file.storageKey);
    } catch (e) {
      if (e instanceof StoredObjectMissing) {
        this.log.error(`Bytes are missing for file ${file.id}`);
        throw notFound('File');
      }
      this.log.error(`Could not read file ${file.id}: ${(e as Error).message}`);
      throw storageUnavailable();
    }
  }

  async streamable(file: StoredFile): Promise<StreamableFile> {
    return new StreamableFile(await this.open(file), {
      type: file.contentType,
      length: file.sizeBytes,
      disposition: `inline; filename="${file.id}.${EXTENSIONS[file.contentType] ?? 'bin'}"`,
    });
  }

  // ---------- signed links (for people outside the app, e.g. the card printer) ----------

  private sign(id: string, exp: number): string {
    return createHmac('sha256', config.fileLinkSecret).update(`${id}.${exp}`).digest('base64url');
  }

  /** A path that opens the file without a login until it expires. */
  signedPath(id: string, ttlSeconds: number, now = Date.now()): string {
    const exp = Math.floor(now / 1000) + ttlSeconds;
    return `/api/v1/files/${id}?exp=${exp}&sig=${this.sign(id, exp)}`;
  }

  /** Resolve a signed link to its live file, or 404 for any failure (no hint which part). */
  async verifySigned(id: string, exp: number, sig: string, now = Date.now()) {
    const expected = Buffer.from(this.sign(id, exp));
    const given = Buffer.from(sig);
    const valid =
      Number.isInteger(exp) &&
      exp >= Math.floor(now / 1000) &&
      given.length === expected.length &&
      timingSafeEqual(given, expected);
    if (!valid) throw notFound('File');
    const file = await this.prisma.storedFile.findUnique({ where: { id } });
    if (!file || file.deletedAt) throw notFound('File');
    return file;
  }
}
