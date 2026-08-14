import type {
  CodebookDimension,
  CodebookEntry,
  DatasetSource,
  FilterMode,
  LabelMode,
  LLMConfig,
  RowData,
  RowStatus,
} from '../types';
import {
  buildSystemPrompt,
  buildV2Template,
  buildV3Template,
  defaultConfig,
  PROVIDERS,
} from '../services/llmService';

/**
 * The one canonical dataset state.
 *
 * Everything downstream — the on-screen spreadsheet, the manual toggles and the
 * CSV download — reads and writes this object, so what the researcher sees is
 * by construction what gets exported.
 */

export interface Store {
  /**
   * The codes in play — the whole Codebook until a dataset is loaded, then
   * narrowed to the codes that file actually has columns for. Everything
   * downstream (prompts, schemas, sheet, exports) reads this.
   */
  codebook: CodebookEntry[];
  dimensions: CodebookDimension[];
  /** The full Codebook, kept so a second upload can re-narrow from scratch. */
  fullCodebook: CodebookEntry[];
  fullDimensions: CodebookDimension[];
  /** Codebook dimensions dropped because the uploaded file has no column for them. */
  skippedDimensions: CodebookDimension[];
  codebookError?: string;

  originalColumns: string[];
  rows: RowData[];
  fileName?: string;
  /** The uploaded file's column that holds the text being coded. */
  textColumn: string;
  unknownLabelColumns: string[];
  /** The uploaded workbook, so the coloured export can write back into it. */
  datasetSource?: DatasetSource;

  llmConfig: LLMConfig;
  labelMode: LabelMode;
  /** A hand-edited V1 prompt. `null` means "use the one built from the Codebook". */
  systemPromptOverride: string | null;
  /** A hand-edited V2 per-code template. `null` means "use the default template". */
  v2TemplateOverride: string | null;
  /** A hand-edited V3 per-dimension template. `null` means "use the default template". */
  v3TemplateOverride: string | null;
  isLabeling: boolean;

  filterMode: FilterMode;
  searchQuery: string;
}

/** Fine-grained change notifications so labelling repaints one row, not 158. */
export type StoreEvent =
  | { type: 'codebook' }
  | { type: 'dataset' }
  | { type: 'row'; index: number }
  | { type: 'config' }
  | { type: 'prompt' }
  | { type: 'view' }
  | { type: 'labeling' };

type Listener = (event: StoreEvent) => void;

const CONFIG_KEY = 'llm-labeling.config';
const PROMPT_KEY = 'llm-labeling.systemPrompt';
const V2_TEMPLATE_KEY = 'llm-labeling.v2Template';
const V3_TEMPLATE_KEY = 'llm-labeling.v3Template';
const MODE_KEY = 'llm-labeling.mode';

/**
 * Modes the UI currently offers. V1 and V2 are temporarily off — add them back
 * to this list to re-enable both the tab and the saved-mode restore.
 */
export const ENABLED_MODES: LabelMode[] = ['v3'];

function loadMode(): LabelMode {
  const saved = localStorage.getItem(MODE_KEY) as LabelMode | null;
  return saved && ENABLED_MODES.includes(saved) ? saved : ENABLED_MODES[0];
}

function loadConfig(): LLMConfig {
  const fallback = defaultConfig();
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return fallback;
    const saved = JSON.parse(raw) as Partial<LLMConfig>;

    const modelOverrides = {
      anthropic:
        saved.models?.anthropic && PROVIDERS.anthropic.models.includes(saved.models.anthropic)
          ? saved.models.anthropic
          : fallback.models.anthropic,
      gemini:
        saved.models?.gemini && PROVIDERS.gemini.models.includes(saved.models.gemini)
          ? saved.models.gemini
          : fallback.models.gemini,
      openai:
        saved.models?.openai && PROVIDERS.openai.models.includes(saved.models.openai)
          ? saved.models.openai
          : fallback.models.openai,
    };

    return {
      ...fallback,
      ...saved,
      // Nested records must merge, or a config saved before a provider existed
      // would drop that provider's slot entirely.
      apiKeys: { ...fallback.apiKeys, ...saved.apiKeys },
      models: modelOverrides,
    };
  } catch {
    return fallback;
  }
}

export const store: Store = {
  codebook: [],
  dimensions: [],
  fullCodebook: [],
  fullDimensions: [],
  skippedDimensions: [],
  originalColumns: [],
  rows: [],
  textColumn: '',
  unknownLabelColumns: [],
  llmConfig: loadConfig(),
  labelMode: loadMode(),
  systemPromptOverride: localStorage.getItem(PROMPT_KEY),
  v2TemplateOverride: localStorage.getItem(V2_TEMPLATE_KEY),
  v3TemplateOverride: localStorage.getItem(V3_TEMPLATE_KEY),
  isLabeling: false,
  filterMode: 'all',
  searchQuery: '',
};

