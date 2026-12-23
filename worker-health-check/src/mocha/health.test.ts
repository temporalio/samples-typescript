import { describe, it } from 'mocha';
import assert from 'assert';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NativeConnection, State, Worker, WorkerStatus } from '@temporalio/worker';
import { PROBE_TIMEOUT_MS, registerHealthEndpoints } from '../health';

const READY_STATUS: WorkerStatus = {
  runState: 'RUNNING',
  workflowPollerState: 'POLLING',
  activityPollerState: 'POLLING',
  hasOutstandingWorkflowPoll: true,
  hasOutstandingActivityPoll: true,
  numInFlightWorkflowActivations: 0,
  numInFlightActivities: 0,
  numInFlightNonLocalActivities: 0,
  numInFlightLocalActivities: 0,
  numCachedWorkflows: 0,
  numHeartbeatingActivities: 0,
};

interface JsonBody {
  status: string;
  reasons?: string[];
  serverVersion?: string;
}

const json = async (res: Response): Promise<JsonBody> => (await res.json()) as JsonBody;

interface WorkerStubOptions {
  state?: State;
  status?: Partial<WorkerStatus>;
  connection?: unknown;
  getSystemInfo?: () => Promise<unknown>;
}

function makeWorker(options: WorkerStubOptions = {}): Worker {
  const status: WorkerStatus = { ...READY_STATUS, ...options.status };
  const state = options.state ?? status.runState;
  const getSystemInfo = options.getSystemInfo ?? (async () => ({ serverVersion: 'test-server' }));
  const connection = 'connection' in options ? options.connection : { workflowService: { getSystemInfo } };
  return {
    getState: () => state,
    getStatus: () => status,
    connection: connection as NativeConnection,
  } as unknown as Worker;
}

