# Order approval with NestJS

Submit an order over HTTP, query its status, then approve or reject it. A Temporal Workflow waits up to 24 hours for the decision. For an approved order, a NestJS Activity calculates how many boxes to ship.

This example uses the [Temporal TypeScript SDK](https://github.com/temporalio/sdk-typescript) with [`@usex/nestjs-temporal`](https://www.npmjs.com/package/@usex/nestjs-temporal), a community-maintained NestJS integration. For an example that wires the SDK directly into NestJS, see [Exchange rates](../nestjs-exchange-rates).

## Run locally

Use Node.js 22 or later and the [Temporal CLI](https://docs.temporal.io/cli). Start a development server in one terminal.

```sh
temporal server start-dev
```

From this sample directory, install the dependencies and start the HTTP API and Worker in a second terminal.

```sh
npm install
npm start
```

Once the app prints `Listening on http://127.0.0.1:3000`, run the [HTTP client](./src/client.ts) from the same directory in another terminal. Each command creates a new order with nine items.

```sh
npm run workflow
# Order <id> { status: 'pending' }
# Result { status: 'approved', boxes: 3 }

npm run workflow -- reject
# Order <id> { status: 'pending' }
# Result { status: 'rejected' }
```

Open the [Temporal Web UI](http://localhost:8233) and search for `order-<id>`. Compare the histories. Only the approved order schedules the `planPacking` Activity.

The app uses the `default` Namespace and the `nestjs-order-approval` Task Queue. Set `TEMPORAL_ADDRESS` on the app to change the server address (default `localhost:7233`). Set `PORT` in both the app and client terminals to change the HTTP port. The API listens on loopback and has no authentication. Press Ctrl+C to close the listener and drain the Worker.

## Try the API

```sh
url=http://127.0.0.1:3000
curl "$url/health"
curl -X POST "$url/orders" -H 'Content-Type: application/json' -d '{"items":9}'
```

Copy the returned `orderId` into the next command. To see the Workflow resume after a restart, stop and restart the NestJS app before sending the decision. Leave the Temporal server running.

```sh
id='<orderId>'
curl "$url/orders/$id"
curl -X POST "$url/orders/$id/decision" -H 'Content-Type: application/json' -d '{"approved":true}'
curl "$url/orders/$id"
```

- `POST /orders` starts a Workflow and returns HTTP 201 with the order ID. The item count must be a positive safe integer.
- `GET /orders/:id` queries the current state. An order starts as `pending`. Approval takes it through `packing` to `approved`. Rejection and timeout end it as `rejected` and `expired`, respectively.
- `POST /orders/:id/decision` sends a Signal and then waits for the Workflow result so the client can see the final state. The first decision wins. Use `false` to reject. For long-running work, return HTTP 202 after signaling and query the status separately.
- Invalid input returns HTTP 400. An unknown order or a decision sent after the Workflow has closed returns HTTP 404. Completed orders remain queryable while their histories are retained and a Worker is available.
- `GET /health` uses NestJS Terminus to check the local Worker lifecycle. It does not measure Task Queue latency.

## How dependency injection works

1. [app.ts](./src/app.ts) registers the connection, the `OrderApproval` client provider and the Worker. [orders.controller.ts](./src/orders.controller.ts) receives the typed client through constructor injection and maps HTTP calls to Workflow operations.
2. [contracts.ts](./src/contracts.ts) defines the shared Signal, Query and payload types. [workflows.ts](./src/workflows.ts) runs in Temporal's Workflow sandbox. It imports the Activity class only as a type and uses `proxyActivities` to schedule work.
3. [activities.ts](./src/activities.ts) runs in the NestJS process. Nest injects a capacity of four items per box and an Activity context for logging. Each attempt has a ten-second Start-To-Close Timeout, with up to three attempts.
4. [worker.ts](./src/worker.ts) gives Nest ownership of shutdown signals so the HTTP server and Worker shut down together.

## Test

```sh
npm test
```

The [integration tests](./src/test.ts) compile the sample, start a time-skipping Temporal test server and run the NestJS app on an ephemeral port. They cover Worker health, invalid requests, approval, rejection, late decisions and expiration. No separately running server is required. The first run may download the test server binary.
