import * as path from 'node:path';
import { ExternalStorage } from '@temporalio/common';
import type { DataConverter } from '@temporalio/common';
import { FileSystemStorageDriver } from './filesystem-storage-driver';

/**
 * The Client and the Worker run in separate processes and both resolve this directory,
 * which is how the Worker reads a payload the Client stored.
 */
export const STORAGE_ROOT = process.env.EXTERNAL_STORAGE_DIR ?? path.resolve(__dirname, '..', 'storage');

/**
 * Payloads of this size or larger are offloaded. It is set low so the sample offloads
 * without huge inputs. The SDK default is 256 KiB.
 */
export const PAYLOAD_SIZE_THRESHOLD = 32 * 1024;

/**
 * The Client and the Worker must both use this. A process without external storage
 * configured cannot read an offloaded payload.
 */
// @@@SNIPSTART typescript-custom-driver-data-converter
export function createDataConverter(rootDir: string = STORAGE_ROOT): DataConverter {
  return {
    externalStorage: new ExternalStorage({
      drivers: [new FileSystemStorageDriver({ rootDir })],
      payloadSizeThreshold: PAYLOAD_SIZE_THRESHOLD,
    }),
  };
}
// @@@SNIPEND
