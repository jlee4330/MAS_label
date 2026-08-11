import { activeKey, checkCode, renderV2Prompt } from './llmService';
import { delay, describe, isRetryable } from './labelingRunner';
import {
  applyCodeLabel,
  applyLabels,
  effectiveV2Template,
  feedbackColumn,
  setLabeling,
  setRowStatus,
  store,
} from '../state/store';
import type { RowData } from '../types';

/**
 * The V2 pass: every (row, code) pair is its own LLM call returning a single
 * true/false, so each code is explicitly judged instead of hoping the model
 * remembers it while writing one big list.
 *
 * The work queue is row-major — a row's 39 checks run before the next row
 * starts — so early rows complete quickly enough to sanity-check while the
 * rest are still running. Each cell paints the moment its check lands.
 */

let abortController: AbortController | null = null;
let checksDone = 0;
let checksTotal = 0;

export function stopLabelingV2(): void {
  abortController?.abort();
}

export function isRunningV2(): boolean {
  return abortController !== null;
}

export function v2Progress(): { done: number; total: number } {
  return { done: checksDone, total: checksTotal };
}

interface RowState {
  remaining: number;
  errors: string[];
}

export async function runLabelingV2(rows: RowData[]): Promise<void> {
  if (rows.length === 0) return;
  if (!activeKey(store.llmConfig)) throw new Error('An API key is required.');

  abortController = new AbortController();
  const { signal } = abortController;
  setLabeling(true);

  // Snapshotted for the whole run, as in V1: every check in this pass uses the
  // same template even if it is edited mid-run.
  const template = effectiveV2Template();
  const prompts = new Map(
    store.codebook.map((entry) => [entry.code, renderV2Prompt(template, entry)])
  );
  const column = feedbackColumn();

  const states = new Map<number, RowState>();
  const queue: Array<{ row: RowData; code: string }> = [];

  for (const row of rows) {
    const feedback = (row.originalColumns[column] ?? '').trim();
    if (!feedback) {
      // Nothing to classify — an empty feedback legitimately gets no codes.
      applyLabels(row.index, []);
      continue;
    }
    setRowStatus(row.index, 'pending');
    states.set(row.index, { remaining: store.codebook.length, errors: [] });
    for (const entry of store.codebook) queue.push({ row, code: entry.code });
  }

  checksDone = 0;
  checksTotal = queue.length;

  const workers = Math.max(1, Math.min(store.llmConfig.concurrency, 16));

  const work = async (): Promise<void> => {
    while (queue.length > 0 && !signal.aborted) {
      const task = queue.shift();
      if (!task) break;
      const state = states.get(task.row.index)!;
      if (task.row.status !== 'processing') setRowStatus(task.row.index, 'processing');

      const feedback = (task.row.originalColumns[column] ?? '').trim();

      for (let attempt = 0; ; attempt++) {
        try {
          const applies = await checkCode({
            feedback,
            systemPrompt: prompts.get(task.code)!,
            config: store.llmConfig,
            signal,
          });
          applyCodeLabel(task.row.index, task.code, applies);
          break;
        } catch (error) {
          if (signal.aborted) return;
          if (attempt < 2 && isRetryable(error)) {
            await delay(1000 * 2 ** attempt, signal);
            continue;
          }
          state.errors.push(`${task.code}: ${describe(error)}`);
          break;
        }
      }

      checksDone++;
      state.remaining--;
      if (state.remaining === 0) {
        if (state.errors.length > 0) {
          setRowStatus(
            task.row.index,
            'failed',
            `${state.errors.length} of ${store.codebook.length} checks failed — first: ${state.errors[0]}`
          );
        } else {
          setRowStatus(task.row.index, 'completed');
        }
      }
    }
  };

  try {
    await Promise.all(Array.from({ length: workers }, work));
    if (signal.aborted) {
      // Interrupted rows keep whatever cells already landed, but go back to
      // pending so a re-run picks them up cleanly.
      for (const [index, state] of states) {
        if (state.remaining > 0) setRowStatus(index, 'pending');
      }
    }
  } finally {
    abortController = null;
    setLabeling(false);
  }
}
