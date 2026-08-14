import Anthropic from '@anthropic-ai/sdk';
import { GoogleGenAI } from '@google/genai';
import OpenAI from 'openai';
import type { CodebookDimension, CodebookEntry, LLMConfig, LLMProvider } from '../types';

/**
 * Multi-label classification of one feedback against the whole Codebook.
 *
 * All providers are driven the same way: a JSON schema pins the response to
 * `{ codes: string[] }` with the code IDs as an enum, so there is no prose to
 * parse and a hallucinated ID cannot even be emitted.
 *
 * The system prompt — every code's full Codebook guidance — is identical for every
 * row, so on Anthropic it is marked cacheable and re-read at ~10% of input
 * cost. OpenAI caches long shared prefixes automatically.
 */

export const PROVIDERS: Record<
  LLMProvider,
  { label: string; keyPlaceholder: string; defaultModel: string; models: string[] }
> = {
  anthropic: {
    label: 'Anthropic',
    keyPlaceholder: 'sk-ant-…',
    defaultModel: 'claude-sonnet-5',
    models: ['claude-opus-5', 'claude-sonnet-5', 'claude-haiku-4-5'],
  },
  gemini: {
    label: 'Google Gemini',
    keyPlaceholder: 'AIza…',
    defaultModel: 'gemini-3.6-flash',
    models: ['gemini-3.6-flash', 'gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.5-flash-lite'],
  },
  openai: {
    label: 'OpenAI',
    keyPlaceholder: 'sk-…',
    defaultModel: 'gpt-5.6-terra',
    models: ['gpt-5.6-luna', 'gpt-5.6', 'gpt-5.6-sol', 'gpt-5.6-terra'],
  },
};

/** Anthropic models that accept `output_config.effort`. */
const ANTHROPIC_EFFORT = new Set(['claude-opus-5', 'claude-sonnet-5']);

export function defaultConfig(): LLMConfig {
  return {
    provider: 'openai',
    apiKeys: { anthropic: '', gemini: '', openai: '' },
    models: {
      anthropic: PROVIDERS.anthropic.defaultModel,
      gemini: PROVIDERS.gemini.defaultModel,
      openai: PROVIDERS.openai.defaultModel,
    },
    concurrency: 4,
  };
}

export function activeKey(config: LLMConfig): string {
  return config.apiKeys[config.provider] ?? '';
}

export function activeModel(config: LLMConfig): string {
  return config.models[config.provider] || PROVIDERS[config.provider].defaultModel;
}

// ── Prompt ──────────────────────────────────────────────────────

/**
 * What each dimension is *asking*, keyed by its number in the Codebook.
 *
 * The Codebook names its dimensions but does not gloss them, and a label alone
 * ("Monitoring Strategy") does not say what question the dimension
 * poses. Supplying it lets codes be judged against their dimension's purpose
 * instead of by name association.
 */
const DIMENSION_DESCRIPTIONS: Record<number, string> = {
  1: 'Identifies the focal entity or unit that the feedback observes: an individual agent, distinguishable agents, the team, or the task environment.',
  2: 'Identifies the concrete behavior, interaction, work allocation, environment use, or task performance being observed.',
  3: 'Identifies how the observer organizes attention: around selected agents, the overall process, a salient event, or an explicit change over time.',
  4: 'Identifies how the observer interprets behavior through evaluation, inference about an underlying state, or causal explanation.',
  5: 'Identifies the rhetorical form of the feedback: description, praise, criticism, suggestion, counterfactual, or another feedback type.',
  6: 'Identifies difficulties the observer experiences while allocating attention, understanding behavior, evaluating without a reference, or parsing visual complexity.',
  7: 'Identifies design implications for agent transparency, task progress and efficiency, information presentation, or another system improvement.',
};

export function dimensionDescription(dimensionNumber: number): string {
  return DIMENSION_DESCRIPTIONS[dimensionNumber] ?? '';
}

