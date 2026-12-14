# External Storage

> **Experimental.** The external storage API may change.

Temporal stores every Workflow argument, Activity result, Signal, and heartbeat detail in
Workflow History, and limits the size of each one. External storage moves large payloads
out of History. Payloads at or above a size threshold are written to storage you control
and replaced by a small reference. The receiving side resolves the reference before your
code runs, so Workflow and Activity code does not change.

This sample implements a custom storage driver that keeps payloads on the local
filesystem. A Client in one process passes a 1 MiB argument to a Worker in another
process, and neither puts it in the Temporal database.

## How it works

`ExternalStorage` is set on the `DataConverter` of both the Client and the Worker:

```ts
new Client({
  connection,
  dataConverter: {
    externalStorage: new ExternalStorage({
      drivers: [new FileSystemStorageDriver({ rootDir })],
      payloadSizeThreshold: 32 * 1024,
    }),
  },
});
```

A driver has four members:

```ts
interface StorageDriver {
  readonly name: string; // written into each reference; must match across processes
  readonly type: string; // identifies the implementation, reported in Worker heartbeats
  store(context, payloads): Promise<StorageDriverClaim[]>;
  retrieve(context, claims): Promise<Payload[]>;
}
```

The SDK passes `store` the payloads that are over the threshold. The driver returns one
claim per payload, in the same order. A claim is a `Record<string, string>` that the
driver later uses to find the payload. Claims are recorded in Workflow History, so keep
them small and free of secrets.

Wrap each storage operation in `context.limiter.permit(...)`. The SDK uses it to cap how
many operations run at once. If a driver throws, the Workflow or Activity Task fails and
is retried.

## Code

- [`filesystem-storage-driver.ts`](./src/filesystem-storage-driver.ts): the driver. It
  names each blob by the SHA-256 hash of its bytes, writes atomically, checks the hash on
  read, and refuses keys that resolve outside the storage directory.
- [`data-converter.ts`](./src/data-converter.ts): registers the driver and sets the size
  threshold.
- [`workflows.ts`](./src/workflows.ts) and [`activities.ts`](./src/activities.ts): an
  ordinary Workflow and Activities with no storage-specific code.
- [`worker.ts`](./src/worker.ts) and [`client.ts`](./src/client.ts): both use the same
  `DataConverter`.
- [`inspect.ts`](./src/inspect.ts): prints what Temporal Server holds for a Workflow
  Execution and the blobs on disk its references point at.

## Running this sample

1. `temporal server start-dev` to start [Temporal Server](https://github.com/temporalio/cli/#installation).
1. `npm install` to install dependencies.
1. `npm run start.watch` to start the Worker.
1. In another shell, `npm run workflow` to run the Workflow Client.
1. `npm run inspect <workflowId>` to see what was stored where.

The Client sends a 1 MiB document and receives about 1 MiB of extracted text back:

```
Starting workflow with a 1048590 byte document
Payloads of 32768 bytes or more are offloaded to .../external-storage/storage
Started workflow document-V1StGXR8_Z5jdHi6B
Summary: 17404 lines, 165338 words, 1048590 characters
Received 1048590 bytes of extracted text

To see what the server actually stored, run:
  npm run inspect document-V1StGXR8_Z5jdHi6B
```

`npm run inspect` shows the same Execution from the server's side. Each large payload is a
reference of a few hundred bytes. The small one stays inline (keys shortened here):

```
History payloads for document-V1StGXR8_Z5jdHi6B:

  #1 WORKFLOW_EXECUTION_STARTED: 304 bytes on the wire (reference to 1066065 bytes in 'sample.filesystemdriver', key=v1/wf/default/processDocument/document-.../null/sha256/1558f39e...)
  #5 ACTIVITY_TASK_SCHEDULED: 336 bytes on the wire (reference to 1066065 bytes in 'sample.filesystemdriver', key=v1/wf/.../d0dd96bc-.../sha256/1558f39e...)
  #7 ACTIVITY_TASK_COMPLETED: 336 bytes on the wire (reference to 1066023 bytes in 'sample.filesystemdriver', key=v1/wf/.../d0dd96bc-.../sha256/dfb0fab1...)
  #11 ACTIVITY_TASK_SCHEDULED: 336 bytes on the wire (reference to 1066023 bytes in 'sample.filesystemdriver', key=v1/wf/.../d0dd96bc-.../sha256/dfb0fab1...)
  #13 ACTIVITY_TASK_COMPLETED: 47 bytes on the wire (inline)
  #17 WORKFLOW_EXECUTION_COMPLETED: 336 bytes on the wire (reference to 1066137 bytes in 'sample.filesystemdriver', key=v1/wf/.../d0dd96bc-.../sha256/0a4efcbf...)
```

What this shows:

- **The Client and the Worker share storage, not memory.** The Client wrote the blob behind
  event #1 and the Worker read it. Both resolve the same directory.
- **The threshold applies to each payload.** `summarize` returned 47 bytes at #13, so its
  result stayed inline. Its 1 MiB argument at #11 was offloaded.
- **Identical bytes are stored once within a run.** #7 and #11 share a key. The extracted
  text was stored when the Activity completed, and the same blob served as the next
  Activity's argument.
- **Keys are grouped by run.** #1 and #5 have the same hash under different prefixes. The
  Client stored the document before the run ID existed, so its key has `null` in place of
  the run ID. The Worker stored it again under the real run ID.

## Testing

`npm test` runs the driver tests on their own and the Workflow against a test server. The
Workflow tests check that large payloads appear in History as references and that small
payloads are not offloaded.

## Before using this in production

- **Prefer a published driver.** The SDK provides
  [`@temporalio/external-storage-s3`](https://github.com/temporalio/sdk-typescript/tree/main/contrib/external-storage-s3)
  and
  [`@temporalio/external-storage-gcs`](https://github.com/temporalio/sdk-typescript/tree/main/contrib/external-storage-gcs).
- **Use shared storage.** A local directory works here only because every process runs on
  one machine.
- **Delete blobs yourself.** Nothing in this sample deletes them. Blobs must outlive every
  History that refers to them, including the retention period of closed Executions.
- **Protect the storage.** Offloaded payloads are protected by your storage's access
  controls, not Temporal's. Add a `PayloadCodec` to encrypt them first (see the
  [encryption](../encryption) sample).
- **Expect references in the Web UI.** History shows offloaded payloads as
  `ExternalStorageReference`. A [Codec Server](https://docs.temporal.io/production-deployment/data-encryption)
  can resolve them for viewing.
