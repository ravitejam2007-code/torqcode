import { useState } from 'react';
import { formatGitChangeLabel, groupGitStatusEntries } from '../git/diffUtils';
import type { GitStatusEntry, GitStatusSnapshot } from '../types/workspace';

export type PendingGitConfirmation =
  | { kind: 'stage'; paths: string[]; title: string }
  | { kind: 'unstage'; paths: string[]; title: string }
  | { kind: 'commit'; message: string; branch: string; stagedPaths: string[] };

export interface GitPanelProps {
  workspaceRoot: string | null;
  status: GitStatusSnapshot | null;
  loading: boolean;
  busyAction: string | null;
  actionError: string | null;
  onRefresh: () => void;
  onViewDiff: (entry: GitStatusEntry, staged: boolean) => void;
  onStagePaths: (paths: string[]) => Promise<void> | void;
  onUnstagePaths: (paths: string[]) => Promise<void> | void;
  onCommit: (message: string) => Promise<void> | void;
  onDismissError: () => void;
}

export function GitPanel({
  workspaceRoot,
  status,
  loading,
  busyAction,
  actionError,
  onRefresh,
  onViewDiff,
  onStagePaths,
  onUnstagePaths,
  onCommit,
  onDismissError,
}: GitPanelProps) {
  const [commitMessage, setCommitMessage] = useState('');
  const [pendingConfirm, setPendingConfirm] = useState<PendingGitConfirmation | null>(null);

  if (!workspaceRoot) {
    return (
      <aside className="sidebar-content" aria-label="Git Source Control">
        <div className="sidebar-header">
          <span className="sidebar-title">GIT SOURCE CONTROL</span>
        </div>
        <div className="tree-empty-state">
          <p>Open a project folder to inspect Git status, diffs, and commits.</p>
        </div>
      </aside>
    );
  }

  if (status && !status.available) {
    return (
      <aside className="sidebar-content" aria-label="Git Source Control">
        <div className="sidebar-header">
          <span className="sidebar-title">GIT SOURCE CONTROL</span>
          <button
            type="button"
            className="btn-secondary btn-small"
            onClick={onRefresh}
            disabled={loading}
          >
            Retry
          </button>
        </div>
        <div className="git-notice-box" role="status">
          <strong>Git CLI Unavailable</strong>
          <p>{status.error ?? 'Install Git and ensure git is on PATH.'}</p>
        </div>
      </aside>
    );
  }

  if (status && !status.isRepo) {
    return (
      <aside className="sidebar-content" aria-label="Git Source Control">
        <div className="sidebar-header">
          <span className="sidebar-title">GIT SOURCE CONTROL</span>
          <button
            type="button"
            className="btn-secondary btn-small"
            onClick={onRefresh}
            disabled={loading}
          >
            Refresh
          </button>
        </div>
        <div className="git-notice-box" role="status">
          <strong>Not a Git Repository</strong>
          <p>{status.error ?? 'This workspace folder is not initialized as a Git repository.'}</p>
        </div>
      </aside>
    );
  }

  const grouped = groupGitStatusEntries(status?.entries ?? []);
  const branchLabel = status?.branch || 'HEAD';
  const busy = Boolean(loading || busyAction);

  async function handleConfirmPending() {
    if (!pendingConfirm) {
      return;
    }
    const current = pendingConfirm;
    setPendingConfirm(null);
    if (current.kind === 'stage') {
      await onStagePaths(current.paths);
    } else if (current.kind === 'unstage') {
      await onUnstagePaths(current.paths);
    } else if (current.kind === 'commit') {
      await onCommit(current.message);
      setCommitMessage('');
    }
  }

  const unstagedAndUntrackedPaths = [
    ...grouped.unstaged.map((e) => e.path),
    ...grouped.untracked.map((e) => e.path),
  ];

  return (
    <aside className="sidebar-content git-panel" aria-label="Git Source Control">
      <div className="sidebar-header">
        <span className="sidebar-title">GIT ({branchLabel})</span>
        <div className="sidebar-header-actions">
          <button
            type="button"
            className="btn-secondary btn-small"
            onClick={onRefresh}
            disabled={busy}
            title="Refresh Git status"
          >
            {loading ? '...' : 'Refresh'}
          </button>
        </div>
      </div>

      {status && (status.ahead > 0 || status.behind > 0 || !status.hasHead) && (
        <div className="git-branch-strip">
          {!status.hasHead && <span>Unborn repository (no commits yet)</span>}
          {status.ahead > 0 && <span>Ahead {status.ahead}</span>}
          {status.behind > 0 && <span>Behind {status.behind}</span>}
        </div>
      )}

      {actionError && (
        <div className="search-error git-error-row" role="alert">
          <span>{actionError}</span>
          <button type="button" className="btn-secondary btn-small" onClick={onDismissError}>
            Dismiss
          </button>
        </div>
      )}

      {pendingConfirm && (
        <div className="git-confirm-card" role="region" aria-label="Confirm Git operation">
          <strong>
            {pendingConfirm.kind === 'commit'
              ? `Confirm Commit on ${pendingConfirm.branch}`
              : pendingConfirm.title}
          </strong>
          {pendingConfirm.kind === 'commit' ? (
            <>
              <div className="git-confirm-msg">"{pendingConfirm.message}"</div>
              <div className="git-confirm-meta">
                Staged files ({pendingConfirm.stagedPaths.length}):{' '}
                {pendingConfirm.stagedPaths.join(', ')}
              </div>
            </>
          ) : (
            <div className="git-confirm-meta">
              Paths ({pendingConfirm.paths.length}): {pendingConfirm.paths.join(', ')}
            </div>
          )}
          <div className="git-confirm-actions">
            <button
              type="button"
              className="btn-secondary btn-small"
              disabled={busy}
              onClick={() => setPendingConfirm(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn-primary btn-small"
              disabled={busy}
              onClick={() => void handleConfirmPending()}
            >
              Confirm
            </button>
          </div>
        </div>
      )}

      <div className="git-commit-box">
        <textarea
          rows={2}
          className="text-input git-commit-input"
          aria-label="Commit message"
          placeholder="Commit message for staged changes..."
          value={commitMessage}
          onChange={(e) => setCommitMessage(e.target.value)}
        />
        <button
          type="button"
          className="btn-primary btn-small"
          disabled={busy || !commitMessage.trim() || grouped.staged.length === 0}
          onClick={() =>
            setPendingConfirm({
              kind: 'commit',
              message: commitMessage.trim(),
              branch: branchLabel,
              stagedPaths: grouped.staged.map((e) => e.path),
            })
          }
        >
          Commit Staged ({grouped.staged.length})...
        </button>
      </div>

      <div className="tree-scroll git-sections">
        {grouped.totalChanges === 0 && (
          <div className="tree-empty-state">
            <p>Working tree clean on {branchLabel}.</p>
          </div>
        )}

        {grouped.conflicted.length > 0 && (
          <section className="git-section">
            <div className="git-section-header">
              <span>Conflicts ({grouped.conflicted.length})</span>
            </div>
            {grouped.conflicted.map((entry) => (
              <div key={`conflicted:${entry.path}`} className="git-entry-row">
                <button
                  type="button"
                  className="git-entry-main"
                  onClick={() => onViewDiff(entry, false)}
                  title={`View conflict diff for ${entry.path}`}
                >
                  <span className="git-badge conflict">
                    {formatGitChangeLabel(entry, 'conflicted')}
                  </span>
                  <span className="git-entry-path">{entry.path}</span>
                </button>
                <div className="git-entry-actions">
                  <button
                    type="button"
                    className="btn-secondary btn-small"
                    disabled={busy}
                    onClick={() => onViewDiff(entry, false)}
                  >
                    Diff
                  </button>
                </div>
              </div>
            ))}
          </section>
        )}

        <section className="git-section">
          <div className="git-section-header">
            <span>Staged Changes ({grouped.staged.length})</span>
            {grouped.staged.length > 0 && (
              <button
                type="button"
                className="btn-secondary btn-small"
                disabled={busy}
                onClick={() =>
                  setPendingConfirm({
                    kind: 'unstage',
                    paths: grouped.staged.map((e) => e.path),
                    title: 'Confirm Unstage All Staged Changes',
                  })
                }
              >
                Unstage All
              </button>
            )}
          </div>
          {grouped.staged.map((entry) => (
            <div key={`staged:${entry.path}`} className="git-entry-row">
              <button
                type="button"
                className="git-entry-main"
                onClick={() => onViewDiff(entry, true)}
                title={`View staged diff for ${entry.path}`}
              >
                <span className="git-badge staged">{formatGitChangeLabel(entry, 'staged')}</span>
                <span className="git-entry-path">{entry.path}</span>
              </button>
              <div className="git-entry-actions">
                <button
                  type="button"
                  className="btn-secondary btn-small"
                  disabled={busy}
                  onClick={() => onViewDiff(entry, true)}
                >
                  Diff
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-small"
                  disabled={busy}
                  title={`Unstage ${entry.path}`}
                  onClick={() =>
                    setPendingConfirm({
                      kind: 'unstage',
                      paths: [entry.path],
                      title: 'Confirm Unstage File',
                    })
                  }
                >
                  -
                </button>
              </div>
            </div>
          ))}
        </section>

        <section className="git-section">
          <div className="git-section-header">
            <span>
              Working Changes ({grouped.unstaged.length + grouped.untracked.length})
            </span>
            {unstagedAndUntrackedPaths.length > 0 && (
              <button
                type="button"
                className="btn-secondary btn-small"
                disabled={busy}
                onClick={() =>
                  setPendingConfirm({
                    kind: 'stage',
                    paths: unstagedAndUntrackedPaths,
                    title: 'Confirm Stage All Working Changes',
                  })
                }
              >
                Stage All
              </button>
            )}
          </div>

          {grouped.unstaged.map((entry) => (
            <div key={`unstaged:${entry.path}`} className="git-entry-row">
              <button
                type="button"
                className="git-entry-main"
                onClick={() => onViewDiff(entry, false)}
                title={`View working tree diff for ${entry.path}`}
              >
                <span className="git-badge modified">
                  {formatGitChangeLabel(entry, 'unstaged')}
                </span>
                <span className="git-entry-path">{entry.path}</span>
              </button>
              <div className="git-entry-actions">
                <button
                  type="button"
                  className="btn-secondary btn-small"
                  disabled={busy}
                  onClick={() => onViewDiff(entry, false)}
                >
                  Diff
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-small"
                  disabled={busy}
                  title={`Stage ${entry.path}`}
                  onClick={() =>
                    setPendingConfirm({
                      kind: 'stage',
                      paths: [entry.path],
                      title: 'Confirm Stage File',
                    })
                  }
                >
                  +
                </button>
              </div>
            </div>
          ))}

          {grouped.untracked.map((entry) => (
            <div key={`untracked:${entry.path}`} className="git-entry-row">
              <button
                type="button"
                className="git-entry-main"
                onClick={() => onViewDiff(entry, false)}
                title={`View untracked file diff for ${entry.path}`}
              >
                <span className="git-badge untracked">U</span>
                <span className="git-entry-path">{entry.path}</span>
              </button>
              <div className="git-entry-actions">
                <button
                  type="button"
                  className="btn-secondary btn-small"
                  disabled={busy}
                  onClick={() => onViewDiff(entry, false)}
                >
                  Diff
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-small"
                  disabled={busy}
                  title={`Stage ${entry.path}`}
                  onClick={() =>
                    setPendingConfirm({
                      kind: 'stage',
                      paths: [entry.path],
                      title: 'Confirm Stage Untracked File',
                    })
                  }
                >
                  +
                </button>
              </div>
            </div>
          ))}
        </section>
      </div>
    </aside>
  );
}
