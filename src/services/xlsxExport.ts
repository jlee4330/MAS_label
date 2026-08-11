import ExcelJS from 'exceljs';
import type { CodebookDimension, CodebookEntry, DatasetSource, RowData } from '../types';

/**
 * XLSX export.
 *
 * Fills in the researcher's OWN uploaded workbook — same sheet, same header
 * block, same widths, merges and cell formatting — rather than generating a
 * lookalike, so the download is the input file with the labels written in.
 * Only when the upload was a CSV (nothing to preserve) is a sheet built from
 * scratch.
 *
 * The label cells carry a plain "v" with no styling of their own: the mark's
 * confidence lives in the Reasons sheet, where it can be read and filtered,
 * rather than as cell colour that fights the template's own formatting.
 */

export async function buildLabeledWorkbook(
  originalColumns: string[],
  codebook: CodebookEntry[],
  dimensions: CodebookDimension[],
  rows: RowData[],
  source?: DatasetSource
): Promise<Blob> {
  const wb = new ExcelJS.Workbook();

  if (source) {
    await wb.xlsx.load(source.buffer);
    fillUploadedSheet(wb, codebook, rows, source);
  } else {
    buildSheetFromScratch(wb, originalColumns, codebook, rows);
  }

  addReasonsSheet(wb, originalColumns, dimensions, rows);

  const buffer = await wb.xlsx.writeBuffer();
  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

/** Writes the marks into the workbook the researcher uploaded. */
function fillUploadedSheet(
  wb: ExcelJS.Workbook,
  codebook: CodebookEntry[],
  rows: RowData[],
  source: DatasetSource
): void {
  const ws = wb.worksheets[0];
  if (!ws) throw new Error('The uploaded workbook has no sheet to write into.');

  rows.forEach((row, i) => {
    // Each row carries the sheet position it came from, so interleaved blank
    // rows cannot shift the marks onto a neighbouring row. ExcelJS is 1-based.
    const position = source.sheetRows[i];
    if (position === undefined) return;
    const sheetRow = ws.getRow(position + 1);
    for (const entry of codebook) {
      const column = source.columnByCode[entry.code];
      if (column === undefined) continue; // code has no column in this file
      const cell = sheetRow.getCell(column + 1);
      if (row.labels[entry.code] === 'v') cell.value = 'v';
      // Leave untouched cells completely alone — writing null to an empty cell
      // makes ExcelJS materialise it and drag the row's styling with it.
      else if (cell.value !== null && cell.value !== undefined) cell.value = null;
    }
    sheetRow.commit();
  });
}

/** Fallback for CSV uploads: there is no original workbook to preserve. */
function buildSheetFromScratch(
  wb: ExcelJS.Workbook,
  originalColumns: string[],
  codebook: CodebookEntry[],
  rows: RowData[]
): void {
  const ws = wb.addWorksheet('Labels', {
    views: [{ state: 'frozen', xSplit: originalColumns.length, ySplit: 3 }],
  });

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

  ws.addRow(dimensionRow);
  ws.addRow(categoryRow);
  ws.addRow(codeRow);
  for (let r = 1; r <= 3; r++) {
    ws.getRow(r).font = { bold: r === 3 };
  }
  ws.getRow(3).height = 90;
  ws.getRow(3).alignment = { textRotation: 90, vertical: 'bottom' };

  for (const row of rows) {
    ws.addRow([
      ...originalColumns.map((col) => row.originalColumns[col] ?? ''),
      ...codebook.map((c) => (row.labels[c.code] === 'v' ? 'v' : '')),
    ]);
  }

  originalColumns.forEach((col, i) => {
    ws.getColumn(i + 1).width = col.toLowerCase() === 'feedback' ? 60 : 18;
  });
  for (let i = 0; i < codebook.length; i++) {
    ws.getColumn(originalColumns.length + i + 1).width = 4.5;
  }
}

function addReasonsSheet(
  wb: ExcelJS.Workbook,
  originalColumns: string[],
  dimensions: CodebookDimension[],
  rows: RowData[]
): void {
  const reasons = wb.addWorksheet('Reasons', { views: [{ state: 'frozen', ySplit: 1 }] });
  reasons.columns = [
    ...originalColumns.map((col) => ({
      header: col,
      key: col,
      width: col.toLowerCase() === 'feedback' ? 50 : 16,
    })),
    { header: 'dimension', key: '_dim', width: 10 },
    { header: 'dimension_label', key: '_label', width: 28 },
    { header: 'codes', key: '_codes', width: 18 },
    { header: 'confidence', key: '_confidence', width: 16 },
    { header: 'partial_codes', key: '_partial', width: 16 },
    { header: 'reason', key: '_reason', width: 90 },
  ];
  reasons.getRow(1).font = { bold: true };

  for (const row of rows) {
    for (const dimension of dimensions) {
      const selected = dimension.codes.filter((c) => row.labels[c.code] === 'v');
      const reason = row.reasons[dimension.number] ?? '';
      if (selected.length === 0 && !reason) continue;

      const forced = selected.some((c) => row.forcedMarks.has(c.code));
      const partial = selected.filter((c) => row.uncertainMarks.has(c.code));
      const values: Record<string, string> = {};
      for (const col of originalColumns) values[col] = row.originalColumns[col] ?? '';
      values._dim = String(dimension.number);
      values._label = dimension.label;
      values._codes = selected.map((c) => c.code).join(' ');
      values._confidence = forced
        ? 'forced fallback'
        : partial.length > 0
          ? 'partial fit'
          : 'confident';
      values._partial = partial.map((c) => c.code).join(' ');
      values._reason = reason;

      reasons.addRow(values).alignment = { vertical: 'top', wrapText: true };
    }
  }
}
