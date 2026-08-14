import './style.css';
import { loadCodebook } from './services/codebookParser';
import { buildCsv, buildReasonsCsv, parseDatasetFile } from './services/datasetParser';
import { buildLabeledWorkbook } from './services/xlsxExport';
import {
  activeKey,
  activeModel,
  buildSystemPrompt,
  buildV2Template,
  buildV3Template,
  CODE_PLACEHOLDER,
  DIMENSION_PLACEHOLDER,
  PROVIDERS,
  verifyKey,
} from './services/llmService';
import { isRunning, runLabeling, stopLabeling } from './services/labelingRunner';
import {
  isRunningV2,
  runLabelingV2,
  stopLabelingV2,
  v2Progress,
} from './services/labelingRunnerV2';
import {
  isRunningV3,
  runLabelingV3,
  stopLabelingV3,
  v3Progress,
} from './services/labelingRunnerV3';
import {
  effectiveSystemPrompt,
  effectiveV2Template,
  effectiveV3Template,
  progress,
  ENABLED_MODES,
  setCodebook,
  setCodebookError,
  setConfig,
  setDataset,
  setFilter,
  setLabelMode,
  setSearch,
  setSystemPromptOverride,
  setV2TemplateOverride,
  setV3TemplateOverride,
  store,
  subscribe,
} from './state/store';
import { mountSpreadsheet, renderBody, renderSpreadsheet, updateRow } from './ui/spreadsheet';
import type { FilterMode, LabelMode, LLMProvider } from './types';

const app = document.querySelector<HTMLDivElement>('#app')!;

const MODE_LABELS: Record<LabelMode, string> = {
  v1: 'V1 · Single pass',
  v2: 'V2 · Per-code checks',
  v3: 'V3 · Per-dimension',
};


app.innerHTML = `
<section class="panel" id="setup">
  <p id="codebook-error" class="error" hidden></p>

  <div class="mode-row">
    <div class="mode-tabs" id="mode-tabs">
      ${(['v1', 'v2', 'v3'] as LabelMode[])
        .map((mode) => {
          const off = !ENABLED_MODES.includes(mode);
          return `<button data-mode="${mode}"${off ? ' disabled title="Temporarily disabled"' : ''}>${MODE_LABELS[mode]}</button>`;
        })
        .join('')}
    </div>
    <span class="muted" id="mode-desc"></span>
  </div>
  <p id="mode-warning" class="warn" hidden></p>

  <details class="prompt-view">
    <summary>
      <span class="prompt-title">System prompt</span>
      <span class="prompt-meta" id="prompt-meta"></span>
    </summary>
    <div class="prompt-body">
      <p class="muted" id="prompt-explainer"></p>
      <textarea id="prompt-text" spellcheck="false"></textarea>
      <p id="prompt-warning" class="warn" hidden></p>
      <div class="prompt-actions">
        <button type="button" id="apply-prompt" class="primary" disabled>Apply</button>
        <button type="button" id="reset-prompt" class="ghost">Reset to Codebook default</button>
        <button type="button" id="copy-prompt" class="ghost">Copy</button>
        <span class="muted" id="prompt-state"></span>
      </div>
    </div>
  </details>

  <div class="step">
    <h2>1 · Dataset</h2>
    <label class="file-drop" id="file-drop" for="file-input">
      <input type="file" id="file-input" accept=".csv,.tsv,.xlsx,.xls" hidden />
      <span id="file-label">Drop the blank output file here, or click to choose</span>
      <span class="file-hint">.xlsx · .xls · .csv · .tsv</span>
    </label>
    <p id="file-status" class="muted"></p>
  </div>

  <div class="step">
    <h2>2 · Model</h2>
    <div class="fields">
      <label class="narrow">
        <span>Provider</span>
        <select id="provider">
          ${(Object.keys(PROVIDERS) as LLMProvider[])
    .map((id) => `<option value="${id}">${PROVIDERS[id].label}</option>`)
    .join('')}
        </select>
      </label>
      <label>
        <span><span id="key-label">API key</span>
          <button type="button" id="check-key" class="link">check</button></span>
        <input type="password" id="api-key" autocomplete="off" />
      </label>
      <label>
        <span>Model</span>
        <input type="text" id="model" list="model-list" spellcheck="false" />
        <datalist id="model-list"></datalist>
      </label>
    </div>
    <p id="key-check" hidden></p>
  </div>

  <div class="actions">
    <button id="start" class="primary" disabled>Start labeling</button>
    <button id="stop" class="ghost" hidden>Stop</button>
    <span id="progress" class="muted"></span>
  </div>
</section>

<section class="panel output" id="output" hidden>
  <div class="output-head">
    <div>
      <h2>Labeled Output</h2>
      <p class="muted" id="counts"></p>
    </div>
    <div class="output-tools">
      <input type="search" id="search" placeholder="Search feedback…" />
      <div class="filters" id="filters">
        <button data-filter="all" class="on">All</button>
        <button data-filter="completed">Completed</button>
        <button data-filter="failed">Failed</button>
        <button data-filter="edited">Manually Edited</button>
        <button data-filter="partial" id="filter-partial" hidden>Partial Fit</button>
        <button data-filter="forced" id="filter-forced" hidden>Forced Fallback</button>
      </div>
      <button id="retry" class="ghost" disabled>Retry Failed</button>
      <button id="download-reasons" class="ghost" hidden>Download Reasons</button>
      <button id="download-xlsx" class="ghost" hidden>Download XLSX</button>
      <button id="download" class="primary">Download CSV</button>
    </div>
  </div>
  <p class="muted legend">
    Click any cell to toggle <b>v</b> · hover or click a code header for its full Codebook guidance ·
    <span id="legend-forced" hidden><b class="forced-key">v</b> = forced fallback, nothing in that dimension applied · </span>
    <span id="legend-reason" hidden>hover a cell for the model's reason · </span>
    <a href="#" id="download-flat">download with a flat header instead</a>
  </p>
  <div id="sheet"></div>
</section>
`;

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const startButton = el<HTMLButtonElement>('start');
const stopButton = el<HTMLButtonElement>('stop');
const retryButton = el<HTMLButtonElement>('retry');
const outputSection = el<HTMLElement>('output');

