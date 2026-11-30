import { sanitizeSecretText } from './validation';

export const AI_TASK_HISTORY_SCHEMA_VERSION = 1 as const;
export const MAX_PERSISTED_TASK_RECORDS = 100;
export const MAX_PERSISTED_BEFORE_CONTENT_CHARS = 256 * 1024;
export const MAX_PROMPT_PREVIEW_CHARS = 180;
export const MAX_FULL_PROMPT_CHARS = 24000;
export const MAX_RESPONSE_PREVIEW_CHARS = 12000;

export type AITaskOutcome = 'pending' | 'succeeded' | 'failed' | 'cancelled';
export type AITaskKind = 'chat' | 'diff-review' | 'manual-apply';

export interface AIAppliedFileChange {
  id: string;
  relativePath: string;
  workspaceRoot: string;
  existedBefore: boolean;
  beforeContent: string | null;
  beforeContentPersisted: boolean;
  beforeContentHash: string | null;
  afterContentHash: string;
  summary: string;
  appliedAt: number;
  undoneAt: number | null;
  undoStatus: 'applied' | 'undone';
}

export interface AITaskRecord {
  id: string;
  requestId: string;
  createdAt: number;
  completedAt: number | null;
  kind: AITaskKind;
  providerId: string;
  model: string;
  workspaceRoot: string | null;
  promptPreview: string;
  fullPrompt: string;
  contextSummary: string;
  responsePreview: string | null;
  outcome: AITaskOutcome;
  errorMessage: string | null;
  appliedChanges: AIAppliedFileChange[];
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text;
  }
  return `${text.slice(0, maxChars)}\n... [truncated cleanly]`;
}

function makePreviewLine(prompt: string): string {
  const firstLine = prompt.trim().replace(/\s+/g, ' ');
  if (firstLine.length <= MAX_PROMPT_PREVIEW_CHARS) {
    return firstLine;
  }
  return `${firstLine.slice(0, MAX_PROMPT_PREVIEW_CHARS - 3)}...`;
}

export function createPendingAiTaskRecord(input: {
  requestId: string;
  kind: AITaskKind;
  providerId: string;
  model: string;
  workspaceRoot: string | null;
  prompt: string;
  contextSummary: string;
  createdAt?: number;
}): AITaskRecord {
  const cleanPrompt = sanitizeSecretText(truncateText(input.prompt.trim(), MAX_FULL_PROMPT_CHARS));
  const cleanContext = sanitizeSecretText(input.contextSummary.trim() || 'No extra workspace files attached');
  return {
    id: `task-${input.requestId}`,
    requestId: input.requestId,
    createdAt: input.createdAt ?? Date.now(),
    completedAt: null,
    kind: input.kind,
    providerId: input.providerId,
    model: input.model,
    workspaceRoot: input.workspaceRoot,
    promptPreview: makePreviewLine(cleanPrompt),
    fullPrompt: cleanPrompt,
    contextSummary: cleanContext,
    responsePreview: null,
    outcome: 'pending',
    errorMessage: null,
    appliedChanges: [],
  };
}

export function prependTaskRecord(
  records: AITaskRecord[],
  record: AITaskRecord,
): AITaskRecord[] {
  return [record, ...records].slice(0, MAX_PERSISTED_TASK_RECORDS);
}

export function completeAiTaskRecord(
  records: AITaskRecord[],
  requestId: string,
  update: {
    outcome: Exclude<AITaskOutcome, 'pending'>;
    responseContent?: string | null;
    errorMessage?: string | null;
    model?: string;
    completedAt?: number;
  },
): AITaskRecord[] {
  const now = update.completedAt ?? Date.now();
  return records.map((rec) => {
    if (rec.requestId !== requestId) {
      return rec;
    }
    const cleanResponse =
      typeof update.responseContent === 'string'
        ? sanitizeSecretText(truncateText(update.responseContent, MAX_RESPONSE_PREVIEW_CHARS))
        : rec.responsePreview;
    const cleanError =
      typeof update.errorMessage === 'string'
        ? sanitizeSecretText(truncateText(update.errorMessage, 1000))
        : update.errorMessage === null
          ? null
          : rec.errorMessage;
    return {
      ...rec,
      completedAt: now,
      outcome: update.outcome,
      model: update.model ?? rec.model,
      responsePreview: cleanResponse,
      errorMessage: cleanError,
    };
  });
}

