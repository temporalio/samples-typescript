# OpenAI Agents: Human Approval

Demonstrates a human-in-the-loop approval flow with the Temporal OpenAI Agents integration. A tool
marked `needsApproval` pauses the agent run with an interruption; the Workflow waits for an
`approve` or `reject` Signal, then resumes by serializing and rehydrating the run state across
`continueAsNew`. If nobody answers before the timeout, the action is denied.

Flow (`src/human-approval/workflows.ts`):

1. The agent requests a `dangerousAction` tool call; because the tool sets `needsApproval`, the run
   returns with `result.interruptions`.
2. The Workflow waits for the `approve` or `reject` Signal, for at most `approvalTimeoutMs` (one day
   by default).
3. It continues as new with `resumeFromRunState: result.state.toString()` and the decision in
   `approved`, which is `false` when the wait timed out.
4. The resumed run rehydrates with `RunState.fromString`, calls `state.approve` or `state.reject` for
   each interruption, and re-runs to completion. A rejected tool call is never executed.

## Run

Run these from the `openai-agents/` root (run `npm install` there once first).

```bash
# In one terminal, start the Worker (requires a local Temporal server and OPENAI_API_KEY):
OPENAI_API_KEY=sk-... npx ts-node src/human-approval/worker.ts

# In another terminal, start the workflow and approve, reject, or let the approval expire after 10 seconds:
export OPENAI_API_KEY=sk-...
npx ts-node src/human-approval/client.ts approve
npx ts-node src/human-approval/client.ts reject
npx ts-node src/human-approval/client.ts timeout
```

## Test

```bash
npx mocha --exit --require ts-node/register --require source-map-support/register "src/human-approval/mocha/*.test.ts"
```

The tests run a real Worker against `TestWorkflowEnvironment` with a scripted fake model, so no
`OPENAI_API_KEY` is required. Each scripts a `dangerousAction` tool call to produce an interruption,
then sends `approve`, sends `reject`, or lets the approval time out. They assert that the resumed run
completes and that the action runs only when approved.
