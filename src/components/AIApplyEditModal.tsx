import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  computeLineChangeSummary,
  isUnifiedDiffProposal,
  resolveProposedFileContent,
  validateTargetRelativePathClient,
} from '../ai/editProposal';
import type { AiEditPreviewTarget, EditorTheme, GitDiffPayload } from '../types/workspace';

export interface AIApplyEditModalProps {
  isOpen: boolean;
  workspaceRoot: string | null;
  proposedCode: string;
  language?: string;
  initialPath: string;
  openRelativePaths: string[];
  dirtyRelativePaths: string[];
  sourceRequestId?: string;
  theme: EditorTheme;
  renderDiffHost?: (diff: GitDiffPayload, theme: EditorTheme, sideBySide: boolean) => ReactNode;
  onPreviewTarget: (relativePath: string) => Promise<AiEditPreviewTarget>;
  onApplyEdit: (params: {
    preview: AiEditPreviewTarget;
    newContent: string;
    summary: string;
    sourceRequestId?: string;
  }) => Promise<void>;
  onClose: () => void;
}

export function AIApplyEditModal({
  isOpen,
  workspaceRoot,
  proposedCode,
  language,
  initialPath,
  openRelativePaths,
  dirtyRelativePaths,
  sourceRequestId,
  theme,
  renderDiffHost,
  onPreviewTarget,
  onApplyEdit,
  onClose,
}: AIApplyEditModalProps) {
  const defaultIsPatch = isUnifiedDiffProposal(language, proposedCode);
  const [targetPathInput, setTargetPathInput] = useState(initialPath);
  const [applyMode, setApplyMode] = useState<'replace' | 'patch'>(
    defaultIsPatch ? 'patch' : 'replace',
  );
  const [previewTarget, setPreviewTarget] = useState<AiEditPreviewTarget | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [applying, setApplying] = useState(false);
  const [sideBySide, setSideBySide] = useState(true);
  const [errorText, setErrorText] = useState<string | null>(null);

  async function loadTargetPreview(rawPath: string) {
    const clientErr = validateTargetRelativePathClient(rawPath);
    if (clientErr) {
      setPreviewTarget(null);
      setErrorText(clientErr);
      return;
    }

    setLoadingPreview(true);
    setErrorText(null);
    try {
      const res = await onPreviewTarget(rawPath.trim());
      setPreviewTarget(res);
    } catch (err) {
      setPreviewTarget(null);
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingPreview(false);
    }
  }

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const nextPath = initialPath.trim();
    setTargetPathInput(nextPath);
    setApplyMode(isUnifiedDiffProposal(language, proposedCode) ? 'patch' : 'replace');
    setPreviewTarget(null);
    setErrorText(null);
    if (nextPath && workspaceRoot && !validateTargetRelativePathClient(nextPath)) {
      void loadTargetPreview(nextPath);
    }
  }, [isOpen, initialPath, language, proposedCode, workspaceRoot]);

  const resolved = useMemo(() => {
    if (!previewTarget) {
      return null;
    }
    return resolveProposedFileContent({
      currentContent: previewTarget.currentContent,
      existedBefore: previewTarget.exists,
      proposedText: proposedCode,
      language,
      modeOverride: applyMode,
    });
  }, [previewTarget, proposedCode, language, applyMode]);

  if (!isOpen) {
    return null;
  }

  const normalizedInput = targetPathInput.trim().replace(/\\/g, '/');
  const activeRelPath = previewTarget?.relativePath ?? normalizedInput;
  const targetIsDirty = dirtyRelativePaths.some(
    (p) => p.toLowerCase() === activeRelPath.toLowerCase(),
  );
  const previewMatchesInput =
    previewTarget !== null &&
    previewTarget.relativePath.toLowerCase() === normalizedInput.toLowerCase();

  const summary =
    previewTarget && resolved?.ok
      ? computeLineChangeSummary(previewTarget.currentContent, resolved.proposedContent)
      : null;

  const syntheticDiff: GitDiffPayload | null =
    previewTarget && resolved?.ok
      ? {
          path: previewTarget.relativePath,
          staged: false,
          originalLabel: previewTarget.exists ? 'Current Workspace File' : 'New File (Empty)',
          modifiedLabel: 'AI-Proposed Edit',
          originalContent: previewTarget.currentContent,
          modifiedContent: resolved.proposedContent,
          unifiedPatch: `--- ${previewTarget.exists ? previewTarget.relativePath : '/dev/null'}\n+++ ${previewTarget.relativePath} (AI Proposed)\n@@ ${summary?.summaryText ?? ''} @@`,
          isBinary: false,
          truncated: false,
        }
      : null;

  const canApproveApply =
    Boolean(workspaceRoot) &&
    previewMatchesInput &&
    resolved?.ok === true &&
    summary !== null &&
    !summary.unchanged &&
    !targetIsDirty &&
    !loadingPreview &&
    !applying;

  async function handleApproveApply() {
    if (!previewTarget || !resolved?.ok || !summary || !canApproveApply) {
      return;
    }
    setApplying(true);
    setErrorText(null);
    try {
      await onApplyEdit({
        preview: previewTarget,
        newContent: resolved.proposedContent,
        summary: summary.summaryText,
        sourceRequestId,
      });
      onClose();
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setApplying(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Preview and Approve AI File Edit"
    >
      <div className="modal-card modal-diff">
        <div className="modal-header">
          <div>
            <h3>Preview AI-Proposed Edit</h3>
            <div className="diff-meta-line">
              <span>Inspect changes before writing to disk. Explicit approval is required.</span>
              <span>No terminal commands are run automatically.</span>
            </div>
          </div>
          <div className="modal-header-actions">
            {syntheticDiff && (
              <button
                type="button"
                className="btn-secondary btn-small"
                onClick={() => setSideBySide((v) => !v)}
              >
                {sideBySide ? 'Inline View' : 'Side-by-Side'}
              </button>
            )}
            <button type="button" className="btn-secondary btn-small" onClick={onClose}>
              Cancel
            </button>
          </div>
        </div>

        {!workspaceRoot && (
          <div className="search-error" role="alert">
            Open a project folder before previewing or applying AI file edits.
          </div>
        )}

        <div className="ai-apply-target-bar">
          <label className="field-label" htmlFor="ai-apply-path-input">
            Workspace-relative target path:
          </label>
          <div className="ai-apply-path-row">
            <input
              id="ai-apply-path-input"
              type="text"
              className="text-input"
              aria-label="Target file path"
              placeholder="src/example.ts"
              value={targetPathInput}
              onChange={(e) => setTargetPathInput(e.target.value)}
            />
            {openRelativePaths.length > 0 && (
              <select
                className="text-input ai-apply-open-select"
                aria-label="Choose open workspace file"
                value=""
                onChange={(e) => {
                  const chosen = e.target.value;
                  if (chosen) {
                    setTargetPathInput(chosen);
                    void loadTargetPreview(chosen);
                  }
                }}
              >
                <option value="">Open files...</option>
                {openRelativePaths.map((rel) => (
                  <option key={rel} value={rel}>
                    {rel}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              className="btn-secondary btn-small"
              disabled={!workspaceRoot || loadingPreview || !targetPathInput.trim()}
              onClick={() => void loadTargetPreview(targetPathInput)}
            >
              {loadingPreview ? 'Loading...' : 'Load Preview'}
            </button>
          </div>

          <div className="ai-apply-mode-row">
            <span className="muted-note">Application mode:</span>
            <label className="checkbox-row">
              <input
                type="radio"
                name="ai-apply-mode"
                checked={applyMode === 'replace'}
                onChange={() => setApplyMode('replace')}
              />
              <span>Full File Content</span>
            </label>
            <label className="checkbox-row">
              <input
                type="radio"
                name="ai-apply-mode"
                checked={applyMode === 'patch'}
                onChange={() => setApplyMode('patch')}
              />
              <span>Unified Diff Patch</span>
            </label>
            {previewTarget && (
              <span className={`ai-apply-kind-badge${previewTarget.exists ? ' modify' : ' create'}`}>
                {previewTarget.exists ? 'Modifies Existing File' : 'Creates New File'}
              </span>
            )}
            {summary && <span className="muted-note">{summary.summaryText}</span>}
          </div>
        </div>

        {targetIsDirty && (
          <div className="preset-warning-box" role="alert">
            <strong>Unsaved Editor Buffer:</strong> '{activeRelPath}' has unsaved changes in the
            editor. Save or discard your editor edits before applying an AI file edit on disk.
          </div>
        )}

        {resolved && !resolved.ok && (
          <div className="search-error" role="alert">
            Patch mismatch: {resolved.error}
          </div>
        )}

        {errorText && (
          <div className="search-error" role="alert">
            {errorText}
          </div>
        )}

        {syntheticDiff && !loadingPreview && (
          <>
            {renderDiffHost ? (
              renderDiffHost(syntheticDiff, theme, sideBySide)
            ) : (
              <pre
                className="text-input diagnostics-pre diff-context-pre"
                aria-label={`AI Edit Diff Preview for ${syntheticDiff.path}`}
              >
                {`${syntheticDiff.originalLabel} -> ${syntheticDiff.modifiedLabel}\n---\n${syntheticDiff.originalContent}\n+++\n${syntheticDiff.modifiedContent}`}
              </pre>
            )}
          </>
        )}

        {summary?.unchanged && (
          <div className="muted-note">
            Proposed content matches the current file contents cleanly (no changes to apply).
          </div>
        )}

        <div className="modal-actions">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={!canApproveApply}
            onClick={() => void handleApproveApply()}
          >
            {applying ? 'Applying...' : 'Approve & Apply Edit'}
          </button>
        </div>
      </div>
    </div>
  );
}