mountSpreadsheet(el('sheet'));

// ── Mode tabs ───────────────────────────────────────────────────

const MODE_META: Record<
  LabelMode,
  { desc: (rows: number, codes: number) => string; explainer: string }
> = {
  v1: {
    desc: () =>
      'One request per row — the model sees every code at once and returns all that apply.',
    explainer:
      "Sent verbatim with every row. The row's feedback goes in a separate user message. Edit it here to change how every row is labeled.",
  },
  v2: {
    desc: (rows, codes) =>
      `One true/false request per code per row — nothing can be skipped.` +
      (rows && codes ? ` ${rows} rows × ${codes} codes = ${(rows * codes).toLocaleString()} checks.` : ''),
    explainer:
      'Template for each per-code check: {{CODE}} is replaced with one code’s definition, and the LLM answers {"applies": true/false} for that code alone. Sent once per code per row.',
  },
  v3: {
    desc: (rows) => {
      const dims = store.dimensions.length;
      return (
        `One request per dimension per row, and every dimension must mark at least one code (its "Other" as fallback).` +
        (rows && dims ? ` ${rows} rows × ${dims} dimensions = ${(rows * dims).toLocaleString()} checks.` : '')
      );
    },
    explainer:
      'Template for each per-dimension check: {{DIMENSION}} is replaced with one dimension’s codes, and the LLM returns every code of that dimension that applies — at least one. Sent once per dimension per row.',
  },
};

function syncModeTabs(): void {
  const mode = store.labelMode;
  for (const button of el('mode-tabs').querySelectorAll('button')) {
    button.classList.toggle('on', button.dataset.mode === mode);
  }
  el('mode-desc').textContent = MODE_META[mode].desc(store.rows.length, store.codebook.length);
  el('prompt-explainer').textContent = MODE_META[mode].explainer;

  // V3's at-least-one rule leans on every dimension having an "Other" code as
  // its no-fit fallback. A codebook where some dimension lacks one would force
  // the model to either stretch a specific code or fail the check — surface
  // that before a run, not during it.
  const warning = el('mode-warning');
  const missingOther =
    mode === 'v3'
      ? store.dimensions.filter((d) => !d.codes.some((c) => /other/i.test(c.name)))
      : [];
  warning.hidden = missingOther.length === 0;
  warning.textContent = missingOther.length
    ? `Warning: ${missingOther.map((d) => d.label).join(', ')} ${missingOther.length > 1 ? 'have' : 'has'} no "Other" code. V3 requires at least one code per dimension, so feedback that fits nothing there will either get a stretched label or fail the check. Add an Other code to the Codebook, or use V1/V2 for this file.`
    : '';
}

