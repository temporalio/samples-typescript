import { createHash, randomUUID } from 'node:crypto';
import { access, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { StorageDriverClaim } from '@temporalio/common';
import type {
  Payload,
  StorageDriver,
  StorageDriverRetrieveContext,
  StorageDriverStoreContext,
  StorageDriverTargetInfo,
} from '@temporalio/common';
import { temporal } from '@temporalio/proto';

const PayloadProto = temporal.api.common.v1.Payload;

/**
 * Prefix on every key. Claims store the full key, so bumping this changes where new blobs
 * land without breaking references to existing ones.
 */
const KEY_LAYOUT_VERSION = 'v1';

const HASH_ALGORITHM = 'sha256';

/** Key segment written when a target field is absent, such as a run ID that doesn't exist yet. */
const NULL_SEGMENT = 'null';

const UNSAFE_SEGMENT_CHARS = /[^A-Za-z0-9._-]/g;

/** Keeps each path segment well under the 255-byte filename limit of common filesystems. */
const MAX_SEGMENT_LENGTH = 120;

export interface FileSystemStorageDriverOptions {
  /**
   * Directory that holds the blobs. Every Client and Worker must reach the same directory,
   * so outside of local development this is a shared mount.
   */
  rootDir: string;

  /**
   * Written into each reference so the retrieving side can find this driver. It must match
   * across every Client and Worker, and stay stable while any History still refers to it.
   */
  driverName?: string;
}

/**
 * A {@link StorageDriver} that keeps offloaded payloads in a directory.
 *
 * Blobs are named by the SHA-256 hash of their bytes. Storing the same bytes twice, which
 * happens when Temporal retries a Task, writes nothing new. The hash also lets
 * {@link retrieve} detect a corrupted or truncated blob.
 */
export class FileSystemStorageDriver implements StorageDriver {
  readonly name: string;
  readonly type = 'sample.filesystemdriver';

  private readonly rootDir: string;

  constructor({ rootDir, driverName = 'sample.filesystemdriver' }: FileSystemStorageDriverOptions) {
    this.rootDir = path.resolve(rootDir);
    this.name = driverName;
  }

  // @@@SNIPSTART typescript-custom-storage-driver
  async store(context: StorageDriverStoreContext, payloads: Payload[]): Promise<StorageDriverClaim[]> {
    const keyPrefix = buildKeyPrefix(context.target);
    return runAllAbortingOnFirstError(context.abortSignal, (signal) =>
      payloads.map((payload) => context.limiter.permit(payload, () => this.storePayload(payload, keyPrefix, signal))),
    );
  }

  async retrieve(context: StorageDriverRetrieveContext, claims: StorageDriverClaim[]): Promise<Payload[]> {
    return runAllAbortingOnFirstError(context.abortSignal, (signal) =>
      claims.map((claim) => context.limiter.permit(claim, () => this.retrievePayload(claim, signal))),
    );
  }
  // @@@SNIPEND

  private async storePayload(
    payload: Payload,
    keyPrefix: string,
    abortSignal: AbortSignal,
  ): Promise<StorageDriverClaim> {
    // Store the whole encoded Payload, not just `payload.data`, so its metadata (such as the
    // `encoding` key) survives the round trip.
    const payloadBytes = PayloadProto.encode(payload).finish();
    const hashValue = createHash(HASH_ALGORITHM).update(payloadBytes).digest('hex');
    const key = `${keyPrefix}/${HASH_ALGORITHM}/${hashValue}`;

    try {
      await this.writeIfAbsent(key, payloadBytes, abortSignal);
    } catch (err) {
      throw new Error(
        `FileSystemStorageDriver failed to store [rootDir=${this.rootDir}, key=${key}]: ${describe(err)}`,
      );
    }

    // The claim is recorded in Workflow History and shown in the Web UI. It leaves out
    // `rootDir` because another Worker may mount the same storage at a different path.
    return new StorageDriverClaim({ key, hashAlgorithm: HASH_ALGORITHM, hashValue });
  }

  /**
   * Writes to a temporary file and renames it into place. A rename is atomic, so a reader
   * never sees a half-written blob under a name that claims to be complete.
   */
  private async writeIfAbsent(key: string, payloadBytes: Uint8Array, abortSignal: AbortSignal): Promise<void> {
    const filePath = this.resolveKey(key);
    if (await exists(filePath)) return;

    await mkdir(path.dirname(filePath), { recursive: true });
    const tempPath = `${filePath}.${randomUUID()}.tmp`;
    try {
      await writeFile(tempPath, payloadBytes, { signal: abortSignal });
      await rename(tempPath, filePath);
    } catch (err) {
      await unlink(tempPath).catch(() => undefined);
      // Two writers can race to store the same bytes. On Windows the second rename fails
      // instead of replacing the file, but the blob is in place either way.
      if (await exists(filePath)) return;
      throw err;
    }
  }

  private async retrievePayload(claim: StorageDriverClaim, abortSignal: AbortSignal): Promise<Payload> {
    const { key, hashAlgorithm, hashValue: expectedHash } = claim.claimData;
    if (!key) {
      throw new Error("FileSystemStorageDriver claim is missing required field 'key'");
    }
    if (hashAlgorithm !== HASH_ALGORITHM || !expectedHash) {
      throw new Error(
        `FileSystemStorageDriver claim [key=${key}] must carry hashAlgorithm='${HASH_ALGORITHM}' and a hashValue, ` +
          `got hashAlgorithm='${hashAlgorithm ?? ''}'`,
      );
    }

    const filePath = this.resolveKey(key);
    let payloadBytes: Uint8Array;
    try {
      payloadBytes = await readFile(filePath, { signal: abortSignal });
    } catch (err) {
      throw new Error(
        `FileSystemStorageDriver failed to retrieve [rootDir=${this.rootDir}, key=${key}]: ${describe(err)}`,
      );
    }

    const actualHash = createHash(HASH_ALGORITHM).update(payloadBytes).digest('hex');
    if (actualHash !== expectedHash) {
      throw new Error(
        `FileSystemStorageDriver integrity check failed [key=${key}]: ` +
          `expected ${HASH_ALGORITHM}:${expectedHash}, got ${HASH_ALGORITHM}:${actualHash}`,
      );
    }

    return PayloadProto.decode(payloadBytes);
  }

  /** Keys come from Workflow History, so refuse any that resolve outside `rootDir`. */
  private resolveKey(key: string): string {
    const filePath = path.resolve(this.rootDir, key);
    if (filePath !== this.rootDir && !filePath.startsWith(this.rootDir + path.sep)) {
      throw new Error(`FileSystemStorageDriver refused a key that resolves outside rootDir [key=${key}]`);
    }
    return filePath;
  }
}

/**
 * Groups blobs by the Workflow or Activity that stored them, so that cleaning up after a
 * run can be a directory removal.
 *
 * The cost is that identical bytes stored by different runs are written twice. A Client
 * also stores a Workflow's input before the run ID exists, so that blob lands under a
 * `null` run ID and the Worker may store the same bytes again under the real one.
 */
function buildKeyPrefix(target: StorageDriverTargetInfo | undefined): string {
  if (target === undefined) return KEY_LAYOUT_VERSION;
  const kind = target.kind === 'workflow' ? 'wf' : 'act';
  const segments = [target.namespace, target.type, target.id, target.runId].map(toSafeSegment);
  return [KEY_LAYOUT_VERSION, kind, ...segments].join('/');
}

/** Workflow IDs are chosen by callers and may contain `/` or `..`, so escape them. */
function toSafeSegment(value: string | undefined): string {
  if (!value) return NULL_SEGMENT;
  let escaped = value.replace(UNSAFE_SEGMENT_CHARS, (char) => `%${char.charCodeAt(0).toString(16).padStart(2, '0')}`);
  if (escaped === '.' || escaped === '..') escaped = escaped.replace(/\./g, '%2e');
  return escaped.slice(0, MAX_SEGMENT_LENGTH);
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Runs the operations concurrently. On the first failure it cancels the rest and waits for
 * them to settle, so no write is still in progress when the SDK retries the Task.
 */
async function runAllAbortingOnFirstError<T>(
  externalSignal: AbortSignal | undefined,
  makeTasks: (signal: AbortSignal) => Promise<T>[],
): Promise<T[]> {
  const controller = new AbortController();
  const signal = externalSignal ? AbortSignal.any([externalSignal, controller.signal]) : controller.signal;
  const tasks = makeTasks(signal);
  try {
    return await Promise.all(tasks);
  } catch (err) {
    controller.abort();
    await Promise.allSettled(tasks);
    throw err;
  }
}
