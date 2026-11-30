import { getRelativeDisplayPath, isBufferDirty } from '../state/workspaceStore';
import type { EditorTheme, OpenBuffer } from '../types/workspace';

interface StatusBarProps {
  workspaceRoot: string | null;
  activeBuffer: OpenBuffer | null;
  theme: EditorTheme;
  terminalOpen: boolean;
  aiChatOpen: boolean;
  gitPanelOpen?: boolean;
  gitBranch?: string | null;
  gitChangesCount?: number;
  statusMessage: string;
  errorMessage: string | null;
  onToggleTerminal: () => void;
  onToggleAiChat: () => void;
  onToggleGitPanel?: () => void;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
  onOpenShortcuts: () => void;
}

export function StatusBar({
  workspaceRoot,
  activeBuffer,
  theme,
  terminalOpen,
  aiChatOpen,
  gitPanelOpen = false,
  gitBranch = null,
  gitChangesCount = 0,
  statusMessage,
  errorMessage,
  onToggleTerminal,
  onToggleAiChat,
  onToggleGitPanel,
  onToggleTheme,
  onOpenSettings,
  onOpenShortcuts,
}: StatusBarProps) {
  const dirty = activeBuffer ? isBufferDirty(activeBuffer) : false;

  return (
    <footer className={`status-bar${errorMessage ? ' has-error' : ''}`}>
      <div className="status-left">
        <span className="status-pill">Torqcode</span>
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
        {onToggleGitPanel && (
          <button
            type="button"
            className="status-btn"
            onClick={onToggleGitPanel}
            title="Toggle Git Source Control (Ctrl+Shift+G)"
          >
            {gitBranch
              ? `Git: ${gitBranch}${gitChangesCount > 0 ? ` (${gitChangesCount})` : ''}`
              : gitPanelOpen
                ? 'Git: On'
                : 'Git: Off'}
          </button>
        )}
        <button
          type="button"
          className="status-btn"
          onClick={onToggleAiChat}
          title="Toggle AI Chat Panel (Ctrl+Shift+A)"
        >
          {aiChatOpen ? 'AI: On' : 'AI: Off'}
        </button>
        <button
          type="button"
          className="status-btn"
          onClick={onToggleTerminal}
          title="Toggle Integrated Terminal (Ctrl+`)"
        >
          {terminalOpen ? 'Terminal: On' : 'Terminal: Off'}
        </button>
        <button
          type="button"
          className="status-btn"
          onClick={onToggleTheme}
          title="Toggle Theme (Ctrl+Shift+L)"
        >
          Theme: {theme === 'light' ? 'Light' : 'Dark'}
        </button>
        <button
          type="button"
          className="status-btn"
          onClick={onOpenSettings}
          title="Settings (Ctrl+,)"
        >
          Settings
        </button>
        <button
          type="button"
          className="status-btn"
          onClick={onOpenShortcuts}
          title="Keyboard Shortcuts (F1)"
        >
          Shortcuts
        </button>
      </div>
    </footer>
  );
}
