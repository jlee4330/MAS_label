import { feedbackColumn, store, toggleLabel, visibleRows } from '../state/store';
import type { CodebookEntry, RowData } from '../types';

/**
 * The wide labelled-output sheet.
 *
 * It renders the canonical store directly and writes edits straight back to
 * it, so what is on screen is exactly what `buildCsv` exports — there is no
 * second copy of the data anywhere.
 *
 * Layout notes: the original columns are frozen left (with `feedback` kept
 * wide and wrapping, since it is what the researcher is checking against),
 * the two header rows are sticky, and the label columns are deliberately
 * narrow with rotated captions so as many codes as possible fit on screen.
 */

const STATUS_WIDTH = 30;
const LABEL_WIDTH = 32;

/** Minimum width of the coded text column — the one the researcher reads. */
const TEXT_WIDTH = 310;

/** Sensible widths for the template's known columns; anything else gets 130. */
const COLUMN_WIDTHS: Record<string, number> = {
  participant_id: 100,
  group: 52,
  trajectory_name: 132,
  feedback_score: 40,
  question_id: 60,
  question_text: 150,
};

/**
 * The coded column is whichever one holds the text — "feedback", "answer", … —
 * so it is sized by role, not by name; keying on the literal string left an
 * "answer" column at the default width and clipped mid-sentence.
 */
function isTextColumn(column: string): boolean {
  return column === feedbackColumn();
}

function widthOf(column: string): number {
  if (isTextColumn(column)) return TEXT_WIDTH;
  return COLUMN_WIDTHS[column.toLowerCase()] ?? 130;
}

let host: HTMLElement | null = null;
const rowElements = new Map<number, HTMLTableRowElement>();

export function mountSpreadsheet(element: HTMLElement): void {
  host = element;
  host.addEventListener('click', onClick);
  host.addEventListener('mouseover', onHeaderHover);
  host.addEventListener('mouseout', hideTooltip);
}

// ── Rendering ───────────────────────────────────────────────────

export function renderSpreadsheet(): void {
  if (!host) return;
  rowElements.clear();

  if (store.rows.length === 0) {
    host.innerHTML = '';
    return;
  }

  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap';

  const table = document.createElement('table');
  table.className = 'sheet';
  // `table-layout: fixed` only honours the colgroup when the table itself has
  // an explicit width; without this the browser falls back to content sizing
  // and the frozen columns drift out of line with their sticky offsets.
  table.style.width = `${totalWidth()}px`;
  table.appendChild(buildColgroup());
  table.appendChild(buildHead());

  const tbody = document.createElement('tbody');
  tbody.id = 'sheet-body';
  table.appendChild(tbody);

  wrap.appendChild(table);
  host.innerHTML = '';
  host.appendChild(wrap);

  renderBody();
  observeWidth(wrap);
}

/**
 * Spends leftover horizontal space on the coded text column.
 *
 * With few label columns the sheet is narrower than its container, leaving a
 * band of dead space while the text sits clipped. Widening the text column
 * costs nothing — every label column is already on screen — and it is the
 * column being read.
 */
function fitTextColumn(): void {
  const wrap = host?.querySelector<HTMLElement>('.sheet-wrap');
  const table = host?.querySelector<HTMLTableElement>('.sheet');
  const col = host?.querySelector<HTMLElement>('#text-col');
  if (!wrap || !table || !col) return;

  const natural = totalWidth();
  // A little slack so a rounding error cannot introduce a scrollbar.
  const spare = Math.max(0, wrap.clientWidth - natural - 2);

  col.style.width = `${TEXT_WIDTH + spare}px`;
  table.style.width = `${natural + spare}px`;

  // Frozen columns to the RIGHT of the text column shift with it. Offsets are
  // indexed by frozen position, where 0 is the status column, so the text
  // column's own position is one past its index among the original columns —
  // comparing against the bare index shifts the text column itself.
  const index = store.originalColumns.findIndex(isTextColumn);
  if (index === -1) return;
  const textPosition = index + 1;
  const offsets = frozenOffsets().map((left, i) => (i > textPosition ? left + spare : left));
  for (const cell of table.querySelectorAll<HTMLElement>('.frz')) {
    const position = Number(cell.dataset.frozen);
    if (offsets[position] !== undefined) cell.style.left = `${offsets[position]}px`;
  }
}