el('mode-tabs').addEventListener('click', (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-mode]');
  if (!button || button.disabled || button.dataset.mode === store.labelMode) return;
  setLabelMode(button.dataset.mode as LabelMode);
  syncModeTabs();
  promptInput.value = effectivePrompt();
  refreshPrompt();
  refreshChrome();
});

// ── System prompt editor (mode-aware) ───────────────────────────

const promptInput = el<HTMLTextAreaElement>('prompt-text');
const applyPromptButton = el<HTMLButtonElement>('apply-prompt');
const resetPromptButton = el<HTMLButtonElement>('reset-prompt');
const copyPromptButton = el<HTMLButtonElement>('copy-prompt');

const defaultPrompt = () =>
  store.labelMode === 'v1'
    ? buildSystemPrompt(store.codebook)
    : store.labelMode === 'v2'
      ? buildV2Template()
      : buildV3Template();
const effectivePrompt = () =>
  store.labelMode === 'v1'
    ? effectiveSystemPrompt()
    : store.labelMode === 'v2'
      ? effectiveV2Template()
      : effectiveV3Template();
const currentOverride = () =>
  store.labelMode === 'v1'
    ? store.systemPromptOverride
    : store.labelMode === 'v2'
      ? store.v2TemplateOverride
      : store.v3TemplateOverride;
const setOverride = (value: string | null) =>
  store.labelMode === 'v1'
    ? setSystemPromptOverride(value)
    : store.labelMode === 'v2'
      ? setV2TemplateOverride(value)
      : setV3TemplateOverride(value);

/**
 * Guardrails whose loss does not error — it quietly degrades the labelling
 * (V1 back to single-choice; V2 checks without isolation, or with no place to
 * put the code). So an edit that drops them warns rather than blocks.
 */
const REQUIRED_RULES: Record<LabelMode, Array<{ needle: string; label: string; harm: string }>> = {
  v1: [
    {
      needle: 'MULTI-LABEL CLASSIFICATION, NOT A CHOICE',
      label: 'the multi-label rule',
      harm: 'The model may return only one code per row instead of every code that applies.',
    },
    {
      needle: 'SAME DIMENSION OR CATEGORY MAY APPLY AT ONCE',
      label: 'the same-dimension rule',
      harm: 'The model may return only one code per row instead of every code that applies.',
    },
  ],
  v2: [
    {
      needle: CODE_PLACEHOLDER,
      label: 'the {{CODE}} placeholder',
      harm: 'Without it the code definition is appended at the end instead of where you intended.',
    },
    {
      needle: 'JUDGE ONLY THIS CODE',
      label: 'the isolation rule',
      harm: 'The model may slip back into "another code fits better, so false here" reasoning.',
    },
  ],
  v3: [
    {
      needle: DIMENSION_PLACEHOLDER,
      label: 'the {{DIMENSION}} placeholder',
      harm: 'Without it the dimension’s codes are appended at the end instead of where you intended.',
    },
    {
      needle: 'AT LEAST ONE CODE IS REQUIRED',
      label: 'the at-least-one rule',
      harm: 'The model may return empty dimensions, which V3 then reports as failed checks.',
    },
    {
      needle: 'MULTI-LABEL WITHIN THE DIMENSION',
      label: 'the multi-label rule',
      harm: 'The model may return only one code per dimension instead of every code that applies.',
    },
  ],
};

/** Repaints the meta line, warning banner and button states. */
function refreshPrompt(): void {
  const draft = promptInput.value;
  const dirty = draft !== effectivePrompt();
  const overridden = currentOverride() !== null;

  applyPromptButton.disabled = !dirty;
  resetPromptButton.disabled = !overridden && !dirty;

  // Only the override flag survives here: it is the one thing worth seeing
  // while the section is collapsed, since it changes what every row is sent.
  el('prompt-meta').textContent = overridden ? 'edited' : '';

  el('prompt-state').textContent = dirty
    ? 'Unsaved changes — not used until you apply.'
    : overridden
      ? 'Using your edited prompt.'
      : store.labelMode === 'v1'
        ? 'Using the Codebook default.'
        : 'Using the default template.';

  const missing = REQUIRED_RULES[store.labelMode].filter((r) => !draft.includes(r.needle));
  const warning = el('prompt-warning');
  warning.hidden = missing.length === 0;
  warning.textContent = missing.length
    ? `Warning: ${missing.map((m) => m.label).join(' and ')} ${missing.length > 1 ? 'are' : 'is'} no longer in the prompt. ${missing[0].harm}`
    : '';
}

