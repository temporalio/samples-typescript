import type { Express, Request, Response } from 'express';
import type { NativeConnection, Worker } from '@temporalio/worker';

export const PROBE_TIMEOUT_MS = 2_000;

type LocalHealth = { ok: true; connection: NativeConnection } | { ok: false; reason: string };

// Local worker health only: no Temporal RPCs, so it stays accurate during
// server outages and when a busy Worker has no outstanding polls (poller
// state is a lifecycle state, not a poll-count).
function checkLocalHealth(worker: Worker): LocalHealth {
  const status = worker.getStatus();
  if (status.runState !== 'RUNNING') {
    return { ok: false, reason: `worker runState is ${status.runState}` };
  }
  if (status.workflowPollerState !== 'POLLING') {
    return { ok: false, reason: `workflow poller is ${status.workflowPollerState}` };
  }
  if (status.activityPollerState !== 'POLLING') {
    return { ok: false, reason: `activity poller is ${status.activityPollerState}` };
  }
  const connection = worker.connection;
  if (connection === undefined) {
    return { ok: false, reason: 'worker has no connection' };
  }
  return { ok: true, connection };
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`probe timed out after ${timeoutMs}ms`)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export function registerHealthEndpoints(app: Express, worker: Worker, probeTimeoutMs = PROBE_TIMEOUT_MS): void {
  // The SDK retries failed RPCs internally and `withDeadline`/`withAbortSignal`
  // do not bound total latency during an outage, so `withTimeout` caps how long
  // an HTTP request waits. A timed-out probe keeps retrying in the background
  // until it settles; it is not cancelled.
  let inflightProbe: Promise<{ serverVersion?: string | null }> | undefined;

  function probe(connection: NativeConnection): Promise<{ serverVersion?: string | null }> {
    // Share the underlying RPC promise across concurrent /ready requests so
    // a burst of probes cannot create multiple outstanding Temporal calls.
    // The reference is cleared only when the RPC itself settles.
    inflightProbe ??= connection.workflowService.getSystemInfo({}).finally(() => {
      inflightProbe = undefined;
    });
    return inflightProbe;
  }

  app.get('/health', (_req: Request, res: Response) => {
    const health = checkLocalHealth(worker);
    if (!health.ok) {
      res.status(503).json({ status: 'unhealthy', reasons: [health.reason] });
      return;
    }
    res.status(200).json({ status: 'ok' });
  });

  app.get('/ready', async (_req: Request, res: Response) => {
    const health = checkLocalHealth(worker);
    if (!health.ok) {
      res.status(503).json({ status: 'not_ready', reasons: [health.reason] });
      return;
    }

    try {
      const info = await withTimeout(probe(health.connection), probeTimeoutMs);
      res.status(200).json({ status: 'ready', serverVersion: info.serverVersion });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(503).json({ status: 'not_ready', reasons: [`temporal probe failed: ${message}`] });
    }
  });
}