/**
 * Two paths on purpose. `ResizeObserver` catches container changes that never
 * touch the window (a panel reflowing, a scrollbar appearing) but is delivered
 * on the rendering lifecycle, so it can be starved when the page is not being
 * painted; `window.resize` covers the ordinary case regardless. Both call the
 * same idempotent function, so firing twice costs nothing.
 */
let sizeObserver: ResizeObserver | undefined;
function observeWidth(wrap: HTMLElement): void {
  sizeObserver?.disconnect();
  if (typeof ResizeObserver !== 'undefined') {
    sizeObserver = new ResizeObserver(() => fitTextColumn());
    sizeObserver.observe(wrap);
  }
}

let resizeTimer: number | undefined;
window.addEventListener('resize', () => {
  window.clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(fitTextColumn, 100);
});

function totalWidth(): number {
  const original = store.originalColumns.reduce((sum, c) => sum + widthOf(c), 0);
  return STATUS_WIDTH + original + store.codebook.length * LABEL_WIDTH;
}

function buildColgroup(): HTMLElement {
  const group = document.createElement('colgroup');
  const add = (width: number, id?: string) => {
    const col = document.createElement('col');
    col.style.width = `${width}px`;
    if (id) col.id = id;
    group.appendChild(col);
  };
  add(STATUS_WIDTH);
  for (const column of store.originalColumns) {
    add(widthOf(column), isTextColumn(column) ? 'text-col' : undefined);
  }
  for (let i = 0; i < store.codebook.length; i++) add(LABEL_WIDTH);
  return group;
}

/** Left offset of each frozen column, so sticky cells stack correctly. */
function frozenOffsets(): number[] {
  const offsets = [0];
  let running = STATUS_WIDTH;
  for (const column of store.originalColumns) {
    offsets.push(running);
    running += widthOf(column);
  }
  return offsets;
}

function buildHead(): HTMLElement {
  const head = document.createElement('thead');
  const offsets = frozenOffsets();

  const dimensionRow = document.createElement('tr');
  dimensionRow.className = 'r-dim';
  const codeRow = document.createElement('tr');
  codeRow.className = 'r-code';

  const frozenHeader = (label: string, index: number) => {
    const th = document.createElement('th');
    th.className = 'frz frz-head';
    th.rowSpan = 2;
    th.dataset.frozen = String(index);
    th.style.left = `${offsets[index]}px`;
    th.textContent = label;
    dimensionRow.appendChild(th);
  };

  frozenHeader('', 0);
  store.originalColumns.forEach((column, i) => frozenHeader(column, i + 1));

  for (const dimension of store.dimensions) {
    const th = document.createElement('th');
    th.className = 'dim';
    th.colSpan = dimension.codes.length;
    th.textContent = dimension.label;
    dimensionRow.appendChild(th);

    dimension.codes.forEach((entry, i) => {
      const cell = document.createElement('th');
      cell.className = 'code';
      if (i === 0) cell.classList.add('dim-start');
      cell.dataset.code = entry.code;
      const span = document.createElement('span');
      span.textContent = entry.name ? `${entry.code} ${entry.name}` : entry.code;
      cell.appendChild(span);
      codeRow.appendChild(cell);
    });
  }

  head.appendChild(dimensionRow);
  head.appendChild(codeRow);
  return head;
}