/** The "## Dimensions" section: every dimension, its label and its purpose. */
function buildDimensionsSection(codebook: CodebookEntry[]): string {
  const seen = new Map<number, string>();
  for (const entry of codebook) {
    if (!seen.has(entry.dimensionNumber)) seen.set(entry.dimensionNumber, entry.dimensionLabel);
  }
  return [...seen.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([number, label]) => {
      const description = dimensionDescription(number);
      return description ? `**${label}**\n${description}` : `**${label}**`;
    })
    .join('\n\n');
}

/**
 * One code's complete guidance, used identically by the V1, V2 and V3 prompts —
 * generated from Codebook.xlsx, so editing the xlsx is what changes what the
 * model reads.
 */
export function buildCodeBlock(entry: CodebookEntry): string {
  const lines = [
    `### ${entry.code}${entry.name ? ` ${entry.name}` : ''}`,
    `Dimension: ${entry.dimensionLabel}`,
  ];
  if (entry.category) lines.push(`Category: ${entry.category}`);
  lines.push(
    `Operational description: ${entry.description || '(no operational description given)'}`
  );
  if (entry.includeWhen) lines.push(`Include when / positive test: ${entry.includeWhen}`);
  if (entry.excludeWhen) lines.push(`Exclude / closest contrast: ${entry.excludeWhen}`);
  if (entry.example) lines.push(`Human-gold examples:\n${entry.example}`);
  return lines.join('\n');
}

/** Builds the V1 system prompt: the labelling rules plus every code's definition. */
export function buildSystemPrompt(codebook: CodebookEntry[]): string {
  const codes = codebook.map(buildCodeBlock).join('\n\n');
  const dimensionCount = new Set(codebook.map((c) => c.dimensionNumber)).size;

  return `You are a qualitative research coding assistant. You label participant feedback about the behaviour of a team of simulated robots.

## Your task

You will be given ONE participant feedback. Evaluate it against EVERY code below, INDEPENDENTLY, and return every code that applies.

For each code, ask exactly this question:

  "Does this feedback satisfy this code's operational definition and positive test without violating its exclusion rule?"

If yes, include the code. If no, leave it out.

## Rules — these are absolute

1. THIS IS MULTI-LABEL CLASSIFICATION, NOT A CHOICE.
   Do not pick one code. Do not pick a best match. Do not pick a top-1.
   There is no limit on how many codes may apply — 0, 1, or all ${codebook.length}.

2. MULTIPLE CODES FROM THE SAME DIMENSION OR CATEGORY MAY APPLY AT ONCE.
   You are NOT choosing one code per dimension and NOT one per category. If a
   feedback satisfies the definitions of two codes in the same dimension, return both.
   Evaluating each code independently is the whole point — never let one code
   winning inside a group exclude its siblings.

3. THE CODEBOOK GUIDANCE IS THE SOURCE OF TRUTH, in this priority order:
     a. the Operational description;
     b. the Include when / positive test;
     c. the Exclude / closest contrast;
     d. the Human-gold examples;
     e. general semantic reasoning.
   Do not decide from the code name alone. Do not apply a code merely because
   the feedback shares wording with an example — the meaning must satisfy the
   operational definition and inclusion/exclusion criteria.

4. DO NOT FORCE A LABEL. If no codebook definition is satisfied, return an empty array.
   Never add a code just to avoid returning nothing, and never add an "Other"
   code as a catch-all unless its own Codebook guidance is genuinely satisfied.

5. Judge the feedback against the meaning of all codebook guidance, regardless
   of the language used by either the feedback or codebook.

## Dimensions

The codebook is organized into ${dimensionCount} dimensions. Each captures a different
aspect of the feedback, so evaluate all ${dimensionCount} independently. A single feedback
may receive codes across several dimensions, and several codes within the same
dimension when their Codebook guidance is independently satisfied.

${buildDimensionsSection(codebook)}

## Codes

${codes}

Return only the code IDs (e.g. "1.1.1", "2.4.1"), exactly as written above.`;
}

