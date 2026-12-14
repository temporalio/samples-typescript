import { Worker } from '@temporalio/worker';
import * as activities from './activities';
import { PAYLOAD_SIZE_THRESHOLD, STORAGE_ROOT, createDataConverter } from './data-converter';
import { TASK_QUEUE } from './shared';

async function run() {
  console.log(`Offloading payloads of ${PAYLOAD_SIZE_THRESHOLD} bytes or more to ${STORAGE_ROOT}`);

  const worker = await Worker.create({
    workflowsPath: require.resolve('./workflows'),
    activities,
    taskQueue: TASK_QUEUE,
    dataConverter: createDataConverter(),
  });

  await worker.run();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
