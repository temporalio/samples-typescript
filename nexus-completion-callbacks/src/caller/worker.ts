import { loadClientConnectConfig } from '@temporalio/envconfig';
import { NativeConnection, Worker } from '@temporalio/worker';
import { greetingCompletionHandler } from './handler';
import { CALLER_NAMESPACE, COMPLETION_TASK_QUEUE } from '../shared';

async function run() {
  const config = loadClientConnectConfig();
  const connection = await NativeConnection.connect(config.connectionOptions);
  try {
    const worker = await Worker.create({
      connection,
      namespace: config.namespace ?? CALLER_NAMESPACE,
      taskQueue: COMPLETION_TASK_QUEUE,
      workflowsPath: require.resolve('./workflows'),
      nexusServices: [greetingCompletionHandler],
    });

    await worker.run();
  } finally {
    await connection.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
