import { randomUUID } from 'node:crypto';

/**
 * Matches the unified actor/session scope invariant in AGENTS.md & login_sessions:
 * - platformAdmin -> firmId MUST be strictly null
 * - firmUser      -> firmId MUST be a non-empty string
 */
export type JobActorType = 'platformAdmin' | 'firmUser';

export interface JobSecurityContext {
  actorType: JobActorType;
  actorId: string;
  firmId: string | null;
  authzVersionSnapshot: number;
  requestId: string;
}

export type JobName =
  'pdf.render' | 'export.excel' | 'notification.dispatch' | 'reconciliation.check';

export interface JobEnvelope<TPayload = Record<string, unknown>> {
  jobId: string;
  name: JobName;
  payload: TPayload;
  securityContext: JobSecurityContext;
  enqueuedAt: string;
  attempts: number;
  maxAttempts: number;
}

export interface JobStatusRecord {
  jobId: string;
  name: JobName;
  status: 'queued' | 'running' | 'completed' | 'failed';
  attempts: number;
  lastError?: string;
  updatedAt: string;
}

export type JobHandler<TPayload = Record<string, unknown>> = (
  job: JobEnvelope<TPayload>,
) => Promise<void>;

/**
 * Pluggable asynchronous job queue contract (ADR-009).
 *
 * Queues are disposable and NEVER authoritative for money or permissions.
 * Every job handler MUST re-verify active firm status, active actor status,
 * RBAC permissions, and field-visibility flags before accessing/rendering data.
 *
 * Local development uses `InProcessJobQueue` (zero external dependencies).
 * Staging and production will plug in a `BullMQ + Redis` adapter implementing
 * this exact same interface.
 */
export interface JobQueueProvider {
  readonly providerName: 'inprocess' | 'redis';
  registerHandler<TPayload = Record<string, unknown>>(
    name: JobName,
    handler: JobHandler<TPayload>,
  ): void;
  enqueue<TPayload = Record<string, unknown>>(
    name: JobName,
    payload: TPayload,
    securityContext: JobSecurityContext,
    options?: { maxAttempts?: number },
  ): Promise<JobStatusRecord>;
  getJobStatus(jobId: string): Promise<JobStatusRecord | null>;
  close(): Promise<void>;
}

/**
 * Validates the mandatory tenant-safe JobSecurityContext before accepting any job.
 */
export function assertValidJobSecurityContext(ctx: JobSecurityContext): void {
  if (!ctx || typeof ctx !== 'object') {
    throw new Error('Invalid JobSecurityContext: context object is required');
  }
  if (typeof ctx.actorId !== 'string' || ctx.actorId.trim() === '') {
    throw new Error('Invalid JobSecurityContext: actorId must be a non-empty string');
  }
  if (typeof ctx.requestId !== 'string' || ctx.requestId.trim() === '') {
    throw new Error('Invalid JobSecurityContext: requestId must be a non-empty string');
  }
  if (!Number.isInteger(ctx.authzVersionSnapshot) || ctx.authzVersionSnapshot < 0) {
    throw new Error(
      'Invalid JobSecurityContext: authzVersionSnapshot must be a non-negative integer',
    );
  }

  if (ctx.actorType === 'platformAdmin') {
    if (ctx.firmId !== null) {
      throw new Error('Platform admin job must have firmId: null');
    }
    return;
  }

  if (ctx.actorType === 'firmUser') {
    if (typeof ctx.firmId !== 'string' || ctx.firmId.trim() === '') {
      throw new Error('Firm user job requires non-null firmId');
    }
    return;
  }

  throw new Error(`Invalid JobSecurityContext: unsupported actorType "${String(ctx.actorType)}"`);
}

/**
 * Zero-dependency in-process JobQueueProvider for local development.
 * Uses setImmediate dispatch with bounded status history so memory stays capped.
 */
export class InProcessJobQueue implements JobQueueProvider {
  readonly providerName = 'inprocess' as const;

  private readonly handlers = new Map<JobName, JobHandler<unknown>>();
  private readonly statuses = new Map<string, JobStatusRecord>();
  private readonly pending = new Set<Promise<void>>();
  private readonly maxHistoryEntries: number;
  private closed = false;