async function withServer(
  worker: Worker,
  probeTimeoutMs: number,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = express();
  registerHealthEndpoints(app, worker, probeTimeoutMs);
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const { port } = server.address() as AddressInfo;
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('health endpoints', function () {
  this.timeout(10_000);

  describe('GET /health', function () {
    it('returns 200 for a healthy worker without any Temporal calls', async () => {
      let probeCalls = 0;
      const worker = makeWorker({
        getSystemInfo: async () => {
          probeCalls++;
          return { serverVersion: 'test-server' };
        },
      });
      await withServer(worker, PROBE_TIMEOUT_MS, async (baseUrl) => {
        const res = await fetch(`${baseUrl}/health`);
        assert.strictEqual(res.status, 200);
        assert.deepStrictEqual(await json(res), { status: 'ok' });
        assert.strictEqual(probeCalls, 0);
      });
    });

    it('returns 200 for a busy worker with no outstanding polls', async () => {
      // Poller state is a lifecycle state: a Worker whose execution slots are
      // all occupied has no outstanding polls but is still POLLING.
      const worker = makeWorker({
        status: { hasOutstandingWorkflowPoll: false, hasOutstandingActivityPoll: false },
      });
      await withServer(worker, PROBE_TIMEOUT_MS, async (baseUrl) => {
        const res = await fetch(`${baseUrl}/health`);
        assert.strictEqual(res.status, 200);
        assert.deepStrictEqual(await json(res), { status: 'ok' });
      });
    });

    it('returns 503 when the worker is not running', async () => {
      const worker = makeWorker({ state: 'STOPPED', status: { runState: 'STOPPED' } });
      await withServer(worker, PROBE_TIMEOUT_MS, async (baseUrl) => {
        const res = await fetch(`${baseUrl}/health`);
        assert.strictEqual(res.status, 503);
        const body = await json(res);
        assert.strictEqual(body.status, 'unhealthy');
        assert.ok(body.reasons?.some((r) => r.includes('STOPPED')));
      });
    });

    it('returns 503 when the workflow poller is not polling', async () => {
      const worker = makeWorker({ status: { workflowPollerState: 'SHUTDOWN' } });
      await withServer(worker, PROBE_TIMEOUT_MS, async (baseUrl) => {
        const res = await fetch(`${baseUrl}/health`);
        assert.strictEqual(res.status, 503);
        const body = await json(res);
        assert.ok(body.reasons?.some((r) => r.includes('workflow poller')));
      });
    });

    it('returns 503 when the activity poller is not polling', async () => {
      const worker = makeWorker({ status: { activityPollerState: 'FAILED' } });
      await withServer(worker, PROBE_TIMEOUT_MS, async (baseUrl) => {
        const res = await fetch(`${baseUrl}/health`);
        assert.strictEqual(res.status, 503);
        const body = await json(res);
        assert.ok(body.reasons?.some((r) => r.includes('activity poller')));
      });
    });

    it('returns 503 when the worker has no connection', async () => {
      const worker = makeWorker({ connection: undefined });
      await withServer(worker, PROBE_TIMEOUT_MS, async (baseUrl) => {
        const res = await fetch(`${baseUrl}/health`);
        assert.strictEqual(res.status, 503);
        const body = await json(res);
        assert.ok(body.reasons?.some((r) => r.includes('no connection')));
      });
    });
  });

  describe('GET /ready', function () {
    it('returns 200 when the worker is healthy and the probe succeeds', async () => {
      const worker = makeWorker();
      await withServer(worker, PROBE_TIMEOUT_MS, async (baseUrl) => {
        const res = await fetch(`${baseUrl}/ready`);
        assert.strictEqual(res.status, 200);
        const body = await json(res);
        assert.strictEqual(body.status, 'ready');
        assert.strictEqual(body.serverVersion, 'test-server');
      });
    });

    it('returns 503 on /ready but stays healthy on /health when Temporal is unreachable', async () => {
      const worker = makeWorker({
        getSystemInfo: async () => {
          throw new Error('tcp connect error');
        },
      });
      await withServer(worker, PROBE_TIMEOUT_MS, async (baseUrl) => {
        const readyRes = await fetch(`${baseUrl}/ready`);
        assert.strictEqual(readyRes.status, 503);
        const readyBody = await json(readyRes);
        assert.strictEqual(readyBody.status, 'not_ready');
        assert.ok(readyBody.reasons?.some((r) => r.includes('tcp connect error')));

        // Local worker health is independent of server connectivity.
        const healthRes = await fetch(`${baseUrl}/health`);
        assert.strictEqual(healthRes.status, 200);
        assert.deepStrictEqual(await json(healthRes), { status: 'ok' });
      });
    });

    it('returns 503 without probing when the worker is not running', async () => {
      let probeCalls = 0;
      const worker = makeWorker({
        state: 'STOPPED',
        status: { runState: 'STOPPED' },
        getSystemInfo: async () => {
          probeCalls++;
          return {};
        },
      });
      await withServer(worker, PROBE_TIMEOUT_MS, async (baseUrl) => {
        const res = await fetch(`${baseUrl}/ready`);
        assert.strictEqual(res.status, 503);
        const body = await json(res);
        assert.strictEqual(body.status, 'not_ready');
        assert.ok(body.reasons?.some((r) => r.includes('STOPPED')));
        assert.strictEqual(probeCalls, 0);
      });
    });

    it('returns 503 when the workflow poller is not polling', async () => {
      const worker = makeWorker({ status: { workflowPollerState: 'SHUTDOWN' } });
      await withServer(worker, PROBE_TIMEOUT_MS, async (baseUrl) => {
        const res = await fetch(`${baseUrl}/ready`);
        assert.strictEqual(res.status, 503);
        const body = await json(res);
        assert.ok(body.reasons?.some((r) => r.includes('workflow poller')));
      });
    });

    it('returns 503 when the activity poller is not polling', async () => {
      const worker = makeWorker({ status: { activityPollerState: 'FAILED' } });
      await withServer(worker, PROBE_TIMEOUT_MS, async (baseUrl) => {
        const res = await fetch(`${baseUrl}/ready`);
        assert.strictEqual(res.status, 503);
        const body = await json(res);
        assert.ok(body.reasons?.some((r) => r.includes('activity poller')));
      });
    });

    it('returns 503 without probing when the worker has no connection', async () => {
      let probeCalls = 0;
      const worker = makeWorker({
        connection: undefined,
        getSystemInfo: async () => {
          probeCalls++;
          return {};
        },
      });
      await withServer(worker, PROBE_TIMEOUT_MS, async (baseUrl) => {
        const res = await fetch(`${baseUrl}/ready`);
        assert.strictEqual(res.status, 503);
        const body = await json(res);
        assert.ok(body.reasons?.some((r) => r.includes('no connection')));
        assert.strictEqual(probeCalls, 0);
      });
    });

    it('returns 503 when the Temporal probe fails', async () => {
      const worker = makeWorker({
        getSystemInfo: async () => {
          throw new Error('tcp connect error');
        },
      });
      await withServer(worker, PROBE_TIMEOUT_MS, async (baseUrl) => {
        const res = await fetch(`${baseUrl}/ready`);
        assert.strictEqual(res.status, 503);
        const body = await json(res);
        assert.ok(body.reasons?.some((r) => r.includes('tcp connect error')));
      });
    });

    it('returns 503 when the probe exceeds the timeout', async () => {
      const worker = makeWorker({
        getSystemInfo: () => new Promise(() => {}), // never settles
      });
      await withServer(worker, 50, async (baseUrl) => {
        const res = await fetch(`${baseUrl}/ready`);
        assert.strictEqual(res.status, 503);
        const body = await json(res);
        assert.ok(body.reasons?.some((r) => r.includes('timed out')));
      });
    });

    it('shares one underlying probe across concurrent requests', async () => {
      let probeCalls = 0;
      let requestsReceived = 0;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const worker = makeWorker({
        getSystemInfo: async () => {
          probeCalls++;
          await gate;
          return { serverVersion: 'test-server' };
        },
      });

      // Count requests in middleware so the test can wait until both have
      // actually reached the server instead of relying on a fixed delay.
      const app = express();
      app.use((_req, _res, next) => {
        requestsReceived++;
        next();
      });
      registerHealthEndpoints(app, worker, PROBE_TIMEOUT_MS);
      const server: Server = await new Promise((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      try {
        const { port } = server.address() as AddressInfo;
        const baseUrl = `http://127.0.0.1:${port}`;
        const pending1 = fetch(`${baseUrl}/ready`);
        const pending2 = fetch(`${baseUrl}/ready`);
        try {
          const deadline = Date.now() + 5_000;
          while (requestsReceived < 2 && Date.now() < deadline) {
            await new Promise((resolve) => setTimeout(resolve, 5));
          }
          assert.strictEqual(requestsReceived, 2);
        } finally {
          release();
        }
        const [res1, res2] = await Promise.all([pending1, pending2]);
        assert.strictEqual(res1.status, 200);
        assert.strictEqual(res2.status, 200);
        assert.strictEqual(probeCalls, 1);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });

    it('clears the shared probe once the RPC settles', async () => {
      let probeCalls = 0;
      const worker = makeWorker({
        getSystemInfo: async () => {
          probeCalls++;
          return { serverVersion: 'test-server' };
        },
      });
      await withServer(worker, PROBE_TIMEOUT_MS, async (baseUrl) => {
        await (await fetch(`${baseUrl}/ready`)).text();
        await (await fetch(`${baseUrl}/ready`)).text();
        assert.strictEqual(probeCalls, 2);
      });
    });
  });
});
