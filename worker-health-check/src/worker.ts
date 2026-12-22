import { NativeConnection, Worker } from '@temporalio/worker';
import express from 'express';
import * as activities from './activities';
import { registerHealthEndpoints } from './health';
import { TASK_QUEUE_NAME } from './shared';

const port = Number(process.env.PORT ?? 3000);

async function run() {
  // Step 1: Establish a connection with Temporal server.
  //
  // Worker code uses `@temporalio/worker.NativeConnection`.
  // (But in your application code it's `@temporalio/client.Connection`.)
  const connection = await NativeConnection.connect({
    address: process.env.TEMPORAL_ADDRESS ?? 'localhost:7233',
    // TLS and gRPC metadata configuration goes here.
  });

  const worker = await Worker.create({
    connection,
    namespace: 'default',
    taskQueue: TASK_QUEUE_NAME,
    // Workflows are registered using a path as they run in a separate JS context.
    workflowsPath: require.resolve('./workflows'),
    activities,
  });

  // Step 2: Expose HTTP health endpoints.
  //
  // The Express server starts before the Worker so that probes can observe
  // the Worker in its INITIALIZED state (and report 503 until it is RUNNING).
  const app = express();
  registerHealthEndpoints(app, worker);
  const server = app.listen(port, () => {
    console.log(`Health endpoints listening on http://localhost:${port}`);
  });

  try {
    // Step 3: Start accepting tasks on the Task Queue.
    //
    // The worker runs until it encounters an unexpected error or the process
    // receives a shutdown signal registered on the SDK Runtime object
    // (SIGINT, SIGTERM, SIGQUIT, SIGUSR2 by default).
    await worker.run();
  } finally {
    // worker.run() resolves once the Worker reaches STOPPED. Close the HTTP
    // server first so probes stop reporting a dead Worker as reachable, then
    // close the connection.
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await connection.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
