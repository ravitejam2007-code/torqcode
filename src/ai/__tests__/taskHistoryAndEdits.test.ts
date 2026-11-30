import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AIApplyEditModal } from '../../components/AIApplyEditModal';
import { AIChatPanel } from '../../components/AIChatPanel';
import { AITaskHistoryModal } from '../../components/AITaskHistoryModal';
import { createChatMessage } from '../chatState';
import {
  applyStrictUnifiedPatch,
  computeLineChangeSummary,
  extractHintedPathFromCodeBlock,
  resolveProposedFileContent,
  validateTargetRelativePathClient,
} from '../editProposal';
import {
  attachAppliedChangeToHistory,
  completeAiTaskRecord,
  createAppliedChangeRecord,
  createPendingAiTaskRecord,
  markAppliedChangeUndone,
  parseAiTaskHistory,
  prependTaskRecord,
  resolveRestoreContentForUndo,
  serializeAiTaskHistory,
} from '../taskHistory';

describe('AI edit proposal, task history persistence, and safe undo', () => {
  it('validates relative paths, extracts safe code hints, and applies strict unified patches', () => {
    expect(validateTargetRelativePathClient('src/App.tsx')).toBeNull();
    expect(validateTargetRelativePathClient('../outside.ts')).not.toBeNull();
    expect(validateTargetRelativePathClient('.git/config')).not.toBeNull();
    expect(validateTargetRelativePathClient('C:\\Windows\\system.ini')).not.toBeNull();

    expect(
      extractHintedPathFromCodeBlock('Update `src/demo.ts`:', 'const a = 1;'),
    ).toBe('src/demo.ts');
    expect(
      extractHintedPathFromCodeBlock('', '// filepath: src/helper.ts\nexport const h = 1;'),
    ).toBe('src/helper.ts');
    expect(
      extractHintedPathFromCodeBlock('File: ../secret.txt', 'x'),
    ).toBeNull();

    const original = 'line1\nline2\nline3\n';
    const patch = [
      '@@ -1,3 +1,3 @@',
      ' line1',
      '-line2',
      '+line2-updated',
      ' line3',
    ].join('\n');

    const resolved = resolveProposedFileContent({
      currentContent: original,
      existedBefore: true,
      proposedText: patch,
      language: 'diff',
    });
    expect(resolved.ok).toBe(true);
    if (resolved.ok) {
      expect(resolved.mode).toBe('patch');
      expect(resolved.proposedContent).toBe('line1\nline2-updated\nline3\n');
    }

    // Stale/mismatched context fails cleanly instead of corrupting the file
    expect(() =>
      applyStrictUnifiedPatch(original, '@@ -1,3 +1,3 @@\n line1\n-WRONG\n+x\n line3'),
    ).toThrow(/mismatch/);

    const delta = computeLineChangeSummary('a\nb\n', 'a\nc\nd\n');
    expect(delta.unchanged).toBe(false);
    expect(delta.addedLines).toBe(2);
    expect(delta.removedLines).toBe(1);
  });

  it('tracks AI task history, scrubs secrets, and enforces session/persistence undo boundaries', () => {
    const pending = createPendingAiTaskRecord({
      requestId: 'req-1',
      kind: 'chat',
      providerId: 'openai-compatible',
      model: 'gpt-4o-mini',
      workspaceRoot: 'C:\\repo',
      prompt: 'Refactor auth using Bearer live-token-123456 and sk-secretkey99999999',
      contextSummary: 'Attached active file: auth.ts',
      createdAt: 1000,
    });

    expect(pending.outcome).toBe('pending');
    expect(pending.fullPrompt).not.toContain('live-token-123456');
    expect(pending.fullPrompt).not.toContain('sk-secretkey99999999');

    let records = prependTaskRecord([], pending);
    records = completeAiTaskRecord(records, 'req-1', {
      outcome: 'succeeded',
      responseContent: 'Here is updated auth.ts without sk-secretkey99999999',
      completedAt: 2000,
    });
    expect(records[0]?.outcome).toBe('succeeded');
    expect(records[0]?.responsePreview).not.toContain('sk-secretkey99999999');

    // Clean code snapshot persists safely in history JSON
    const cleanApplied = createAppliedChangeRecord({
      id: 'chg-clean',
      relativePath: 'src/auth.ts',
      workspaceRoot: 'C:\\repo',
      existedBefore: true,
      beforeContent: 'export const v = 1;\n',
      beforeContentHash: 'before-hash',
      afterContentHash: 'after-hash',
      summary: '+1 / -1 lines',
      appliedAt: 2500,
    });
    expect(cleanApplied.change.beforeContentPersisted).toBe(true);
    records = attachAppliedChangeToHistory(records, 'req-1', cleanApplied.change, {
      providerId: 'openai-compatible',
      model: 'gpt-4o-mini',
      workspaceRoot: 'C:\\repo',
    });

    // Secret-bearing snapshot is excluded from disk persistence and stored in session map only
    const secretApplied = createAppliedChangeRecord({
      id: 'chg-secret',
      relativePath: 'src/testFixture.ts',
      workspaceRoot: 'C:\\repo',
      existedBefore: true,
      beforeContent: 'const tok = "Bearer abcdefghijk12345";\n',
      beforeContentHash: 'before-s',
      afterContentHash: 'after-s',
      summary: '+1 / -1 lines',
      appliedAt: 2600,
    });
    expect(secretApplied.change.beforeContentPersisted).toBe(false);
    expect(secretApplied.change.beforeContent).toBeNull();
    records = attachAppliedChangeToHistory(records, 'req-1', secretApplied.change, {
      providerId: 'openai-compatible',
      model: 'gpt-4o-mini',
      workspaceRoot: 'C:\\repo',
    });

    const json = serializeAiTaskHistory(records);
    expect(json).not.toContain('abcdefghijk12345');
    expect(json).not.toContain('live-token-123456');

    const restored = parseAiTaskHistory(json);
    expect(restored).toHaveLength(1);
    expect(restored[0]?.appliedChanges).toHaveLength(2);

    // Session map can undo secret-bearing snapshot; empty map across restart refuses cleanly
    const sessionMap = new Map<string, string>();
    if (secretApplied.sessionBeforeContent !== null) {
      sessionMap.set(secretApplied.change.id, secretApplied.sessionBeforeContent);
    }
    const okUndo = resolveRestoreContentForUndo(restored[0]!.appliedChanges[1]!, sessionMap);
    expect(okUndo.ok).toBe(true);

    const postRestartFail = resolveRestoreContentForUndo(
      restored[0]!.appliedChanges[1]!,
      new Map(),
    );
    expect(postRestartFail.ok).toBe(false);

    const afterUndo = markAppliedChangeUndone(restored, 'chg-clean', 3000);
    expect(afterUndo[0]?.appliedChanges[0]?.undoStatus).toBe('undone');
    expect(parseAiTaskHistory('{invalid')).toEqual([]);
  });

  it('renders AIApplyEditModal, AITaskHistoryModal, and AIChatPanel Preview Apply / History safely', () => {
    const applyHtml = renderToStaticMarkup(
      createElement(AIApplyEditModal, {
        isOpen: true,
        workspaceRoot: 'C:\\repo',
        proposedCode: 'export const x = 2;\n',
        language: 'ts',
        initialPath: 'src/x.ts',
        openRelativePaths: ['src/x.ts'],
        dirtyRelativePaths: ['src/x.ts'],
        theme: 'dark',
        onPreviewTarget: vi.fn(),
        onApplyEdit: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    expect(applyHtml).toContain('Preview AI-Proposed Edit');
    expect(applyHtml).toContain('Unsaved Editor Buffer');
    expect(applyHtml).toContain('Approve &amp; Apply Edit');

    const task = completeAiTaskRecord(
      [
        createPendingAiTaskRecord({
          requestId: 'req-ui',
          kind: 'diff-review',
          providerId: 'openai-compatible',
          model: 'gpt-4o',
          workspaceRoot: 'C:\\repo',
          prompt: 'Review git diff',
          contextSummary: 'Selected Git diff (staged): src/x.ts',
          createdAt: 1000,
        }),
      ],
      'req-ui',
      { outcome: 'succeeded', responseContent: 'Looks good.', completedAt: 2000 },
    );
    const chg = createAppliedChangeRecord({
      id: 'chg-ui',
      relativePath: 'src/x.ts',
      workspaceRoot: 'C:\\repo',
      existedBefore: true,
      beforeContent: 'export const x = 1;\n',
      beforeContentHash: '111',
      afterContentHash: '222333444555666',
      summary: '+1 / -1 lines',
      appliedAt: 2100,
    }).change;
    const withChange = attachAppliedChangeToHistory(task, 'req-ui', chg, {
      providerId: 'openai-compatible',
      model: 'gpt-4o',
      workspaceRoot: 'C:\\repo',
    });

    const historyHtml = renderToStaticMarkup(
      createElement(AITaskHistoryModal, {
        isOpen: true,
        tasks: withChange,
        activeWorkspaceRoot: 'C:\\repo',
        dirtyRelativePaths: [],
        onUndoChange: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    expect(historyHtml).toContain('AI Task History &amp; Reversible Changes');
    expect(historyHtml).toContain('Selected Git diff (staged): src/x.ts');
    expect(historyHtml).toContain('src/x.ts');
    expect(historyHtml).toContain('Undo AI Edit...');

    const chatHtml = renderToStaticMarkup(
      createElement(AIChatPanel, {
        isOpen: true,
        width: 340,
        hasWorkspace: true,
        taskHistoryCount: 1,
        providerLabel: 'OpenAI-Compatible',
        model: 'gpt-4o-mini',
        credentialConfigured: true,
        configErrors: [],
        messages: [
          createChatMessage('assistant', 'File: `src/x.ts`\n```ts\nexport const x = 2;\n```', {
            id: 'a1',
            requestId: 'req-ui',
            createdAt: 2,
          }),
        ],
        status: 'idle',
        errorMessage: null,
        onSubmitPrompt: () => true,
        onCancelRequest: vi.fn(),
        onClearChat: vi.fn(),
        onDismissError: vi.fn(),
        onOpenSettings: vi.fn(),
        onOpenHistory: vi.fn(),
        onPreviewApplyCode: vi.fn(),
        onClosePanel: vi.fn(),
      }),
    );
    expect(chatHtml).toContain('History (1)');
    expect(chatHtml).toContain('Preview Apply...');
  });
});
