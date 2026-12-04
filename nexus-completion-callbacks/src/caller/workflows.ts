import { log } from '@temporalio/workflow';
import type { OnCompleteResponse } from '@temporalio/nexus/notifications';

export interface RecordCompletionInput {
  operationId: string;
  message?: string;
  error?: string;
}

/** Durable record of a completion callback. */
export async function recordCompletionWorkflow(input: RecordCompletionInput): Promise<OnCompleteResponse> {
  if (input.error === undefined) {
    log.info(`Operation ${input.operationId} succeeded: ${input.message}`);
  } else {
    log.info(`Operation ${input.operationId} failed: ${input.error}`);
  }
  return {};
}
