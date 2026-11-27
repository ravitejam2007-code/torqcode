import { getRelativeDisplayPath, isBufferDirty } from '../state/workspaceStore';
import type { EditorTheme, OpenBuffer } from '../types/workspace';

interface StatusBarProps {
  workspaceRoot: string | null;
  activeBuffer: OpenBuffer | null;
  theme: EditorTheme;
  terminalOpen: boolean;
  aiChatOpen: boolean;
  activePresetName: string | null;
  statusMessage: string;
  errorMessage: string | null;
  onToggleTerminal: () => void;
  onToggleAiChat: () => void;
  onOpenPresets: () => void;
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
  activePresetName,
  statusMessage,
  errorMessage,
  onToggleTerminal,
  onToggleAiChat,
  onOpenPresets,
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
        <button
          type="button"
          className="status-btn"
          onClick={onOpenPresets}
          title="Workspace Layouts and Presets (Ctrl+Alt+P)"
        >
          Preset: {activePresetName ?? 'Custom'}
        </button>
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