function userPrompt(feedback: string): string {
  return `Evaluate this feedback against every code and return all that apply.\n\nFeedback:\n"""\n${feedback}\n"""`;
}

// ── V2: one true/false LLM judgement per code ───────────────────

export const CODE_PLACEHOLDER = '{{CODE}}';

/**
 * The V2 template. `{{CODE}}` is replaced with a single code's guidance, so
 * each of the codebook's codes gets its own independent LLM judgement.
 *
 * Rule 1 is the important one: without it the model tends to slip back into
 * best-match thinking ("2.1 fits better, so false here"), which would rebuild
 * exactly the exclusive-choice behaviour V2 exists to avoid.
 */
export function buildV2Template(): string {
  return `You are a qualitative research coding assistant. You will be shown ONE code from a codebook and ONE participant feedback about the behaviour of a team of simulated robots.

Decide whether this feedback satisfies this code's operational definition and positive test without violating its exclusion rule.

## Rules — these are absolute

1. JUDGE ONLY THIS CODE, IN ISOLATION. Other codes exist, but they are not your
   concern. Never reason "another code fits this feedback better, so false
   here" — codes are not exclusive, and many codes can be true for the same
   feedback. The only question is whether THIS code's Codebook guidance is satisfied.

2. THE CODEBOOK GUIDANCE IS THE SOURCE OF TRUTH, in this priority order:
     a. the Operational description;
     b. the Include when / positive test;
     c. the Exclude / closest contrast;
     d. the Human-gold examples;
     e. general semantic reasoning.
   Do not decide from the code name alone. Do not answer true merely because
   the feedback shares wording with an example — the meaning must satisfy the
   operational definition and inclusion/exclusion criteria.

3. DO NOT STRETCH. Answer true only when the Codebook guidance is genuinely
   satisfied, and false when it is not. Never answer true "to be safe", and
   never answer false just because another code might fit when this code's
   own conditions are met.

4. Judge the feedback against the meaning of all Codebook guidance, regardless
   of the language used by either the feedback or codebook.

## The code to evaluate

${CODE_PLACEHOLDER}`;
}

/** Fills the template with one code's complete guidance. */
export function renderV2Prompt(template: string, entry: CodebookEntry): string {
  const purpose = dimensionDescription(entry.dimensionNumber);
  // The code's own dimension is the frame its guidance is written inside,
  // so say what that dimension is asking before showing the code.
  const block = purpose
    ? `Dimension purpose — ${entry.dimensionLabel}: ${purpose}\n\n${buildCodeBlock(entry)}`
    : buildCodeBlock(entry);
  return template.includes(CODE_PLACEHOLDER)
    ? template.replaceAll(CODE_PLACEHOLDER, block)
    : `${template}\n\n## The code to evaluate\n\n${block}`;
}

function v2UserPrompt(feedback: string): string {
  return `Does this feedback satisfy the code's full Codebook guidance? Answer with the JSON only.\n\nFeedback:\n"""\n${feedback}\n"""`;
}

const V2_SCHEMA = {
  type: 'object',
  properties: {
    applies: {
      type: 'boolean',
      description: "true if the feedback satisfies this code's full Codebook guidance, else false.",
    },
  },
  required: ['applies'],
  additionalProperties: false,
};

function schemaFor(validCodes: string[]) {
  return {
    type: 'object',
    properties: {
      codes: {
        type: 'array',
        description:
          'Every code whose full Codebook guidance this feedback satisfies. May be empty. May contain multiple codes from the same dimension.',
        items: { type: 'string', enum: validCodes },
      },
    },
    required: ['codes'],
    additionalProperties: false,
  };
}

// ── Clients ─────────────────────────────────────────────────────

const clients = new Map<string, Anthropic | GoogleGenAI | OpenAI>();

