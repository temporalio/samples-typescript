import * as nexus from 'nexus-rpc';
import * as temporalNexus from '@temporalio/nexus';
import { greetingCompletionService } from '../api';
import { RecordCompletionInput, recordCompletionWorkflow } from './workflows';

export const greetingCompletionHandler = nexus.serviceHandler(greetingCompletionService, {
  onComplete: new temporalNexus.TemporalOperationHandler({
    async start(_ctx, client, input) {
      if (input.sourceContext === undefined) {
        throw new nexus.HandlerError('BAD_REQUEST', 'Completion callback is missing its source context');
      }
      const { operationId } = input.sourceContext;
      const record: RecordCompletionInput =
        input.result.tag === 'success'
          ? { operationId, message: input.result.value.message }
          : { operationId, error: input.result.value.message };
      // Hand the outcome to a Workflow so it's processed durably.
      // USE_EXISTING reuses the running Workflow if the callback is redelivered.
      await client.startWorkflow(recordCompletionWorkflow, {
        workflowId: `on-complete-${operationId}`,
        args: [record],
        workflowIdConflictPolicy: 'USE_EXISTING',
      });
      return temporalNexus.TemporalOperationResult.sync({});
    },
  }),
});
