export interface LineChangeSummary {
  addedLines: number;
  removedLines: number;
  unchanged: boolean;
  summaryText: string;
}

export type ProposedEditResolution =
  | { ok: true; mode: 'replace' | 'patch'; proposedContent: string }
  | { ok: false; mode: 'patch'; error: string };

/**
 * Normalize workspace relative path on client for immediate UX validation before IPC.
 */
export function validateTargetRelativePathClient(rawPath: string): string | null {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return 'Enter a workspace-relative file path (for example, src/App.tsx).';
  }
  if (/[\0\r\n]/.test(trimmed)) {
    return 'Target path contains invalid control characters.';
  }
  if (/^[A-Za-z]:/.test(trimmed) || trimmed.startsWith('/') || trimmed.startsWith('\\')) {
    return 'Use a path relative to the open project folder (absolute paths are not allowed).';
  }
  const normalized = trimmed.replace(/\\/g, '/');
  const segments = normalized.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      return 'Relative path cannot contain empty segments, ".", or "..".';
    }
    if (seg.toLowerCase() === '.git') {
      return 'Refusing to target internal .git metadata.';
    }
  }
  return null;
}

/**
 * Extract an optional workspace-relative file hint immediately preceding or inside a code fence.
 */
export function extractHintedPathFromCodeBlock(
  precedingText: string,
  codeContent: string,
): string | null {
  const firstLine = codeContent.split(/\r?\n/, 1)[0]?.trim() ?? '';
  const firstLineMatch = firstLine.match(
    /^(?:\/\/|#|--|\/\*)\s*(?:file|path|filepath)\s*:\s*([^\s*]+)\s*(?:\*\/)?$/i,
  );
  if (firstLineMatch?.[1]) {
    const candidate = firstLineMatch[1].replace(/^['"`]|['"`]$/g, '').trim();
    if (!validateTargetRelativePathClient(candidate)) {
      return candidate.replace(/\\/g, '/');
    }
  }

  const tailLines = precedingText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(-2);

  for (let i = tailLines.length - 1; i >= 0; i -= 1) {
    const line = tailLines[i]!;
    const explicitMatch = line.match(
      /(?:file|path|target)\s*[:=]\s*`?([A-Za-z0-9_.\-\\/]+)`?/i,
    );
    const bareBacktickMatch = line.match(/`([A-Za-z0-9_.\-\\/]+\.[A-Za-z0-9_]+)`/);
    const candidate = (explicitMatch?.[1] ?? bareBacktickMatch?.[1] ?? '').trim();
    if (candidate && !validateTargetRelativePathClient(candidate)) {
      return candidate.replace(/\\/g, '/');
    }
  }

  return null;
}

/**
 * Detect whether proposed text is an explicit unified diff/patch block.
 */
export function isUnifiedDiffProposal(language: string | undefined, content: string): boolean {
  const lang = language?.toLowerCase() ?? '';
  const hasHunkHeader = /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/m.test(content);
  if (!hasHunkHeader) {
    return false;
  }
  if (lang === 'diff' || lang === 'patch') {
    return true;
  }
  return /^(?:---|\+\+\+) /m.test(content);
}

/**
 * Apply a strict unified diff strictly verifying every context and removed line against source text.
 */
export function applyStrictUnifiedPatch(originalText: string, patchText: string): string {
  const lineEnding = originalText.includes('\r\n') ? '\r\n' : '\n';
  const hadTrailingNewline = originalText.endsWith('\n');
  const origNorm = originalText.replace(/\r\n/g, '\n');
  const origLines =
    origNorm === ''
      ? []
      : hadTrailingNewline
        ? origNorm.slice(0, -1).split('\n')
        : origNorm.split('\n');

  const patchLines = patchText.replace(/\r\n/g, '\n').split('\n');
  const outLines: string[] = [];
  let cursor = 0;
  let hunkCount = 0;
  let i = 0;

  while (i < patchLines.length) {
    const line = patchLines[i]!;
    const match = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (!match) {
      i += 1;
      continue;
    }

    hunkCount += 1;
    const oldStart = Number(match[1]);
    const targetIndex = oldStart === 0 ? 0 : oldStart - 1;
    if (targetIndex < cursor || targetIndex > origLines.length) {
      throw new Error(
        `Patch hunk #${hunkCount} line offset (${oldStart}) does not match current file length (${origLines.length}).`,
      );
    }

    while (cursor < targetIndex) {
      outLines.push(origLines[cursor]!);
      cursor += 1;
    }

    i += 1;
    while (i < patchLines.length) {
      const hLine = patchLines[i]!;
      if (hLine.startsWith('@@ ') || hLine.startsWith('diff --git ')) {
        break;
      }
      if (hLine === '\\ No newline at end of file') {
        i += 1;
        continue;
      }
      if (hLine.length === 0 && i === patchLines.length - 1) {
        i += 1;
        continue;
      }

      const marker = hLine[0];
      const body = hLine.slice(1);
      if (marker === ' ') {
        if (origLines[cursor] !== body) {
          throw new Error(
            `Patch hunk #${hunkCount} context mismatch at line ${cursor + 1}: expected '${body}', found '${origLines[cursor] ?? '<EOF>'}'.`,
          );
        }
        outLines.push(origLines[cursor]!);
        cursor += 1;
      } else if (marker === '-') {
        if (origLines[cursor] !== body) {
          throw new Error(
            `Patch hunk #${hunkCount} removal mismatch at line ${cursor + 1}: expected '${body}', found '${origLines[cursor] ?? '<EOF>'}'.`,
          );
        }
        cursor += 1;
      } else if (marker === '+') {
        outLines.push(body);
      } else {
        throw new Error(`Patch hunk #${hunkCount} contains unrecognized line prefix '${marker ?? ''}'.`);
      }
      i += 1;
    }
  }

  if (hunkCount === 0) {
    throw new Error('Unified diff block contained no @@ hunk headers.');
  }

  while (cursor < origLines.length) {
    outLines.push(origLines[cursor]!);
    cursor += 1;
  }

  if (outLines.length === 0) {
    return '';
  }
  const joined = outLines.join(lineEnding);
  return hadTrailingNewline || patchText.includes('\n+') ? `${joined}${lineEnding}` : joined;
}

/**
 * Resolve proposed file content from either a full-file block or strict unified patch.
 */
export function resolveProposedFileContent(options: {
  currentContent: string;
  existedBefore: boolean;
  proposedText: string;
  language?: string;
  modeOverride?: 'replace' | 'patch';
}): ProposedEditResolution {
  const isPatch =
    options.modeOverride === 'patch' ||
    (options.modeOverride !== 'replace' &&
      isUnifiedDiffProposal(options.language, options.proposedText));

  if (!isPatch) {
    return { ok: true, mode: 'replace', proposedContent: options.proposedText };
  }

  try {
    const applied = applyStrictUnifiedPatch(
      options.existedBefore ? options.currentContent : '',
      options.proposedText,
    );
    return { ok: true, mode: 'patch', proposedContent: applied };
  } catch (err) {
    return {
      ok: false,
      mode: 'patch',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Compute lightweight line delta stats for AI edit preview and task history summaries.
 */
export function computeLineChangeSummary(beforeText: string, afterText: string): LineChangeSummary {
  if (beforeText === afterText) {
    return { addedLines: 0, removedLines: 0, unchanged: true, summaryText: 'No changes' };
  }

  const beforeLines = beforeText === '' ? [] : beforeText.replace(/\r\n/g, '\n').split('\n');
  const afterLines = afterText === '' ? [] : afterText.replace(/\r\n/g, '\n').split('\n');

  const beforeCounts = new Map<string, number>();
  for (const line of beforeLines) {
    beforeCounts.set(line, (beforeCounts.get(line) ?? 0) + 1);
  }

  let matched = 0;
  for (const line of afterLines) {
    const remaining = beforeCounts.get(line) ?? 0;
    if (remaining > 0) {
      beforeCounts.set(line, remaining - 1);
      matched += 1;
    }
  }

  const removedLines = Math.max(0, beforeLines.length - matched);
  const addedLines = Math.max(0, afterLines.length - matched);

  return {
    addedLines,
    removedLines,
    unchanged: false,
    summaryText: `+${addedLines} / -${removedLines} lines (${afterText.length} bytes)`,
  };
}
