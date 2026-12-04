import * as nexus from 'nexus-rpc';
import {
  createOnCompleteRequestTransferTypeConverter,
  onCompleteResponseTransferTypeConverter,
  type OnCompleteRequest,
  type OnCompleteResponse,
} from '@temporalio/nexus/notifications';

export interface GreetInput {
  name: string;
}

export interface GreetOutput {
  message: string;
}

export const greetingService = nexus.service('greetingService', {
  greet: nexus.operation<GreetInput, GreetOutput>(),
});

/** Source context the caller attaches to the completion callback. */
export interface CallbackContext {
  operationId: string;
}

// The server delivers callbacks in the Temporal notification format, so the on-complete
// operation needs these transfer type converters.
export const greetingCompletionService = nexus.service('greetingCompletionService', {
  onComplete: nexus.operation<OnCompleteRequest<GreetOutput, CallbackContext>, OnCompleteResponse>({
    inputType: { transferTypeConverter: createOnCompleteRequestTransferTypeConverter() },
    outputType: { transferTypeConverter: onCompleteResponseTransferTypeConverter },
  }),
});