  constructor(options?: { maxHistoryEntries?: number }) {
    const maxEntries = options?.maxHistoryEntries ?? 500;
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new Error('InProcessJobQueue maxHistoryEntries must be an integer >= 1');
    }
    this.maxHistoryEntries = maxEntries;
  }

  registerHandler<TPayload = Record<string, unknown>>(
    name: JobName,
    handler: JobHandler<TPayload>,
  ): void {
    this.handlers.set(name, handler as JobHandler<unknown>);
  }

  async enqueue<TPayload = Record<string, unknown>>(
    name: JobName,
    payload: TPayload,
    securityContext: JobSecurityContext,
    options?: { maxAttempts?: number },
  ): Promise<JobStatusRecord> {
    if (this.closed) {
      throw new Error('InProcessJobQueue is closed and cannot accept new jobs');
    }

    assertValidJobSecurityContext(securityContext);

    const maxAttempts = options?.maxAttempts ?? 1;
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
      throw new Error('Job maxAttempts must be an integer >= 1');
    }

    const jobId = randomUUID();
    const now = new Date().toISOString();
    const frozenSecurityContext: JobSecurityContext = {
      actorType: securityContext.actorType,
      actorId: securityContext.actorId,
      firmId: securityContext.firmId,
      authzVersionSnapshot: securityContext.authzVersionSnapshot,
      requestId: securityContext.requestId,
    };

    const envelope: JobEnvelope<unknown> = {
      jobId,
      name,
      payload,
      securityContext: frozenSecurityContext,
      enqueuedAt: now,
      attempts: 0,
      maxAttempts,
    };

    const initialStatus: JobStatusRecord = {
      jobId,
      name,
      status: 'queued',
      attempts: 0,
      updatedAt: now,
    };

    this.setStatus(initialStatus);

    const execution = new Promise<void>((resolve) => {
      setImmediate(() => {
        void this.processJob(envelope).finally(resolve);
      });
    });

    this.pending.add(execution);
    void execution.finally(() => {
      this.pending.delete(execution);
    });

    return { ...initialStatus };
  }

  async getJobStatus(jobId: string): Promise<JobStatusRecord | null> {
    const record = this.statuses.get(jobId);
    return record ? { ...record } : null;
  }

  async close(): Promise<void> {
    this.closed = true;
    await Promise.allSettled([...this.pending]);
  }

  private setStatus(record: JobStatusRecord): void {
    if (!this.statuses.has(record.jobId) && this.statuses.size >= this.maxHistoryEntries) {
      const oldestKey = this.statuses.keys().next().value;
      if (oldestKey !== undefined) {
        this.statuses.delete(oldestKey);
      }
    }
    this.statuses.set(record.jobId, record);
  }

  private async processJob(envelope: JobEnvelope<unknown>): Promise<void> {
    const handler = this.handlers.get(envelope.name);
    if (!handler) {
      this.setStatus({
        jobId: envelope.jobId,
        name: envelope.name,
        status: 'failed',
        attempts: 0,
        lastError: `No handler registered for job "${envelope.name}"`,
        updatedAt: new Date().toISOString(),
      });
      return;
    }

    let lastErrorMessage = 'Unknown job failure';

    for (let attempt = 1; attempt <= envelope.maxAttempts; attempt += 1) {
      envelope.attempts = attempt;
      this.setStatus({
        jobId: envelope.jobId,
        name: envelope.name,
        status: 'running',
        attempts: attempt,
        updatedAt: new Date().toISOString(),
      });

      try {
        await handler(envelope);
        this.setStatus({
          jobId: envelope.jobId,
          name: envelope.name,
          status: 'completed',
          attempts: attempt,
          updatedAt: new Date().toISOString(),
        });
        return;
      } catch (err) {
        lastErrorMessage = err instanceof Error ? err.message : String(err);
      }
    }

    this.setStatus({
      jobId: envelope.jobId,
      name: envelope.name,
      status: 'failed',
      attempts: envelope.attempts,
      lastError: lastErrorMessage,
      updatedAt: new Date().toISOString(),
    });
  }
}
