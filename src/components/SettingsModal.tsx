import { useEffect, useState } from 'react';
import { validateConfigFields } from '../ai/validation';
import type {
  AIConfigBundle,
  AIProviderConfig,
  AIProviderDescriptor,
} from '../ai/types';
import { CORE_SHORTCUTS } from '../keybindings/shortcuts';
import { getRecentLogs } from '../services/desktopBridge';
import type {
  EditorSettings,
  EditorTheme,
  PartialEditorSettings,
  SettingsBundle,
  WordWrapMode,
} from '../types/workspace';

export type SettingsModalTab = 'global' | 'project' | 'ai' | 'shortcuts' | 'diagnostics';

interface SettingsModalProps {
  isOpen: boolean;
  initialTab: SettingsModalTab;
  bundle: SettingsBundle;
  aiConfigBundle: AIConfigBundle;
  providerDescriptors: AIProviderDescriptor[];
  onClose: () => void;
  onSaveGlobal: (settings: EditorSettings) => Promise<void>;
  onSaveProject: (project: PartialEditorSettings) => Promise<void>;
  onSaveAiConfig: (config: AIProviderConfig) => Promise<void>;
  onSaveAiApiKey: (providerId: string, apiKey: string) => Promise<void>;
  onDeleteAiApiKey: (providerId: string) => Promise<void>;
}

