import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  buildSelectedDiffReviewContext,
  parseUnifiedDiffHunks,
} from '../git/diffUtils';
import type { EditorTheme, GitDiffPayload } from '../types/workspace';
import { isPathExcludedByGlobs } from '../ai/contextExclusions';

export interface DiffViewerModalProps {
  isOpen: boolean;
  diff: GitDiffPayload | null;
  loading: boolean;
  error: string | null;
  theme: EditorTheme;
  providerLabel: string;
  model: string;
  excludeGlobs: string[];
  renderDiffHost?: (diff: GitDiffPayload, theme: EditorTheme, sideBySide: boolean) => ReactNode;
  onClose: () => void;
  onApproveSendAiReview: (approvedPrompt: string) => Promise<boolean> | boolean;
}

export function DiffViewerModal({
  isOpen,
  diff,
  loading,
  error,
  theme,
  providerLabel,
  model,
  excludeGlobs,
  renderDiffHost,
  onClose,
  onApproveSendAiReview,
}: DiffViewerModalProps) {
  const [sideBySide, setSideBySide] = useState(true);
  const [selectedHunkIds, setSelectedHunkIds] = useState<string[]>([]);
  const [reviewInstruction, setReviewInstruction] = useState(
    'Review the selected diff for correctness bugs, edge cases, and regressions.',
  );
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const [submittingReview, setSubmittingReview] = useState(false);

  const hunks = useMemo(
    () => (diff && !diff.isBinary ? parseUnifiedDiffHunks(diff.unifiedPatch) : []),
    [diff],
  );

  useEffect(() => {
    if (!diff) {
      setSelectedHunkIds([]);
      setPreviewExpanded(false);
      return;
    }
    setSelectedHunkIds(hunks.map((h) => h.id));
    setPreviewExpanded(false);
  }, [diff?.path, diff?.staged, diff?.unifiedPatch, hunks]);

  if (!isOpen) {
    return null;
  }

  const excludedRule = diff ? isPathExcludedByGlobs(diff.path, excludeGlobs) : null;
  const preview =
    diff && !diff.isBinary
      ? buildSelectedDiffReviewContext({
          path: diff.path,
          staged: diff.staged,
          hunks,
          selectedHunkIds,
          userInstruction: reviewInstruction,
          excludedRule,
        })
      : null;

  function toggleHunk(id: string) {
    setSelectedHunkIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  async function handleConfirmSendReview() {
    if (!preview || !preview.promptText || submittingReview) {
      return;
    }
    setSubmittingReview(true);
    try {
      const sent = await onApproveSendAiReview(preview.promptText);
      if (sent) {
        onClose();
      }
    } finally {
      setSubmittingReview(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Git Diff Viewer and AI Review"
    >
      <div className="modal-card modal-diff">
        <div className="modal-header">
          <div>
            <h3>
              Git Diff · {diff?.path ?? 'Loading...'}
            </h3>
            {diff && (
              <div className="diff-meta-line">
                <span>{diff.staged ? 'Staged (HEAD vs Index)' : 'Working Tree'}</span>
                <span>
                  {diff.originalLabel} → {diff.modifiedLabel}
                </span>
                {diff.truncated && <span>Large diff truncated cleanly</span>}
              </div>
            )}
          </div>
          <div className="modal-header-actions">
            {diff && !diff.isBinary && (
              <button
                type="button"
                className="btn-secondary btn-small"
                onClick={() => setSideBySide((v) => !v)}
              >
                {sideBySide ? 'Inline View' : 'Side-by-Side'}
              </button>
            )}
            <button type="button" className="btn-secondary btn-small" onClick={onClose}>
              Close
            </button>
          </div>
        </div>

        {loading && <div className="muted-note">Loading Git diff...</div>}
        {error && <div className="search-error" role="alert">{error}</div>}

        {diff && !loading && (
          <>
            {diff.isBinary ? (
              <div className="git-notice-box" role="status">
                <strong>Binary File Diff</strong>
                <p>{diff.unifiedPatch}</p>
              </div>
            ) : renderDiffHost ? (
              renderDiffHost(diff, theme, sideBySide)
            ) : (
              <pre
                className="text-input diagnostics-pre diff-context-pre"
                aria-label={`Diff preview for ${diff.path}`}
              >
                {diff.unifiedPatch}
              </pre>
            )}

            {!diff.isBinary && (
              <section className="diff-review-panel" aria-label="AI Diff Review Selection">
                <div className="diff-review-header">
                  <div>
                    <strong>AI Review of Selected Diff</strong>
                    <span className="muted-note">
                      {' '}
                      · Select exact hunks to review ({selectedHunkIds.length} / {hunks.length}).
                      Only checked hunks are sent; no extra files are attached.
                    </span>
                  </div>
                  <div className="diff-review-select-actions">
                    <button
                      type="button"
                      className="btn-secondary btn-small"
                      disabled={hunks.length === 0}
                      onClick={() => setSelectedHunkIds(hunks.map((h) => h.id))}
                    >
                      Select All Hunks
                    </button>
                    <button
                      type="button"
                      className="btn-secondary btn-small"
                      disabled={selectedHunkIds.length === 0}
                      onClick={() => setSelectedHunkIds([])}
                    >
                      Clear Selection
                    </button>
                  </div>
                </div>

                {excludedRule && (
                  <div className="preset-warning-box" role="status">
                    <strong>Sensitive path match ({excludedRule}):</strong> This file matches a
                    protected exclusion pattern. Inspect the exact preview below before approving AI
                    review.
                  </div>
                )}

                {preview?.secretRedacted && (
                  <div className="preset-warning-box" role="status">
                    Potential credential or token strings were automatically redacted in the diff
                    context preview.
                  </div>
                )}

                {hunks.length === 0 ? (
                  <div className="muted-note">No textual diff hunks available for this file.</div>
                ) : (
                  <div className="diff-hunk-list">
                    {hunks.map((hunk) => {
                      const checked = selectedHunkIds.includes(hunk.id);
                      return (
                        <label key={hunk.id} className={`diff-hunk-item${checked ? ' checked' : ''}`}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleHunk(hunk.id)}
                          />
                          <div className="diff-hunk-body">
                            <div className="diff-hunk-title">
                              <span>{hunk.header}</span>
                              <span className="diff-hunk-stats">
                                +{hunk.additions} / -{hunk.deletions}
                              </span>
                            </div>
                            <pre className="diff-hunk-preview">{hunk.lines.slice(0, 6).join('\n')}</pre>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}

                <div className="diff-review-controls">
                  <input
                    type="text"
                    className="text-input"
                    aria-label="AI review instruction"
                    value={reviewInstruction}
                    onChange={(e) => setReviewInstruction(e.target.value)}
                    placeholder="Optional instruction for AI code review..."
                  />
                  <button
                    type="button"
                    className="btn-secondary btn-small"
                    disabled={!preview || preview.selectedHunkCount === 0}
                    onClick={() => setPreviewExpanded((v) => !v)}
                  >
                    {previewExpanded ? 'Hide Context Preview' : 'Preview Exact Context...'}
                  </button>
                </div>

                {previewExpanded && preview && preview.selectedHunkCount > 0 && (
                  <div className="diff-context-approval" role="region" aria-label="Exact AI Review Context">
                    <div className="diff-context-meta">
                      <span>
                        Provider: {providerLabel} · {model}
                      </span>
                      <span>
                        Exact Payload: {preview.selectedHunkCount}/{preview.totalHunkCount} hunk(s) ·{' '}
                        {preview.diffChars} chars
                      </span>
                    </div>
                    <pre className="text-input diagnostics-pre diff-context-pre">
                      {preview.promptText}
                    </pre>
                    <div className="modal-actions">
                      <button
                        type="button"
                        className="btn-secondary btn-small"
                        onClick={() => setPreviewExpanded(false)}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="btn-primary btn-small"
                        disabled={submittingReview || !preview.promptText}
                        onClick={() => void handleConfirmSendReview()}
                      >
                        {submittingReview ? 'Sending...' : 'Approve & Send Selected Diff to AI'}
                      </button>
                    </div>
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
