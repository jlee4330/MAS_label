import * as XLSX from 'xlsx';
import type { CodebookEntry, CodebookDimension } from '../types';

/**
 * Parses /Codebook.xlsx — the single source of truth for which codes exist
 * and what each one means.
 *
 * Sheet layout (row 0 is a header row):
 *   Col A  Research question   (merged down a whole dimension)
 *   Col B  Dimension           (merged down, e.g. "1. Focus of Observation\r\n관찰 대상/단위")
 *   Col C  Category OR code    ("1.1 Agents" when col D holds codes;
 *                               "2.1 Agent Movement and Navigation" when C:D are merged
 *                               and C itself is the code)
 *   Col D  Code                ("1.1.1 Individual Agent"), blank when C is the code
 *   Col E  Description
 *   Col F  Few-shot example
 *
 * A code with a blank Description is still a real code (e.g. "2.5 Other") and
 * must appear as a column, so descriptions are not required here.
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

  const entries: CodebookEntry[] = [];
  const seen = new Map<string, string>();
  const duplicates: DuplicateCode[] = [];

  let dimensionLabel = '';
  let dimensionName = '';
  let dimensionNumber = 0;
  let categoryLabel: string | undefined;

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row) continue;

    const colB = cleanCell(row[1]);
    const colC = cleanCell(row[2]);
    const colD = cleanCell(row[3]);
    const description = cleanCell(row[4]);
    const example = cleanCell(row[5]);

    if (!colB && !colC && !colD) continue;

    if (colB) {
      dimensionLabel = firstLine(colB);
      const dim = splitCode(colB);
      dimensionNumber = dim ? parseInt(dim.id, 10) : 0;
      dimensionName = dim ? dim.name : dimensionLabel;
      categoryLabel = undefined;
    }

    // Col D holds the code when present; otherwise col C is itself the code.
    const codeSource = colD || colC;
    const parsed = codeSource ? splitCode(codeSource) : null;

    if (colC && colD) {
      // Col C is a category heading for the codes in col D.
      categoryLabel = firstLine(colC);
    } else if (colC && !colD) {
      // C:D merged — C is the code, not a category.
      categoryLabel = undefined;
    }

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
      category: colD ? categoryLabel : undefined,
      description,
      example: example || null,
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
