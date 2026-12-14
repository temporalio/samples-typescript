import { log } from '@temporalio/activity';
import type { Document } from './shared';

/** Stands in for text extraction. Takes a large document and returns a large string. */
export async function extractText(document: Document): Promise<string> {
  log.info('extracting text', { document: document.name, contentLength: document.content.length });

  const extractedText = document.content
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('\n');

  log.info('extracted text', { extractedLength: extractedText.length });
  return extractedText;
}

/**
 * Takes a large argument and returns a small result. The argument is offloaded and the
 * result stays inline, because the threshold applies to each payload on its own.
 */
export async function summarize(text: string): Promise<string> {
  const lines = text.split('\n');
  const words = text.split(/\s+/).filter((word) => word.length > 0);
  return `${lines.length} lines, ${words.length} words, ${text.length} characters`;
}