export function createAppliedChangeRecord(input: {
  id?: string;
  relativePath: string;
  workspaceRoot: string;
  existedBefore: boolean;
  beforeContent: string | null;
  beforeContentHash: string | null;
  afterContentHash: string;
  summary: string;
  appliedAt?: number;
}): {
  change: AIAppliedFileChange;
  sessionBeforeContent: string | null;
  omittedFromPersistenceReason: string | null;
} {
  const id = input.id ?? `change-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  let persistableBefore: string | null = null;
  let beforeContentPersisted = false;
  let omittedReason: string | null = null;

  if (input.existedBefore && input.beforeContent !== null) {
    const containsSecret = sanitizeSecretText(input.beforeContent) !== input.beforeContent;
    if (containsSecret) {
      omittedReason = 'Secret pattern detected in original file; undo snapshot held in active session only.';
    } else if (input.beforeContent.length > MAX_PERSISTED_BEFORE_CONTENT_CHARS) {
      omittedReason = 'Original file exceeds 256 KB history limit; undo snapshot held in active session only.';
    } else {
      persistableBefore = input.beforeContent;
      beforeContentPersisted = true;
    }
  } else if (!input.existedBefore) {
    beforeContentPersisted = true;
  }

  return {
    change: {
      id,
      relativePath: input.relativePath,
      workspaceRoot: input.workspaceRoot,
      existedBefore: input.existedBefore,
      beforeContent: persistableBefore,
      beforeContentPersisted,
      beforeContentHash: input.beforeContentHash,
      afterContentHash: input.afterContentHash,
      summary: input.summary,
      appliedAt: input.appliedAt ?? Date.now(),
      undoneAt: null,
      undoStatus: 'applied',
    },
    sessionBeforeContent: input.existedBefore ? input.beforeContent : null,
    omittedFromPersistenceReason: omittedReason,
  };
}

export function attachAppliedChangeToHistory(
  records: AITaskRecord[],
  requestId: string | undefined,
  change: AIAppliedFileChange,
  fallbackMeta: {
    providerId: string;
    model: string;
    workspaceRoot: string;
  },
): AITaskRecord[] {
  if (requestId && records.some((r) => r.requestId === requestId)) {
    return records.map((rec) =>
      rec.requestId === requestId
        ? { ...rec, appliedChanges: [...rec.appliedChanges, change] }
        : rec,
    );
  }

  const now = change.appliedAt;
  const standaloneTask: AITaskRecord = {
    id: `task-apply-${change.id}`,
    requestId: requestId ?? change.id,
    createdAt: now,
    completedAt: now,
    kind: 'manual-apply',
    providerId: fallbackMeta.providerId,
    model: fallbackMeta.model,
    workspaceRoot: fallbackMeta.workspaceRoot,
    promptPreview: `Applied approved AI change to ${change.relativePath}`,
    fullPrompt: `Approved file edit applied to ${change.relativePath} (${change.summary})`,
    contextSummary: `Target file: ${change.relativePath}`,
    responsePreview: null,
    outcome: 'succeeded',
    errorMessage: null,
    appliedChanges: [change],
  };

  return prependTaskRecord(records, standaloneTask);
}

export function markAppliedChangeUndone(
  records: AITaskRecord[],
  changeId: string,
  undoneAt = Date.now(),
): AITaskRecord[] {
  return records.map((rec) => ({
    ...rec,
    appliedChanges: rec.appliedChanges.map((ch) =>
      ch.id === changeId
        ? { ...ch, undoStatus: 'undone', undoneAt }
        : ch,
    ),
  }));
}

export function serializeAiTaskHistory(records: AITaskRecord[]): string {
  const sanitizedRecords: AITaskRecord[] = records
    .slice(0, MAX_PERSISTED_TASK_RECORDS)
    .map((rec) => ({
      ...rec,
      promptPreview: sanitizeSecretText(rec.promptPreview),
      fullPrompt: sanitizeSecretText(rec.fullPrompt),
      contextSummary: sanitizeSecretText(rec.contextSummary),
      responsePreview: rec.responsePreview ? sanitizeSecretText(rec.responsePreview) : null,
      errorMessage: rec.errorMessage ? sanitizeSecretText(rec.errorMessage) : null,
      appliedChanges: rec.appliedChanges.map((ch) => {
        const cleanToPersist =
          ch.existedBefore &&
          ch.beforeContent !== null &&
          ch.beforeContent.length <= MAX_PERSISTED_BEFORE_CONTENT_CHARS &&
          sanitizeSecretText(ch.beforeContent) === ch.beforeContent;
        return {
          ...ch,
          beforeContent: cleanToPersist ? ch.beforeContent : null,
          beforeContentPersisted: ch.existedBefore ? cleanToPersist : true,
        };
      }),
    }));

  return JSON.stringify(
    {
      schemaVersion: AI_TASK_HISTORY_SCHEMA_VERSION,
      tasks: sanitizedRecords,
    },
    null,
    2,
  );
}

function isValidOutcome(value: unknown): value is AITaskOutcome {
  return (
    value === 'pending' ||
    value === 'succeeded' ||
    value === 'failed' ||
    value === 'cancelled'
  );
}

export function parseAiTaskHistory(rawJson: string | null | undefined): AITaskRecord[] {
  if (!rawJson || !rawJson.trim()) {
    return [];
  }
  try {
    const parsed = JSON.parse(rawJson) as { schemaVersion?: unknown; tasks?: unknown };
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.schemaVersion !== AI_TASK_HISTORY_SCHEMA_VERSION ||
      !Array.isArray(parsed.tasks)
    ) {
      return [];
    }

    const out: AITaskRecord[] = [];
    for (const raw of parsed.tasks) {
      if (!raw || typeof raw !== 'object') {
        continue;
      }
      const item = raw as Record<string, unknown>;
      if (
        typeof item.id !== 'string' ||
        typeof item.requestId !== 'string' ||
        typeof item.createdAt !== 'number' ||
        typeof item.promptPreview !== 'string' ||
        !isValidOutcome(item.outcome)
      ) {
        continue;
      }

      const rawChanges = Array.isArray(item.appliedChanges) ? item.appliedChanges : [];
      const cleanChanges: AIAppliedFileChange[] = [];
      for (const chRaw of rawChanges) {
        if (!chRaw || typeof chRaw !== 'object') {
          continue;
        }
        const ch = chRaw as Record<string, unknown>;
        if (
          typeof ch.id !== 'string' ||
          typeof ch.relativePath !== 'string' ||
          typeof ch.workspaceRoot !== 'string' ||
          typeof ch.afterContentHash !== 'string'
        ) {
          continue;
        }
        cleanChanges.push({
          id: ch.id,
          relativePath: ch.relativePath,
          workspaceRoot: ch.workspaceRoot,
          existedBefore: Boolean(ch.existedBefore),
          beforeContent: typeof ch.beforeContent === 'string' ? ch.beforeContent : null,
          beforeContentPersisted: Boolean(ch.beforeContentPersisted),
          beforeContentHash:
            typeof ch.beforeContentHash === 'string' ? ch.beforeContentHash : null,
          afterContentHash: ch.afterContentHash,
          summary: typeof ch.summary === 'string' ? ch.summary : '',
          appliedAt: typeof ch.appliedAt === 'number' ? ch.appliedAt : item.createdAt,
          undoneAt: typeof ch.undoneAt === 'number' ? ch.undoneAt : null,
          undoStatus: ch.undoStatus === 'undone' ? 'undone' : 'applied',
        });
      }

      out.push({
        id: item.id,
        requestId: item.requestId,
        createdAt: item.createdAt,
        completedAt: typeof item.completedAt === 'number' ? item.completedAt : null,
        kind:
          item.kind === 'diff-review' || item.kind === 'manual-apply' ? item.kind : 'chat',
        providerId: typeof item.providerId === 'string' ? item.providerId : 'openai-compatible',
        model: typeof item.model === 'string' ? item.model : '',
        workspaceRoot: typeof item.workspaceRoot === 'string' ? item.workspaceRoot : null,
        promptPreview: sanitizeSecretText(item.promptPreview),
        fullPrompt:
          typeof item.fullPrompt === 'string'
            ? sanitizeSecretText(item.fullPrompt)
            : sanitizeSecretText(item.promptPreview),
        contextSummary:
          typeof item.contextSummary === 'string'
            ? sanitizeSecretText(item.contextSummary)
            : 'No extra workspace files attached',
        responsePreview:
          typeof item.responsePreview === 'string'
            ? sanitizeSecretText(item.responsePreview)
            : null,
        outcome: item.outcome === 'pending' ? 'cancelled' : item.outcome,
        errorMessage:
          typeof item.errorMessage === 'string' ? sanitizeSecretText(item.errorMessage) : null,
        appliedChanges: cleanChanges,
      });
    }

    return out.slice(0, MAX_PERSISTED_TASK_RECORDS);
  } catch {
    return [];
  }
}

export function resolveRestoreContentForUndo(
  change: AIAppliedFileChange,
  inSessionSnapshots: ReadonlyMap<string, string>,
): { ok: true; restoreContent: string | null } | { ok: false; error: string } {
  if (!change.existedBefore) {
    return { ok: true, restoreContent: null };
  }
  if (change.beforeContent !== null) {
    return { ok: true, restoreContent: change.beforeContent };
  }
  const sessionSnap = inSessionSnapshots.get(change.id);
  if (sessionSnap !== undefined) {
    return { ok: true, restoreContent: sessionSnap };
  }
  return {
    ok: false,
    error: `Undo snapshot is unavailable after restart for '${change.relativePath}' because the original content was omitted from persisted history.`,
  };
}
