import { sanitizeSecretText } from '../ai/validation';
import type { GitStatusEntry } from '../types/workspace';

export const MAX_AI_REVIEW_DIFF_CHARS = 16000;

export interface DiffHunk {
  id: string;
  index: number;
  header: string;
  lines: string[];
  additions: number;
  deletions: number;
  rawText: string;
}

export interface GroupedGitStatus {
  conflicted: GitStatusEntry[];
  staged: GitStatusEntry[];
  unstaged: GitStatusEntry[];
  untracked: GitStatusEntry[];
  totalChanges: number;
}

export interface BuildDiffReviewContextOptions {
  path: string;
  staged: boolean;
  hunks: DiffHunk[];
  selectedHunkIds: string[];
  userInstruction: string;
  excludedRule?: string | null;
}

export interface DiffReviewContextPreview {
  promptText: string;
  selectedHunkCount: number;
  totalHunkCount: number;
  diffChars: number;
  truncated: boolean;
  secretRedacted: boolean;
  excludedRule: string | null;
}

export function groupGitStatusEntries(entries: GitStatusEntry[]): GroupedGitStatus {
  const conflicted: GitStatusEntry[] = [];
  const staged: GitStatusEntry[] = [];
  const unstaged: GitStatusEntry[] = [];
  const untracked: GitStatusEntry[] = [];

  for (const entry of entries) {
    if (entry.conflicted) {
      conflicted.push(entry);
      continue;
    }
    if (entry.untracked) {
      untracked.push(entry);
      continue;
    }
    if (entry.staged) {
      staged.push(entry);
    }
    if (entry.unstaged) {
      unstaged.push(entry);
    }
  }

  return {
    conflicted,
    staged,
    unstaged,
    untracked,
    totalChanges: entries.length,
  };
}

export function formatGitChangeLabel(
  entry: GitStatusEntry,
  scope: 'staged' | 'unstaged' | 'untracked' | 'conflicted',
): string {
  if (scope === 'conflicted') {
    return 'C';
  }
  if (scope === 'untracked') {
    return 'U';
  }
  const code = scope === 'staged' ? entry.indexStatus : entry.worktreeStatus;
  return code.trim() || 'M';
}

export function parseUnifiedDiffHunks(unifiedPatch: string): DiffHunk[] {
  const normalized = unifiedPatch.replace(/\r\n/g, '\n');
  if (!normalized.trim()) {
    return [];
  }

  const allLines = normalized.split('\n');
  const hunks: DiffHunk[] = [];
  let currentHeader: string | null = null;
  let currentLines: string[] = [];

  const flushCurrent = () => {
    if (currentHeader === null) {
      return;
    }
    let additions = 0;
    let deletions = 0;
    for (const line of currentLines) {
      if (line.startsWith('+') && !line.startsWith('+++ ')) {
        additions += 1;
      } else if (line.startsWith('-') && !line.startsWith('--- ')) {
        deletions += 1;
      }
    }
    const index = hunks.length;
    hunks.push({
      id: `hunk-${index}`,
      index,
      header: currentHeader,
      lines: currentLines,
      additions,
      deletions,
      rawText: [currentHeader, ...currentLines].join('\n'),
    });
  };

  for (const line of allLines) {
    if (line.startsWith('@@ ')) {
      flushCurrent();
      currentHeader = line;
      currentLines = [];
      continue;
    }
    if (currentHeader !== null) {
      currentLines.push(line);
    }
  }
  flushCurrent();

  if (hunks.length === 0) {
    return [
      {
        id: 'hunk-0',
        index: 0,
        header: 'File Patch',
        lines: allLines,
        additions: allLines.filter((l) => l.startsWith('+') && !l.startsWith('+++ ')).length,
        deletions: allLines.filter((l) => l.startsWith('-') && !l.startsWith('--- ')).length,
        rawText: normalized.trimEnd(),
      },
    ];
  }

  return hunks;
}

export function buildSelectedDiffReviewContext(
  options: BuildDiffReviewContextOptions,
): DiffReviewContextPreview {
  const selectedSet = new Set(options.selectedHunkIds);
  const chosenHunks = options.hunks.filter((h) => selectedSet.has(h.id));
  const rawDiff = chosenHunks.map((h) => h.rawText).join('\n\n');

  const rawInstruction =
    options.userInstruction.trim() ||
    'Review the selected diff for correctness bugs, edge cases, and security or regression risks.';
  const sanitizedInstruction = sanitizeSecretText(rawInstruction);
  const sanitizedDiff = sanitizeSecretText(rawDiff);
  const secretRedacted =
    sanitizedDiff !== rawDiff || sanitizedInstruction !== rawInstruction;

  let finalDiff = sanitizedDiff;
  let truncated = false;
  if (finalDiff.length > MAX_AI_REVIEW_DIFF_CHARS) {
    finalDiff = `${finalDiff.slice(0, MAX_AI_REVIEW_DIFF_CHARS)}\n... [Selected diff truncated cleanly after ${MAX_AI_REVIEW_DIFF_CHARS} characters]`;
    truncated = true;
  }

  const scopeLabel = options.staged ? 'Staged (HEAD vs Index)' : 'Working Tree';
  const promptText =
    chosenHunks.length === 0
      ? ''
      : [
          sanitizedInstruction,
          '',
          '[Explicitly Selected Git Diff Context — Only Approved Hunks Included, No Additional Files Attached]',
          `File: ${options.path}`,
          `Scope: ${scopeLabel}`,
          `Selected Hunks: ${chosenHunks.length} of ${options.hunks.length}`,
          '',
          '```diff',
          finalDiff,
          '```',
        ].join('\n');

  return {
    promptText,
    selectedHunkCount: chosenHunks.length,
    totalHunkCount: options.hunks.length,
    diffChars: finalDiff.length,
    truncated,
    secretRedacted,
    excludedRule: options.excludedRule ?? null,
  };
}