const listeners = new Set<Listener>();

export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit(event: StoreEvent): void {
  for (const listener of listeners) listener(event);
}

// ── Mutations ───────────────────────────────────────────────────

export function setCodebook(
  codebook: CodebookEntry[],
  dimensions: CodebookDimension[]
): void {
  store.fullCodebook = codebook;
  store.fullDimensions = dimensions;
  store.codebook = codebook;
  store.dimensions = dimensions;
  store.skippedDimensions = [];
  store.codebookError = undefined;
  emit({ type: 'codebook' });
}

export function setCodebookError(message: string): void {
  store.codebookError = message;
  emit({ type: 'codebook' });
}

/** Rebuilds the active codebook/dimensions from the codes a file provides. */
function narrowToFile(presentCodes: string[]): void {
  const present = new Set(presentCodes);
  store.codebook = store.fullCodebook.filter((c) => present.has(c.code));

  store.dimensions = store.fullDimensions
    .map((d) => ({ ...d, codes: d.codes.filter((c) => present.has(c.code)) }))
    .filter((d) => d.codes.length > 0);

  const kept = new Set(store.dimensions.map((d) => d.number));
  store.skippedDimensions = store.fullDimensions.filter((d) => !kept.has(d.number));
}

export function setDataset(
  columns: string[],
  textColumn: string,
  rows: RowData[],
  fileName: string,
  unknownLabelColumns: string[],
  presentCodes: string[],
  datasetSource?: DatasetSource
): void {
  narrowToFile(presentCodes);
  store.originalColumns = columns;
  store.textColumn = textColumn;
  store.rows = rows;
  store.fileName = fileName;
  store.unknownLabelColumns = unknownLabelColumns;
  store.datasetSource = datasetSource;
  emit({ type: 'dataset' });
}

export function setRowStatus(
  index: number,
  status: RowStatus,
  error?: string
): void {
  const row = store.rows[index];
  if (!row) return;
  row.status = status;
  row.error = error;
  emit({ type: 'row', index });
}

/**
 * Applies an LLM result. Every Codebook code is rewritten, so codes the model
 * did not return are explicitly cleared rather than left over from a prior run.
 * Cells the researcher edited by hand are preserved — their judgement wins.
 */
export function applyLabels(index: number, codes: string[]): void {
  const row = store.rows[index];
  if (!row) return;
  const matched = new Set(codes);
  for (const entry of store.codebook) {
    if (row.manualEdits.has(entry.code)) continue;
    row.labels[entry.code] = matched.has(entry.code) ? 'v' : '';
    row.forcedMarks.delete(entry.code);
    row.uncertainMarks.delete(entry.code);
  }
  row.status = 'completed';
  row.error = undefined;
  emit({ type: 'row', index });
}

export function toggleLabel(index: number, code: string): void {
  const row = store.rows[index];
  if (!row) return;
  row.labels[code] = row.labels[code] === 'v' ? '' : 'v';
  // A hand-set value is the researcher's judgement, not a model flag.
  row.forcedMarks.delete(code);
  row.uncertainMarks.delete(code);
  if (row.manualEdits.has(code)) {
    row.manualEdits.delete(code);
  } else {
    row.manualEdits.add(code);
  }
  emit({ type: 'row', index });
}

export function setConfig(patch: Partial<LLMConfig>): void {
  store.llmConfig = { ...store.llmConfig, ...patch };
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(store.llmConfig));
  } catch {
    // Storage may be unavailable (private mode); config still applies in-session.
  }
  emit({ type: 'config' });
}

/** Pass `null` to drop the override and go back to the generated prompt. */
export function setSystemPromptOverride(prompt: string | null): void {
  store.systemPromptOverride = prompt;
  try {
    if (prompt === null) localStorage.removeItem(PROMPT_KEY);
    else localStorage.setItem(PROMPT_KEY, prompt);
  } catch {
    // Storage may be unavailable; the override still applies in-session.
  }
  emit({ type: 'prompt' });
}

export function setV2TemplateOverride(template: string | null): void {
  store.v2TemplateOverride = template;
  try {
    if (template === null) localStorage.removeItem(V2_TEMPLATE_KEY);
    else localStorage.setItem(V2_TEMPLATE_KEY, template);
  } catch {
    // Storage may be unavailable; the override still applies in-session.
  }
  emit({ type: 'prompt' });
}

export function setV3TemplateOverride(template: string | null): void {
  store.v3TemplateOverride = template;
  try {
    if (template === null) localStorage.removeItem(V3_TEMPLATE_KEY);
    else localStorage.setItem(V3_TEMPLATE_KEY, template);
  } catch {
    // Storage may be unavailable; the override still applies in-session.
  }
  emit({ type: 'prompt' });
}

