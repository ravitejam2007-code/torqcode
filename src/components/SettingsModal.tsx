import { useEffect, useState } from 'react';
import { CORE_SHORTCUTS } from '../keybindings/shortcuts';
import { getRecentLogs } from '../services/desktopBridge';
import type {
  EditorSettings,
  EditorTheme,
  PartialEditorSettings,
  SettingsBundle,
  WordWrapMode,
} from '../types/workspace';

export type SettingsModalTab = 'global' | 'project' | 'shortcuts' | 'diagnostics';

interface SettingsModalProps {
  isOpen: boolean;
  initialTab: SettingsModalTab;
  bundle: SettingsBundle;
  onClose: () => void;
  onSaveGlobal: (settings: EditorSettings) => Promise<void>;
  onSaveProject: (project: PartialEditorSettings) => Promise<void>;
}

export function SettingsModal({
  isOpen,
  initialTab,
  bundle,
  onClose,
  onSaveGlobal,
  onSaveProject,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsModalTab>(initialTab);
  const [globalDraft, setGlobalDraft] = useState<EditorSettings>(bundle.global);
  const [projectDraft, setProjectDraft] = useState<PartialEditorSettings>(bundle.project ?? {});
  const [logs, setLogs] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setTab(initialTab);
      setGlobalDraft(bundle.global);
      setProjectDraft(bundle.project ?? {});
      setModalError(null);
    }
  }, [isOpen, initialTab, bundle]);

  useEffect(() => {
    if (isOpen && tab === 'diagnostics') {
      void getRecentLogs()
        .then((lines) => setLogs(lines))
        .catch(() => setLogs(['Unable to load diagnostic logs.']));
    }
  }, [isOpen, tab]);

  if (!isOpen) {
    return null;
  }

  async function handleSaveGlobalClick() {
    setSaving(true);
    setModalError(null);
    try {
      await onSaveGlobal(globalDraft);
      onClose();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveProjectClick() {
    setSaving(true);
    setModalError(null);
    try {
      await onSaveProject(projectDraft);
      onClose();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Settings and Diagnostics">
      <div className="modal-card modal-wide">
        <div className="modal-header">
          <h3>Torqcode Settings</h3>
          <button type="button" className="btn-secondary btn-small" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="modal-tabs">
          <button
            type="button"
            className={`modal-tab${tab === 'global' ? ' active' : ''}`}
            onClick={() => setTab('global')}
          >
            Global Settings
          </button>
          <button
            type="button"
            className={`modal-tab${tab === 'project' ? ' active' : ''}`}
            onClick={() => setTab('project')}
          >
            Project Overrides
          </button>
          <button
            type="button"
            className={`modal-tab${tab === 'shortcuts' ? ' active' : ''}`}
            onClick={() => setTab('shortcuts')}
          >
            Keyboard Shortcuts
          </button>
          <button
            type="button"
            className={`modal-tab${tab === 'diagnostics' ? ' active' : ''}`}
            onClick={() => setTab('diagnostics')}
          >
            Diagnostics Log
          </button>
        </div>

        {modalError && <div className="search-error">{modalError}</div>}

        {tab === 'global' && (
          <div className="settings-form">
            <label className="field-row">
              <span>Theme</span>
              <select
                className="select-input"
                value={globalDraft.theme}
                onChange={(e) =>
                  setGlobalDraft({ ...globalDraft, theme: e.target.value as EditorTheme })
                }
              >
                <option value="dark">Dark</option>
                <option value="light">Light</option>
              </select>
            </label>

            <label className="field-row">
              <span>Editor Font Size (10–28)</span>
              <input
                type="number"
                className="text-input"
                min={10}
                max={28}
                value={globalDraft.fontSize}
                onChange={(e) =>
                  setGlobalDraft({ ...globalDraft, fontSize: Number(e.target.value) || 14 })
                }
              />
            </label>

            <label className="field-row">
              <span>Tab Size (1–8)</span>
              <input
                type="number"
                className="text-input"
                min={1}
                max={8}
                value={globalDraft.tabSize}
                onChange={(e) =>
                  setGlobalDraft({ ...globalDraft, tabSize: Number(e.target.value) || 2 })
                }
              />
            </label>

            <label className="field-row">
              <span>Word Wrap</span>
              <select
                className="select-input"
                value={globalDraft.wordWrap}
                onChange={(e) =>
                  setGlobalDraft({ ...globalDraft, wordWrap: e.target.value as WordWrapMode })
                }
              >
                <option value="off">Off</option>
                <option value="on">On</option>
              </select>
            </label>

            <label className="field-row">
              <span>Default Terminal Shell (blank = powershell.exe)</span>
              <input
                type="text"
                className="text-input"
                placeholder="powershell.exe, pwsh.exe, cmd.exe"
                value={globalDraft.terminalShell}
                onChange={(e) =>
                  setGlobalDraft({ ...globalDraft, terminalShell: e.target.value })
                }
              />
            </label>

            <div className="modal-actions">
              <button
                type="button"
                className="btn-primary"
                disabled={saving}
                onClick={() => void handleSaveGlobalClick()}
              >
                Save Global Settings
              </button>
            </div>
          </div>
        )}

        {tab === 'project' && (
          <div className="settings-form">
            {!bundle.hasWorkspace ? (
              <p className="muted-note">
                Open a project folder to edit project-level overrides in `.torqcode/settings.json`.
              </p>
            ) : (
              <>
                <p className="muted-note">
                  Saved to `.torqcode/settings.json`. Blank / Inherit values fall back to Global
                  Settings.
                </p>
                <label className="field-row">
                  <span>Theme Override</span>
                  <select
                    className="select-input"
                    value={projectDraft.theme ?? ''}
                    onChange={(e) =>
                      setProjectDraft({
                        ...projectDraft,
                        theme: e.target.value ? (e.target.value as EditorTheme) : undefined,
                      })
                    }
                  >
                    <option value="">Inherit ({bundle.global.theme})</option>
                    <option value="dark">Dark</option>
                    <option value="light">Light</option>
                  </select>
                </label>

                <label className="field-row">
                  <span>Font Size Override</span>
                  <input
                    type="number"
                    className="text-input"
                    min={10}
                    max={28}
                    placeholder={`Inherit (${bundle.global.fontSize})`}
                    value={projectDraft.fontSize ?? ''}
                    onChange={(e) =>
                      setProjectDraft({
                        ...projectDraft,
                        fontSize: e.target.value ? Number(e.target.value) : undefined,
                      })
                    }
                  />
                </label>

                <label className="field-row">
                  <span>Tab Size Override</span>
                  <input
                    type="number"
                    className="text-input"
                    min={1}
                    max={8}
                    placeholder={`Inherit (${bundle.global.tabSize})`}
                    value={projectDraft.tabSize ?? ''}
                    onChange={(e) =>
                      setProjectDraft({
                        ...projectDraft,
                        tabSize: e.target.value ? Number(e.target.value) : undefined,
                      })
                    }
                  />
                </label>

                <label className="field-row">
                  <span>Word Wrap Override</span>
                  <select
                    className="select-input"
                    value={projectDraft.wordWrap ?? ''}
                    onChange={(e) =>
                      setProjectDraft({
                        ...projectDraft,
                        wordWrap: e.target.value ? (e.target.value as WordWrapMode) : undefined,
                      })
                    }
                  >
                    <option value="">Inherit ({bundle.global.wordWrap})</option>
                    <option value="off">Off</option>
                    <option value="on">On</option>
                  </select>
                </label>

                <label className="field-row">
                  <span>Terminal Shell Override</span>
                  <input
                    type="text"
                    className="text-input"
                    placeholder={`Inherit (${bundle.global.terminalShell || 'powershell.exe'})`}
                    value={projectDraft.terminalShell ?? ''}
                    onChange={(e) =>
                      setProjectDraft({
                        ...projectDraft,
                        terminalShell: e.target.value || undefined,
                      })
                    }
                  />
                </label>

                <div className="modal-actions">
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => setProjectDraft({})}
                  >
                    Clear Overrides
                  </button>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={saving}
                    onClick={() => void handleSaveProjectClick()}
                  >
                    Save Project Settings
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {tab === 'shortcuts' && (
          <div className="shortcuts-list">
            {CORE_SHORTCUTS.map((item) => (
              <div key={item.action} className="shortcut-row">
                <span>{item.label}</span>
                <kbd className="shortcut-kbd">{item.keyDisplay}</kbd>
              </div>
            ))}
          </div>
        )}

        {tab === 'diagnostics' && (
          <div className="diagnostics-box">
            <pre className="diagnostics-pre">
              {logs.length > 0 ? logs.join('\n') : 'No diagnostic log entries recorded yet.'}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}