function clientFor(provider: LLMProvider, apiKey: string): Anthropic | GoogleGenAI | OpenAI {
  const cacheKey = `${provider}:${apiKey}`;
  let client = clients.get(cacheKey);
  if (!client) {
    client = provider === 'anthropic'
      ? new Anthropic({ apiKey, dangerouslyAllowBrowser: true })
      : provider === 'gemini'
        ? new GoogleGenAI({ apiKey })
        : // OpenAI sends no CORS headers on its POST endpoints, so calls go
          // through the dev server's /openai proxy (see vite.config.ts).
          new OpenAI({
            apiKey,
            baseURL: `${location.origin}/openai/v1`,
            dangerouslyAllowBrowser: true,
          });
    clients.clear();
    clients.set(cacheKey, client);
  }
  return client;
}

// ── Labelling ───────────────────────────────────────────────────

export interface LabelRequest {
  feedback: string;
  systemPrompt: string;
  config: LLMConfig;
  validCodes: Set<string>;
  signal?: AbortSignal;
}

/**
 * Labels one feedback. Returns the matching code IDs, filtered to the Codebook
 * so nothing unexpected can reach the spreadsheet.
 */
export async function labelFeedback(request: LabelRequest): Promise<string[]> {
  const codes =
    request.config.provider === 'anthropic'
      ? await labelWithAnthropic(request)
      : request.config.provider === 'gemini'
        ? parseCodes(
            await generateWithGemini(
              request.config,
              request.systemPrompt,
              userPrompt(request.feedback),
              schemaFor([...request.validCodes]),
              8000,
              request.signal
            )
          )
        : await labelWithOpenAI(request);
  return codes.filter((code) => request.validCodes.has(code));
}

async function generateWithGemini(
  config: LLMConfig,
  systemPrompt: string,
  prompt: string,
  schema: object,
  maxOutputTokens: number,
  signal?: AbortSignal
): Promise<string> {
  const client = clientFor('gemini', activeKey(config)) as GoogleGenAI;
  const response = await client.models.generateContent({
    model: activeModel(config),
    contents: prompt,
    config: {
      systemInstruction: systemPrompt,
      responseMimeType: 'application/json',
      responseJsonSchema: schema,
      maxOutputTokens,
      abortSignal: signal,
    },
  });
  if (!response.text) throw new Error('Gemini returned no text response.');
  return response.text;
}

async function labelWithAnthropic({
  feedback,
  systemPrompt,
  config,
  validCodes,
  signal,
}: LabelRequest): Promise<string[]> {
  const model = activeModel(config);
  const client = clientFor('anthropic', activeKey(config)) as Anthropic;

  const response = await client.messages.create(
    {
      model,
      max_tokens: 8000,
      system: [
        {
          type: 'text',
          text: systemPrompt,
          // Identical for every row — cached once, re-read for the rest.
          cache_control: { type: 'ephemeral' },
        },
      ],
      output_config: {
        ...(ANTHROPIC_EFFORT.has(model) ? { effort: 'low' as const } : {}),
        format: { type: 'json_schema' as const, schema: schemaFor([...validCodes]) },
      },
      messages: [{ role: 'user', content: userPrompt(feedback) }],
    },
    { signal }
  );

  if (response.stop_reason === 'refusal') {
    throw new Error('The model declined to label this feedback.');
  }
  if (response.stop_reason === 'max_tokens') {
    throw new Error('Response was cut off before the codes were returned.');
  }

  return parseCodes(response.content.find((b) => b.type === 'text')?.text ?? '');
}

