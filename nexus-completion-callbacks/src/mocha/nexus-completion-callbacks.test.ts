import assert from 'assert';
import { randomUUID } from 'crypto';
import { setTimeout } from 'timers/promises';
import { after, before, describe, it } from 'mocha';
import { createCompletionCallback, WorkflowNotFoundError } from '@temporalio/client';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { greetingCompletionService, greetingService } from '../api';
import * as activities from '../handler/activities';
import { greetingServiceHandler } from '../handler/handler';
import { greetingCompletionHandler } from '../caller/handler';
import type { RecordCompletionInput } from '../caller/workflows';

describe('Nexus completion callbacks', () => {
  let testEnv: TestWorkflowEnvironment;

  before(async () => {
    const executable = process.env.TEMPORAL_CLI_PATH
      ? { type: 'existing-path' as const, path: process.env.TEMPORAL_CLI_PATH }
      : { type: 'cached-download' as const, version: 'v1.10.5-nexus-handler-callbacks' };
    testEnv = await TestWorkflowEnvironment.createLocal({
      server: {
        executable,
        extraArgs: ['--dynamic-config-value', 'activity.enableCallbacks=true'],
      },
    });
  });

  after(async () => {
    await testEnv?.teardown();
  });

  it('delivers the operation result to the on-complete operation', async () => {
    const { client, nativeConnection } = testEnv;
    const endpointName = `test-nexus-completion-callbacks-${randomUUID()}`;
    const taskQueue = `nexus-completion-callbacks-${randomUUID()}`;
    const completionTaskQueue = `nexus-completion-callbacks-completion-${randomUUID()}`;
    await testEnv.createNexusEndpoint(endpointName, taskQueue);

    const handlerWorker = await Worker.create({
      connection: nativeConnection,
      taskQueue,
      activities,
      nexusServices: [greetingServiceHandler],
    });
    const completionWorker = await Worker.create({
      connection: nativeConnection,
      taskQueue: completionTaskQueue,
      workflowsPath: require.resolve('../caller/workflows'),
      nexusServices: [greetingCompletionHandler],
    });

    await handlerWorker.runUntil(
      completionWorker.runUntil(async () => {
        const operationId = randomUUID();
        await client.nexus.createServiceClient({ endpoint: endpointName, service: greetingService }).startOperation(
          greetingService.operations.greet,
          { name: 'Test' },
          {
            id: operationId,
            scheduleToCloseTimeout: '10s',
            completionCallbacks: [
              createCompletionCallback({
                service: greetingCompletionService,
                operation: greetingCompletionService.operations.onComplete,
                taskQueue: completionTaskQueue,
                sourceContext: { operationId },
              }),
            ],
          },
        );

        // The callback starts the record Workflow, so wait for it to exist and complete.
        const handle = client.workflow.getHandle(`on-complete-${operationId}`);
        for (let deadline = Date.now() + 10_000; ; ) {
          try {
            await handle.result();
            break;
          } catch (err) {
            if (!(err instanceof WorkflowNotFoundError) || Date.now() > deadline) throw err;
            await setTimeout(200);
          }
        }

        // The start event holds the delivered outcome and links back to the operation.
        const [started] = (await handle.fetchHistory()).events!;
        const record = client.options.loadedDataConverter.payloadConverter.fromPayload<RecordCompletionInput>(
          started.workflowExecutionStartedEventAttributes!.input!.payloads![0],
        );
        assert.deepEqual(record, { operationId, message: 'Hello, Test!' });
        assert.ok(started.links?.some((link) => link.callback?.execution?.businessId === operationId));
      }),
    );
  });
});
