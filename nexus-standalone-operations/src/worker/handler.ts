import * as temporalNexus from '@temporalio/nexus';
import { nanoid } from 'nanoid';
import { myNexusService } from '../api';
import { helloWorkflow } from './workflows';

export const myNexusServiceHandler = temporalNexus.serviceHandler(myNexusService, {
  async echo(_client, input) {
    return {
      message: input.message,
    };
  },
  async hello(client, input) {
    return await client.startWorkflow(helloWorkflow, {
      args: [input],
      workflowId: `hello-${nanoid()}`,
    });
  },
});
