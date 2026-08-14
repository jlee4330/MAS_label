import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import type { CodebookDimension, CodebookEntry, ParsedDataset, RowData } from '../types';

/**
 * Reads the blank labelling sheet the researcher uploads.
 *
 * The template ships with a THREE-row header — dimension / category / code —
 * above the data, so a naive single-header parse produces garbage. This module
 * detects the header block instead of assuming its height, and works equally
 * well for a flat one-row CSV.
 *
 * The Codebook is the source of truth for the label columns. Label columns in
 * the uploaded file are only used to carry over pre-existing "v" marks; any
 * that do not correspond to a Codebook code are reported back as
 * `unknownLabelColumns` rather than silently added.
 */

/**
 * Column names that hold the text to be coded, most specific first. Matching is
 * exact (case-insensitive) rather than by substring, so a neighbouring column
 * like "question_text" is never mistaken for the answer itself.
 */
const TEXT_COLUMN_NAMES = ['feedback', 'answer', 'response', 'comment', 'text'];

/**
 * Known template header corrections. The new output.xlsx labels the movement
 * column "2.1 Agent Movement and Navigation", while the new Codebook's leaf
 * id is 2.1.1. Treat the template spelling as that canonical code so the
 * column is neither reported as unknown nor silently dropped.
 */
const CODE_ALIASES: Record<string, string> = {
  '2.1': '2.1.1',
};

/** The column a set of headers should be coded from, or undefined if none fit. */
export function findTextColumn(columns: string[]): string | undefined {
  for (const candidate of TEXT_COLUMN_NAMES) {
    const match = columns.find((c) => c.trim().toLowerCase() === candidate);
    if (match) return match;
  }
  return undefined;
}

function cleanCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).replace(/\r/g, '').trim();
}

/** "1.2.1 Task Resources / Env" -> "1.2.1"; returns '' when there is no id. */
function codeIdOf(header: string): string {
  const match = cleanCell(header).split('\n')[0].trim().match(/^(\d+(?:\.\d+)+)/);
  if (!match) return '';
  return CODE_ALIASES[match[1]] ?? match[1];
}

/**
 * True for any header cell that opens the label region — a code ("2.2.1 …")
 * or a dimension band ("1. Focus of Observation"). Without the dimension case
 * the first band header reads as a sixth original column.
 */
function isLabelHeader(header: string): boolean {
  return /^\d+(\.\d+)*[.\s]/.test(cleanCell(header).split('\n')[0].trim());
}

interface HeaderLayout {
  /** Names of the leading, non-label columns in order. */
  originalColumns: string[];
  /** Sheet column index -> code id, for every column that carries one. */
  labelColumnCodes: Map<number, string>;
  /** Index of the first data row. */
  dataStartRow: number;
}

function detectHeader(rows: string[][]): HeaderLayout {
  // The header row is the one naming the original columns.
  let headerRow = -1;
  for (let i = 0; i < Math.min(rows.length, 20); i++) {
    if (rows[i] && findTextColumn(rows[i].map(cleanCell))) {
      headerRow = i;
      break;
    }
  }
  if (headerRow === -1) {
    throw new Error(
      `Could not find a header row with a text column to code. Expected one named ${TEXT_COLUMN_NAMES.map((n) => `"${n}"`).join(', ')}.`
    );
  }

  // Data begins at the first row that fills column 0. Extra header rows
  // (category / code) leave the original columns blank.
  let dataStartRow = headerRow + 1;
  while (dataStartRow < rows.length && !cleanCell(rows[dataStartRow]?.[0])) {
    dataStartRow++;
  }

  // Original columns run from column 0 up to the first gap or the first
  // column that any header row marks as part of the label region.
  const originalColumns: string[] = [];
  for (let c = 0; c < rows[headerRow].length; c++) {
    const name = cleanCell(rows[headerRow][c]);
    if (!name) break;
    const isLabel = rows
      .slice(headerRow, dataStartRow)
      .some((row) => isLabelHeader(row?.[c] as unknown as string));
    if (isLabel) break;
    originalColumns.push(name);
  }

  // Within the header block, the deepest row that names a column wins, since
  // the code sits below its category which sits below its dimension.
  const labelColumnCodes = new Map<number, string>();
  for (let r = headerRow; r < dataStartRow; r++) {
    const row = rows[r] ?? [];
    for (let c = originalColumns.length; c < row.length; c++) {
      const id = codeIdOf(row[c] as unknown as string);
      if (id) labelColumnCodes.set(c, id);
    }
  }

  return { originalColumns, labelColumnCodes, dataStartRow };
}