promptInput.addEventListener('input', refreshPrompt);

applyPromptButton.addEventListener('click', () => {
  // Matching the generated prompt exactly means there is no override to keep.
  const draft = promptInput.value;
  setOverride(draft === defaultPrompt() ? null : draft);
  refreshPrompt();
});

resetPromptButton.addEventListener('click', () => {
  setOverride(null);
  promptInput.value = defaultPrompt();
  refreshPrompt();
});

copyPromptButton.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(promptInput.value);
    copyPromptButton.textContent = 'Copied';
  } catch {
    copyPromptButton.textContent = 'Copy failed';
  }
  setTimeout(() => (copyPromptButton.textContent = 'Copy'), 1800);
});

// ── Codebook ────────────────────────────────────────────────────

// Loaded silently — it only needs surfacing when it fails, since nothing
// downstream can work without it.
loadCodebook()
  .then(({ entries, dimensions, duplicates }) => {
    setCodebook(entries, dimensions);
    promptInput.value = effectivePrompt();
    refreshPrompt();
    syncModeTabs();

    // A duplicated id costs a code its column entirely — loud, not silent.
    if (duplicates.length > 0) {
      const banner = el('codebook-error');
      banner.hidden = false;
      banner.textContent =
        `Codebook.xlsx reuses ${duplicates.length === 1 ? 'a code id' : 'code ids'}: ` +
        duplicates
          .map((d) => `"${d.code}" is both "${d.kept}" and "${d.dropped}" — "${d.dropped}" was dropped`)
          .join('; ') +
        '. Give it a unique id in the Codebook to get its column back.';
    }
  })
  .catch((error: Error) => {
    setCodebookError(error.message);
    const banner = el('codebook-error');
    banner.hidden = false;
    banner.textContent = `Could not load /Codebook.xlsx — labeling is unavailable. ${error.message}`;
  });

// ── Dataset ─────────────────────────────────────────────────────

const SUPPORTED = /\.(xlsx|xls|csv|tsv|txt)$/i;
const dropZone = el<HTMLLabelElement>('file-drop');

async function loadDatasetFile(file: File): Promise<void> {
  const status = el('file-status');
  status.classList.remove('error');

  if (!SUPPORTED.test(file.name)) {
    status.textContent = `"${file.name}" is not a spreadsheet — expected .xlsx, .xls, .csv or .tsv.`;
    status.classList.add('error');
    return;
  }

  status.textContent = 'Reading…';
  try {
    // Always match against the WHOLE Codebook: store.codebook is narrowed to
    // whatever the last upload contained, so parsing against it would make the
    // narrowing permanent — a full file after a partial one would stay partial.
    const dataset = await parseDatasetFile(file, store.fullCodebook);
    setDataset(
      dataset.columns,
      dataset.textColumn,
      dataset.rows,
      file.name,
      dataset.unknownLabelColumns,
      dataset.presentCodes,
      dataset.source
    );
    el('file-label').textContent = file.name;

    // The prompt is built from the codes in play, which the upload just changed.
    promptInput.value = effectivePrompt();
    refreshPrompt();

    // Row and column counts already sit in the Labeled Output header, and the
    // sheet itself shows which dimensions are present — only the coded column
    // is invisible, and a wrong guess there would silently ruin the run.
    const notes = [`Coding the <b>${dataset.textColumn}</b> column.`];
    if (dataset.unknownLabelColumns.length > 0) {
      notes.push(
        `Ignored ${dataset.unknownLabelColumns.length} label column(s) not in the Codebook: ${dataset.unknownLabelColumns.join(', ')}. The Codebook's codes are used instead.`
      );
    }
    status.innerHTML = notes.join('<br>');
  } catch (error) {
    status.textContent = `Could not read the file: ${(error as Error).message}`;
    status.classList.add('error');
  }
}

el<HTMLInputElement>('file-input').addEventListener('change', (event) => {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (file) void loadDatasetFile(file);
});

// Drag and drop. The dragenter/dragleave pair is depth-counted because those
// events also fire when the pointer crosses the zone's own child elements,
// which would otherwise clear the highlight while still inside it.
let dragDepth = 0;

const setDragging = (on: boolean) => dropZone.classList.toggle('dragging', on);

dropZone.addEventListener('dragenter', (event) => {
  event.preventDefault();
  dragDepth++;
  setDragging(true);
});

