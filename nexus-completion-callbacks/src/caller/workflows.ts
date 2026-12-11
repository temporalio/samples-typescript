import { log } from '@temporalio/workflow';

export interface RecordCompletionInput {
  operationId: string;
  message?: string;
  error?: string;
}

/** Durable record of a completion callback. */
export async function recordCompletionWorkflow(input: RecordCompletionInput): Promise<void> {
  if (input.error === undefined) {
    log.info(`Operation ${input.operationId} succeeded: ${input.message}`);
  } else {
    log.info(`Operation ${input.operationId} failed: ${input.error}`);
  }
}
