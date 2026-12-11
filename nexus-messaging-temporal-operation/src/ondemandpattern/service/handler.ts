import * as temporalNexus from '@temporalio/nexus';
import { AttachApprovalContextInput, nexusRemoteGreetingService } from '../api';
import {
  approveSignal,
  attachApprovalContextSignal,
  getLanguageQuery,
  getLanguagesQuery,
  greetingWorkflow,
  setLanguageUpdate,
} from './workflows';

const WORKFLOW_ID_PREFIX = 'GreetingWorkflow_for_';

function getWorkflowId(userId: string): string {
  return WORKFLOW_ID_PREFIX + userId;
}

export const nexusRemoteGreetingServiceHandler = temporalNexus.serviceHandler(nexusRemoteGreetingService, {
  async runFromRemote(client, input) {
    return await client.startWorkflow(greetingWorkflow, {
      args: [],
      workflowId: getWorkflowId(input.userId),
      // attachApprovalContext may have created the GreetingWorkflow already, so attach to the
      // running execution instead of failing (the default behavior).
      workflowIdConflictPolicy: 'USE_EXISTING',
    });
  },

  async getLanguages(client, input) {
    const handle = client.client.workflow.getHandle(getWorkflowId(input.userId));
    return handle.query(getLanguagesQuery);
  },

  async getLanguage(client, input) {
    const handle = client.client.workflow.getHandle(getWorkflowId(input.userId));
    return handle.query(getLanguageQuery);
  },

  async setLanguage(client, input) {
    const handle = client.getWorkflowHandle(getWorkflowId(input.userId));
    return await handle.update(setLanguageUpdate, { args: [{ language: input.language }], waitForStage: 'ACCEPTED' });
  },

  async approve(client, input) {
    const handle = client.getWorkflowHandle(getWorkflowId(input.userId));
    await handle.signal(approveSignal);
  },

  // Signals the Workflow, starting it first if it is not already running.
  async attachApprovalContext(client, input) {
    await client.signalWithStartWorkflow<typeof greetingWorkflow, [AttachApprovalContextInput]>(greetingWorkflow, {
      args: [],
      workflowId: getWorkflowId(input.userId),
      signal: attachApprovalContextSignal,
      signalArgs: [input],
    });
  },
});