export function SettingsModal({
  isOpen,
  initialTab,
  bundle,
  aiConfigBundle,
  providerDescriptors,
  onClose,
  onSaveGlobal,
  onSaveProject,
  onSaveAiConfig,
  onSaveAiApiKey,
  onDeleteAiApiKey,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsModalTab>(initialTab);
  const [globalDraft, setGlobalDraft] = useState<EditorSettings>(bundle.global);
  const [projectDraft, setProjectDraft] = useState<PartialEditorSettings>(bundle.project ?? {});
  const [aiDraft, setAiDraft] = useState<AIProviderConfig>(aiConfigBundle.config);
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [logs, setLogs] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [modalNotice, setModalNotice] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setTab(initialTab);
      setGlobalDraft(bundle.global);
      setProjectDraft(bundle.project ?? {});
      setAiDraft(aiConfigBundle.config);
      setApiKeyDraft('');
      setModalError(null);
      setModalNotice(null);
    }
  }, [isOpen, initialTab, bundle, aiConfigBundle.config]);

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
    setModalNotice(null);
    try {
      await onSaveProject(projectDraft);
      onClose();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  const activeDescriptor =
    providerDescriptors.find((d) => d.id === aiDraft.providerId) ?? providerDescriptors[0];

  async function handleSaveAiConfigClick() {
    const check = validateConfigFields(aiDraft, {
      requiresBaseUrl: activeDescriptor?.requiresBaseUrl ?? true,
    });
    if (!check.valid) {
      setModalError(check.errors.join(' '));
      setModalNotice(null);
      return;
    }

    setSaving(true);
    setModalError(null);
    setModalNotice(null);
    try {
      await onSaveAiConfig(check.config);
      setModalNotice('AI provider configuration saved.');
    } catch (err) {
      setModalError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveApiKeyClick() {
    const trimmedKey = apiKeyDraft.trim();
    if (!trimmedKey) {
      setModalError('Enter an API key before saving.');
      setModalNotice(null);
      return;
    }
    setSaving(true);
    setModalError(null);
    setModalNotice(null);
    try {
      await onSaveAiApiKey(aiDraft.providerId, trimmedKey);
      setApiKeyDraft('');
      setModalNotice('API key stored securely in OS credential storage.');
    } catch (err) {
      setModalError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteApiKeyClick() {
    setSaving(true);
    setModalError(null);
    setModalNotice(null);
    try {
      await onDeleteAiApiKey(aiDraft.providerId);
      setApiKeyDraft('');
      setModalNotice('API key removed from OS credential storage.');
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
            className={`modal-tab${tab === 'ai' ? ' active' : ''}`}
            onClick={() => setTab('ai')}
          >
            AI Provider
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
        {modalNotice && <div className="modal-notice">{modalNotice}</div>}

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

        {tab === 'ai' && (
          <div className="settings-form">
            <label className="field-row">
              <span>Provider</span>
              <select
                className="select-input"
                value={aiDraft.providerId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  const desc = providerDescriptors.find((d) => d.id === nextId);
                  setAiDraft({
                    ...aiDraft,
                    providerId: nextId,
                    baseUrl: desc?.defaultBaseUrl ?? aiDraft.baseUrl,
                    model: desc?.defaultModel ?? aiDraft.model,
                  });
                }}
              >
                {providerDescriptors.map((desc) => (
                  <option key={desc.id} value={desc.id}>
                    {desc.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="field-row">
              <span>API Base URL</span>
              <input
                type="url"
                className="text-input"
                placeholder="https://api.openai.com/v1"
                value={aiDraft.baseUrl}
                onChange={(e) => setAiDraft({ ...aiDraft, baseUrl: e.target.value })}
              />
            </label>

            <label className="field-row">
              <span>Model ID</span>
              <input
                type="text"
                list="torqcode-ai-models"
                className="text-input"
                placeholder="gpt-4o-mini"
                value={aiDraft.model}
                onChange={(e) => setAiDraft({ ...aiDraft, model: e.target.value })}
              />
              <datalist id="torqcode-ai-models">
                {(activeDescriptor?.suggestedModels ?? []).map((modelOption) => (
                  <option key={modelOption} value={modelOption} />
                ))}
              </datalist>
            </label>

            <label className="field-row">
              <span>Temperature (0.0–2.0, optional)</span>
              <input
                type="number"
                step="0.1"
                min={0}
                max={2}
                className="text-input"
                placeholder="Provider default"
                value={aiDraft.temperature ?? ''}
                onChange={(e) => {
                  const raw = e.target.value.trim();
                  setAiDraft({
                    ...aiDraft,
                    temperature: raw === '' ? null : Number(raw),
                  });
                }}
              />
            </label>

            <label className="field-row field-row-top">
              <span>System Prompt (optional)</span>
              <textarea
                rows={2}
                className="text-input modal-textarea"
                placeholder="Optional instructions prepended to conversations"
                value={aiDraft.systemPrompt}
                onChange={(e) => setAiDraft({ ...aiDraft, systemPrompt: e.target.value })}
              />
            </label>

            <div className="modal-actions">
              <button
                type="button"
                className="btn-primary"
                disabled={saving}
                onClick={() => void handleSaveAiConfigClick()}
              >
                Save Provider Config
              </button>
            </div>

            <div className="ai-credential-box">
              <div className="ai-credential-header">
                <strong>API Key ({aiConfigBundle.credential.backend})</strong>
                <span
                  className={`ai-status-badge${aiConfigBundle.credential.configured ? ' configured' : ' missing'}`}
                >
                  {aiConfigBundle.credential.configured
                    ? `Stored (${aiConfigBundle.credential.maskedHint ?? 'configured'})`
                    : 'Not configured'}
                </span>
              </div>

              <p className="muted-note">
                API keys are stored exclusively in OS secure credential storage and never written
                to settings files, localStorage, or diagnostic logs.
              </p>

              <div className="ai-key-input-row">
                <input
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  className="text-input"
                  aria-label="API Key"
                  placeholder={
                    aiConfigBundle.credential.configured
                      ? 'Enter a new API key to replace the stored key'
                      : 'Enter provider API key'
                  }
                  value={apiKeyDraft}
                  onChange={(e) => setApiKeyDraft(e.target.value)}
                />
                <button
                  type="button"
                  className="btn-primary"
                  disabled={saving || !apiKeyDraft.trim()}
                  onClick={() => void handleSaveApiKeyClick()}
                >
                  {aiConfigBundle.credential.configured ? 'Replace Key' : 'Save Key'}
                </button>
                <button
                  type="button"
                  className="btn-danger"
                  disabled={saving || !aiConfigBundle.credential.configured}
                  onClick={() => void handleDeleteApiKeyClick()}
                >
                  Remove Key
                </button>
              </div>
            </div>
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
