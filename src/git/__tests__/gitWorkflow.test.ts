import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DiffViewerModal } from '../../components/DiffViewerModal';
import { GitPanel } from '../../components/GitPanel';
import { initialWorkbenchState, workbenchReducer } from '../../state/workspaceStore';
import {
  buildSelectedDiffReviewContext,
  formatGitChangeLabel,
  groupGitStatusEntries,
  MAX_AI_REVIEW_DIFF_CHARS,
  parseUnifiedDiffHunks,
} from '../diffUtils';
import type { GitDiffPayload, GitStatusEntry, GitStatusSnapshot } from '../../types/workspace';

describe('Git workflow, diff parsing, and AI selected-diff review', () => {
  it('groups staged, unstaged, untracked, and conflicted status entries cleanly', () => {
    const entries: GitStatusEntry[] = [
      {
        path: 'src/both.ts',
        indexStatus: 'M',
        worktreeStatus: 'M',
        staged: true,
        unstaged: true,
        untracked: false,
        conflicted: false,
      },
      {
        path: 'src/stagedOnly.ts',
        indexStatus: 'A',
        worktreeStatus: ' ',
        staged: true,
        unstaged: false,
        untracked: false,
        conflicted: false,
      },
      {
        path: 'src/new.ts',
        indexStatus: '?',
        worktreeStatus: '?',
        staged: false,
        unstaged: false,
        untracked: true,
        conflicted: false,
      },
      {
        path: 'src/conflict.ts',
        indexStatus: 'U',
        worktreeStatus: 'U',
        staged: false,
        unstaged: true,
        untracked: false,
        conflicted: true,
      },
    ];

    const grouped = groupGitStatusEntries(entries);
    expect(grouped.totalChanges).toBe(4);
    expect(grouped.staged.map((e) => e.path)).toEqual(['src/both.ts', 'src/stagedOnly.ts']);
    expect(grouped.unstaged.map((e) => e.path)).toEqual(['src/both.ts']);
    expect(grouped.untracked.map((e) => e.path)).toEqual(['src/new.ts']);
    expect(grouped.conflicted.map((e) => e.path)).toEqual(['src/conflict.ts']);
    expect(formatGitChangeLabel(entries[1]!, 'staged')).toBe('A');
    expect(formatGitChangeLabel(entries[2]!, 'untracked')).toBe('U');
    expect(formatGitChangeLabel(entries[3]!, 'conflicted')).toBe('C');
  });

  it('parses multi-hunk unified patches and builds strict selected-hunk AI review context', () => {
    const patch = [
      'diff --git a/src/auth.ts b/src/auth.ts',
      '--- a/src/auth.ts',
      '+++ b/src/auth.ts',
      '@@ -1,4 +1,5 @@',
      ' const header = 1;',
      '-const oldToken = "plain";',
      '+const nextToken = "Bearer secret-token-value-12345";',
      ' export { header };',
      '@@ -20,3 +21,4 @@',
      ' export function untouchedRegion() {',
      '+  const UNSELECTED_MARKER = true;',
      '   return 1;',
      ' }',
    ].join('\n');

    const hunks = parseUnifiedDiffHunks(patch);
    expect(hunks).toHaveLength(2);
    expect(hunks[0]?.additions).toBe(1);
    expect(hunks[0]?.deletions).toBe(1);
    expect(hunks[1]?.additions).toBe(1);
    expect(hunks[1]?.deletions).toBe(0);

    // Selecting ONLY hunk-0 must omit hunk-1 completely and redact secrets.
    const preview = buildSelectedDiffReviewContext({
      path: 'src/auth.ts',
      staged: false,
      hunks,
      selectedHunkIds: ['hunk-0'],
      userInstruction: 'Check this change using sk-1234567890abcdefghijklmnop',
      excludedRule: null,
    });

    expect(preview.selectedHunkCount).toBe(1);
    expect(preview.totalHunkCount).toBe(2);
    expect(preview.secretRedacted).toBe(true);
    expect(preview.promptText).toContain('File: src/auth.ts');
    expect(preview.promptText).toContain('Selected Hunks: 1 of 2');
    expect(preview.promptText).not.toContain('UNSELECTED_MARKER');
    expect(preview.promptText).not.toContain('secret-token-value-12345');
    expect(preview.promptText).not.toContain('sk-1234567890abcdefghijklmnop');

    // Empty hunk selection produces empty prompt text cleanly.
    const emptyPreview = buildSelectedDiffReviewContext({
      path: 'src/auth.ts',
      staged: false,
      hunks,
      selectedHunkIds: [],
      userInstruction: 'Review',
    });
    expect(emptyPreview.selectedHunkCount).toBe(0);
    expect(emptyPreview.promptText).toBe('');
  });

  it('caps oversized selected diff payloads cleanly', () => {
    const hugeLine = `+${'x'.repeat(MAX_AI_REVIEW_DIFF_CHARS + 500)}`;
    const hunks = parseUnifiedDiffHunks(`@@ -1,1 +1,1 @@\n${hugeLine}`);
    const preview = buildSelectedDiffReviewContext({
      path: 'src/big.ts',
      staged: true,
      hunks,
      selectedHunkIds: ['hunk-0'],
      userInstruction: 'Review large hunk',
    });
    expect(preview.truncated).toBe(true);
    expect(preview.promptText).toContain('Selected diff truncated cleanly');
  });

  it('renders GitPanel degraded states, status sections, and commit button safeguards', () => {
    const missingGitHtml = renderToStaticMarkup(
      createElement(GitPanel, {
        workspaceRoot: 'C:\\repo',
        status: {
          available: false,
          isRepo: false,
          repoRoot: null,
          branch: '',
          ahead: 0,
          behind: 0,
          hasHead: false,
          entries: [],
          error: "Git CLI ('git') was not found on PATH.",
        },
        loading: false,
        busyAction: null,
        actionError: null,
        onRefresh: vi.fn(),
        onViewDiff: vi.fn(),
        onStagePaths: vi.fn(),
        onUnstagePaths: vi.fn(),
        onCommit: vi.fn(),
        onDismissError: vi.fn(),
      }),
    );
    expect(missingGitHtml).toContain('Git CLI Unavailable');
    expect(missingGitHtml).toContain('Retry');

    const snapshot: GitStatusSnapshot = {
      available: true,
      isRepo: true,
      repoRoot: 'C:\\repo',
      branch: 'feat/0.5-developer-preview',
      ahead: 1,
      behind: 0,
      hasHead: true,
      entries: [
        {
          path: 'src/App.tsx',
          indexStatus: 'M',
          worktreeStatus: ' ',
          staged: true,
          unstaged: false,
          untracked: false,
          conflicted: false,
        },
        {
          path: 'src/dirty.ts',
          indexStatus: ' ',
          worktreeStatus: 'M',
          staged: false,
          unstaged: true,
          untracked: false,
          conflicted: false,
        },
      ],
      error: null,
    };

    const panelHtml = renderToStaticMarkup(
      createElement(GitPanel, {
        workspaceRoot: 'C:\\repo',
        status: snapshot,
        loading: false,
        busyAction: null,
        actionError: null,
        onRefresh: vi.fn(),
        onViewDiff: vi.fn(),
        onStagePaths: vi.fn(),
        onUnstagePaths: vi.fn(),
        onCommit: vi.fn(),
        onDismissError: vi.fn(),
      }),
    );
    expect(panelHtml).toContain('GIT (feat/0.5-developer-preview)');
    expect(panelHtml).toContain('Staged Changes (1)');
    expect(panelHtml).toContain('Working Changes (1)');
    expect(panelHtml).toContain('Commit Staged (1)...');
    expect(panelHtml).toContain('Stage All');
    expect(panelHtml).toContain('Unstage All');
  });

  it('renders DiffViewerModal cleanly in SSR with exclusion warning and zero auto-expansion', () => {
    const diff: GitDiffPayload = {
      path: '.env.local',
      staged: true,
      originalLabel: 'HEAD',
      modifiedLabel: 'Staged Index',
      originalContent: 'PORT=3000\n',
      modifiedContent: 'PORT=3001\n',
      unifiedPatch: '@@ -1 +1 @@\n-PORT=3000\n+PORT=3001\n',
      isBinary: false,
      truncated: false,
    };

    const html = renderToStaticMarkup(
      createElement(DiffViewerModal, {
        isOpen: true,
        diff,
        loading: false,
        error: null,
        theme: 'dark',
        providerLabel: 'OpenAI-Compatible',
        model: 'gpt-4o-mini',
        excludeGlobs: ['**/.env*'],
        onClose: vi.fn(),
        onApproveSendAiReview: vi.fn(() => true),
      }),
    );

    expect(html).toContain('Git Diff · .env.local');
    expect(html).toContain('Staged (HEAD vs Index)');
    expect(html).toContain('Sensitive path match (**/.env*)');
    expect(html).toContain('Only checked hunks are sent; no extra files are attached.');
  });

  it('switches the fixed left sidebar to the git tab via workspaceStore', () => {
    const opened = workbenchReducer(initialWorkbenchState, {
      type: 'SET_LEFT_SIDEBAR_TAB',
      tab: 'git',
    });
    expect(opened.leftSidebarTab).toBe('git');

    const backToExplorer = workbenchReducer(opened, {
      type: 'SET_LEFT_SIDEBAR_TAB',
      tab: 'explorer',
    });
    expect(backToExplorer.leftSidebarTab).toBe('explorer');
  });
});