function buildRows(
  rows: string[][],
  layout: HeaderLayout,
  codebook: CodebookEntry[],
  buffer?: ArrayBuffer
): ParsedDataset {
  const { originalColumns, labelColumnCodes, dataStartRow } = layout;
  const codebookIds = new Set(codebook.map((c) => c.code));

  const fileCodes = new Set(labelColumnCodes.values());
  const unknownLabelColumns = [...fileCodes].filter((id) => !codebookIds.has(id)).sort();

  // The file decides which codes are in play. A Codebook code with no column
  // here is not part of this coding pass, so it must not be labelled, shown or
  // exported — otherwise a sheet that stops at dimension 6 still gets 7 and 8.
  const presentCodes = codebook.map((c) => c.code).filter((code) => fileCodes.has(code));

  const dataRows: RowData[] = [];
  const sheetRows: number[] = [];
  for (let r = dataStartRow; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.every((c) => !cleanCell(c))) continue;
    sheetRows.push(r);

    const values: Record<string, string> = {};
    originalColumns.forEach((name, c) => {
      values[name] = cleanCell(row[c]);
    });

    // Every Codebook code gets a cell, blank unless the file already marked it.
    const labels: Record<string, string> = {};
    for (const entry of codebook) labels[entry.code] = '';
    for (const [c, id] of labelColumnCodes) {
      if (!codebookIds.has(id)) continue;
      if (cleanCell(row[c])) labels[id] = 'v';
    }

    dataRows.push({
      index: dataRows.length,
      originalColumns: values,
      labels,
      status: 'pending',
      manualEdits: new Set<string>(),
      forcedMarks: new Set<string>(),
      uncertainMarks: new Set<string>(),
      reasons: {},
    });
  }

  if (dataRows.length === 0) {
    throw new Error('No data rows found below the header.');
  }

  // Kept so the coloured export can write into the researcher's own workbook
  // instead of rebuilding one and losing its formatting.
  const columnByCode: Record<string, number> = {};
  for (const [column, id] of labelColumnCodes) {
    if (codebookIds.has(id)) columnByCode[id] = column;
  }

  return {
    columns: originalColumns,
    textColumn: findTextColumn(originalColumns) ?? originalColumns[originalColumns.length - 1],
    rows: dataRows,
    unknownLabelColumns,
    presentCodes,
    source: buffer ? { buffer, columnByCode, sheetRows } : undefined,
  };
}

export async function parseDatasetFile(
  file: File,
  codebook: CodebookEntry[]
): Promise<ParsedDataset> {
  if (/\.(csv|tsv|txt)$/i.test(file.name)) {
    const grid = await readCsvGrid(file);
    return buildRows(grid, detectHeader(grid), codebook);
  }
  const buffer = await file.arrayBuffer();
  const grid = readXlsxGrid(buffer);
  return buildRows(grid, detectHeader(grid), codebook, buffer);
}

/**
 * Blank rows are KEPT so a grid index is a true sheet position. Dropping them
 * compresses the indices, and the coloured export then writes its marks one
 * row too high — straight over the code-name header. Empty rows are filtered
 * out later, per row, where the offset no longer matters.
 */
