# Worker health check

This sample shows how to expose HTTP **health** and **readiness** endpoints for a
Temporal TypeScript Worker using [Express](https://expressjs.com/). It is useful when
the Worker runs as a long-lived process in a container orchestrator (Kubernetes,
Docker Compose, etc.) that needs HTTP endpoints for probes.

- `GET /health` — **local worker health**: returns `200` when the Worker is running
  and its pollers are operational. It performs no Temporal RPCs, so it stays accurate
  during Temporal server outages and does not depend on server reachability.
- `GET /ready` — **readiness**: returns `200` only when the Worker is locally healthy
  _and_ the Temporal server is reachable. Returns `503` with a human-readable
  `reasons` array otherwise.

The two endpoints are deliberately separate: a locally healthy Worker keeps
reporting `200` on `/health` during a Temporal outage, while `/ready` reports
`503`. This avoids restart loops — a busy Worker under load is still healthy.

## What the endpoints check

Both endpoints verify the Worker's local state (no Temporal RPCs):

1. `worker.getStatus().runState === 'RUNNING'` — `Worker.run()` has been called and
   the Worker has not begun or completed shutdown.
2. `workflowPollerState === 'POLLING'` and `activityPollerState === 'POLLING'` —
   both task pollers are running.
3. `worker.connection` exists.

`/ready` additionally performs a bounded Temporal connectivity probe:
`GetSystemInfo` on the Worker's existing connection, with an overall timeout of
~2 seconds.

Poller _state_ is a lifecycle state (`POLLING`, `SHUTDOWN`, `FAILED`), not a count
of outstanding poll requests. A busy Worker whose execution slots are all occupied
has no outstanding polls but still reports `POLLING`, so a healthy Worker under
load is never reported as unhealthy.

`GetSystemInfo` is used because it is a standard, read-only RPC implemented by every
Temporal frontend. Some community reports indicate that the gRPC health-check
endpoint may not be available to SDK clients on Temporal Cloud; this has not been
independently verified against a real Temporal Cloud environment. `GetSystemInfo`
proves the frontend is reachable and answering RPCs — nothing more. A namespace
check (e.g. `DescribeNamespace`) was not used because it requires a Temporal Client
with permission to describe the namespace; the frontend probe is the minimal
connectivity signal available on the Worker's existing connection.

### Why the explicit timeout?

The TypeScript SDK retries failed RPCs internally. In testing during a server
outage, neither `withDeadline()` nor `withAbortSignal()` provided the required
~2s bound on the HTTP response (a call with a 2s deadline rejected after ~10s).
The sample therefore races the probe against a ~2s `setTimeout`. If the timeout
wins, the HTTP request returns `503` promptly. The timed-out RPC continues
retrying in the background until it settles; subsequent readiness requests reuse
the same in-flight probe, preventing additional RPCs from being created during
that period.

### Why deduplicate probes?

Concurrent `/ready` requests share a single in-flight probe promise, so a burst of
health checks cannot create multiple outstanding Temporal RPCs. The shared reference
is cleared only when the underlying RPC actually settles; each HTTP request still
enforces its own timeout.

### What readiness does _not_ guarantee

A `200` from `/ready` means the Worker is locally healthy and the Temporal frontend
answered `GetSystemInfo`. It does **not** guarantee that:

- the configured namespace exists or the connection is authorized for it,
- the matching or history services are healthy (a degraded cluster can still answer
  `GetSystemInfo`),
- this Worker's task queue is actually receiving or completing tasks.

Treat `/ready` as a best-effort signal, exactly like health checks for any other
service.

## Configuration

The Worker connects to Temporal using `NativeConnection.connect()` in
`src/worker.ts`. Defaults can be overridden with environment variables:

| Variable           | Default          | Purpose                         |
| ------------------ | ---------------- | ------------------------------- |
| `TEMPORAL_ADDRESS` | `localhost:7233` | Temporal frontend address       |
| `PORT`             | `3000`           | Port for the health HTTP server |

For Temporal Cloud or other non-default setups, edit the `NativeConnection.connect()`
options (`tls`, `apiKey`, `metadata`) in `src/worker.ts`.

## Running the code

Install dependencies with `npm install` (or `pnpm install` from the repository
root).

Run `temporal server start-dev` to start [Temporal Server](https://github.com/temporalio/cli/#installation).

Then, in separate shells:

1. `npm run start` — start the Worker and the health HTTP server.
2. `npm run workflow` — optionally start the demo Workflow (requires the Worker to be running).

Probe the endpoints:

```sh
curl localhost:3000/health   # {"status":"ok"} — 200 while the Worker is locally healthy
curl localhost:3000/ready    # {"status":"ready","serverVersion":"..."} or 503 with reasons
```

Try stopping the Temporal server (`Ctrl+C` on `temporal server start-dev`) and
watch `/ready` flip to `503` after ~2s while `/health` keeps returning `200`.
Restart the server and `/ready` recovers without restarting the Worker.

Send `SIGINT`/`SIGTERM` to the Worker process: the SDK shuts the Worker down
gracefully, `worker.run()` resolves, and the sample closes the HTTP server and the
Temporal connection before exiting.

## Tests

`npm test` runs the Mocha suite in `src/mocha/`, which exercises the health
endpoints with a mocked Worker: local health for running, busy, and failed
Workers; readiness failure modes; probe timeout; endpoint independence during a
Temporal outage; and probe deduplication across concurrent requests.
