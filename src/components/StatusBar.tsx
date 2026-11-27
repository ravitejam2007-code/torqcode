import { getRelativeDisplayPath, isBufferDirty } from '../state/workspaceStore';
import type { OpenBuffer } from '../types/workspace';

interface StatusBarProps {
  workspaceRoot: string | null;
  activeBuffer: OpenBuffer | null;
  statusMessage: string;
  errorMessage: string | null;
}

export function StatusBar({
  workspaceRoot,
  activeBuffer,
  statusMessage,
  errorMessage,
}: StatusBarProps) {
  const dirty = activeBuffer ? isBufferDirty(activeBuffer) : false;

  return (
    <footer className={`status-bar${errorMessage ? ' has-error' : ''}`}>
      <div className="status-left">
        <span className="status-pill">Torqcode v0.1</span>
        <span className="status-text" title={errorMessage ?? statusMessage}>
          {errorMessage ? `Error: ${errorMessage}` : statusMessage}
        </span>
      </div>
      <div className="status-right">
        {activeBuffer && (
          <>
            <span className="status-meta" title={activeBuffer.path}>
              {getRelativeDisplayPath(workspaceRoot, activeBuffer.path)}
            </span>
            <span className="status-meta">{dirty ? 'Modified' : 'Saved'}</span>
            <span className="status-meta">{activeBuffer.language}</span>
          </>
        )}
      </div>
    </footer>
  );
}
