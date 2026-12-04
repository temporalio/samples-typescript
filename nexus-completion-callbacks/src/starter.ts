import { randomUUID } from 'crypto';
import { Client, Connection, createCompletionCallback } from '@temporalio/client';
import { loadClientConnectConfig } from '@temporalio/envconfig';
import { greetingCompletionService, greetingService } from './api';
import { CALLER_NAMESPACE, COMPLETION_TASK_QUEUE, ENDPOINT_NAME } from './shared';

async function run() {
  const config = loadClientConnectConfig();
  const connection = await Connection.connect(config.connectionOptions);
  const client = new Client({ connection, namespace: config.namespace ?? CALLER_NAMESPACE });

  const operationId = `greeting-${randomUUID()}`;
  const nexusClient = client.nexus.createServiceClient({ endpoint: ENDPOINT_NAME, service: greetingService });
  await nexusClient.startOperation(
    greetingService.operations.greet,
    { name: 'World' },
    {
      id: operationId,
      scheduleToCloseTimeout: '10s',
      completionCallbacks: [
        createCompletionCallback({
          service: greetingCompletionService,
          operation: greetingCompletionService.operations.onComplete,
          taskQueue: COMPLETION_TASK_QUEUE,
          sourceContext: { operationId },
        }),
      ],
    },
  );
  // The starter does not wait for the result. The server delivers it to the
  // completion Worker when the operation finishes.
  console.log(`Started operation ${operationId}`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
