import { useEffect, useMemo, useState } from 'react';
import type { AIAppliedFileChange, AITaskRecord } from '../ai/taskHistory';

export interface AITaskHistoryModalProps {
  isOpen: boolean;
  tasks: AITaskRecord[];
  activeWorkspaceRoot: string | null;
  dirtyRelativePaths: string[];
  hasSessionSnapshot?: (changeId: string) => boolean;
  onUndoChange: (task: AITaskRecord, change: AIAppliedFileChange) => Promise<void>;
  onOpenRelativeFile?: (relativePath: string) => void;
  onClose: () => void;
}

export function AITaskHistoryModal({
  isOpen,
  tasks,
  activeWorkspaceRoot,
  dirtyRelativePaths,
  hasSessionSnapshot,
  onUndoChange,
  onOpenRelativeFile,
  onClose,
}: AITaskHistoryModalProps) {
  const [workspaceOnly, setWorkspaceOnly] = useState(false);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(tasks[0]?.id ?? null);
  const [pendingUndo, setPendingUndo] = useState<{
    task: AITaskRecord;
    change: AIAppliedFileChange;
  } | null>(null);
  const [undoBusyId, setUndoBusyId] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [noticeText, setNoticeText] = useState<string | null>(null);

  const visibleTasks = useMemo(() => {
    if (!workspaceOnly || !activeWorkspaceRoot) {
      return tasks;
    }
    const targetLower = activeWorkspaceRoot.toLowerCase();
    return tasks.filter(
      (t) => t.workspaceRoot && t.workspaceRoot.toLowerCase() === targetLower,
    );
  }, [tasks, workspaceOnly, activeWorkspaceRoot]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    setPendingUndo(null);
    setErrorText(null);
    setNoticeText(null);
    if (!visibleTasks.some((t) => t.id === selectedTaskId)) {
      setSelectedTaskId(visibleTasks[0]?.id ?? null);
    }
  }, [isOpen, visibleTasks, selectedTaskId]);

  if (!isOpen) {
    return null;
  }

  const selectedTask =
    visibleTasks.find((t) => t.id === selectedTaskId) ?? visibleTasks[0] ?? null;

  async function handleConfirmUndo() {
    if (!pendingUndo || undoBusyId) {
      return;
    }
    const { task, change } = pendingUndo;
    setUndoBusyId(change.id);
    setErrorText(null);
    setNoticeText(null);
    try {
      await onUndoChange(task, change);
      setPendingUndo(null);
      setNoticeText(`Safely reverted AI change in '${change.relativePath}'.`);
    } catch (err) {
      setPendingUndo(null);
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setUndoBusyId(null);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="AI Task History and Revert"
    >
      <div className="modal-card modal-presets">
        <div className="modal-header">
          <div>
            <h3>AI Task History &amp; Reversible Changes</h3>
            <div className="diff-meta-line">
              <span>Inspect prior prompts, approved contexts, outcomes, and applied edits.</span>
              <span>API keys and secret tokens are never persisted in history.</span>
            </div>
          </div>
          <div className="modal-header-actions">
            {activeWorkspaceRoot && (
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={workspaceOnly}
                  onChange={(e) => setWorkspaceOnly(e.target.checked)}
                />
                <span>Current Folder Only</span>
              </label>
            )}
            <button type="button" className="btn-secondary btn-small" onClick={onClose}>
              Close
            </button>
          </div>
        </div>

        {errorText && (
          <div className="search-error" role="alert">
            {errorText}
          </div>
        )}
        {noticeText && <div className="modal-notice">{noticeText}</div>}

        <div className="preset-modal-grid">
          <div className="preset-list-column">
            <div className="preset-section-label">Recorded Tasks ({visibleTasks.length})</div>
            <div className="preset-list" role="listbox" aria-label="AI task records">
              {visibleTasks.length === 0 ? (
                <div className="muted-note">No AI task history recorded yet.</div>
              ) : (
                visibleTasks.map((task) => {
                  const selected = selectedTask?.id === task.id;
                  return (
                    <button
                      key={task.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      className={`preset-list-item${selected ? ' selected' : ''}`}
                      onClick={() => {
                        setSelectedTaskId(task.id);
                        setPendingUndo(null);
                        setErrorText(null);
                      }}
                    >
                      <div className="ai-history-row-top">
                        <span className={`ai-outcome-badge ${task.outcome}`}>
                          {task.outcome}
                        </span>
                        <span className="muted-note">
                          {new Date(task.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                      <span className="ai-history-prompt-line">{task.promptPreview}</span>
                      <span className="muted-note">
                        {task.model || task.providerId}
                        {task.appliedChanges.length > 0
                          ? ` · ${task.appliedChanges.length} edit(s)`
                          : ''}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <div className="preset-detail-column">
            {!selectedTask ? (
              <div className="tree-empty-state">
                <p>Select an AI task record on the left to inspect details.</p>
              </div>
            ) : (
              <>
                <div className="preset-detail-header">
                  <div>
                    <h4>
                      {selectedTask.kind === 'diff-review'
                        ? 'AI Diff Review'
                        : selectedTask.kind === 'manual-apply'
                          ? 'Applied File Edit'
                          : 'AI Chat Request'}
                    </h4>
                    <div className="diff-meta-line">
                      <span>{new Date(selectedTask.createdAt).toLocaleString()}</span>
                      <span>
                        {selectedTask.providerId} · {selectedTask.model || 'Unset model'}
                      </span>
                      <span className={`ai-outcome-badge ${selectedTask.outcome}`}>
                        {selectedTask.outcome}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="preset-summary-grid">
                  <div>
                    <strong>Approved Context:</strong> {selectedTask.contextSummary}
                  </div>
                  {selectedTask.workspaceRoot && (
                    <div>
                      <strong>Workspace:</strong> {selectedTask.workspaceRoot}
                    </div>
                  )}
                </div>

                <div className="ai-history-block">
                  <div className="preset-section-label">Request / Prompt</div>
                  <pre className="text-input diagnostics-pre ai-history-pre">
                    {selectedTask.fullPrompt}
                  </pre>
                </div>

                {selectedTask.errorMessage && (
                  <div className="search-error" role="status">
                    Error: {selectedTask.errorMessage}
                  </div>
                )}

                {selectedTask.responsePreview && (
                  <div className="ai-history-block">
                    <div className="preset-section-label">Response Summary</div>
                    <pre className="text-input diagnostics-pre ai-history-pre">
                      {selectedTask.responsePreview}
                    </pre>
                  </div>
                )}

                <div className="ai-history-block">
                  <div className="preset-section-label">
                    Affected Files ({selectedTask.appliedChanges.length})
                  </div>

                  {pendingUndo && pendingUndo.task.id === selectedTask.id && (
                    <div className="git-confirm-card" role="region" aria-label="Confirm undo AI edit">
                      <strong>Confirm Undo AI Edit: {pendingUndo.change.relativePath}</strong>
                      <div className="git-confirm-meta">
                        {pendingUndo.change.existedBefore
                          ? 'Restores prior file content ONLY if current file still matches the AI-applied hash.'
                          : 'Deletes the AI-created file ONLY if current file still matches the AI-applied hash.'}
                      </div>
                      <div className="git-confirm-actions">
                        <button
                          type="button"
                          className="btn-secondary btn-small"
                          disabled={Boolean(undoBusyId)}
                          onClick={() => setPendingUndo(null)}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="btn-danger btn-small"
                          disabled={Boolean(undoBusyId)}
                          onClick={() => void handleConfirmUndo()}
                        >
                          {undoBusyId ? 'Reverting...' : 'Confirm Undo'}
                        </button>
                      </div>
                    </div>
                  )}

                  {selectedTask.appliedChanges.length === 0 ? (
                    <div className="muted-note">No file edits were applied from this task.</div>
                  ) : (
                    <div className="ai-history-changes-list">
                      {selectedTask.appliedChanges.map((change) => {
                        const sameWorkspace =
                          Boolean(activeWorkspaceRoot) &&
                          activeWorkspaceRoot!.toLowerCase() === change.workspaceRoot.toLowerCase();
                        const dirtyConflict = dirtyRelativePaths.some(
                          (p) => p.toLowerCase() === change.relativePath.toLowerCase(),
                        );
                        const snapshotAvailable =
                          !change.existedBefore ||
                          change.beforeContent !== null ||
                          Boolean(hasSessionSnapshot?.(change.id));
                        const canUndo =
                          change.undoStatus === 'applied' &&
                          sameWorkspace &&
                          !dirtyConflict &&
                          snapshotAvailable;

                        return (
                          <div key={change.id} className="ai-history-change-card">
                            <div className="ai-history-change-header">
                              <div>
                                <strong>{change.relativePath}</strong>{' '}
                                <span
                                  className={`ai-apply-kind-badge${change.existedBefore ? ' modify' : ' create'}`}
                                >
                                  {change.existedBefore ? 'Modified' : 'Created'}
                                </span>{' '}
                                <span
                                  className={`ai-outcome-badge${change.undoStatus === 'undone' ? ' cancelled' : ' succeeded'}`}
                                >
                                  {change.undoStatus === 'undone' ? 'Undone' : 'Applied'}
                                </span>
                              </div>
                              <div className="git-entry-actions">
                                {sameWorkspace &&
                                  onOpenRelativeFile &&
                                  (change.existedBefore || change.undoStatus === 'applied') && (
                                    <button
                                      type="button"
                                      className="btn-secondary btn-small"
                                      onClick={() => onOpenRelativeFile(change.relativePath)}
                                    >
                                      Open
                                    </button>
                                  )}
                                {change.undoStatus === 'applied' && (
                                  <button
                                    type="button"
                                    className="btn-secondary btn-small"
                                    disabled={!canUndo || Boolean(undoBusyId)}
                                    title={
                                      !sameWorkspace
                                        ? 'Open the matching workspace folder to undo this edit'
                                        : !snapshotAvailable
                                          ? 'Original pre-edit snapshot was omitted from disk history (secret-bearing or >256 KB) and cannot be undone after restart'
                                          : dirtyConflict
                                            ? 'Save or discard unsaved editor changes before undoing'
                                            : 'Revert this AI-applied change with hash conflict verification'
                                    }
                                    onClick={() =>
                                      setPendingUndo({ task: selectedTask, change })
                                    }
                                  >
                                    Undo AI Edit...
                                  </button>
                                )}
                              </div>
                            </div>
                            <div className="muted-note">
                              {change.summary} · {new Date(change.appliedAt).toLocaleTimeString()} ·
                              sha256:{change.afterContentHash.slice(0, 12)}
                              {change.undoStatus === 'undone' && change.undoneAt
                                ? ` · Reverted at ${new Date(change.undoneAt).toLocaleTimeString()}`
                                : ''}
                            </div>
                            {change.undoStatus === 'applied' && dirtyConflict && (
                              <div className="muted-note">
                                Unsaved changes exist in editor — save or discard before undoing.
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
