import { Global, Injectable, Module } from '@nestjs/common';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createConnection, type Socket } from 'node:net';
import { loadConfig } from '../config';
import { AppError } from './errors';
import { logger } from './logger';

export type SupportedImageType = 'image/jpeg' | 'image/png' | 'image/webp';

export interface DetectedImage {
  contentType: SupportedImageType;
  extension: 'jpg' | 'png' | 'webp';
}

/**
 * Trusts file contents, not the multipart Content-Type header. SVG is rejected
 * because it can carry scripts and is unsuitable for untrusted staff uploads.
 */
export function detectImageType(buffer: Buffer): DetectedImage | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { contentType: 'image/jpeg', extension: 'jpg' };
  }
  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return { contentType: 'image/png', extension: 'png' };
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { contentType: 'image/webp', extension: 'webp' };
  }
  return null;
}

/**
 * Minimal ClamAV INSTREAM client. It avoids a native dependency and works with
 * a sidecar or a private clamd service. A scanner error is never treated as clean.
 */
export class ClamAvScanner {
  constructor(
    private readonly host: string,
    private readonly port: number,
    private readonly timeoutMs = 15_000,
  ) {}

  async scan(buffer: Buffer): Promise<'clean' | 'infected'> {
    return new Promise((resolve, reject) => {
      let settled = false;
      let response = '';
      const socket: Socket = createConnection({ host: this.host, port: this.port });
      const finish = (error?: Error, result?: 'clean' | 'infected') => {
        if (settled) return;
        settled = true;
        socket.destroy();
        if (error) reject(error);
        else resolve(result ?? 'clean');
      };
      socket.setTimeout(this.timeoutMs, () => finish(new Error('Malware scanner timed out')));
      socket.on('error', (error) => finish(error));
      socket.on('data', (chunk) => {
        response += chunk.toString('utf8');
        if (response.includes('\0') || response.includes('\n')) {
          if (/FOUND/i.test(response)) finish(undefined, 'infected');
          else if (/\bOK\b/i.test(response)) finish(undefined, 'clean');
          else finish(new Error(`Unexpected malware scanner response: ${response.slice(0, 120)}`));
        }
      });
      socket.on('connect', () => {
        socket.write('zINSTREAM\0');
        for (let offset = 0; offset < buffer.length; offset += 64 * 1024) {
          const chunk = buffer.subarray(offset, offset + 64 * 1024);
          const length = Buffer.alloc(4);
          length.writeUInt32BE(chunk.length, 0);
          socket.write(length);
          socket.write(chunk);
        }
        socket.write(Buffer.alloc(4));
      });
    });
  }
}

@Injectable()
export class ObjectStorageService {
  private readonly config = loadConfig();
  private readonly client: S3Client | null;
  private readonly enabled: boolean;

  constructor() {
    this.enabled =
      this.config.STORAGE_DRIVER === 's3' &&
      Boolean(this.config.S3_ACCESS_KEY) &&
      Boolean(this.config.S3_SECRET_KEY);
    this.client = this.enabled
      ? new S3Client({
          region: this.config.S3_REGION,
          endpoint: this.config.S3_ENDPOINT,
          forcePathStyle: this.config.S3_FORCE_PATH_STYLE,
          credentials: {
            accessKeyId: this.config.S3_ACCESS_KEY,
            secretAccessKey: this.config.S3_SECRET_KEY,
          },
        })
      : null;
  }

  get available(): boolean {
    return this.enabled;
  }

  async putObject(input: {
    key: string;
    body: Buffer;
    contentType: SupportedImageType;
  }): Promise<void> {
    if (!this.client) {
      throw new AppError(503, 'INTERNAL_ERROR', 'Photo storage is not configured');
    }
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.config.S3_BUCKET,
          Key: input.key,
          Body: input.body,
          ContentType: input.contentType,
          CacheControl: 'private, max-age=900',
          ServerSideEncryption: this.config.S3_SSE === 'none' ? undefined : this.config.S3_SSE,
          ...(this.config.S3_SSE === 'aws:kms' && this.config.S3_KMS_KEY_ID
            ? { SSEKMSKeyId: this.config.S3_KMS_KEY_ID }
            : {}),
        }),
      );
    } catch (error) {
      logger.error({ err: error, key: input.key }, 'object storage upload failed');
      throw new AppError(503, 'INTERNAL_ERROR', 'Photo storage is temporarily unavailable');
    }
  }

  async signedGetUrl(key: string): Promise<string | null> {
    if (!this.client) return null;
    try {
      return await getSignedUrl(
        this.client,
        new GetObjectCommand({ Bucket: this.config.S3_BUCKET, Key: key }),
        { expiresIn: this.config.PHOTO_URL_TTL_SECONDS },
      );
    } catch (error) {
      logger.error({ err: error, key }, 'object storage signing failed');
      return null;
    }
  }

  async deleteObject(key: string): Promise<void> {
    if (!this.client) return;
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.config.S3_BUCKET, Key: key }));
    } catch (error) {
      // Orphaned private objects are preferable to losing the successful upload record.
      logger.warn({ err: error, key }, 'object storage cleanup failed');
    }
  }

  async scan(buffer: Buffer): Promise<'clean' | 'infected'> {
    if (!this.config.MALWARE_SCAN_REQUIRED) {
      logger.warn('malware scanning is disabled; only allowed outside production');
      return 'clean';
    }
    if (!this.config.MALWARE_SCAN_HOST) {
      throw new AppError(503, 'INTERNAL_ERROR', 'Malware scanning is not configured');
    }
    const scanner = new ClamAvScanner(this.config.MALWARE_SCAN_HOST, this.config.MALWARE_SCAN_PORT);
    try {
      return await scanner.scan(buffer);
    } catch (error) {
      logger.error({ err: error }, 'malware scan failed');
      throw new AppError(503, 'INTERNAL_ERROR', 'Photo scanning is temporarily unavailable');
    }
  }
}

@Global()
@Module({
  providers: [ObjectStorageService],
  exports: [ObjectStorageService],
})
export class StorageModule {}
