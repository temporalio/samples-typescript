import * as temporalNexus from '@temporalio/nexus';
import { nexusGreetingService } from '../api';
import { getLanguagesQuery, getLanguageQuery, setLanguageUpdate, approveSignal } from './workflows';

function workflowIdForUser(userId: string): string {
  return `GreetingWorkflow_for_${userId}`;
}

export const nexusGreetingServiceHandler = temporalNexus.serviceHandler(nexusGreetingService, {
  async getLanguages(client, input) {
    const handle = client.client.workflow.getHandle(workflowIdForUser(input.userId));
    return handle.query(getLanguagesQuery);
  },

  async getLanguage(client, input) {
    const handle = client.client.workflow.getHandle(workflowIdForUser(input.userId));
    return handle.query(getLanguageQuery);
  },

  async setLanguage(client, input) {
    const handle = client.getWorkflowHandle(workflowIdForUser(input.userId));
    return await handle.update(setLanguageUpdate, { args: [{ language: input.language }], waitForStage: 'ACCEPTED' });
  },

  async approve(client, input) {
    const handle = client.getWorkflowHandle(workflowIdForUser(input.userId));
    await handle.signal(approveSignal);
  },
});