/** Re-renders only the visible rows; called on filter/search changes. */
export function renderBody(): void {
  const tbody = document.getElementById('sheet-body');
  if (!tbody) return;

  rowElements.clear();
  const rows = visibleRows();

  if (rows.length === 0) {
    tbody.innerHTML = '';
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 1 + store.originalColumns.length + store.codebook.length;
    td.className = 'empty';
    td.textContent = 'No rows match the current filter.';
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const row of rows) fragment.appendChild(buildRow(row));
  tbody.innerHTML = '';
  tbody.appendChild(fragment);
  fitTextColumn();
}

function buildRow(row: RowData): HTMLTableRowElement {
  const tr = document.createElement('tr');
  tr.dataset.row = String(row.index);
  const offsets = frozenOffsets();

  const status = document.createElement('td');
  status.className = 'frz status';
  status.dataset.frozen = '0';
  status.style.left = `${offsets[0]}px`;
  tr.appendChild(status);

  store.originalColumns.forEach((column, i) => {
    const td = document.createElement('td');
    td.className = 'frz';
    if (isTextColumn(column)) td.classList.add('feedback');
    td.dataset.frozen = String(i + 1);
    td.style.left = `${offsets[i + 1]}px`;
    td.textContent = row.originalColumns[column] ?? '';
    tr.appendChild(td);
  });

  for (const dimension of store.dimensions) {
    dimension.codes.forEach((entry, i) => {
      const td = document.createElement('td');
      td.className = 'lab';
      if (i === 0) td.classList.add('dim-start');
      td.dataset.code = entry.code;
      tr.appendChild(td);
    });
  }

  rowElements.set(row.index, tr);
  paintRow(row, tr);
  return tr;
}

/** Updates one row in place — used as each labelling response lands. */
export function updateRow(index: number): void {
  const tr = rowElements.get(index);
  const row = store.rows[index];
  if (!tr || !row) return;
  paintRow(row, tr);
}

function paintRow(row: RowData, tr: HTMLTableRowElement): void {
  tr.className = `st-${row.status}`;
  if (row.manualEdits.size > 0) tr.classList.add('has-edits');

  const status = tr.querySelector<HTMLTableCellElement>('td.status');
  if (status) {
    status.title = row.error ? `Failed: ${row.error}` : row.status;
  }

  for (const cell of tr.querySelectorAll<HTMLTableCellElement>('td.lab')) {
    const code = cell.dataset.code!;
    const marked = row.labels[code] === 'v';
    const forced = marked && row.forcedMarks.has(code);
    cell.textContent = marked ? 'v' : '';
    cell.classList.toggle('on', marked);
    cell.classList.toggle('edited', row.manualEdits.has(code));
    // Only a forced Other gets its own colour: it is the one mark that means
    // "no label really applied". A partial fit is still a real judgement, so
    // it reads as an ordinary mark and its caveat lives in the reason text.
    cell.classList.toggle('forced', forced);
    cell.classList.toggle('has-reason', row.reasons[codeDimension(code)] !== undefined);

    if (forced) {
      cell.title = 'Forced fallback — nothing in this dimension applied, so Other was required.';
    } else if (marked && row.uncertainMarks.has(code)) {
      cell.title = 'Partial fit — the model marked this but judged the Codebook guidance only partly met.';
    } else {
      cell.removeAttribute('title');
    }
  }
}

// ── Interaction ─────────────────────────────────────────────────

function onClick(event: MouseEvent): void {
  const target = event.target as HTMLElement;

  const cell = target.closest<HTMLTableCellElement>('td.lab');
  if (cell) {
    const index = Number(cell.closest('tr')!.dataset.row);
    toggleLabel(index, cell.dataset.code!);
    return;
  }

  const header = target.closest<HTMLTableCellElement>('th.code');
  if (header) showTooltip(header, true);
}

function onHeaderHover(event: MouseEvent): void {
  const target = event.target as HTMLElement;

  const header = target.closest<HTMLTableCellElement>('th.code');
  if (header) {
    showTooltip(header, false);
    return;
  }

  const cell = target.closest<HTMLTableCellElement>('td.lab');
  if (cell) showReasonTooltip(cell);
}

