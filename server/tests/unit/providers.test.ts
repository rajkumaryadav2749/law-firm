import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  assertValidJobSecurityContext,
  InProcessJobQueue,
  type JobSecurityContext,
  type JobStatusRecord,
} from '@/config/queue.js';
import {
  FIRM_OBJECT_KEY_PATTERN,
  LocalPrivateStorageProvider,
  validateFirmStorageKey,
} from '@/config/storage.js';

async function waitForTerminalStatus(
  queue: InProcessJobQueue,
  jobId: string,
): Promise<JobStatusRecord> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const status = await queue.getJobStatus(jobId);
    if (status && (status.status === 'completed' || status.status === 'failed')) {
      return status;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for job "${jobId}" to finish`);
}

describe('LocalPrivateStorageProvider', () => {
  let tempDir: string;
  let storage: LocalPrivateStorageProvider;

  beforeEach(async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), 'law-firm-erp-storage-'));
    storage = new LocalPrivateStorageProvider({ baseDir: tempDir });
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it('rejects an empty baseDir', () => {
    expect(() => new LocalPrivateStorageProvider({ baseDir: '   ' })).toThrow(/non-empty baseDir/);
  });

  it('builds and validates ADR-007 firm-scoped keys', () => {
    const key = storage.buildFirmObjectKey({
      firmId: 'firmA',
      ownerType: 'invoice',
      ownerId: 'inv001',
      documentId: 'doc001',
      versionNumber: 2,
      extension: '.PDF',
    });

    expect(key).toMatch(FIRM_OBJECT_KEY_PATTERN);
    expect(key.endsWith('.pdf')).toBe(true);
    expect(validateFirmStorageKey(key)).toBe(key);

    expect(() =>
      storage.buildFirmObjectKey({
        firmId: '../escape',
        ownerType: 'invoice',
        ownerId: 'inv001',
        documentId: 'doc001',
        versionNumber: 1,
        extension: 'pdf',
      }),
    ).toThrow(/Invalid storage key segment/);

    expect(() =>
      storage.buildFirmObjectKey({
        firmId: 'firmA',
        ownerType: 'invoice',
        ownerId: 'inv001',
        documentId: 'doc001',
        versionNumber: 0,
        extension: 'pdf',
      }),
    ).toThrow(/versionNumber/);
  });

  it('performs put, head, get, and idempotent delete with exact SHA-256 checksum', async () => {
    const key = storage.buildFirmObjectKey({
      firmId: 'firmA',
      ownerType: 'expense',
      ownerId: 'exp100',
      documentId: 'doc200',
      versionNumber: 1,
      extension: 'txt',
    });
    const payload = Buffer.from('confidential receipt content', 'utf8');
    const expectedHash = createHash('sha256').update(payload).digest('hex');

    const putResult = await storage.putObject({
      key,
      body: payload,
      contentType: 'text/plain',
    });

    expect(putResult).toEqual({
      key,
      sizeBytes: payload.byteLength,
      checksumSha256: expectedHash,
      contentType: 'text/plain',
    });

    expect(await storage.headObject(key)).toEqual({
      key,
      sizeBytes: payload.byteLength,
      exists: true,
    });
    expect(await storage.getObjectBuffer(key)).toEqual(payload);

    await storage.deleteObject(key);
    await expect(storage.deleteObject(key)).resolves.toBeUndefined();
    expect(await storage.headObject(key)).toEqual({
      key,
      sizeBytes: 0,
      exists: false,
    });
    await expect(storage.getObjectBuffer(key)).rejects.toThrow(/not found/i);
  });

  it('rejects path traversal and non-namespaced keys across operations', async () => {
    const badKeys = [
      '',
      '/firms/a/b/c/d/v1-id.pdf',
      'firms/a/../c/d/v1-id.pdf',
      'firms/a/b/./d/v1-id.pdf',
      'firms\\a\\b\\c\\d\\v1-id.pdf',
      'firms/a/b/c/d/v1-id.pdf\0.png',
      'public/a/b/c/d/v1-id.pdf',
      'firms/a/b/c/d/v0-id.pdf',
    ];

    for (const badKey of badKeys) {
      expect(() => validateFirmStorageKey(badKey)).toThrow(/Invalid storage key/);
      await expect(
        storage.putObject({
          key: badKey,
          body: Buffer.from('x'),
          contentType: 'text/plain',
        }),
      ).rejects.toThrow(/Invalid storage key/);
      await expect(storage.getObjectBuffer(badKey)).rejects.toThrow(/Invalid storage key/);
      await expect(storage.headObject(badKey)).rejects.toThrow(/Invalid storage key/);
      await expect(storage.deleteObject(badKey)).rejects.toThrow(/Invalid storage key/);
    }
  });
});

describe('InProcessJobQueue', () => {
  it('validates platformAdmin and firmUser security context invariants', () => {
    const platformCtx: JobSecurityContext = {
      actorType: 'platformAdmin',
      actorId: 'admin-1',
      firmId: null,
      authzVersionSnapshot: 1,
      requestId: 'req-1',
    };
    const firmCtx: JobSecurityContext = {
      actorType: 'firmUser',
      actorId: 'user-1',
      firmId: 'firm-a',
      authzVersionSnapshot: 3,
      requestId: 'req-2',
    };

    expect(() => assertValidJobSecurityContext(platformCtx)).not.toThrow();
    expect(() => assertValidJobSecurityContext(firmCtx)).not.toThrow();

    expect(() => assertValidJobSecurityContext({ ...platformCtx, firmId: 'firm-a' })).toThrow(
      /firmId: null/,
    );
    expect(() => assertValidJobSecurityContext({ ...firmCtx, firmId: null })).toThrow(
      /non-null firmId/,
    );
    expect(() => assertValidJobSecurityContext({ ...firmCtx, firmId: '   ' })).toThrow(
      /non-null firmId/,
    );
    expect(() => assertValidJobSecurityContext({ ...firmCtx, actorId: '' })).toThrow(/actorId/);
    expect(() => assertValidJobSecurityContext({ ...firmCtx, requestId: '' })).toThrow(/requestId/);
    expect(() => assertValidJobSecurityContext({ ...firmCtx, authzVersionSnapshot: -1 })).toThrow(
      /authzVersionSnapshot/,
    );
  });

  it('executes handlers with frozen securityContext and supports retry attempts', async () => {
    const queue = new InProcessJobQueue();
    let seenFirmId: string | null = null;
    let callCount = 0;

    queue.registerHandler<{ invoiceId: string }>('pdf.render', async (job) => {
      seenFirmId = job.securityContext.firmId;
      callCount += 1;
      if (callCount === 1) {
        throw new Error('transient render hiccup');
      }
    });

    const callerCtx: JobSecurityContext = {
      actorType: 'firmUser',
      actorId: 'user-1',
      firmId: 'firm-a',
      authzVersionSnapshot: 2,
      requestId: 'req-10',
    };

    const queued = await queue.enqueue('pdf.render', { invoiceId: 'inv-1' }, callerCtx, {
      maxAttempts: 2,
    });
    callerCtx.firmId = 'firm-b';

    const finalStatus = await waitForTerminalStatus(queue, queued.jobId);
    expect(finalStatus.status).toBe('completed');
    expect(finalStatus.attempts).toBe(2);
    expect(seenFirmId).toBe('firm-a');
    await queue.close();
  });

  it('marks jobs without handlers as failed and bounds status history', async () => {
    const queue = new InProcessJobQueue({ maxHistoryEntries: 2 });
    const ctx: JobSecurityContext = {
      actorType: 'platformAdmin',
      actorId: 'admin-1',
      firmId: null,
      authzVersionSnapshot: 0,
      requestId: 'req-20',
    };

    const first = await queue.enqueue('reconciliation.check', {}, ctx);
    const second = await queue.enqueue('export.excel', {}, ctx);
    const third = await queue.enqueue('notification.dispatch', {}, ctx);

    const thirdStatus = await waitForTerminalStatus(queue, third.jobId);
    expect(thirdStatus.status).toBe('failed');
    expect(thirdStatus.lastError).toMatch(/No handler registered/);
    expect(await queue.getJobStatus(first.jobId)).toBeNull();
    expect(await queue.getJobStatus(second.jobId)).not.toBeNull();
    await queue.close();
  });

  it('rejects enqueueing after close()', async () => {
    const queue = new InProcessJobQueue();
    await queue.close();

    await expect(
      queue.enqueue(
        'pdf.render',
        {},
        {
          actorType: 'firmUser',
          actorId: 'user-1',
          firmId: 'firm-a',
          authzVersionSnapshot: 1,
          requestId: 'req-30',
        },
      ),
    ).rejects.toThrow(/closed/i);
  });
});