function readXlsxGrid(buffer: ArrayBuffer): string[][] {
  const wb = XLSX.read(new Uint8Array(buffer), { type: 'array' });
  const ws = wb.Sheets[wb.SheetNames[0]];
  if (!ws) throw new Error('The workbook contains no sheets.');
  return XLSX.utils.sheet_to_json(ws, {
    header: 1,
    defval: '',
    blankrows: true,
    raw: false,
  });
}

function readCsvGrid(file: File): Promise<string[][]> {
  return new Promise((resolve, reject) => {
    Papa.parse<string[]>(file, {
      header: false,
      skipEmptyLines: false,
      complete: (results) => resolve(results.data),
      error: (err: Error) => reject(err),
    });
  });
}

// ── Export ──────────────────────────────────────────────────────

/**
 * Serialises the canonical state to CSV.
 *
 * `grouped` reproduces the template's three-row header (dimension / category /
 * code) so the download drops straight back into the researcher's sheet.
 * Otherwise a single flat header row is emitted for analysis tools.
 */
export function buildCsv(
  originalColumns: string[],
  codebook: CodebookEntry[],
  rows: RowData[],
  grouped = true
): string {
  const table: string[][] = [];

  if (grouped) {
    const dimensionRow: string[] = originalColumns.map(() => '');
    const categoryRow: string[] = originalColumns.map(() => '');
    const codeRow: string[] = [...originalColumns];

    let lastDimension = '';
    let lastCategory = '';
    for (const entry of codebook) {
      dimensionRow.push(entry.dimensionLabel === lastDimension ? '' : entry.dimensionLabel);
      lastDimension = entry.dimensionLabel;

      const category = entry.category ?? '';
      categoryRow.push(category && category === lastCategory ? '' : category);
      lastCategory = category;

      codeRow.push(entry.name ? `${entry.code} ${entry.name}` : entry.code);
    }
    table.push(dimensionRow, categoryRow, codeRow);
  } else {
    table.push([
      ...originalColumns,
      ...codebook.map((c) => (c.name ? `${c.code} ${c.name}` : c.code)),
    ]);
  }

  for (const row of rows) {
    table.push([
      ...originalColumns.map((col) => row.originalColumns[col] ?? ''),
      ...codebook.map((c) => row.labels[c.code] ?? ''),
    ]);
  }

  return Papa.unparse(table, { newline: '\r\n' });
}

/**
 * V3's per-dimension justifications, one row per (data row × dimension).
 *
 * Long format rather than 8 extra wide columns: reasons are sentences, and a
 * long table is what you actually want for reading them side by side, filtering
 * to the forced ones, or coding the coder.
 */
export function buildReasonsCsv(
  originalColumns: string[],
  dimensions: CodebookDimension[],
  rows: RowData[]
): string {
  const table: string[][] = [
    [
      ...originalColumns,
      'dimension',
      'dimension_label',
      'codes',
      'code_names',
      'confidence',
      'partial_codes',
      'reason',
    ],
  ];

  for (const row of rows) {
    for (const dimension of dimensions) {
      const selected = dimension.codes.filter((c) => row.labels[c.code] === 'v');
      const reason = row.reasons[dimension.number] ?? '';
      // Nothing was judged for this dimension — skip rather than emit a blank.
      if (selected.length === 0 && !reason) continue;

      const forced = selected.some((c) => row.forcedMarks.has(c.code));
      const partial = selected.filter((c) => row.uncertainMarks.has(c.code));

      table.push([
        ...originalColumns.map((col) => row.originalColumns[col] ?? ''),
        String(dimension.number),
        dimension.label,
        selected.map((c) => c.code).join(' '),
        selected.map((c) => (c.name ? `${c.code} ${c.name}` : c.code)).join(' | '),
        forced ? 'forced fallback' : partial.length > 0 ? 'partial fit' : 'confident',
        partial.map((c) => c.code).join(' '),
        reason,
      ]);
    }
  }

  return Papa.unparse(table, { newline: '\r\n' });
}
