import * as nexus from 'nexus-rpc';
import * as temporalNexus from '@temporalio/nexus';
import { greetingService } from '../api';
import type * as activities from './activities';

export const greetingServiceHandler = nexus.serviceHandler(greetingService, {
  greet: new temporalNexus.TemporalOperationHandler({
    async start(_ctx, client, input) {
      return await client.typedActivity<typeof activities>().startActivity('createGreeting', {
        id: `greeting-${input.name}`,
        args: [input],
        startToCloseTimeout: '10s',
      });
    },
  }),
});
