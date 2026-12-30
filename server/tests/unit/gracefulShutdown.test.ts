import { afterEach, describe, expect, it, vi } from 'vitest';

import { type CloseableHttpServer, setupGracefulShutdown } from '@/utils/gracefulShutdown.js';

describe('setupGracefulShutdown', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('closes server before running onShutdown hooks and exits with code 0 idempotently', async () => {
    const events: string[] = [];
    const server: CloseableHttpServer = {
      close: vi.fn((cb?: (err?: Error) => void) => {
        events.push('server.close');
        cb?.();
      }),
      closeIdleConnections: vi.fn(() => {
        events.push('server.closeIdleConnections');
      }),
    };
    const exit = vi.fn();
    const log = vi.fn();

    const controller = setupGracefulShutdown(server, {
      registerSignals: false,
      exit,
      log,
      onShutdown: async () => {
        events.push('onShutdown');
      },
    });

    const first = controller.shutdown('SIGTERM');
    const second = controller.shutdown('SIGINT');
    await Promise.all([first, second]);

    expect(server.close).toHaveBeenCalledTimes(1);
    expect(events).toEqual(['server.close', 'server.closeIdleConnections', 'onShutdown']);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
    controller.dispose();
  });

  it('exits with code 1 when server.close or onShutdown fails', async () => {
    const server: CloseableHttpServer = {
      close: vi.fn((cb?: (err?: Error) => void) => {
        cb?.(new Error('close failure'));
      }),
    };
    const exit = vi.fn();
    const log = vi.fn();

    const controller = setupGracefulShutdown(server, {
      registerSignals: false,
      exit,
      log,
    });

    await controller.shutdown('SIGTERM');

    expect(exit).toHaveBeenCalledWith(1);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('close failure'));
    controller.dispose();
  });

  it('forces exit with code 1 when shutdown exceeds timeoutMs', () => {
    vi.useFakeTimers();

    const neverClosingServer: CloseableHttpServer = {
      close: vi.fn(),
    };
    const exit = vi.fn();
    const log = vi.fn();

    const controller = setupGracefulShutdown(neverClosingServer, {
      registerSignals: false,
      timeoutMs: 500,
      exit,
      log,
    });

    void controller.shutdown('SIGTERM');
    expect(exit).not.toHaveBeenCalled();

    vi.advanceTimersByTime(500);

    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(1);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('timed out'));
    controller.dispose();
  });

  it('routes lifecycle events through a structured logger when provided', async () => {
    const server: CloseableHttpServer = {
      close: vi.fn((cb?: (err?: Error) => void) => {
        cb?.();
      }),
    };
    const exit = vi.fn();
    const logger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };

    const controller = setupGracefulShutdown(server, {
      registerSignals: false,
      exit,
      logger,
    });

    await controller.shutdown('SIGTERM');

    expect(logger.info).toHaveBeenCalledWith(
      { signal: 'SIGTERM' },
      'Received SIGTERM, shutting down gracefully...',
    );
    expect(logger.info).toHaveBeenCalledWith({ signal: 'SIGTERM' }, 'Graceful shutdown completed.');
    expect(logger.error).not.toHaveBeenCalled();
    expect(exit).toHaveBeenCalledWith(0);
    controller.dispose();
  });
});
