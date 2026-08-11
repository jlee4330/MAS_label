import { activeKey, labelFeedback } from './llmService';
import {
  applyLabels,
  effectiveSystemPrompt,
  feedbackColumn,
  setLabeling,
  setRowStatus,
  store,
} from '../state/store';
import type { RowData } from '../types';

/**
 * Runs the labelling pass over a set of rows with a bounded worker pool.
 *
 * Each row is written back to the canonical store the moment its response
 * lands, so the spreadsheet fills in live instead of after the whole run.
 */

let abortController: AbortController | null = null;

export function stopLabeling(): void {
  abortController?.abort();
}

export function isRunning(): boolean {
  return abortController !== null;
}

/** Transient failures are worth one retry; a bad key or bad request is not. */
export function isRetryable(error: unknown): boolean {
  const status = (error as { status?: number })?.status;
  if (status === undefined) return true; // network blip
  return status === 408 || status === 409 || status === 429 || status >= 500;
}

export function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      },
      { once: true }
    );
  });
}

export function describe(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

export async function runLabeling(rows: RowData[]): Promise<void> {
  if (rows.length === 0) return;
  if (!activeKey(store.llmConfig)) throw new Error('An API key is required.');

  abortController = new AbortController();
  const { signal } = abortController;
  setLabeling(true);

  // Snapshotted for the whole run, so an edit mid-run cannot make some rows
  // label under different instructions than others.
  const systemPrompt = effectiveSystemPrompt();
  const validCodes = new Set(store.codebook.map((c) => c.code));
  const column = feedbackColumn();

  for (const row of rows) {
    setRowStatus(row.index, 'pending');
  }

  const queue = [...rows];
  const workers = Math.max(1, Math.min(store.llmConfig.concurrency, 16));

  const work = async (): Promise<void> => {
    while (queue.length > 0 && !signal.aborted) {
      const row = queue.shift();
      if (!row) break;

      const feedback = (row.originalColumns[column] ?? '').trim();
      if (!feedback) {
        // Nothing to classify — an empty feedback legitimately gets no codes.
        applyLabels(row.index, []);
        continue;
      }

      setRowStatus(row.index, 'processing');

      for (let attempt = 0; ; attempt++) {
        try {
          const codes = await labelFeedback({
            feedback,
            systemPrompt,
            config: store.llmConfig,
            validCodes,
            signal,
          });
          applyLabels(row.index, codes);
          break;
        } catch (error) {
          if (signal.aborted) {
            setRowStatus(row.index, 'pending');
            return;
          }
          if (attempt < 2 && isRetryable(error)) {
            await delay(1000 * 2 ** attempt, signal);
            continue;
          }
          setRowStatus(row.index, 'failed', describe(error));
          break;
        }
      }
    }
  };

  try {
    await Promise.all(Array.from({ length: workers }, work));
  } finally {
    abortController = null;
    setLabeling(false);
  }
}
