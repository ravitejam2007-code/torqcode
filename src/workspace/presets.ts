import type { AICredentialStatus } from '../ai/types';
import { sanitizeSecretText } from '../ai/validation';
import type { PartialEditorSettings, WorkspaceLayoutState } from '../types/workspace';
import {
  clampBottomHeight,
  clampLeftWidth,
  clampRightWidth,
  createDefaultWorkspaceLayout,
  normalizeWorkspaceLayout,
  UNAVAILABLE_PANEL_LABELS,
  WORKBENCH_PANEL_IDS,
} from './layoutModel';

export const WORKFLOW_PRESET_FORMAT = 'torqcode.preset.v1' as const;
export const WORKFLOW_PRESET_SCHEMA_VERSION = 1 as const;
export const MAX_PRESET_JSON_BYTES = 256 * 1024;
export const DEFAULT_EXCLUDE_GLOBS: readonly string[] = [
  '**/.git/**',
  '**/node_modules/**',
  '**/target/**',
  '**/.env*',
];

export interface PresetActionPrompt {
  id: string;
  label: string;
  promptTemplate: string;
  description?: string;
}

export type PresetFallbackPolicy =
  | { mode: 'none' }
  | {
      mode: 'explicit';
      fallbackProviderId: string;
      fallbackModel: string;
      requireUserConfirmation: true;
    };

export interface PresetContextDefaults {
  includeCurrentFile: boolean;
  includeSelection: boolean;
  excludeGlobs: string[];
}

export interface WorkflowPresetLayout extends WorkspaceLayoutState {
  splitOpen: boolean;
  editorSplitRatio: number;
  requiredTools: string[];
}

export interface WorkflowPresetAiConfig {
  preferredProviderId: string;
  preferredModel: string;
  fallbackPolicy: PresetFallbackPolicy;
  systemPrompt: string;
  actionPrompts: PresetActionPrompt[];
}

export interface WorkflowPreset {
  schemaVersion: 1;
  id: string;
  name: string;
  description: string;
  builtIn: boolean;
  layout: WorkflowPresetLayout;
  ai: WorkflowPresetAiConfig;
  contextDefaults: PresetContextDefaults;
  editorSettings: PartialEditorSettings;
}

export interface WorkflowPresetExportEnvelope {
  format: typeof WORKFLOW_PRESET_FORMAT;
  schemaVersion: typeof WORKFLOW_PRESET_SCHEMA_VERSION;
  exportedAt: string;
  preset: WorkflowPreset;
}

export interface PresetCompatibilityReport {
  warnings: string[];
  missingTools: string[];
  providerAvailable: boolean;
  credentialConfigured: boolean;
  explicitFallbackNotice: string | null;
}

export interface PresetImportResult {
  preset: WorkflowPreset;
  warnings: string[];
}

const FORBIDDEN_SECRET_KEYS = new Set([
  'apikey',
  'api_key',
  'api-key',
  'secret',
  'secrets',
  'token',
  'access_token',
  'access-token',
  'accesstoken',
  'password',
  'passwd',
  'auth',
  'authorization',
  'credential',
  'credentials',
  'privatekey',
  'private_key',
  'private-key',
]);

const PROTOTYPE_POLLUTION_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function makePresetLayout(
  overrides: Partial<WorkspaceLayoutState> & {
    splitOpen?: boolean;
    editorSplitRatio?: number;
    requiredTools?: string[];
  },
): WorkflowPresetLayout {
  const base = normalizeWorkspaceLayout(overrides);
  return {
    ...base,
    splitOpen: Boolean(overrides.splitOpen),
    editorSplitRatio:
      typeof overrides.editorSplitRatio === 'number' && Number.isFinite(overrides.editorSplitRatio)
        ? Math.min(80, Math.max(20, Math.round(overrides.editorSplitRatio)))
        : 50,
    requiredTools: [...(overrides.requiredTools ?? [])],
  };
}