dropZone.addEventListener('dragover', (event) => {
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
});

dropZone.addEventListener('dragleave', (event) => {
  event.preventDefault();
  if (--dragDepth <= 0) {
    dragDepth = 0;
    setDragging(false);
  }
});

dropZone.addEventListener('drop', (event) => {
  event.preventDefault();
  dragDepth = 0;
  setDragging(false);
  const file = event.dataTransfer?.files?.[0];
  if (file) void loadDatasetFile(file);
});

// Without this the browser navigates away and opens a file dropped anywhere
// else on the page, silently losing whatever was on screen.
for (const type of ['dragover', 'drop'] as const) {
  window.addEventListener(type, (event) => {
    if (!(event.target as HTMLElement)?.closest('#file-drop')) event.preventDefault();
  });
}

// ── Config ──────────────────────────────────────────────────────

const providerSelect = el<HTMLSelectElement>('provider');
const apiKeyInput = el<HTMLInputElement>('api-key');
const modelInput = el<HTMLInputElement>('model');
const modelList = el<HTMLDataListElement>('model-list');

/** Repaints the provider-dependent fields after a provider switch. */
function syncProviderFields(suggestions?: string[]): void {
  const { provider } = store.llmConfig;
  const meta = PROVIDERS[provider];

  el('key-check').hidden = true;
  providerSelect.value = provider;
  apiKeyInput.placeholder = meta.keyPlaceholder;
  apiKeyInput.value = activeKey(store.llmConfig);
  modelInput.value = activeModel(store.llmConfig);
  el('key-label').textContent = `${meta.label} API key`;

  modelList.innerHTML = (suggestions ?? meta.models)
    .map((id) => `<option value="${id}"></option>`)
    .join('');
}

providerSelect.addEventListener('change', () => {
  setConfig({ provider: providerSelect.value as LLMProvider });
  syncProviderFields();
});

apiKeyInput.addEventListener('input', () => {
  el('key-check').hidden = true;
  setConfig({
    apiKeys: { ...store.llmConfig.apiKeys, [store.llmConfig.provider]: apiKeyInput.value.trim() },
  });
});

// `input` as well as `change`: `change` alone only fires on blur, so typing a
// model and pressing Start straight away would have silently run the old one.
for (const event of ['input', 'change'] as const) {
  modelInput.addEventListener(event, () => {
    el('key-check').hidden = true;
    setConfig({
      models: { ...store.llmConfig.models, [store.llmConfig.provider]: modelInput.value.trim() },
    });
  });
}

// Verifies the key and that the chosen model is reachable, before a wrong
// value fails identically on every row.
const checkButton = el<HTMLButtonElement>('check-key');
checkButton.addEventListener('click', async () => {
  const banner = el('key-check');
  checkButton.disabled = true;
  checkButton.textContent = 'checking…';
  banner.hidden = false;
  banner.className = 'muted';
  banner.textContent = 'Checking…';

  const result = await verifyKey(store.llmConfig);
  banner.textContent = result.message;
  banner.className = result.ok && result.modelAvailable ? 'ok' : result.ok ? 'warn' : 'error';

  // The check already fetched the real list — use it for the model
  // suggestions rather than the curated defaults.
  if (result.models) {
    modelList.innerHTML = result.models.map((id) => `<option value="${id}"></option>`).join('');
  }

  checkButton.disabled = false;
  checkButton.textContent = 'check';
});

syncProviderFields();


// ── Running ─────────────────────────────────────────────────────

async function start(rows = store.rows): Promise<void> {
  try {
    if (store.labelMode === 'v2') await runLabelingV2(rows);
    else if (store.labelMode === 'v3') await runLabelingV3(rows);
    else await runLabeling(rows);
  } catch (error) {
    alert((error as Error).message);
  }
}

startButton.addEventListener('click', () => void start());
stopButton.addEventListener('click', () => {
  stopLabeling();
  stopLabelingV2();
  stopLabelingV3();
});
retryButton.addEventListener('click', () =>
  void start(store.rows.filter((r) => r.status === 'failed'))
);

// ── Filters and search ──────────────────────────────────────────

el('search').addEventListener('input', (event) => {
  setSearch((event.target as HTMLInputElement).value);
});

el('filters').addEventListener('click', (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-filter]');
  if (!button) return;
  for (const other of el('filters').querySelectorAll('button')) other.classList.remove('on');
  button.classList.add('on');
  setFilter(button.dataset.filter as FilterMode);
});

