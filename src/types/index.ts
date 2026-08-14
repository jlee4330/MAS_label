// ── Codebook Types ──────────────────────────────────────────────

export interface CodebookEntry {
  /** Canonical code id, e.g. "1.1.1" or "2.1" */
  code: string;
  /** Human name without the id, e.g. "Individual Agent" */
  name: string;
  /** Dimension id, e.g. 1 */
  dimensionNumber: number;
  /** Dimension label without id, e.g. "Focus of Observation" */
  dimensionName: string;
  /** Dimension label as displayed, e.g. "1. Focus of Observation" */
  dimensionLabel: string;
  /** Optional mid-level grouping, e.g. "1.1 Agents". Undefined when the code IS the category. */
  category?: string;
  /** The codebook's operational definition. */
  description: string;
  /** Positive inclusion test from the codebook. */
  includeWhen: string;
  /** Exclusion rule and closest contrast from the codebook. */
  excludeWhen: string;
  /** Human-gold examples, kept as one displayable block. */
  example: string | null;
}

export interface CodebookDimension {
  number: number;
  label: string;
  codes: CodebookEntry[];
}

// ── Row / Dataset Types ─────────────────────────────────────────

export type RowStatus = 'pending' | 'processing' | 'completed' | 'failed';

export interface RowData {
  index: number;
  originalColumns: Record<string, string>;
  /** code -> "v" | "" — the canonical label state */
  labels: Record<string, string>;
  status: RowStatus;
  error?: string;
  /** codes whose value was changed by hand after (or instead of) labeling */
  manualEdits: Set<string>;
  /**
   * V3 only: codes marked because the at-least-one rule forced a fallback —
   * the model reported nothing in the dimension genuinely fit. Display-only;
   * the CSV still exports a plain "v".
   */
  forcedMarks: Set<string>;
  /**
   * V3 only: codes the model itself flagged as a borderline call. May include
   * codes it did NOT mark (a near-miss), so this is not a subset of the marks.
   */
  uncertainMarks: Set<string>;
  /**
   * V3 only: the model's justification per dimension, keyed by dimension
   * number. Kept out of the label grid — it is exported separately.
   */
  reasons: Record<number, string>;
}

export interface DatasetSource {
  /** The uploaded workbook's bytes, kept so the export can write back into it. */
  buffer: ArrayBuffer;
  /** Sheet column index of each Codebook code, from the uploaded header. */
  columnByCode: Record<string, number>;
  /** Zero-based sheet row index of each parsed data row, in order. */
  sheetRows: number[];
}

export interface ParsedDataset {
  /** Left-hand original (non-label) column names, in order */
  columns: string[];
  /** The column whose text gets coded — "feedback", "answer", and so on. */
  textColumn: string;
  rows: RowData[];
  /** Label columns found in the uploaded file that do not exist in the Codebook */
  unknownLabelColumns: string[];
  /** Codebook codes that actually have a column in this file, in Codebook order. */
  presentCodes: string[];
  /** Present when the upload was a workbook we can write colours back into. */
  source?: DatasetSource;
}

// ── LLM Types ───────────────────────────────────────────────────

export type LLMProvider = 'anthropic' | 'gemini' | 'openai';

export interface LLMConfig {
  provider: LLMProvider;
  /** Each provider keeps its own key, so switching back and forth is lossless. */
  apiKeys: Record<LLMProvider, string>;
  models: Record<LLMProvider, string>;
  concurrency: number;
}

// ── App State ───────────────────────────────────────────────────

export type FilterMode = 'all' | 'completed' | 'failed' | 'edited' | 'partial' | 'forced';

/**
 * v1 = one call per row over all codes;
 * v2 = one true/false call per code;
 * v3 = one call per dimension, at least one code required per dimension.
 */
export type LabelMode = 'v1' | 'v2' | 'v3';
