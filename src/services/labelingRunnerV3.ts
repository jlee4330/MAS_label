import { activeKey, checkDimension, renderV3Prompt } from './llmService';
import { delay, describe, isRetryable } from './labelingRunner';
import {
  applyDimensionLabels,
  applyLabels,
  effectiveV3Template,
  feedbackColumn,
  setLabeling,
  setRowStatus,
  store,
} from '../state/store';
import type { CodebookDimension, RowData } from '../types';

/**
 * The V3 pass: every (row, dimension) pair is its own LLM call returning the
 * codes of that dimension that apply — and by V3's contract, at least one.
 * A dimension that fits nothing specific gets its "Other" code, so a finished
 * row always has a mark in every dimension.
 *
 * Sits between V1 and V2: 8 calls per row instead of 1 or 39, keeping most of
 * V2's per-group attention without its runtime.
 */

let abortController: AbortController | null = null;
let checksDone = 0;
let checksTotal = 0;

export function stopLabelingV3(): void {
  abortController?.abort();
}

export function isRunningV3(): boolean {
  return abortController !== null;
}

export function v3Progress(): { done: number; total: number } {
  return { done: checksDone, total: checksTotal };
}

interface RowState {
  remaining: number;
  errors: string[];
}

export async function runLabelingV3(rows: RowData[]): Promise<void> {
  if (rows.length === 0) return;
  if (!activeKey(store.llmConfig)) throw new Error('An API key is required.');

  abortController = new AbortController();
  const { signal } = abortController;
  setLabeling(true);

  // Snapshotted for the whole run, as in V1/V2.
  const template = effectiveV3Template();
  const prompts = new Map(
    store.dimensions.map((dimension) => [dimension.number, renderV3Prompt(template, dimension)])
  );
  const column = feedbackColumn();

  const states = new Map<number, RowState>();
  const queue: Array<{ row: RowData; dimension: CodebookDimension }> = [];

  for (const row of rows) {
    const feedback = (row.originalColumns[column] ?? '').trim();
    if (!feedback) {
      // Nothing to classify — an empty feedback legitimately gets no codes,
      // V3's at-least-one rule included: there is no feedback to judge.
      applyLabels(row.index, []);
      continue;
    }
    setRowStatus(row.index, 'pending');
    states.set(row.index, { remaining: store.dimensions.length, errors: [] });
    for (const dimension of store.dimensions) queue.push({ row, dimension });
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
      const dimensionCodes = task.dimension.codes.map((c) => c.code);

      for (let attempt = 0; ; attempt++) {
        try {
          const result = await checkDimension({
            feedback,
            systemPrompt: prompts.get(task.dimension.number)!,
            dimensionCodes,
            config: store.llmConfig,
            signal,
          });
          applyDimensionLabels(
            task.row.index,
            task.dimension.number,
            dimensionCodes,
            result.codes,
            result.fallback,
            result.reason,
            result.uncertain
          );
          break;
        } catch (error) {
          if (signal.aborted) return;
          // An empty answer arrives as a plain Error (no HTTP status), which
          // isRetryable treats as retryable — exactly what we want: re-ask
          // before declaring the dimension failed.
          if (attempt < 2 && isRetryable(error)) {
            await delay(1000 * 2 ** attempt, signal);
            continue;
          }
          state.errors.push(`${task.dimension.label}: ${describe(error)}`);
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
            `${state.errors.length} of ${store.dimensions.length} dimensions failed — first: ${state.errors[0]}`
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
      // Interrupted rows keep whatever dimensions already landed, but go back
      // to pending so a re-run picks them up cleanly.
      for (const [index, state] of states) {
        if (state.remaining > 0) setRowStatus(index, 'pending');
      }
    }
  } finally {
    abortController = null;
    setLabeling(false);
  }
}
