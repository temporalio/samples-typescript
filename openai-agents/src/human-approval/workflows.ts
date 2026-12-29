import { Agent, RunState, tool } from '@openai/agents-core';
import { TemporalOpenAIRunner } from '@temporalio/openai-agents/workflow';
import { condition, continueAsNew, defineSignal, setHandler } from '@temporalio/workflow';

export const approveSignal = defineSignal('approve');
export const rejectSignal = defineSignal('reject');

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

export interface ApprovalInput {
  approvalTimeoutMs?: number;
  resumeFromRunState?: string;
  approved?: boolean;
}

// @@@SNIPSTART typescript-openai-agents-approval-workflow
type ApprovalResult = { text: string };

export async function approvalWorkflow(input: ApprovalInput = {}): Promise<ApprovalResult> {
  const action = tool({
    name: 'dangerousAction',
    description: 'Performs a dangerous action that requires human approval before execution.',
    parameters: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: 'The reason for performing the dangerous action.' },
      },
      required: ['reason'],
      additionalProperties: false,
    } as const,
    needsApproval: true,
    execute: async (args) => `did: ${(args as { reason: string }).reason}`,
  });

  const agent = new Agent({
    name: 'Approver',
    instructions: "You carry out the user's request using the dangerousAction tool. If denied, say so and stop.",
    tools: [action],
    modelSettings: { toolChoice: 'required' },
  });

  const runner = new TemporalOpenAIRunner();

  if (input.resumeFromRunState !== undefined) {
    const state = await RunState.fromString(agent, input.resumeFromRunState);
    for (const interruption of state.getInterruptions()) {
      if (input.approved) {
        state.approve(interruption);
      } else {
        state.reject(interruption);
      }
    }
    const resumed = await runner.run(agent, state);
    return { text: resumed.finalOutput ?? '' };
  }

  let approved: boolean | undefined;
  setHandler(approveSignal, () => {
    approved = true;
  });
  setHandler(rejectSignal, () => {
    approved = false;
  });

  const result = await runner.run(agent, 'Delete the old backup files.');

  if (result.interruptions.length === 0) {
    return { text: result.finalOutput ?? '' };
  }

  // If nobody answers in time, `approved` is still undefined and the action is denied.
  await condition(() => approved !== undefined, input.approvalTimeoutMs ?? ONE_DAY_MS);
  return continueAsNew<typeof approvalWorkflow>({
    resumeFromRunState: result.state.toString(),
    approved: approved ?? false,
  });
  throw new Error('unreachable');
}
// @@@SNIPEND