async function labelWithOpenAI({
  feedback,
  systemPrompt,
  config,
  validCodes,
  signal,
}: LabelRequest): Promise<string[]> {
  const client = clientFor('openai', activeKey(config)) as OpenAI;

  const response = await client.responses.create(
    {
      model: activeModel(config),
      max_output_tokens: 8000,
      instructions: systemPrompt,
      input: userPrompt(feedback),
      text: {
        format: {
          type: 'json_schema',
          name: 'codebook_labels',
          strict: true,
          schema: schemaFor([...validCodes]),
        },
      },
    },
    { signal }
  );

  if (response.status === 'incomplete') {
    throw new Error(
      `Response was cut off (${response.incomplete_details?.reason ?? 'unknown reason'}).`
    );
  }

  for (const item of response.output) {
    if (item.type !== 'message') continue;
    for (const part of item.content) {
      if (part.type === 'refusal') throw new Error(`The model declined: ${part.refusal}`);
    }
  }

  return parseCodes(response.output_text ?? '');
}

// ── V3: one call per dimension, at least one code required ──────

export const DIMENSION_PLACEHOLDER = '{{DIMENSION}}';

/**
 * The V3 template. `{{DIMENSION}}` is replaced with one dimension's codes, so
 * each dimension gets its own multi-label judgement — and, unlike V1/V2, an
 * empty answer is not allowed: every dimension has an "Other" code to catch
 * feedback that fits nothing specific.
 */
export function buildV3Template(): string {
  return `You are a qualitative research coding assistant. You will be shown ONE dimension of a codebook — its codes and their full guidance — and ONE participant feedback about the behaviour of a team of simulated robots.

Select every code in this dimension whose operational definition and positive test the feedback satisfies without violating its exclusion rule.

## Rules — these are absolute

1. JUDGE ONLY THIS DIMENSION. Other dimensions exist, but they are not your
   concern. Never reason about codes outside the list below.

2. MULTI-LABEL WITHIN THE DIMENSION. Evaluate each code below INDEPENDENTLY
   and return every code whose Codebook guidance is satisfied — never just the best
   match. Two or three codes from this dimension can all be true at once.

3. AT LEAST ONE CODE IS REQUIRED. Every feedback receives at least one code
   from this dimension. If no specific code's Codebook guidance is satisfied, select
   this dimension's "Other" code AND set "fallback" to true — that records
   honestly that nothing genuinely fit. Whenever at least one code genuinely
   applies, set "fallback" to false. Never use "Other" alongside a specific
   code as padding — it is only the fallback when nothing else applies.

4. THE CODEBOOK GUIDANCE IS THE SOURCE OF TRUTH, in this priority order:
     a. the Operational description;
     b. the Include when / positive test;
     c. the Exclude / closest contrast;
     d. the Human-gold examples;
     e. general semantic reasoning.
   Do not decide from the code name alone. Do not apply a code merely because
   the feedback shares wording with an example — the meaning must satisfy the
   operational definition and inclusion/exclusion criteria.

5. Judge the feedback against the meaning of all Codebook guidance, regardless
   of the language used by either the feedback or codebook.

6. FLAG BORDERLINE CALLS in "uncertain". List there any code you selected
   whose Codebook guidance you judged only partially satisfied, or that you were
   close to leaving out — and any code you left out that was close to being
   included. Leave it empty when every call was clear-cut. Do not use it as a
   hedge on confident selections; it marks the cases a human should review.

7. EXPLAIN YOUR SELECTION in "reason", in one or two sentences, in English.
   Name each code you selected and the specific part of its Codebook guidance that
   the feedback satisfies — quote the wording from the feedback that carries
   it. If you rejected a code that looks close, say in a clause why it fails
   its guidance. When "fallback" is true, say what the feedback is about
   and why no code's guidance covers it. Write the reason a second coder
   could check against the codebook, not a restatement of the feedback.

## The dimension to evaluate

${DIMENSION_PLACEHOLDER}

Return only the code IDs (e.g. "1.1.1", "2.4.1"), exactly as written above.`;
}

/** Fills the template with one dimension's codes. */
export function renderV3Prompt(template: string, dimension: CodebookDimension): string {
  const purpose = dimensionDescription(dimension.number);
  const block = [
    `## ${dimension.label}`,
    ...(purpose ? ['', purpose] : []),
    '',
    dimension.codes.map(buildCodeBlock).join('\n\n'),
  ].join('\n');
  return template.includes(DIMENSION_PLACEHOLDER)
    ? template.replaceAll(DIMENSION_PLACEHOLDER, block)
    : `${template}\n\n## The dimension to evaluate\n\n${block}`;
}