export const STARTER_PRESETS: readonly WorkflowPreset[] = [
  {
    schemaVersion: 1,
    id: 'focused-coding',
    name: 'Focused Coding',
    description: 'Clean editor with file explorer and compact AI coding assistant.',
    builtIn: true,
    layout: makePresetLayout({
      panels: {
        explorer: { dock: 'left', order: 0 },
        search: { dock: 'left', order: 1 },
        'ai-chat': { dock: 'right', order: 0 },
        terminal: { dock: 'hidden', order: 0 },
      },
      leftWidth: 240,
      rightWidth: 300,
      bottomHeight: 220,
      activeLeftPanel: 'explorer',
      activeRightPanel: 'ai-chat',
      activeBottomPanel: null,
      splitOpen: false,
      editorSplitRatio: 50,
      requiredTools: [],
    }),
    ai: {
      preferredProviderId: 'openai-compatible',
      preferredModel: 'gpt-4o-mini',
      fallbackPolicy: { mode: 'none' },
      systemPrompt:
        'You are a concise, precise coding assistant. Provide clean, minimal code changes with brief explanations.',
      actionPrompts: [
        {
          id: 'implement',
          label: 'Implement',
          promptTemplate: 'Implement the requested functionality cleanly in this module.',
        },
        {
          id: 'refactor',
          label: 'Refactor',
          promptTemplate: 'Suggest a simpler, well-factored structure for this code.',
        },
        {
          id: 'tests',
          label: 'Write Tests',
          promptTemplate: 'Draft focused unit tests covering happy paths and edge cases.',
        },
      ],
    },
    contextDefaults: {
      includeCurrentFile: false,
      includeSelection: true,
      excludeGlobs: [...DEFAULT_EXCLUDE_GLOBS],
    },
    editorSettings: {
      wordWrap: 'off',
    },
  },
  {
    schemaVersion: 1,
    id: 'code-review',
    name: 'Code Review',
    description:
      'Split editor comparison with AI review panel (gracefully omits unimplemented Git/diff UI).',
    builtIn: true,
    layout: makePresetLayout({
      panels: {
        explorer: { dock: 'left', order: 0 },
        search: { dock: 'left', order: 1 },
        'ai-chat': { dock: 'right', order: 0 },
        terminal: { dock: 'hidden', order: 0 },
      },
      leftWidth: 240,
      rightWidth: 360,
      bottomHeight: 220,
      activeLeftPanel: 'explorer',
      activeRightPanel: 'ai-chat',
      activeBottomPanel: null,
      splitOpen: true,
      editorSplitRatio: 50,
      requiredTools: ['git', 'diff'],
    }),
    ai: {
      preferredProviderId: 'openai-compatible',
      preferredModel: 'gpt-4o',
      fallbackPolicy: {
        mode: 'explicit',
        fallbackProviderId: 'openai-compatible',
        fallbackModel: 'gpt-4o-mini',
        requireUserConfirmation: true,
      },
      systemPrompt:
        'You are a thorough code reviewer. Identify correctness bugs, edge cases, security risks, and missing tests.',
      actionPrompts: [
        {
          id: 'review-bugs',
          label: 'Find Bugs',
          promptTemplate: 'Review this code for subtle bugs, race conditions, and error handling gaps.',
        },
        {
          id: 'security-audit',
          label: 'Security Check',
          promptTemplate:
            'Inspect this code for input validation issues, credential exposure, or unsafe paths.',
        },
        {
          id: 'edge-cases',
          label: 'Edge Cases',
          promptTemplate: 'List unhandled edge cases and suggest concrete fixes.',
        },
      ],
    },
    contextDefaults: {
      includeCurrentFile: true,
      includeSelection: true,
      excludeGlobs: [...DEFAULT_EXCLUDE_GLOBS],
    },
    editorSettings: {
      wordWrap: 'on',
    },
  },
  {
    schemaVersion: 1,
    id: 'debugging',
    name: 'Debugging',
    description:
      'Editor, bottom terminal, and AI diagnostic assistant (gracefully omits unimplemented DAP debugger).',
    builtIn: true,
    layout: makePresetLayout({
      panels: {
        explorer: { dock: 'left', order: 0 },
        search: { dock: 'left', order: 1 },
        'ai-chat': { dock: 'right', order: 0 },
        terminal: { dock: 'bottom', order: 0 },
      },
      leftWidth: 240,
      rightWidth: 340,
      bottomHeight: 240,
      activeLeftPanel: 'explorer',
      activeRightPanel: 'ai-chat',
      activeBottomPanel: 'terminal',
      splitOpen: false,
      editorSplitRatio: 50,
      requiredTools: ['debug'],
    }),
    ai: {
      preferredProviderId: 'openai-compatible',
      preferredModel: 'gpt-4o-mini',
      fallbackPolicy: { mode: 'none' },
      systemPrompt:
        'You are a methodical debugging assistant. Focus on root causes, stack traces, and minimal verifiable fixes.',
      actionPrompts: [
        {
          id: 'diagnose',
          label: 'Diagnose Failure',
          promptTemplate: 'Analyze this error/symptom and identify the most likely root causes.',
        },
        {
          id: 'trace-logs',
          label: 'Add Diagnostics',
          promptTemplate: 'Suggest non-sensitive diagnostic logs to isolate this issue.',
        },
        {
          id: 'repro',
          label: 'Repro Steps',
          promptTemplate: 'Outline a minimal unit test or command to reproduce and verify the fix.',
        },
      ],
    },
    contextDefaults: {
      includeCurrentFile: true,
      includeSelection: true,
      excludeGlobs: [...DEFAULT_EXCLUDE_GLOBS],
    },
    editorSettings: {
      wordWrap: 'off',
    },
  },
  {
    schemaVersion: 1,
    id: 'learning',
    name: 'Learning',
    description: 'Comfortable reading layout with wide AI explanation chat panel.',
    builtIn: true,
    layout: makePresetLayout({
      panels: {
        explorer: { dock: 'left', order: 0 },
        search: { dock: 'hidden', order: 0 },
        'ai-chat': { dock: 'right', order: 0 },
        terminal: { dock: 'hidden', order: 0 },
      },
      leftWidth: 230,
      rightWidth: 420,
      bottomHeight: 220,
      activeLeftPanel: 'explorer',
      activeRightPanel: 'ai-chat',
      activeBottomPanel: null,
      splitOpen: false,
      editorSplitRatio: 50,
      requiredTools: [],
    }),
    ai: {
      preferredProviderId: 'openai-compatible',
      preferredModel: 'gpt-4o-mini',
      fallbackPolicy: { mode: 'none' },
      systemPrompt:
        'You are a patient software engineering tutor. Explain concepts clearly with step-by-step reasoning and examples.',
      actionPrompts: [
        {
          id: 'explain-code',
          label: 'Explain Clearly',
          promptTemplate: 'Explain how this code works step by step in plain language.',
        },
        {
          id: 'walkthrough',
          label: 'Data Flow',
          promptTemplate: 'Trace the data flow and key architectural boundaries in this file.',
        },
        {
          id: 'quiz',
          label: 'Check Understanding',
          promptTemplate: 'Ask me 3 quick comprehension questions based on this code.',
        },
      ],
    },
    contextDefaults: {
      includeCurrentFile: true,
      includeSelection: true,
      excludeGlobs: [...DEFAULT_EXCLUDE_GLOBS],
    },
    editorSettings: {
      fontSize: 15,
      wordWrap: 'on',
    },
  },
];

