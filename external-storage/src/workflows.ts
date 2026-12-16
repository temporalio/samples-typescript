import { proxyActivities } from '@temporalio/workflow';
import type * as activities from './activities';
import type { Document, ProcessingResult } from './shared';

const { extractText, summarize } = proxyActivities<typeof activities>({
  startToCloseTimeout: '1 minute',
});

/**
 * Nothing here refers to external storage. Offloading is configured on the DataConverter,
 * so the Workflow is written the same way with or without it.
 */
export async function processDocument(document: Document): Promise<ProcessingResult> {
  const extractedText = await extractText(document);
  const summary = await summarize(extractedText);
  return { documentName: document.name, summary, extractedText };
}