export function setLabelMode(mode: LabelMode): void {
  store.labelMode = mode;
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    // Storage may be unavailable; the mode still applies in-session.
  }
  emit({ type: 'config' });
}

/** The V1 prompt that will actually be sent — the single source for every caller. */
export function effectiveSystemPrompt(): string {
  return store.systemPromptOverride ?? buildSystemPrompt(store.codebook);
}

/** The V2 per-code template that will actually be used. */
export function effectiveV2Template(): string {
  return store.v2TemplateOverride ?? buildV2Template();
}

/** The V3 per-dimension template that will actually be used. */
export function effectiveV3Template(): string {
  return store.v3TemplateOverride ?? buildV3Template();
}

/**
 * V3: writes one dimension's judgement into a row. Only that dimension's
 * columns are touched, so the other dimensions' pending cells stay intact.
 * Hand-edited cells win over the model, as everywhere else.
 */
export function applyDimensionLabels(
  index: number,
  dimensionNumber: number,
  dimensionCodes: string[],
  selected: string[],
  forced = false,
  reason = '',
  uncertain: string[] = []
): void {
  const row = store.rows[index];
  if (!row) return;
  if (reason) row.reasons[dimensionNumber] = reason;
  const matched = new Set(selected);
  const borderline = new Set(uncertain);
  for (const code of dimensionCodes) {
    if (row.manualEdits.has(code)) continue;
    row.labels[code] = matched.has(code) ? 'v' : '';
    // `forced` means the model reported nothing in this dimension genuinely
    // fit and it only picked Other to satisfy the at-least-one rule.
    if (forced && matched.has(code)) row.forcedMarks.add(code);
    else row.forcedMarks.delete(code);
    if (borderline.has(code)) row.uncertainMarks.add(code);
    else row.uncertainMarks.delete(code);
  }
  emit({ type: 'row', index });
}

/**
 * V2: writes one code's judgement into a row the moment it lands, so cells
 * fill in live. Hand-edited cells win over the model, as in V1.
 */
export function applyCodeLabel(index: number, code: string, applies: boolean): void {
  const row = store.rows[index];
  if (!row) return;
  if (!row.manualEdits.has(code)) {
    row.labels[code] = applies ? 'v' : '';
  }
  emit({ type: 'row', index });
}

export function setLabeling(isLabeling: boolean): void {
  store.isLabeling = isLabeling;
  emit({ type: 'labeling' });
}

export function setFilter(mode: FilterMode): void {
  store.filterMode = mode;
  emit({ type: 'view' });
}

export function setSearch(query: string): void {
  store.searchQuery = query;
  emit({ type: 'view' });
}

// ── Derived ─────────────────────────────────────────────────────

/** A code marked only because the dimension required one (Other as fallback). */
export function hasForced(row: RowData): boolean {
  for (const code of row.forcedMarks) if (row.labels[code] === 'v') return true;
  return false;
}

/** A code marked despite the model judging its Description only partly met. */
export function hasPartial(row: RowData): boolean {
  for (const code of row.uncertainMarks) {
    if (row.labels[code] === 'v' && !row.forcedMarks.has(code)) return true;
  }
  return false;
}

export interface Progress {
  total: number;
  completed: number;
  failed: number;
  processing: number;
  pending: number;
  edited: number;
  /** Rows with a mark the model judged only a partial fit. */
  partial: number;
  /** Rows where a dimension's Other was forced because nothing fit. */
  forced: number;
}

export function progress(): Progress {
  const counts: Progress = {
    total: store.rows.length,
    completed: 0,
    failed: 0,
    processing: 0,
    pending: 0,
    edited: 0,
    partial: 0,
    forced: 0,
  };
  for (const row of store.rows) {
    counts[row.status]++;
    if (row.manualEdits.size > 0) counts.edited++;
    if (hasForced(row)) counts.forced++;
    if (hasPartial(row)) counts.partial++;
  }
  return counts;
}

/** Rows passing the current search + filter, in display order. */
export function visibleRows(): RowData[] {
  const query = store.searchQuery.trim().toLowerCase();
  return store.rows.filter((row) => {
    if (store.filterMode === 'completed' && row.status !== 'completed') return false;
    if (store.filterMode === 'failed' && row.status !== 'failed') return false;
    if (store.filterMode === 'edited' && row.manualEdits.size === 0) return false;
    if (store.filterMode === 'forced' && !hasForced(row)) return false;
    if (store.filterMode === 'partial' && !hasPartial(row)) return false;
    if (!query) return true;
    return Object.values(row.originalColumns).some((value) =>
      value.toLowerCase().includes(query)
    );
  });
}

/**
 * The column whose text gets coded, used by the labellers and search.
 * Resolved once at upload so every mode reads the same column.
 */
export function feedbackColumn(): string {
  return store.textColumn || store.originalColumns[store.originalColumns.length - 1] || 'feedback';
}