function v3UserPrompt(feedback: string): string {
  return `Select every code in this dimension that applies to this feedback — at least one.\n\nFeedback:\n"""\n${feedback}\n"""`;
}

function v3Schema(dimensionCodes: string[]) {
  return {
    type: 'object',
    properties: {
      codes: {
        type: 'array',
        description:
          "Every code in this dimension whose full Codebook guidance the feedback satisfies — at least one. Use the dimension's Other code only when nothing specific applies.",
        items: { type: 'string', enum: dimensionCodes },
      },
      fallback: {
        type: 'boolean',
        description:
          'true only when nothing in this dimension genuinely fit and the Other code was selected as the required fallback; false when at least one code truly applies.',
      },
      uncertain: {
        type: 'array',
        description:
          'Codes in this dimension whose call was borderline — selected on a partial fit, or left out only narrowly. Empty when every call was clear-cut.',
        items: { type: 'string', enum: dimensionCodes },
      },
      reason: {
        type: 'string',
        description:
          'One or two sentences in English justifying the selection against the full Codebook guidance, citing the wording in the feedback that satisfies it.',
      },
    },
    required: ['codes', 'fallback', 'uncertain', 'reason'],
    additionalProperties: false,
  };
}

export interface DimensionCheckRequest {
  feedback: string;
  /** The fully rendered per-dimension prompt. */
  systemPrompt: string;
  /** The codes belonging to this dimension — the only valid answers. */
  dimensionCodes: string[];
  config: LLMConfig;
  signal?: AbortSignal;
}

export interface DimensionResult {
  codes: string[];
  /** true when the model reported it only picked Other because nothing fit. */
  fallback: boolean;
  /** Codes the model flagged as borderline calls, worth a human's review. */
  uncertain: string[];
  /** The model's justification for this dimension's selection. */
  reason: string;
}

/**
 * V3: judges one dimension for one feedback. Resolves with the selected code
 * IDs; rejects when the model returns none, since V3's contract is that every
 * dimension marks at least one code (the caller's retry loop handles it).
 */
export async function checkDimension({
  feedback,
  systemPrompt,
  dimensionCodes,
  config,
  signal,
}: DimensionCheckRequest): Promise<DimensionResult> {
  const schema = v3Schema(dimensionCodes);
  let text: string;

  if (config.provider === 'anthropic') {
    const model = activeModel(config);
    const client = clientFor('anthropic', activeKey(config)) as Anthropic;
    const response = await client.messages.create(
      {
        model,
        max_tokens: 2000,
        system: [
          {
            type: 'text',
            text: systemPrompt,
            // One prompt per dimension, each reused across every row.
            cache_control: { type: 'ephemeral' },
          },
        ],
        output_config: {
          ...(ANTHROPIC_EFFORT.has(model) ? { effort: 'low' as const } : {}),
          format: { type: 'json_schema' as const, schema },
        },
        messages: [{ role: 'user', content: v3UserPrompt(feedback) }],
      },
      { signal }
    );
    if (response.stop_reason === 'refusal') {
      throw new Error('The model declined to judge this feedback.');
    }
    if (response.stop_reason === 'max_tokens') {
      throw new Error('Response was cut off before the codes were returned.');
    }
    text = response.content.find((b) => b.type === 'text')?.text ?? '';
  } else if (config.provider === 'gemini') {
    text = await generateWithGemini(
      config,
      systemPrompt,
      v3UserPrompt(feedback),
      schema,
      2000,
      signal
    );
  } else {
    const client = clientFor('openai', activeKey(config)) as OpenAI;
    const response = await client.responses.create(
      {
        model: activeModel(config),
        max_output_tokens: 2000,
        instructions: systemPrompt,
        input: v3UserPrompt(feedback),
        text: {
          format: { type: 'json_schema', name: 'dimension_codes', strict: true, schema },
        },
      },
      { signal }
    );
    if (response.status === 'incomplete') {
      throw new Error(
        `Response was cut off (${response.incomplete_details?.reason ?? 'unknown reason'}).`
      );
    }
    for (const item of response.output) {
      if (item.type !== 'message') continue;
      for (const part of item.content) {
        if (part.type === 'refusal') throw new Error(`The model declined: ${part.refusal}`);
      }
    }
    text = response.output_text ?? '';
  }

  const valid = new Set(dimensionCodes);
  const codes = parseCodes(text).filter((code) => valid.has(code));
  if (codes.length === 0) {
    throw new Error(
      'The model returned no code for this dimension — V3 requires at least one (its "Other" code is the fallback).'
    );
  }

  let fallback = false;
  let reason = '';
  let uncertain: string[] = [];
  try {
    const parsed = JSON.parse(text) as {
      fallback?: unknown;
      reason?: unknown;
      uncertain?: unknown;
    };
    fallback = parsed.fallback === true;
    reason = typeof parsed.reason === 'string' ? parsed.reason.trim() : '';
    uncertain = Array.isArray(parsed.uncertain)
      ? parsed.uncertain.map(String).filter((c) => valid.has(c))
      : [];
  } catch {
    // parseCodes above already validated the JSON; treat oddities as absent.
  }
  return { codes, fallback, uncertain, reason };
}

