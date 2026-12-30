import type { StructuredLogger } from '@/config/logger.js';

export interface CloseableHttpServer {
  close(callback?: (err?: Error) => void): unknown;
  closeIdleConnections?: () => void;
}

export interface GracefulShutdownOptions {
  onShutdown?: () => Promise<void> | void;
  timeoutMs?: number;
  exit?: (code: number) => void;
  logger?: Pick<StructuredLogger, 'info' | 'warn' | 'error'>;
  log?: (message: string) => void;
  registerSignals?: boolean;
}

export interface GracefulShutdownController {
  shutdown: (signal: NodeJS.Signals) => Promise<void>;
  dispose: () => void;
}

const DEFAULT_SHUTDOWN_TIMEOUT_MS = 10_000;

/**
 * Attaches idempotent `SIGINT`/`SIGTERM` graceful shutdown handling to an HTTP
 * server with a bounded force-exit timeout and optional teardown hooks (MongoDB,
 * queues, etc. plugged in from P012 onward).
 */
export function setupGracefulShutdown(
  server: CloseableHttpServer,
  options: GracefulShutdownOptions = {},
): GracefulShutdownController {
  const timeoutMs = options.timeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS;
  const exit = options.exit ?? ((code: number) => process.exit(code));
  const fallbackLog =
    options.log ??
    ((message: string) => {
      process.stdout.write(`${message}\n`);
    });
  const registerSignals = options.registerSignals ?? true;

  const logInfo = (message: string, meta: Record<string, unknown> = {}): void => {
    if (options.logger) {
      options.logger.info(meta, message);
      return;
    }
    fallbackLog(message);
  };

  const logError = (message: string, meta: Record<string, unknown> = {}): void => {
    if (options.logger) {
      options.logger.error(meta, message);
      return;
    }
    fallbackLog(message);
  };

  let shuttingDown = false;
  let activeTimer: ReturnType<typeof setTimeout> | null = null;
  let shutdownPromise: Promise<void> | null = null;

  const clearTimer = (): void => {
    if (activeTimer !== null) {
      clearTimeout(activeTimer);
      activeTimer = null;
    }
  };

  const shutdown = (signal: NodeJS.Signals): Promise<void> => {
    if (shuttingDown && shutdownPromise) {
      return shutdownPromise;
    }
    shuttingDown = true;
    logInfo(`Received ${signal}, shutting down gracefully...`, { signal });

    activeTimer = setTimeout(() => {
      logError(`Graceful shutdown timed out after ${timeoutMs}ms; forcing exit.`, {
        signal,
        timeoutMs,
      });
      exit(1);
    }, timeoutMs);
    activeTimer.unref?.();

    shutdownPromise = (async () => {
      try {
        await new Promise<void>((resolve, reject) => {
          server.close((err?: Error) => {
            if (err) {
              reject(err);
              return;
            }
            resolve();
          });
          server.closeIdleConnections?.();
        });

        if (options.onShutdown) {
          await options.onShutdown();
        }

        clearTimer();
        logInfo('Graceful shutdown completed.', { signal });
        exit(0);
      } catch (err) {
        clearTimer();
        const reason = err instanceof Error ? err.message : 'Unknown shutdown error';
        logError(`Graceful shutdown failed: ${reason}`, { signal, reason });
        exit(1);
      }
    })();

    return shutdownPromise;
  };

  const onSigInt = (): void => {
    void shutdown('SIGINT');
  };
  const onSigTerm = (): void => {
    void shutdown('SIGTERM');
  };

  if (registerSignals) {
    process.on('SIGINT', onSigInt);
    process.on('SIGTERM', onSigTerm);
  }

  const dispose = (): void => {
    clearTimer();
    if (registerSignals) {
      process.off('SIGINT', onSigInt);
      process.off('SIGTERM', onSigTerm);
    }
  };

  return { shutdown, dispose };
}
