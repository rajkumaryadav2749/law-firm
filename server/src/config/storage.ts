import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Canonical firm-scoped private object key format locked by ADR-007:
 * firms/{firmId}/{ownerType}/{ownerId}/{documentId}/v{versionNumber}-{uuid}.{ext}
 */
export const FIRM_OBJECT_KEY_PATTERN =
  /^firms\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+\/v[1-9][0-9]*-[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+$/;

const KEY_SEGMENT_PATTERN = /^[a-zA-Z0-9_-]+$/;
const EXTENSION_PATTERN = /^[a-zA-Z0-9]+$/;

export interface StoragePutInput {
  key: string;
  body: Buffer;
  contentType: string;
  metadata?: Record<string, string>;
}

export interface StoragePutResult {
  key: string;
  sizeBytes: number;
  checksumSha256: string;
  contentType: string;
}

export interface StorageObjectMetadata {
  key: string;
  sizeBytes: number;
  contentType?: string;
  exists: boolean;
}

export interface BuildFirmObjectKeyParams {
  firmId: string;
  ownerType: string;
  ownerId: string;
  documentId: string;
  versionNumber: number;
  extension: string;
}

/**
 * Pluggable private object storage contract (ADR-007).
 *
 * Local development uses `LocalPrivateStorageProvider` (zero external deps).
 * The S3-compatible provider (`@aws-sdk/client-s3` for AWS S3, Cloudflare R2,
 * and MinIO) will be implemented in Phase P051 against this exact interface.
 */
export interface StorageProvider {
  readonly providerName: 'local' | 's3';
  putObject(input: StoragePutInput): Promise<StoragePutResult>;
  getObjectBuffer(key: string): Promise<Buffer>;
  headObject(key: string): Promise<StorageObjectMetadata>;
  deleteObject(key: string): Promise<void>;
  buildFirmObjectKey(params: BuildFirmObjectKeyParams): string;
}

/**
 * Validates that an object key strictly matches the ADR-007 firm namespace and
 * cannot escape storage boundaries via path traversal or unexpected separators.
 */
export function validateFirmStorageKey(key: string): string {
  if (typeof key !== 'string' || key.length === 0) {
    throw new Error('Invalid storage key: key must be a non-empty string');
  }
  if (key.includes('\0')) {
    throw new Error('Invalid storage key: null bytes are forbidden');
  }
  if (key.includes('\\')) {
    throw new Error('Invalid storage key: backslashes are forbidden');
  }
  if (key.startsWith('/')) {
    throw new Error('Invalid storage key: leading slash is forbidden');
  }
  const segments = key.split('/');
  if (segments.some((segment) => segment === '..' || segment === '.' || segment === '')) {
    throw new Error('Invalid storage key: path traversal or empty segments are forbidden');
  }
  if (!FIRM_OBJECT_KEY_PATTERN.test(key)) {
    throw new Error(
      `Invalid storage key: "${key}" does not match ADR-007 namespace firms/{firmId}/{ownerType}/{ownerId}/{documentId}/v{version}-{id}.{ext}`,
    );
  }
  return key;
}

function assertValidSegment(label: string, value: string): string {
  if (!KEY_SEGMENT_PATTERN.test(value)) {
    throw new Error(`Invalid storage key segment "${label}": "${value}"`);
  }
  return value;
}

function isErrnoException(err: unknown): err is NodeJS.ErrnoException {
  return typeof err === 'object' && err !== null && 'code' in err;
}

/**
 * Zero-dependency local private filesystem StorageProvider for development.
 * Writes strictly inside the configured private directory (e.g., server/storage/,
 * which is gitignored and never served statically).
 */
export class LocalPrivateStorageProvider implements StorageProvider {
  readonly providerName = 'local' as const;
  private readonly resolvedBaseDir: string;

  constructor(options: { baseDir: string }) {
    if (!options.baseDir || options.baseDir.trim() === '') {
      throw new Error('LocalPrivateStorageProvider requires a non-empty baseDir');
    }
    this.resolvedBaseDir = path.resolve(options.baseDir);
  }

  private resolveSafePath(key: string): string {
    const validatedKey = validateFirmStorageKey(key);
    const resolvedTarget = path.resolve(this.resolvedBaseDir, validatedKey);
    const expectedPrefix = this.resolvedBaseDir.endsWith(path.sep)
      ? this.resolvedBaseDir
      : `${this.resolvedBaseDir}${path.sep}`;

    if (!resolvedTarget.startsWith(expectedPrefix)) {
      throw new Error(`Invalid storage key: resolved path escapes private storage root`);
    }
    return resolvedTarget;
  }

  buildFirmObjectKey(params: BuildFirmObjectKeyParams): string {
    const firmId = assertValidSegment('firmId', params.firmId);
    const ownerType = assertValidSegment('ownerType', params.ownerType);
    const ownerId = assertValidSegment('ownerId', params.ownerId);
    const documentId = assertValidSegment('documentId', params.documentId);

    if (!Number.isInteger(params.versionNumber) || params.versionNumber < 1) {
      throw new Error(`Invalid versionNumber: must be an integer >= 1`);
    }

    const sanitizedExt = params.extension.replace(/^\./, '').toLowerCase();
    if (!EXTENSION_PATTERN.test(sanitizedExt)) {
      throw new Error(`Invalid file extension: "${params.extension}"`);
    }

    const key = `firms/${firmId}/${ownerType}/${ownerId}/${documentId}/v${params.versionNumber}-${randomUUID()}.${sanitizedExt}`;
    return validateFirmStorageKey(key);
  }

  async putObject(input: StoragePutInput): Promise<StoragePutResult> {
    const validatedKey = validateFirmStorageKey(input.key);
    const targetPath = this.resolveSafePath(validatedKey);
    const checksumSha256 = createHash('sha256').update(input.body).digest('hex');

    await mkdir(path.dirname(targetPath), { recursive: true });

    const tempPath = `${targetPath}.${randomUUID()}.tmp`;
    try {
      await writeFile(tempPath, input.body);
      await rename(tempPath, targetPath);
    } catch (err) {
      await unlink(tempPath).catch(() => undefined);
      throw err;
    }

    return {
      key: validatedKey,
      sizeBytes: input.body.byteLength,
      checksumSha256,
      contentType: input.contentType,
    };
  }

  async getObjectBuffer(key: string): Promise<Buffer> {
    const targetPath = this.resolveSafePath(key);
    try {
      return await readFile(targetPath);
    } catch (err) {
      if (isErrnoException(err) && err.code === 'ENOENT') {
        throw new Error(`Storage object not found: "${key}"`);
      }
      throw err;
    }
  }

  async headObject(key: string): Promise<StorageObjectMetadata> {
    const validatedKey = validateFirmStorageKey(key);
    const targetPath = this.resolveSafePath(validatedKey);
    try {
      const stats = await stat(targetPath);
      return {
        key: validatedKey,
        sizeBytes: stats.size,
        exists: true,
      };
    } catch (err) {
      if (isErrnoException(err) && err.code === 'ENOENT') {
        return {
          key: validatedKey,
          sizeBytes: 0,
          exists: false,
        };
      }
      throw err;
    }
  }

  async deleteObject(key: string): Promise<void> {
    const targetPath = this.resolveSafePath(key);
    try {
      await unlink(targetPath);
    } catch (err) {
      if (isErrnoException(err) && err.code === 'ENOENT') {
        return;
      }
      throw err;
    }
  }
}
