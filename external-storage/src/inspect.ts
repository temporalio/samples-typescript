import { stat } from 'node:fs/promises';
import * as path from 'node:path';
import { Client, Connection } from '@temporalio/client';
import { loadClientConnectConfig } from '@temporalio/envconfig';
import { temporal } from '@temporalio/proto';
import { STORAGE_ROOT } from './data-converter';

const REFERENCE_ENCODING = 'json/protobuf';
const REFERENCE_MESSAGE_TYPE = 'temporal.api.sdk.v1.ExternalStorageReference';

/**
 * Prints the payloads Temporal Server holds for one Workflow Execution, then the blobs on
 * disk that its references point at.
 *
 * Usage: `npm run inspect <workflowId>`
 */
async function run() {
  const workflowId = process.argv[2];
  if (!workflowId) {
    console.error('Usage: npm run inspect <workflowId>');
    process.exit(1);
  }

  const config = loadClientConnectConfig();
  const connection = await Connection.connect(config.connectionOptions);

  // No external storage here, so History comes back with the references unresolved.
  const client = new Client({ connection });
  const { events } = await client.workflow.getHandle(workflowId).fetchHistory();

  const referencedKeys = new Set<string>();
  console.log(`History payloads for ${workflowId}:\n`);
  for (const event of events ?? []) {
    const eventType = (temporal.api.enums.v1.EventType[event.eventType ?? 0] ?? 'UNKNOWN').replace('EVENT_TYPE_', '');
    for (const payload of collectPayloads(event)) {
      const wireSize = payload.data?.length ?? 0;
      const reference = readReference(payload);
      if (reference?.key) referencedKeys.add(reference.key);
      const detail = reference
        ? `reference to ${reference.originalSize ?? '?'} bytes in '${reference.driverName}', key=${reference.key}`
        : 'inline';
      console.log(`  #${event.eventId} ${eventType}: ${wireSize} bytes on the wire (${detail})`);
    }
  }

  console.log(`\nBlobs under ${STORAGE_ROOT}:\n`);
  let total = 0;
  for (const key of [...referencedKeys].sort()) {
    const { size } = await stat(path.join(STORAGE_ROOT, key));
    total += size;
    console.log(`  ${size} bytes  ${key}`);
  }
  console.log(`\n${referencedKeys.size} blob(s), ${total} bytes total`);

  await connection.close();
}

/**
 * Payloads appear in many differently shaped event attributes, so walk the whole event
 * instead of listing them.
 */
function collectPayloads(
  node: unknown,
  found: temporal.api.common.v1.IPayload[] = [],
): temporal.api.common.v1.IPayload[] {
  if (node === null || typeof node !== 'object' || node instanceof Uint8Array) return found;
  if (isPayload(node)) {
    found.push(node);
    return found;
  }
  for (const value of Object.values(node)) {
    collectPayloads(value, found);
  }
  return found;
}

function isPayload(node: object): node is temporal.api.common.v1.IPayload {
  const candidate = node as { metadata?: unknown; data?: unknown };
  return candidate.data instanceof Uint8Array && typeof candidate.metadata === 'object' && candidate.metadata !== null;
}

/** Parses an external storage reference, or returns `undefined` for an inline payload. */
function readReference(
  payload: temporal.api.common.v1.IPayload,
): { driverName?: string; key?: string; originalSize?: string } | undefined {
  if (
    readMetadata(payload, 'encoding') !== REFERENCE_ENCODING ||
    readMetadata(payload, 'messageType') !== REFERENCE_MESSAGE_TYPE
  ) {
    return undefined;
  }

  const { driverName, claimData } = JSON.parse(Buffer.from(payload.data ?? []).toString()) as {
    driverName?: string;
    claimData?: Record<string, string>;
  };
  // The SDK records the original size next to the reference.
  return { driverName, key: claimData?.key, originalSize: payload.externalPayloads?.[0]?.sizeBytes?.toString() };
}

function readMetadata(payload: temporal.api.common.v1.IPayload, key: string): string | undefined {
  const raw = payload.metadata?.[key];
  return raw ? Buffer.from(raw).toString() : undefined;
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