/** V3 records why it chose a dimension's codes; surface it on the cells. */
function showReasonTooltip(cell: HTMLTableCellElement): void {
  const index = Number(cell.closest('tr')!.dataset.row);
  const row = store.rows[index];
  const entry = entryFor(cell.dataset.code!);
  if (!row || !entry) return;

  const reason = row.reasons[entry.dimensionNumber];
  if (!reason) return;

  if (!tooltip) {
    tooltip = document.createElement('div');
    tooltip.className = 'code-tip';
    document.body.appendChild(tooltip);
  }
  pinned = false;
  tooltip.innerHTML = '';

  const title = document.createElement('h4');
  title.textContent = entry.dimensionLabel;
  tooltip.appendChild(title);

  const selected = store.codebook
    .filter((c) => c.dimensionNumber === entry.dimensionNumber && row.labels[c.code] === 'v')
    .map((c) => (c.name ? `${c.code} ${c.name}` : c.code));

  const path = document.createElement('p');
  path.className = 'tip-path';
  path.textContent = selected.length ? `Selected: ${selected.join(' · ')}` : 'Nothing selected';
  tooltip.appendChild(path);

  tooltip.appendChild(section("Model's reason", reason));

  const box = cell.getBoundingClientRect();
  tooltip.style.display = 'block';
  const width = tooltip.offsetWidth;
  tooltip.style.left = `${Math.min(box.left, window.innerWidth - width - 16)}px`;
  tooltip.style.top = `${Math.min(box.bottom + 6, window.innerHeight - tooltip.offsetHeight - 12)}px`;
}

let tooltip: HTMLElement | null = null;
let pinned = false;

function entryFor(code: string): CodebookEntry | undefined {
  return store.codebook.find((c) => c.code === code);
}

function codeDimension(code: string): number {
  return entryFor(code)?.dimensionNumber ?? -1;
}

function showTooltip(header: HTMLTableCellElement, pin: boolean): void {
  const entry = entryFor(header.dataset.code!);
  if (!entry) return;

  if (!tooltip) {
    tooltip = document.createElement('div');
    tooltip.className = 'code-tip';
    document.body.appendChild(tooltip);
  }
  pinned = pin;

  tooltip.innerHTML = '';
  const title = document.createElement('h4');
  title.textContent = entry.name ? `${entry.code} ${entry.name}` : entry.code;
  tooltip.appendChild(title);

  const path = document.createElement('p');
  path.className = 'tip-path';
  path.textContent = entry.category
    ? `${entry.dimensionLabel} › ${entry.category}`
    : entry.dimensionLabel;
  tooltip.appendChild(path);

  tooltip.appendChild(
    section('Operational description', entry.description || '— none given —')
  );
  if (entry.includeWhen) tooltip.appendChild(section('Include when / positive test', entry.includeWhen));
  if (entry.excludeWhen) tooltip.appendChild(section('Exclude / closest contrast', entry.excludeWhen));
  if (entry.example) tooltip.appendChild(section('Human-gold examples', entry.example));

  const box = header.getBoundingClientRect();
  tooltip.style.display = 'block';
  const width = tooltip.offsetWidth;
  tooltip.style.left = `${Math.min(box.left, window.innerWidth - width - 16)}px`;
  tooltip.style.top = `${box.bottom + 6}px`;
}

function section(label: string, body: string): HTMLElement {
  const wrap = document.createElement('div');
  const heading = document.createElement('h5');
  heading.textContent = label;
  const text = document.createElement('p');
  text.textContent = body;
  wrap.append(heading, text);
  return wrap;
}

function hideTooltip(): void {
  if (tooltip && !pinned) tooltip.style.display = 'none';
}

document.addEventListener('click', (event) => {
  const target = event.target as HTMLElement;
  if (tooltip && pinned && !target.closest('th.code') && !target.closest('.code-tip')) {
    pinned = false;
    tooltip.style.display = 'none';
  }
});
