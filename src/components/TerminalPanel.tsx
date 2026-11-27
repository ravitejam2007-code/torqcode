import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import { matchShortcut } from '../keybindings/shortcuts';
import {
  closeTerminal,
  createTerminal,
  onTerminalData,
  onTerminalExit,
  resizeTerminal,
  writeTerminal,
} from '../services/desktopBridge';
import type { EditorTheme } from '../types/workspace';

interface TerminalSessionInfo {
  id: string;
  shell: string;
  exited: boolean;
}

interface MountedTerminal {
  term: Terminal;
  fit: FitAddon;
  container: HTMLDivElement;
}

interface TerminalPanelProps {
  isOpen: boolean;
  height?: number;
  fillContainer?: boolean;
  theme: EditorTheme;
  configuredShell: string;
  onClosePanel: () => void;
  onError: (message: string) => void;
}

function getTerminalTheme(theme: EditorTheme) {
  if (theme === 'light') {
    return {
      background: '#ffffff',
      foreground: '#1e293b',
      cursor: '#0284c7',
      selectionBackground: 'rgba(2, 132, 199, 0.25)',
    };
  }
  return {
    background: '#0b1120',
    foreground: '#e2e8f0',
    cursor: '#38bdf8',
    selectionBackground: 'rgba(56, 189, 248, 0.3)',
  };
}