export function clonePreset(preset: WorkflowPreset): WorkflowPreset {
  return JSON.parse(JSON.stringify(preset)) as WorkflowPreset;
}

export function sanitizePresetId(raw: string): string {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 56);
  return slug || `preset-${Date.now().toString(36)}`;
}

export function ensureUniquePresetId(desiredId: string, existingIds: Iterable<string>): string {
  const taken = new Set(existingIds);
  const base = sanitizePresetId(desiredId);
  if (!taken.has(base)) {
    return base;
  }
  let suffix = 2;
  while (taken.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  return `${base}-${suffix}`;
}

export function buildPresetSnapshot(input: {
  id: string;
  name: string;
  description: string;
  builtIn: boolean;
  layout: WorkspaceLayoutState;
  splitOpen: boolean;
  editorSplitRatio: number;
  requiredTools?: string[];
  preferredProviderId: string;
  preferredModel: string;
  fallbackPolicy?: PresetFallbackPolicy;
  systemPrompt: string;
  actionPrompts?: PresetActionPrompt[];
  contextDefaults?: PresetContextDefaults;
  editorSettings?: PartialEditorSettings;
}): WorkflowPreset {
  const cleanName = sanitizeSecretText(input.name.trim()).slice(0, 80) || 'Custom Preset';
  const cleanDesc = sanitizeSecretText(input.description.trim()).slice(0, 240);
  const normalizedLayout = normalizeWorkspaceLayout(input.layout);

  return {
    schemaVersion: 1,
    id: sanitizePresetId(input.id),
    name: cleanName,
    description: cleanDesc,
    builtIn: input.builtIn,
    layout: {
      ...normalizedLayout,
      splitOpen: input.splitOpen,
      editorSplitRatio: Math.min(80, Math.max(20, Math.round(input.editorSplitRatio))),
      requiredTools: [...(input.requiredTools ?? [])],
    },
    ai: {
      preferredProviderId: input.preferredProviderId.trim() || 'openai-compatible',
      preferredModel: input.preferredModel.trim() || 'gpt-4o-mini',
      fallbackPolicy: input.fallbackPolicy ?? { mode: 'none' },
      systemPrompt: sanitizeSecretText(input.systemPrompt.trim()),
      actionPrompts: (input.actionPrompts ?? []).map((item) => ({
        id: sanitizePresetId(item.id || item.label),
        label: sanitizeSecretText(item.label.trim()).slice(0, 48),
        promptTemplate: sanitizeSecretText(item.promptTemplate.trim()).slice(0, 2000),
        description: item.description ? sanitizeSecretText(item.description.trim()).slice(0, 160) : undefined,
      })),
    },
    contextDefaults: {
      includeCurrentFile: Boolean(input.contextDefaults?.includeCurrentFile),
      includeSelection: input.contextDefaults?.includeSelection ?? true,
      excludeGlobs: (input.contextDefaults?.excludeGlobs ?? [...DEFAULT_EXCLUDE_GLOBS])
        .map((g) => g.trim())
        .filter(Boolean)
        .slice(0, 40),
    },
    editorSettings: stripDisallowedEditorSettings(input.editorSettings),
  };
}

function stripDisallowedEditorSettings(
  raw: PartialEditorSettings | undefined,
): PartialEditorSettings {
  if (!raw) {
    return {};
  }
  const out: PartialEditorSettings = {};
  if (typeof raw.fontSize === 'number' && Number.isFinite(raw.fontSize)) {
    out.fontSize = Math.min(28, Math.max(10, Math.round(raw.fontSize)));
  }
  if (typeof raw.tabSize === 'number' && Number.isFinite(raw.tabSize)) {
    out.tabSize = Math.min(8, Math.max(1, Math.round(raw.tabSize)));
  }
  if (raw.wordWrap === 'on' || raw.wordWrap === 'off') {
    out.wordWrap = raw.wordWrap;
  }
  if (raw.theme === 'dark' || raw.theme === 'light') {
    out.theme = raw.theme;
  }
  if (typeof raw.terminalShell === 'string') {
    const trimmed = raw.terminalShell.trim();
    if (trimmed && isSafeTerminalShell(trimmed)) {
      out.terminalShell = trimmed;
    }
  }
  return out;
}

export function isSafeTerminalShell(shell: string): boolean {
  const trimmed = shell.trim();
  if (!trimmed) {
    return true;
  }
  if (trimmed.length > 160) {
    return false;
  }
  return !/[\r\n\t\0;&|$`<>'"]/.test(trimmed);
}

export function mergeSavedPresetsWithStarters(customPresets: WorkflowPreset[]): WorkflowPreset[] {
  const starterMap = new Map(STARTER_PRESETS.map((p) => [p.id, clonePreset(p)]));
  const customFiltered: WorkflowPreset[] = [];
  const seen = new Set<string>(starterMap.keys());

  for (const raw of customPresets) {
    if (raw.builtIn || starterMap.has(raw.id)) {
      continue;
    }
    const cleanId = ensureUniquePresetId(raw.id, seen);
    seen.add(cleanId);
    customFiltered.push(buildPresetSnapshot({
      id: cleanId,
      name: raw.name,
      description: raw.description,
      builtIn: false,
      layout: raw.layout,
      splitOpen: raw.layout.splitOpen,
      editorSplitRatio: raw.layout.editorSplitRatio,
      requiredTools: raw.layout.requiredTools,
      preferredProviderId: raw.ai.preferredProviderId,
      preferredModel: raw.ai.preferredModel,
      fallbackPolicy: raw.ai.fallbackPolicy,
      systemPrompt: raw.ai.systemPrompt,
      actionPrompts: raw.ai.actionPrompts,
      contextDefaults: raw.contextDefaults,
      editorSettings: raw.editorSettings,
    }));
  }

  return [...starterMap.values(), ...customFiltered];
}

export function createCustomPreset(
  existingPresets: WorkflowPreset[],
  draft: Omit<WorkflowPreset, 'schemaVersion' | 'id' | 'builtIn'> & { id?: string },
): WorkflowPreset[] {
  const uniqueId = ensureUniquePresetId(
    draft.id ?? draft.name,
    existingPresets.map((p) => p.id),
  );
  const nextPreset = buildPresetSnapshot({
    id: uniqueId,
    name: draft.name,
    description: draft.description,
    builtIn: false,
    layout: draft.layout,
    splitOpen: draft.layout.splitOpen,
    editorSplitRatio: draft.layout.editorSplitRatio,
    requiredTools: draft.layout.requiredTools,
    preferredProviderId: draft.ai.preferredProviderId,
    preferredModel: draft.ai.preferredModel,
    fallbackPolicy: draft.ai.fallbackPolicy,
    systemPrompt: draft.ai.systemPrompt,
    actionPrompts: draft.ai.actionPrompts,
    contextDefaults: draft.contextDefaults,
    editorSettings: draft.editorSettings,
  });
  return [...existingPresets, nextPreset];
}

export function renameCustomPreset(
  existingPresets: WorkflowPreset[],
  presetId: string,
  newName: string,
): WorkflowPreset[] {
  const target = existingPresets.find((p) => p.id === presetId);
  if (!target) {
    throw new Error(`Preset '${presetId}' not found.`);
  }
  if (target.builtIn) {
    throw new Error('Starter presets cannot be renamed directly. Duplicate it to customize.');
  }
  const cleanName = newName.trim();
  if (!cleanName) {
    throw new Error('Preset name cannot be empty.');
  }
  return existingPresets.map((p) =>
    p.id === presetId
      ? { ...p, name: sanitizeSecretText(cleanName).slice(0, 80) }
      : p,
  );
}

export function duplicateWorkflowPreset(
  existingPresets: WorkflowPreset[],
  sourcePresetId: string,
  overrideName?: string,
): { presets: WorkflowPreset[]; created: WorkflowPreset } {
  const source = existingPresets.find((p) => p.id === sourcePresetId);
  if (!source) {
    throw new Error(`Preset '${sourcePresetId}' not found.`);
  }
  const desiredName = overrideName?.trim() || `${source.name} Copy`;
  const uniqueId = ensureUniquePresetId(
    desiredName,
    existingPresets.map((p) => p.id),
  );
  const copy: WorkflowPreset = {
    ...clonePreset(source),
    id: uniqueId,
    name: sanitizeSecretText(desiredName).slice(0, 80),
    builtIn: false,
  };
  return {
    presets: [...existingPresets, copy],
    created: copy,
  };
}

export function updateCustomPreset(
  existingPresets: WorkflowPreset[],
  presetId: string,
  updated: WorkflowPreset,
): WorkflowPreset[] {
  const existing = existingPresets.find((p) => p.id === presetId);
  if (!existing) {
    throw new Error(`Preset '${presetId}' not found.`);
  }
  if (existing.builtIn) {
    throw new Error('Starter presets are read-only. Duplicate to save customized changes.');
  }
  const cleanUpdated = buildPresetSnapshot({
    id: existing.id,
    name: updated.name,
    description: updated.description,
    builtIn: false,
    layout: updated.layout,
    splitOpen: updated.layout.splitOpen,
    editorSplitRatio: updated.layout.editorSplitRatio,
    requiredTools: updated.layout.requiredTools,
    preferredProviderId: updated.ai.preferredProviderId,
    preferredModel: updated.ai.preferredModel,
    fallbackPolicy: updated.ai.fallbackPolicy,
    systemPrompt: updated.ai.systemPrompt,
    actionPrompts: updated.ai.actionPrompts,
    contextDefaults: updated.contextDefaults,
    editorSettings: updated.editorSettings,
  });
  return existingPresets.map((p) => (p.id === presetId ? cleanUpdated : p));
}

export function deleteCustomPreset(
  existingPresets: WorkflowPreset[],
  presetId: string,
): WorkflowPreset[] {
  const target = existingPresets.find((p) => p.id === presetId);
  if (!target) {
    throw new Error(`Preset '${presetId}' not found.`);
  }
  if (target.builtIn) {
    throw new Error('Built-in starter presets cannot be deleted.');
  }
  return existingPresets.filter((p) => p.id !== presetId);
}

export function evaluatePresetCompatibility(
  preset: WorkflowPreset,
  options: {
    availableProviderIds: string[];
    activeProviderId: string;
    credentialStatus: AICredentialStatus | null;
  },
): PresetCompatibilityReport {
  const warnings: string[] = [];
  const missingTools: string[] = [];

  for (const toolId of preset.layout.requiredTools) {
    const cleanTool = toolId.trim();
    if (!cleanTool) {
      continue;
    }
    if (!WORKBENCH_PANEL_IDS.includes(cleanTool as (typeof WORKBENCH_PANEL_IDS)[number])) {
      missingTools.push(cleanTool);
      const label = UNAVAILABLE_PANEL_LABELS[cleanTool] ?? cleanTool;
      warnings.push(
        `${label} ('${cleanTool}') is not implemented in Torqcode v0.4 and was safely omitted.`,
      );
    }
  }

  const preferredProvider = preset.ai.preferredProviderId.trim();
  const providerAvailable = options.availableProviderIds.includes(preferredProvider);

  if (!providerAvailable) {
    warnings.push(
      `Preferred AI provider '${preferredProvider}' is unavailable. Keeping current provider '${options.activeProviderId}' without automatic fallback.`,
    );
  }

  const credentialConfigured = Boolean(
    providerAvailable &&
      options.credentialStatus &&
      options.credentialStatus.configured &&
      options.credentialStatus.providerId === preferredProvider,
  );

  if (providerAvailable && !credentialConfigured) {
    warnings.push(
      `Provider '${preferredProvider}' has no stored API key. Configure your key in Settings -> AI Provider before sending AI prompts.`,
    );
  }

  let explicitFallbackNotice: string | null = null;
  if (preset.ai.fallbackPolicy.mode === 'explicit') {
    const fb = preset.ai.fallbackPolicy;
    explicitFallbackNotice = `Explicit fallback policy configured: ${fb.fallbackProviderId} / ${fb.fallbackModel} (requires manual confirmation; never auto-routed).`;
  }

  return {
    warnings,
    missingTools,
    providerAvailable,
    credentialConfigured,
    explicitFallbackNotice,
  };
}

function globToRegex(glob: string): RegExp {
  const normalized = glob.replace(/\\/g, '/').trim();
  let regexStr = '^';
  let i = 0;
  while (i < normalized.length) {
    const ch = normalized[i]!;
    if (ch === '*') {
      if (normalized[i + 1] === '*') {
        if (normalized[i + 2] === '/') {
          regexStr += '(?:.*/)?';
          i += 3;
          continue;
        }
        regexStr += '.*';
        i += 2;
        continue;
      }
      regexStr += '[^/]*';
      i += 1;
      continue;
    }
    if (ch === '?') {
      regexStr += '[^/]';
      i += 1;
      continue;
    }
    regexStr += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    i += 1;
  }
  regexStr += '$';
  return new RegExp(regexStr, 'i');
}

export function isPathExcludedByGlobs(filePath: string, excludeGlobs: string[]): string | null {
  const normalizedPath = filePath.replace(/\\/g, '/');
  const baseName = normalizedPath.split('/').pop() ?? normalizedPath;

  for (const pattern of excludeGlobs) {
    const trimmed = pattern.trim();
    if (!trimmed) {
      continue;
    }
    try {
      const re = globToRegex(trimmed);
      if (re.test(normalizedPath) || re.test(baseName)) {
        return trimmed;
      }
    } catch {
      // Ignore malformed pattern defensively.
    }
  }
  return null;
}

function assertNoSecretsOrPrototypeKeys(node: unknown, path = ''): void {
  if (typeof node === 'string') {
    if (sanitizeSecretText(node) !== node) {
      throw new Error(
        `Preset rejected: potential API secret or bearer token detected at '${path || 'root'}'.`,
      );
    }
    return;
  }
  if (!node || typeof node !== 'object') {
    return;
  }
  if (Array.isArray(node)) {
    node.forEach((item, idx) => assertNoSecretsOrPrototypeKeys(item, `${path}[${idx}]`));
    return;
  }
  const obj = node as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (PROTOTYPE_POLLUTION_KEYS.has(key)) {
      throw new Error(`Preset rejected: forbidden key '${key}' at '${path || 'root'}'.`);
    }
    if (FORBIDDEN_SECRET_KEYS.has(key.trim().toLowerCase())) {
      throw new Error(
        `Preset rejected: contains forbidden secret/credential key '${key}'. Presets must never store API keys.`,
      );
    }
    const nextPath = path ? `${path}.${key}` : key;
    assertNoSecretsOrPrototypeKeys(obj[key], nextPath);
  }
}

export function buildPresetExportBundle(preset: WorkflowPreset): WorkflowPresetExportEnvelope {
  const cleanPreset = buildPresetSnapshot({
    id: preset.id,
    name: preset.name,
    description: preset.description,
    builtIn: false,
    layout: preset.layout,
    splitOpen: preset.layout.splitOpen,
    editorSplitRatio: preset.layout.editorSplitRatio,
    requiredTools: preset.layout.requiredTools,
    preferredProviderId: preset.ai.preferredProviderId,
    preferredModel: preset.ai.preferredModel,
    fallbackPolicy: preset.ai.fallbackPolicy,
    systemPrompt: preset.ai.systemPrompt,
    actionPrompts: preset.ai.actionPrompts,
    contextDefaults: preset.contextDefaults,
    editorSettings: preset.editorSettings,
  });

  const envelope: WorkflowPresetExportEnvelope = {
    format: WORKFLOW_PRESET_FORMAT,
    schemaVersion: WORKFLOW_PRESET_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    preset: cleanPreset,
  };

  assertNoSecretsOrPrototypeKeys(envelope);
  return envelope;
}

export function parseAndValidatePresetImport(
  rawJson: string,
  options: {
    existingIds?: Iterable<string>;
    availableProviderIds?: string[];
  } = {},
): PresetImportResult {
  if (typeof rawJson !== 'string' || !rawJson.trim()) {
    throw new Error('Preset JSON is empty.');
  }
  if (rawJson.length > MAX_PRESET_JSON_BYTES) {
    throw new Error('Preset JSON exceeds the 256 KB size limit.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    throw new Error(`Invalid preset JSON syntax: ${err instanceof Error ? err.message : String(err)}`);
  }

  assertNoSecretsOrPrototypeKeys(parsed);

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Preset JSON root must be an object.');
  }
  const root = parsed as Record<string, unknown>;

  if (root.format !== WORKFLOW_PRESET_FORMAT) {
    throw new Error(
      `Unsupported preset format '${String(root.format ?? 'missing')}'. Expected '${WORKFLOW_PRESET_FORMAT}'.`,
    );
  }
  if (root.schemaVersion !== WORKFLOW_PRESET_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported preset schemaVersion '${String(root.schemaVersion ?? 'missing')}'. Expected ${WORKFLOW_PRESET_SCHEMA_VERSION}.`,
    );
  }

  if (!root.preset || typeof root.preset !== 'object' || Array.isArray(root.preset)) {
    throw new Error('Preset envelope is missing a valid "preset" object.');
  }
  const rawPreset = root.preset as Record<string, unknown>;

  if (typeof rawPreset.name !== 'string' || !rawPreset.name.trim()) {
    throw new Error('Imported preset is missing a valid non-empty "name".');
  }
  if (/[\r\n\0]/.test(rawPreset.name)) {
    throw new Error('Preset name contains invalid control characters.');
  }

  if (rawPreset.id !== undefined && typeof rawPreset.id !== 'string') {
    throw new Error('Preset "id" must be a string when provided.');
  }

  const warnings: string[] = [];

  if (!rawPreset.layout || typeof rawPreset.layout !== 'object' || Array.isArray(rawPreset.layout)) {
    throw new Error('Imported preset is missing a valid "layout" object.');
  }
  const rawLayout = rawPreset.layout as Record<string, unknown>;

  if (
    rawLayout.panels !== undefined &&
    (typeof rawLayout.panels !== 'object' || rawLayout.panels === null || Array.isArray(rawLayout.panels))
  ) {
    throw new Error('Preset "layout.panels" must be an object.');
  }

  const unknownLayoutPanels: string[] = [];
  if (rawLayout.panels && typeof rawLayout.panels === 'object') {
    for (const panelKey of Object.keys(rawLayout.panels as Record<string, unknown>)) {
      if (!WORKBENCH_PANEL_IDS.includes(panelKey as (typeof WORKBENCH_PANEL_IDS)[number])) {
        unknownLayoutPanels.push(panelKey);
      }
    }
  }

  const rawRequiredTools = Array.isArray(rawLayout.requiredTools)
    ? rawLayout.requiredTools.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
    : [];

  const allDeclaredTools = Array.from(new Set([...rawRequiredTools, ...unknownLayoutPanels]));
  for (const toolId of allDeclaredTools) {
    if (!WORKBENCH_PANEL_IDS.includes(toolId as (typeof WORKBENCH_PANEL_IDS)[number])) {
      const label = UNAVAILABLE_PANEL_LABELS[toolId] ?? toolId;
      warnings.push(
        `Unavailable panel/tool '${label}' ('${toolId}') is not supported in Torqcode v0.4 and was safely omitted.`,
      );
    }
  }

  const leftW = rawLayout.leftWidth;
  if (typeof leftW === 'number' && (leftW !== clampLeftWidth(leftW))) {
    warnings.push(`Clamped leftWidth (${leftW}) to safe viewport bounds.`);
  }
  const rightW = rawLayout.rightWidth;
  if (typeof rightW === 'number' && (rightW !== clampRightWidth(rightW))) {
    warnings.push(`Clamped rightWidth (${rightW}) to safe viewport bounds.`);
  }
  const bottomH = rawLayout.bottomHeight;
  if (typeof bottomH === 'number' && (bottomH !== clampBottomHeight(bottomH))) {
    warnings.push(`Clamped bottomHeight (${bottomH}) to safe viewport bounds.`);
  }

  const normalizedLayout = normalizeWorkspaceLayout(rawLayout as Partial<WorkspaceLayoutState>);

  const rawAi =
    rawPreset.ai && typeof rawPreset.ai === 'object' && !Array.isArray(rawPreset.ai)
      ? (rawPreset.ai as Record<string, unknown>)
      : {};

  const preferredProviderId =
    typeof rawAi.preferredProviderId === 'string' && rawAi.preferredProviderId.trim()
      ? rawAi.preferredProviderId.trim()
      : 'openai-compatible';
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(preferredProviderId)) {
    throw new Error('Preset "ai.preferredProviderId" contains invalid characters.');
  }

  const preferredModel =
    typeof rawAi.preferredModel === 'string' && rawAi.preferredModel.trim()
      ? rawAi.preferredModel.trim()
      : 'gpt-4o-mini';
  if (/[\r\n\t\0]/.test(preferredModel)) {
    throw new Error('Preset "ai.preferredModel" contains invalid control characters.');
  }

  if (
    options.availableProviderIds &&
    !options.availableProviderIds.includes(preferredProviderId)
  ) {
    warnings.push(
      `Preferred AI provider '${preferredProviderId}' is not available in this build; Torqcode will keep your active provider unless changed manually.`,
    );
  }

  let fallbackPolicy: PresetFallbackPolicy = { mode: 'none' };
  if (rawAi.fallbackPolicy && typeof rawAi.fallbackPolicy === 'object') {
    const fb = rawAi.fallbackPolicy as Record<string, unknown>;
    if (fb.mode === 'explicit') {
      if (
        typeof fb.fallbackProviderId !== 'string' ||
        !fb.fallbackProviderId.trim() ||
        typeof fb.fallbackModel !== 'string' ||
        !fb.fallbackModel.trim()
      ) {
        throw new Error(
          'Explicit fallbackPolicy requires valid fallbackProviderId and fallbackModel.',
        );
      }
      fallbackPolicy = {
        mode: 'explicit',
        fallbackProviderId: fb.fallbackProviderId.trim(),
        fallbackModel: fb.fallbackModel.trim(),
        requireUserConfirmation: true,
      };
      warnings.push(
        `Imported preset specifies fallback '${fallbackPolicy.fallbackProviderId}/${fallbackPolicy.fallbackModel}' (manual opt-in only; never auto-routed).`,
      );
    } else if (fb.mode !== undefined && fb.mode !== 'none') {
      throw new Error(`Unsupported fallbackPolicy mode '${String(fb.mode)}'.`);
    }
  }

  const rawActions = Array.isArray(rawAi.actionPrompts) ? rawAi.actionPrompts : [];
  const actionPrompts: PresetActionPrompt[] = [];
  for (const entry of rawActions) {
    if (!entry || typeof entry !== 'object') {
      continue;
    }
    const item = entry as Record<string, unknown>;
    if (
      typeof item.label === 'string' &&
      item.label.trim() &&
      typeof item.promptTemplate === 'string' &&
      item.promptTemplate.trim()
    ) {
      actionPrompts.push({
        id:
          typeof item.id === 'string' && item.id.trim()
            ? item.id.trim()
            : sanitizePresetId(item.label),
        label: item.label.trim(),
        promptTemplate: item.promptTemplate.trim(),
        description: typeof item.description === 'string' ? item.description.trim() : undefined,
      });
    }
  }

  const rawCtx =
    rawPreset.contextDefaults && typeof rawPreset.contextDefaults === 'object'
      ? (rawPreset.contextDefaults as Record<string, unknown>)
      : {};

  const excludeGlobs = Array.isArray(rawCtx.excludeGlobs)
    ? rawCtx.excludeGlobs.filter((g): g is string => typeof g === 'string' && g.trim().length > 0)
    : [...DEFAULT_EXCLUDE_GLOBS];

  const rawEditor =
    rawPreset.editorSettings && typeof rawPreset.editorSettings === 'object'
      ? (rawPreset.editorSettings as Record<string, unknown>)
      : {};

  if (typeof rawEditor.terminalShell === 'string' && !isSafeTerminalShell(rawEditor.terminalShell)) {
    throw new Error(
      'Imported preset contains an unsafe "terminalShell" override with disallowed shell characters.',
    );
  }

  const uniqueId = ensureUniquePresetId(
    (typeof rawPreset.id === 'string' && rawPreset.id.trim()) || rawPreset.name,
    options.existingIds ?? STARTER_PRESETS.map((p) => p.id),
  );

  const cleanPreset = buildPresetSnapshot({
    id: uniqueId,
    name: rawPreset.name,
    description: typeof rawPreset.description === 'string' ? rawPreset.description : '',
    builtIn: false,
    layout: normalizedLayout,
    splitOpen: Boolean(rawLayout.splitOpen),
    editorSplitRatio:
      typeof rawLayout.editorSplitRatio === 'number' ? rawLayout.editorSplitRatio : 50,
    requiredTools: allDeclaredTools,
    preferredProviderId,
    preferredModel,
    fallbackPolicy,
    systemPrompt: typeof rawAi.systemPrompt === 'string' ? rawAi.systemPrompt : '',
    actionPrompts,
    contextDefaults: {
      includeCurrentFile: Boolean(rawCtx.includeCurrentFile),
      includeSelection:
        typeof rawCtx.includeSelection === 'boolean' ? rawCtx.includeSelection : true,
      excludeGlobs,
    },
    editorSettings: stripDisallowedEditorSettings(rawEditor as PartialEditorSettings),
  });

  return { preset: cleanPreset, warnings };
}

