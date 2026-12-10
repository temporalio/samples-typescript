This sample shows how to expose a long-running workflow's queries, updates, and signals as Nexus operations. This
version uses the experimental `serviceHandler` helper from `@temporalio/nexus`. Each async handler receives the Temporal
Nexus client and the operation input. Return the output directly to answer within the Nexus start request, or return the
result of a Temporal Nexus client call that starts backing work. Use `cancellationSignal()` from `@temporalio/nexus`
to observe cancellation of the running handler invocation.

> **DO NOT MERGE.** The TypeScript SDK release with function-based handlers and the updated cancellation API is TBD.

There are two self-contained examples, each in its own directory under `src/`:

|                                | `callerpattern/`                     | `ondemandpattern/`                                           |
| ------------------------------ | ------------------------------------ | ------------------------------------------------------------ |
| **Pattern**                    | Signal an existing workflow          | Create and run workflows on demand, and send signals to them |
| **Who creates the workflow?**  | The handler worker starts it on boot | The caller starts it via a Nexus operation                   |
| **Who knows the workflow ID?** | Only the handler                     | The caller chooses and passes it in every operation          |
| **Nexus service**              | `NexusGreetingService`               | `NexusRemoteGreetingService`                                 |

Each directory is fully self-contained for clarity. The
`GreetingWorkflow`, activities, and `Language` type are **identical** between the two -- only the
Nexus service definition and its handler implementation differ. This highlights that the same workflow can be
exposed through Nexus in different ways depending on whether the caller needs lifecycle control.

See each directory's README for running instructions.