export interface CheckRequest {
  feedback: string;
  /** The fully rendered per-code prompt (template + this code's definition). */
  systemPrompt: string;
  config: LLMConfig;
  signal?: AbortSignal;
}

/** V2: one independent true/false judgement of one code for one feedback. */
export async function checkCode({
  feedback,
  systemPrompt,
  config,
  signal,
}: CheckRequest): Promise<boolean> {
  if (config.provider === 'anthropic') {
    const model = activeModel(config);
    const client = clientFor('anthropic', activeKey(config)) as Anthropic;
    const response = await client.messages.create(
      {
        model,
        max_tokens: 1000,
        system: [
          {
            type: 'text',
            text: systemPrompt,
            // One prompt per code, each reused across every row.
            cache_control: { type: 'ephemeral' },
          },
        ],
        output_config: {
          ...(ANTHROPIC_EFFORT.has(model) ? { effort: 'low' as const } : {}),
          format: { type: 'json_schema' as const, schema: V2_SCHEMA },
        },
        messages: [{ role: 'user', content: v2UserPrompt(feedback) }],
      },
      { signal }
    );
    if (response.stop_reason === 'refusal') {
      throw new Error('The model declined to judge this feedback.');
    }
    if (response.stop_reason === 'max_tokens') {
      throw new Error('Response was cut off before the judgement was returned.');
    }
    return parseApplies(response.content.find((b) => b.type === 'text')?.text ?? '');
  }

  if (config.provider === 'gemini') {
    return parseApplies(
      await generateWithGemini(
        config,
        systemPrompt,
        v2UserPrompt(feedback),
        V2_SCHEMA,
        1000,
        signal
      )
    );
  }

  const client = clientFor('openai', activeKey(config)) as OpenAI;
  const response = await client.responses.create(
    {
      model: activeModel(config),
      max_output_tokens: 1000,
      instructions: systemPrompt,
      input: v2UserPrompt(feedback),
      text: {
        format: { type: 'json_schema', name: 'code_check', strict: true, schema: V2_SCHEMA },
      },
    },
    { signal }
  );
  if (response.status === 'incomplete') {
    throw new Error(
      `Response was cut off (${response.incomplete_details?.reason ?? 'unknown reason'}).`
    );
  }
  for (const item of response.output) {
    if (item.type !== 'message') continue;
    for (const part of item.content) {
      if (part.type === 'refusal') throw new Error(`The model declined: ${part.refusal}`);
    }
  }
  return parseApplies(response.output_text ?? '');
}