export function serializeCustomPresets(allPresets: WorkflowPreset[]): string {
  const customOnly = allPresets
    .filter((p) => !p.builtIn)
    .map((p) => buildPresetExportBundle(p).preset);
  assertNoSecretsOrPrototypeKeys(customOnly);
  return JSON.stringify(
    {
      schemaVersion: WORKFLOW_PRESET_SCHEMA_VERSION,
      presets: customOnly,
    },
    null,
    2,
  );
}

export function parseSavedCustomPresets(rawJson: string | null | undefined): WorkflowPreset[] {
  if (!rawJson || !rawJson.trim()) {
    return mergeSavedPresetsWithStarters([]);
  }
  try {
    const parsed = JSON.parse(rawJson) as { schemaVersion?: unknown; presets?: unknown };
    assertNoSecretsOrPrototypeKeys(parsed);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.presets)) {
      return mergeSavedPresetsWithStarters([]);
    }
    const validCustom: WorkflowPreset[] = [];
    for (const item of parsed.presets) {
      try {
        const res = parseAndValidatePresetImport(
          JSON.stringify({
            format: WORKFLOW_PRESET_FORMAT,
            schemaVersion: WORKFLOW_PRESET_SCHEMA_VERSION,
            exportedAt: '',
            preset: item,
          }),
          { existingIds: [...STARTER_PRESETS.map((s) => s.id), ...validCustom.map((v) => v.id)] },
        );
        validCustom.push(res.preset);
      } catch {
        // Skip individually corrupted preset while preserving others.
      }
    }
    return mergeSavedPresetsWithStarters(validCustom);
  } catch {
    return mergeSavedPresetsWithStarters([]);
  }
}

export { createDefaultWorkspaceLayout };