export function TerminalPanel({
  isOpen,
  height,
  fillContainer = false,
  theme,
  configuredShell,
  onClosePanel,
  onError,
}: TerminalPanelProps) {
  const [sessions, setSessions] = useState<TerminalSessionInfo[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [selectedShell, setSelectedShell] = useState<string>('');
  const hostRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef<Map<string, MountedTerminal>>(new Map());
  const themeRef = useRef(theme);
  const activeIdRef = useRef(activeId);
  const spawningRef = useRef(false);

  themeRef.current = theme;
  activeIdRef.current = activeId;

  const attachMountedTerminal = useCallback((id: string) => {
    const host = hostRef.current;
    if (!host) {
      return;
    }
    for (const [key, entry] of mountedRef.current.entries()) {
      entry.container.style.display = key === id ? 'block' : 'none';
      if (key === id) {
        if (entry.container.parentElement !== host) {
          host.appendChild(entry.container);
        }
        window.requestAnimationFrame(() => {
          entry.fit.fit();
          void resizeTerminal(id, entry.term.cols, entry.term.rows);
          entry.term.focus();
        });
      }
    }
  }, []);

  const spawnSession = useCallback(
    async (shellOverride?: string) => {
      if (spawningRef.current) {
        return;
      }
      spawningRef.current = true;
      try {
        const result = await createTerminal(80, 24, shellOverride || null);
        const container = document.createElement('div');
        container.className = 'terminal-instance';
        container.style.width = '100%';
        container.style.height = '100%';

        const term = new Terminal({
          cursorBlink: true,
          fontSize: 13,
          fontFamily: 'Consolas, "Cascadia Mono", monospace',
          theme: getTerminalTheme(themeRef.current),
        });
        const fit = new FitAddon();
        term.loadAddon(fit);

        term.attachCustomKeyEventHandler((ev) => {
          const action = matchShortcut(ev, { inInput: false, inTerminal: true });
          if (action) {
            return false;
          }
          return true;
        });

        term.onData((data) => {
          void writeTerminal(result.id, data);
        });

        term.open(container);
        mountedRef.current.set(result.id, { term, fit, container });

        setSessions((prev) => [
          ...prev,
          { id: result.id, shell: result.shell, exited: false },
        ]);
        setActiveId(result.id);
      } catch (err) {
        onError(err instanceof Error ? err.message : String(err));
      } finally {
        spawningRef.current = false;
      }
    },
    [onError],
  );

  const handleCloseSession = useCallback(
    async (id: string) => {
      await closeTerminal(id).catch(() => undefined);
      const entry = mountedRef.current.get(id);
      if (entry) {
        entry.term.dispose();
        entry.container.remove();
        mountedRef.current.delete(id);
      }
      setSessions((prev) => {
        const remaining = prev.filter((s) => s.id !== id);
        if (activeIdRef.current === id) {
          setActiveId(remaining[remaining.length - 1]?.id ?? null);
        }
        return remaining;
      });
    },
    [],
  );

  useEffect(() => {
    let unlistenData: (() => void) | null = null;
    let unlistenExit: (() => void) | null = null;

    void onTerminalData((payload) => {
      const entry = mountedRef.current.get(payload.id);
      entry?.term.write(payload.data);
    }).then((fn) => {
      unlistenData = fn;
    });

    void onTerminalExit((payload) => {
      const entry = mountedRef.current.get(payload.id);
      entry?.term.writeln('\r\n[Process exited]');
      setSessions((prev) =>
        prev.map((s) => (s.id === payload.id ? { ...s, exited: true } : s)),
      );
    }).then((fn) => {
      unlistenExit = fn;
    });

    return () => {
      unlistenData?.();
      unlistenExit?.();
      for (const [id, entry] of mountedRef.current.entries()) {
        void closeTerminal(id).catch(() => undefined);
        entry.term.dispose();
        entry.container.remove();
      }
      mountedRef.current.clear();
    };
  }, []);

  useEffect(() => {
    for (const entry of mountedRef.current.values()) {
      entry.term.options.theme = getTerminalTheme(theme);
    }
  }, [theme]);

  useEffect(() => {
    if (isOpen && sessions.length === 0) {
      void spawnSession(selectedShell);
    }
  }, [isOpen, sessions.length, spawnSession, selectedShell]);

  useEffect(() => {
    if (isOpen && activeId) {
      attachMountedTerminal(activeId);
    }
  }, [isOpen, activeId, attachMountedTerminal, height]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !isOpen) {
      return;
    }
    const observer = new ResizeObserver(() => {
      const id = activeIdRef.current;
      if (!id) {
        return;
      }
      const entry = mountedRef.current.get(id);
      if (!entry) {
        return;
      }
      entry.fit.fit();
      void resizeTerminal(id, entry.term.cols, entry.term.rows);
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, [isOpen]);

  if (!isOpen && sessions.length === 0) {
    return null;
  }

  return (
    <section
      className={`terminal-panel${fillContainer ? ' terminal-panel-fill' : ''}`}
      style={{
        display: isOpen ? 'flex' : 'none',
        ...(fillContainer ? {} : { height }),
      }}
      aria-label="Integrated Terminal"
    >
      <div className="terminal-header">
        <div className="terminal-tabs">
          <span className="terminal-title">TERMINAL</span>
          {sessions.map((session, idx) => (
            <div
              key={session.id}
              className={`terminal-tab${session.id === activeId ? ' active' : ''}`}
              onClick={() => setActiveId(session.id)}
            >
              <span>
                #{idx + 1} {session.shell}
                {session.exited ? ' (exited)' : ''}
              </span>
              <button
                type="button"
                className="tab-close"
                aria-label={`Kill terminal ${idx + 1}`}
                onClick={(e) => {
                  e.stopPropagation();
                  void handleCloseSession(session.id);
                }}
              >
                ×
              </button>
            </div>
          ))}
        </div>

        <div className="terminal-actions">
          <select
            aria-label="Shell for new terminal"
            className="select-input"
            value={selectedShell}
            onChange={(e) => setSelectedShell(e.target.value)}
          >
            <option value="">
              Default ({configuredShell || 'powershell.exe'})
            </option>
            <option value="powershell.exe">Windows PowerShell</option>
            <option value="pwsh.exe">PowerShell 7 (pwsh)</option>
            <option value="cmd.exe">Command Prompt (cmd)</option>
          </select>
          <button
            type="button"
            className="btn-secondary btn-small"
            onClick={() => void spawnSession(selectedShell)}
            title="Start New Terminal"
          >
            + New
          </button>
          <button
            type="button"
            className="btn-secondary btn-small"
            onClick={onClosePanel}
            title="Hide Terminal (Ctrl+`)"
          >
            Hide
          </button>
        </div>
      </div>

      <div ref={hostRef} className="terminal-host" />
    </section>
  );
}