function parseApplies(text: string): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`Could not parse the model response as JSON: ${text.slice(0, 200)}`);
  }
  const applies = (parsed as { applies?: unknown })?.applies;
  if (typeof applies !== 'boolean') {
    throw new Error('Model response had no boolean "applies" field.');
  }
  return applies;
}

/**
 * The schema guarantees valid JSON, but a truncated or unexpected body should
 * fail loudly rather than silently label a row with nothing.
 */
function parseCodes(text: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`Could not parse the model response as JSON: ${text.slice(0, 200)}`);
  }
  const codes = (parsed as { codes?: unknown })?.codes;
  if (!Array.isArray(codes)) throw new Error('Model response had no "codes" array.');
  return codes.map(String);
}

// ── Live model discovery ────────────────────────────────────────

/** Model ids that are not chat/reasoning models and would only clutter the list. */
const NOT_CHAT = /embed|whisper|tts|audio|realtime|image|dall-e|moderation|transcribe|search|codex/i;

export interface KeyCheck {
  ok: boolean;
  message: string;
  /** Undefined when the key itself failed, so the model was never checked. */
  modelAvailable?: boolean;
  /** Every model this key can reach, for refreshing the suggestions. */
  models?: string[];
}

/**
 * Checks the key against the provider before a run starts, and confirms the
 * chosen model is one this key can actually reach — a wrong model id would
 * otherwise fail identically on all 158 rows.
 */
export async function verifyKey(config: LLMConfig): Promise<KeyCheck> {
  const key = activeKey(config);
  if (!key) return { ok: false, message: 'No API key entered.' };

  const model = activeModel(config);
  let models: string[];
  try {
    models = await listModels(config);
  } catch (error) {
    const status = (error as { status?: number })?.status;
    if (status === 401 || status === 403) {
      return { ok: false, message: 'Key rejected by the provider (401).' };
    }
    if (error instanceof TypeError) {
      return {
        ok: false,
        message:
          config.provider === 'openai'
            ? 'Could not reach the /openai proxy — restart the dev server so vite.config.ts takes effect.'
            : 'Could not reach the provider. Check your network.',
      };
    }
    return { ok: false, message: (error as Error).message };
  }

  const modelAvailable = models.includes(model);
  return {
    ok: true,
    modelAvailable,
    models,
    message: modelAvailable
      ? `Key works · "${model}" available · ${models.length} models total`
      : `Key works, but "${model}" is not in this key's ${models.length} models. Use "load from API" to pick one.`,
  };
}

/**
 * Asks the provider which models the key can actually use. Model line-ups move
 * faster than this app does, so the curated list above is only a starting
 * point — this is the authoritative answer for a given key.
 */
export async function listModels(config: LLMConfig): Promise<string[]> {
  const key = activeKey(config);
  if (!key) throw new Error('Enter an API key first.');

  if (config.provider === 'anthropic') {
    const client = clientFor('anthropic', key) as Anthropic;
    const ids: string[] = [];
    for await (const model of client.models.list({ limit: 100 })) ids.push(model.id);
    return ids;
  }

  if (config.provider === 'gemini') {
    const client = clientFor('gemini', key) as GoogleGenAI;
    const ids: string[] = [];
    const pager = await client.models.list({ config: { pageSize: 100 } });
    for await (const model of pager) {
      if (model.name && model.supportedActions?.includes('generateContent')) {
        ids.push(model.name.replace(/^models\//, ''));
      }
    }
    return ids.sort();
  }

  const client = clientFor('openai', key) as OpenAI;
  const ids: string[] = [];
  for await (const model of client.models.list()) {
    if (/^(gpt|o\d)/i.test(model.id) && !NOT_CHAT.test(model.id)) ids.push(model.id);
  }
  return ids.sort();
}
