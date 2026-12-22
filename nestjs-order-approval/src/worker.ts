import 'reflect-metadata';
import { Runtime } from '@temporalio/worker';
import { createApp } from './app';

async function run() {
  // Nest owns shutdown so the HTTP listener and the Worker close together.
  Runtime.install({ shutdownSignals: [] });
  const app = await createApp(process.env.TEMPORAL_ADDRESS);
  app.enableShutdownHooks();
  try {
    await app.listen(Number(process.env.PORT ?? 3000), '127.0.0.1');
    console.log(`Listening on ${await app.getUrl()}`);
  } catch (error) {
    await app.close();
    throw error;
  }
}

run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