// ── Download ────────────────────────────────────────────────────

function saveBlob(blob: Blob, suffix: string, extension: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const base = (store.fileName ?? 'output').replace(/\.[^.]+$/, '');
  link.href = url;
  link.download = `${base}_${suffix}.${extension}`;
  link.click();
  URL.revokeObjectURL(url);
}

function saveCsv(csv: string, suffix: string): void {
  saveBlob(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }), suffix, 'csv');
}

function download(grouped: boolean): void {
  saveCsv(buildCsv(store.originalColumns, store.codebook, store.rows, grouped), 'labeled');
}

el('download').addEventListener('click', () => download(true));

// The CSV cannot carry colour, so the review state (borderline / forced /
// hand-edited) is only visible in this workbook.
const xlsxButton = el<HTMLButtonElement>('download-xlsx');
xlsxButton.addEventListener('click', async () => {
  xlsxButton.disabled = true;
  const original = xlsxButton.textContent;
  xlsxButton.textContent = 'Building…';
  try {
    const blob = await buildLabeledWorkbook(
      store.originalColumns,
      store.codebook,
      store.dimensions,
      store.rows,
      store.datasetSource
    );
    saveBlob(blob, 'labeled', 'xlsx');
  } catch (error) {
    alert(`Could not build the workbook: ${(error as Error).message}`);
  } finally {
    xlsxButton.disabled = false;
    xlsxButton.textContent = original;
  }
});
el('download-reasons').addEventListener('click', () =>
  saveCsv(
    buildReasonsCsv(store.originalColumns, store.dimensions, store.rows),
    'reasons'
  )
);
el('download-flat').addEventListener('click', (event) => {
  event.preventDefault();
  download(false);
});

// ── Store subscription ──────────────────────────────────────────

subscribe((event) => {
  switch (event.type) {
    case 'dataset':
      outputSection.hidden = false;
      renderSpreadsheet();
      syncModeTabs(); // the V2 description quotes rows × codes
      break;
    case 'row':
      updateRow(event.index);
      break;
    case 'view':
      renderBody();
      break;
  }
  refreshChrome();
});

function refreshChrome(): void {
  const counts = progress();
  const ready = store.codebook.length > 0 && store.rows.length > 0;

  startButton.disabled = !ready || store.isLabeling || !activeKey(store.llmConfig);
  startButton.textContent =
    (counts.completed > 0 ? 'Re-label all rows' : 'Start labeling') +
    (store.labelMode === 'v2' ? ' (per-code)' : store.labelMode === 'v3' ? ' (per-dimension)' : '');
  stopButton.hidden = !isRunning() && !isRunningV2() && !isRunningV3();
  retryButton.disabled = counts.failed === 0 || store.isLabeling;

  const sub = isRunningV2() ? v2Progress() : isRunningV3() ? v3Progress() : null;
  const checks = sub
    ? ` · ${sub.done.toLocaleString()} of ${sub.total.toLocaleString()} checks`
    : '';
  el('progress').textContent = store.isLabeling
    ? `${counts.completed} of ${counts.total} rows${checks} · ${counts.processing} in flight${counts.failed ? ` · ${counts.failed} failed` : ''}`
    : counts.completed > 0
      ? `${counts.completed} of ${counts.total} labeled${counts.failed ? ` · ${counts.failed} failed` : ''}`
      : '';

  // These filters and legend keys only mean anything once V3 has produced
  // some, so they stay out of the way until then.
  el('filter-partial').hidden = counts.partial === 0;
  el('filter-forced').hidden = counts.forced === 0;
  el('legend-forced').hidden = counts.forced === 0;

  // Reasons only exist once V3 has run, so both the export and the hover hint
  // stay hidden until there is something to read.
  const hasReasons = store.rows.some((r) => Object.keys(r.reasons).length > 0);
  el('download-reasons').hidden = !hasReasons;
  el('legend-reason').hidden = !hasReasons;
  el('download-xlsx').hidden = store.rows.length === 0;

  if (store.rows.length > 0) {
    const columns = store.originalColumns.length + store.codebook.length;
    el('counts').textContent =
      `${store.rows.length} rows · ${columns} columns` +
      (counts.edited ? ` · ${counts.edited} manually edited` : '') +
      (counts.partial ? ` · ${counts.partial} partial fit` : '') +
      (counts.forced ? ` · ${counts.forced} forced fallback` : '');
  }
}

refreshChrome();
