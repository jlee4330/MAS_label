import * as XLSX from 'xlsx';
import type { CodebookEntry, CodebookDimension } from '../types';

/**
 * Parses /Codebook.xlsx — the single source of truth for which codes exist
 * and what each one means.
 *
 * Current sheet layout (row 0 is a header row):
 *   Col A  Dimension           (merged down, e.g. "1 Focus of Observation")
 *   Col B  Group / Structure   (a category, or the code for non-nested groups)
 *   Col C  Code                (blank when Col B itself is the code)
 *   Col D  Operational description
 *   Col E  Include when / Positive test
 *   Col F  Exclude / Closest contrast
 *   Col G  Human-gold examples
 *
 * The legacy six-column layout is still accepted so an older Codebook can be
 * opened long enough to migrate it. The header row selects the parser; no
 * positional guessing is done within a layout.
 */

const CODE_ID = /^(\d+(?:\.\d+)*)\s*(.*)$/s;

/**
 * Renumberings applied on top of Codebook.xlsx, for ids the file gets wrong
 * in a way that is easier to patch here than to re-save the workbook (which
 * would lose its formatting and merges). Empty while the file is correct.
 */
const CODE_RENAMES: Record<string, string> = {};

/** Excel cells carry CRLF and a Korean gloss; keep the English head line. */
function cleanCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).replace(/\r/g, '').trim();
}

/** "1. Focus of Observation\n관찰 대상/단위" -> "1. Focus of Observation" */
function firstLine(value: string): string {
  return value.split('\n')[0].trim();
}

/** Split "1.1.1 Individual Agent" into { id, name }. */
function splitCode(raw: string): { id: string; name: string } | null {
  const text = firstLine(raw);
  const match = text.match(CODE_ID);
  if (!match) return null;
  return { id: match[1], name: match[2].trim() };
}

export interface DuplicateCode {
  code: string;
  kept: string;
  dropped: string;
}

interface ParsedRow {
  dimension: string;
  category?: string;
  code: string;
  description: string;
  includeWhen: string;
  excludeWhen: string;
  example: string;
}

function isCurrentLayout(header: unknown[]): boolean {
  const names = header.map((cell) => cleanCell(cell).toLowerCase());
  return (
    names[0] === 'dimension' &&
    names[1] === 'group / structure' &&
    names[2] === 'code' &&
    names[3] === 'operational description'
  );
}

/** Reads one row from the new seven-column Codebook. */
function currentRow(row: unknown[]): ParsedRow {
  const dimension = cleanCell(row[0]);
  const group = cleanCell(row[1]);
  const nestedCode = cleanCell(row[2]);
  return {
    dimension,
    category: nestedCode && group ? firstLine(group) : undefined,
    // A blank Code cell means Group / Structure is itself the leaf code.
    code: nestedCode || group,
    description: cleanCell(row[3]),
    includeWhen: cleanCell(row[4]),
    excludeWhen: cleanCell(row[5]),
    example: cleanCell(row[6]),
  };
}

/** Reads one row from the previous six-column Codebook. */
function legacyRow(row: unknown[]): ParsedRow {
  const categoryOrCode = cleanCell(row[2]);
  const nestedCode = cleanCell(row[3]);
  return {
    dimension: cleanCell(row[1]),
    category: nestedCode && categoryOrCode ? firstLine(categoryOrCode) : undefined,
    code: nestedCode || categoryOrCode,
    description: cleanCell(row[4]),
    includeWhen: '',
    excludeWhen: '',
    example: cleanCell(row[5]),
  };
}

export function parseCodebookWorkbook(buffer: ArrayBuffer): {
  entries: CodebookEntry[];
  dimensions: CodebookDimension[];
  duplicates: DuplicateCode[];
} {
  const wb = XLSX.read(buffer, { type: 'array' });
  const ws = wb.Sheets[wb.SheetNames[0]];
  if (!ws) throw new Error('Codebook.xlsx contains no sheets');

  const rows: unknown[][] = XLSX.utils.sheet_to_json(ws, {
    header: 1,
    defval: null,
    blankrows: true,
  });
  const readRow = isCurrentLayout(rows[0] ?? []) ? currentRow : legacyRow;

  const entries: CodebookEntry[] = [];
  const seen = new Map<string, string>();
  const duplicates: DuplicateCode[] = [];

  let dimensionLabel = '';
  let dimensionName = '';
  let dimensionNumber = 0;

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row) continue;

    const parsedRow = readRow(row);
    if (!parsedRow.dimension && !parsedRow.category && !parsedRow.code) continue;

    if (parsedRow.dimension) {
      dimensionLabel = firstLine(parsedRow.dimension);
      const dim = splitCode(parsedRow.dimension);
      dimensionNumber = dim ? parseInt(dim.id, 10) : 0;
      dimensionName = dim ? dim.name : dimensionLabel;
    }

    const parsed = parsedRow.code ? splitCode(parsedRow.code) : null;

    if (!parsed) continue;

    // Guard against a stray dimension row being read as a code.
    if (!parsed.id.includes('.')) continue;
    parsed.id = CODE_RENAMES[parsed.id] ?? parsed.id;

    // A repeated id can only keep one column, so the later row is dropped —
    // but silently losing a code is exactly the kind of thing that ruins a
    // labelling run, so it is reported for the UI to surface.
    const existing = seen.get(parsed.id);
    if (existing !== undefined) {
      duplicates.push({ code: parsed.id, kept: existing, dropped: parsed.name });
      continue;
    }
    seen.set(parsed.id, parsed.name);

    entries.push({
      code: parsed.id,
      name: parsed.name,
      dimensionNumber,
      dimensionName,
      dimensionLabel,
      category: parsedRow.category,
      description: parsedRow.description,
      includeWhen: parsedRow.includeWhen,
      excludeWhen: parsedRow.excludeWhen,
      example: parsedRow.example || null,
    });
  }

  if (entries.length === 0) {
    throw new Error('No codes found in Codebook.xlsx');
  }

  const dimMap = new Map<number, CodebookDimension>();
  for (const entry of entries) {
    let dim = dimMap.get(entry.dimensionNumber);
    if (!dim) {
      dim = {
        number: entry.dimensionNumber,
        label: entry.dimensionLabel,
        codes: [],
      };
      dimMap.set(entry.dimensionNumber, dim);
    }
    dim.codes.push(entry);
  }

  const dimensions = [...dimMap.values()].sort((a, b) => a.number - b.number);

  return { entries, dimensions, duplicates };
}

/** Fetches and parses the bundled Codebook at app startup. */
export async function loadCodebook(url = '/Codebook.xlsx'): Promise<{
  entries: CodebookEntry[];
  dimensions: CodebookDimension[];
  duplicates: DuplicateCode[];
}> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url} (${response.status})`);
  }
  return parseCodebookWorkbook(await response.arrayBuffer());
}
