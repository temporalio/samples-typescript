# Completion callbacks for standalone Nexus Operations

This sample shows how to attach a completion callback when starting a standalone Nexus Operation. When the Operation finishes, Temporal calls an on-complete Nexus Operation on a Worker you choose, passing the Operation's result or failure and a source context value you supplied at start time. The starter exits right after starting the Operation; the result arrives later at a separate completion Worker.

The APIs used by this sample are experimental and may be subject to breaking changes.

## Structure

- `src/api.ts` defines the Nexus Service shared by caller and handler, and the on-complete Service that receives callbacks.
- `src/handler` runs in the handler namespace:
  - `handler.ts` implements the Operation, backed by a standalone Activity from `activities.ts`.
  - `worker.ts` hosts the Nexus handler and Activity.
- `src/caller` runs in the caller namespace:
  - `handler.ts` implements the on-complete Operation that receives the callback and starts a Workflow to record it.
  - `workflows.ts` defines the Workflow that logs and records each callback's outcome.
  - `worker.ts` hosts the on-complete Operation and the Workflow.
- `src/starter.ts` starts the Nexus Operation with `completionCallbacks` and exits without waiting for the result.

## Run locally

Nexus completion callbacks currently require a pre-release Temporal CLI build. Download [Temporal CLI `v1.10.5-nexus-handler-callbacks`](https://github.com/temporalio/cli/releases/tag/v1.10.5-nexus-handler-callbacks), extract it, and put the `temporal` executable in this directory. The commands below run it as `./temporal`, so it doesn't conflict with any `temporal` CLI you already have installed.

The server and both Workers keep running, so run each step in its own terminal.

1. Install dependencies from this directory:

   ```sh
   pnpm install
   ```

2. Start the server with caller and handler namespaces:

   ```sh
   ./temporal server start-dev \
     --dynamic-config-value activity.enableCallbacks=true \
     --namespace nexus-completion-callbacks-caller \
     --namespace nexus-completion-callbacks-handler
   ```

3. Create an endpoint targeting the handler namespace and task queue:

   ```sh
   ./temporal operator nexus endpoint create \
     --name nexus-completion-callbacks-endpoint \
     --target-namespace nexus-completion-callbacks-handler \
     --target-task-queue nexus-handler-task-queue
   ```

4. Start the handler Worker:

   ```sh
   pnpm run start.handler
   ```

5. Start the completion Worker in the caller namespace:

   ```sh
   pnpm run start.caller
   ```

6. Start the Operation from the caller namespace:

   ```sh
   pnpm run starter
   ```

The starter prints the Operation ID and exits:

```text
Started operation greeting-<uuid>
```

When the Operation finishes, Temporal delivers the result to the completion Worker by calling its on-complete Operation. The on-complete Operation starts a `recordCompletionWorkflow`, which logs the result. Switch to the completion Worker's terminal from step 5 to see it:

```text
[INFO] Operation greeting-<uuid> succeeded: Hello, World! {
  sdkComponent: 'workflow',
  taskQueue: 'nexus-completion-handler-task-queue',
  namespace: 'nexus-completion-callbacks-caller',
  workflowId: 'on-complete-greeting-<uuid>',
  runId: '<run-id>',
  workflowType: 'recordCompletionWorkflow'
}
```
