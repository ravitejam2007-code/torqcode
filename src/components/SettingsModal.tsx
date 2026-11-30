import { useEffect, useRef, useState } from 'react';
import {
  COMPATIBLE_PROVIDER_PRESETS,
  findMatchingCompatiblePreset,
} from '../ai/compatiblePresets';
import {
  OPENAI_COMPATIBLE_PROVIDER_ID,
  OPENAI_PROVIDER_ID,
  sanitizeSecretText,
  validateApiKeyInput,
  validateConfigFields,
} from '../ai/validation';
import type {
  AIConfigBundle,
  AICredentialStatus,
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
  onCheckProviderCredential?: (providerId: string) => Promise<AICredentialStatus>;
}

function normalizeInitialAiDraft(config: AIProviderConfig): AIProviderConfig {
  const providerId = config.providerId.trim() || OPENAI_PROVIDER_ID;
  const fallbackName =
    providerId === OPENAI_COMPATIBLE_PROVIDER_ID ? 'OpenAI-Compatible' : 'OpenAI';
  return {
    ...config,
    providerId,
    displayName: config.displayName?.trim() || fallbackName,
  };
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
  onCheckProviderCredential,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsModalTab>(initialTab);
  const [globalDraft, setGlobalDraft] = useState<EditorSettings>(bundle.global);
  const [projectDraft, setProjectDraft] = useState<PartialEditorSettings>(bundle.project ?? {});
  const [aiDraft, setAiDraft] = useState<AIProviderConfig>(() =>
    normalizeInitialAiDraft(aiConfigBundle.config),
  );
  const [displayedCredential, setDisplayedCredential] = useState<AICredentialStatus>(
    aiConfigBundle.credential,
  );
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [logs, setLogs] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [modalNotice, setModalNotice] = useState<string | null>(null);
  const draftsByProviderRef = useRef<Record<string, AIProviderConfig>>({});
  const credentialQueryIdRef = useRef(0);

  useEffect(() => {
    if (isOpen) {
      const normalized = normalizeInitialAiDraft(aiConfigBundle.config);
      setTab(initialTab);
      setGlobalDraft(bundle.global);
      setProjectDraft(bundle.project ?? {});
      setAiDraft(normalized);
      draftsByProviderRef.current = { [normalized.providerId]: normalized };
      setDisplayedCredential(
        aiConfigBundle.credential.providerId === normalized.providerId
          ? aiConfigBundle.credential
          : {
              providerId: normalized.providerId,
              configured: false,
              maskedHint: null,
              backend: aiConfigBundle.credential.backend,
            },
      );
      setApiKeyDraft('');
      setModalError(null);
      setModalNotice(null);
    }
  }, [isOpen, initialTab, bundle, aiConfigBundle.config, aiConfigBundle.credential]);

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

  async function refreshCredentialForProvider(providerId: string): Promise<AICredentialStatus | null> {
    if (aiConfigBundle.credential.providerId === providerId && !onCheckProviderCredential) {
      setDisplayedCredential(aiConfigBundle.credential);
      return aiConfigBundle.credential;
    }

    const queryId = credentialQueryIdRef.current + 1;
    credentialQueryIdRef.current = queryId;

    if (!onCheckProviderCredential) {
      const fallback: AICredentialStatus = {
        providerId,
        configured: false,
        maskedHint: null,
        backend: aiConfigBundle.credential.backend,
      };
      setDisplayedCredential(fallback);
      return fallback;
    }

    try {
      const status = await onCheckProviderCredential(providerId);
      if (credentialQueryIdRef.current === queryId) {
        setDisplayedCredential(status);
      }
      return status;
    } catch {
      if (credentialQueryIdRef.current === queryId) {
        setDisplayedCredential({
          providerId,
          configured: false,
          maskedHint: null,
          backend: aiConfigBundle.credential.backend,
        });
      }
      return null;
    }
  }

  function safeErrorText(err: unknown): string {
    const raw = err instanceof Error ? err.message : String(err);
    return sanitizeSecretText(raw, apiKeyDraft ? [apiKeyDraft] : []);
  }

  async function handleSaveGlobalClick() {
    setSaving(true);
    setModalError(null);
    try {
      await onSaveGlobal(globalDraft);
      onClose();
    } catch (err) {
      setModalError(safeErrorText(err));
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
      setModalError(safeErrorText(err));
    } finally {
      setSaving(false);
    }
  }

  const activeDescriptor =
    providerDescriptors.find((d) => d.id === aiDraft.providerId) ?? providerDescriptors[0];
  const isCompatibleProvider = aiDraft.providerId === OPENAI_COMPATIBLE_PROVIDER_ID;
  const matchedPreset = isCompatibleProvider ? findMatchingCompatiblePreset(aiDraft.baseUrl) : null;
  const suggestedModels = isCompatibleProvider
    ? (matchedPreset?.suggestedModels ?? [])
    : (activeDescriptor?.suggestedModels ?? []);
  const credentialMatchesDraft = displayedCredential.providerId === aiDraft.providerId;
  const activeCredential: AICredentialStatus = credentialMatchesDraft
    ? displayedCredential
    : {
        providerId: aiDraft.providerId,
        configured: false,
        maskedHint: null,
        backend: aiConfigBundle.credential.backend,
      };

  function handleProviderChange(nextId: string) {
    draftsByProviderRef.current[aiDraft.providerId] = aiDraft;
    setModalError(null);
    setModalNotice(null);
    setApiKeyDraft('');

    const existing = draftsByProviderRef.current[nextId];
    if (existing) {
      setAiDraft({
        ...existing,
        systemPrompt: aiDraft.systemPrompt,
        temperature: aiDraft.temperature,
      });
    } else {
      const desc = providerDescriptors.find((d) => d.id === nextId);
      setAiDraft({
        providerId: nextId,
        displayName: nextId === OPENAI_COMPATIBLE_PROVIDER_ID ? '' : (desc?.label ?? 'OpenAI'),
        baseUrl: desc?.defaultBaseUrl ?? '',
        model: desc?.defaultModel ?? '',
        systemPrompt: aiDraft.systemPrompt,
        temperature: aiDraft.temperature,
      });
    }

    if (aiConfigBundle.credential.providerId === nextId) {
      setDisplayedCredential(aiConfigBundle.credential);
    } else {
      setDisplayedCredential({
        providerId: nextId,
        configured: false,
        maskedHint: null,
        backend: aiConfigBundle.credential.backend,
      });
    }
    void refreshCredentialForProvider(nextId);
  }

  function handlePresetChange(presetId: string) {
    setModalError(null);
    setModalNotice(null);
    if (presetId === 'custom') {
      if (matchedPreset) {
        setAiDraft({
          ...aiDraft,
          displayName: '',
          baseUrl: '',
          model: '',
        });
      }
      return;
    }

    const preset = COMPATIBLE_PROVIDER_PRESETS.find((p) => p.id === presetId);
    if (!preset) {
      return;
    }
    setAiDraft({
      ...aiDraft,
      displayName: preset.displayName,
      baseUrl: preset.baseUrl,
      model: preset.defaultModel,
    });
  }

  async function handleSaveAiConfigClick() {
    const check = validateConfigFields(aiDraft, {
      requiresBaseUrl: activeDescriptor?.requiresBaseUrl ?? true,
      requiresDisplayName: activeDescriptor?.requiresDisplayName ?? isCompatibleProvider,
    });
    if (!check.valid) {
      setModalError(check.errors.join(' '));
      setModalNotice(null);
      return;
    }

    const trimmedKey = apiKeyDraft.trim();
    if (trimmedKey) {
      const keyErr = validateApiKeyInput(trimmedKey);
      if (keyErr) {
        setModalError(keyErr);
        setModalNotice(null);
        return;
      }
    }

    setSaving(true);
    setModalError(null);
    setModalNotice(null);
    try {
      await onSaveAiConfig(check.config);
      draftsByProviderRef.current[check.config.providerId] = check.config;

      if (trimmedKey) {
        await onSaveAiApiKey(check.config.providerId, trimmedKey);
        setApiKeyDraft('');
        const refreshed = await refreshCredentialForProvider(check.config.providerId);
        if (!refreshed && !onCheckProviderCredential) {
          setDisplayedCredential({
            providerId: check.config.providerId,
            configured: true,
            maskedHint: null,
            backend: activeCredential.backend,
          });
        }
        setModalNotice(
          `Saved ${check.config.displayName || check.config.providerId} configuration and stored API key in OS credential storage.`,
        );
      } else {
        const refreshed = await refreshCredentialForProvider(check.config.providerId);
        const isConfigured = refreshed ? refreshed.configured : activeCredential.configured;
        setModalNotice(
          isConfigured
            ? `Saved ${check.config.displayName || check.config.providerId} configuration.`
            : `Saved ${check.config.displayName || check.config.providerId} configuration. Save a valid API key below before sending AI prompts.`,
        );
      }
    } catch (err) {
      setModalError(safeErrorText(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveApiKeyClick() {
    const keyError = validateApiKeyInput(apiKeyDraft);
    if (keyError) {
      setModalError(keyError);
      setModalNotice(null);
      return;
    }
    const trimmedKey = apiKeyDraft.trim();
    setSaving(true);
    setModalError(null);
    setModalNotice(null);
    try {
      await onSaveAiApiKey(aiDraft.providerId, trimmedKey);
      setApiKeyDraft('');
      const refreshed = await refreshCredentialForProvider(aiDraft.providerId);
      if (!refreshed && !onCheckProviderCredential) {
        setDisplayedCredential({
          providerId: aiDraft.providerId,
          configured: true,
          maskedHint: null,
          backend: activeCredential.backend,
        });
      }
      setModalNotice('API key stored securely in OS credential storage.');
    } catch (err) {
      setModalError(safeErrorText(err));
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
      const refreshed = await refreshCredentialForProvider(aiDraft.providerId);
      if (!refreshed && !onCheckProviderCredential) {
        setDisplayedCredential({
          providerId: aiDraft.providerId,
          configured: false,
          maskedHint: null,
          backend: activeCredential.backend,
        });
      }
      setModalNotice('API key removed from OS credential storage.');
    } catch (err) {
      setModalError(safeErrorText(err));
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
                aria-label="Provider"
                className="select-input"
                value={aiDraft.providerId}
                onChange={(e) => handleProviderChange(e.target.value)}
              >
                {providerDescriptors.map((desc) => (
                  <option key={desc.id} value={desc.id}>
                    {desc.label}
                  </option>
                ))}
              </select>
            </label>

            <p className="muted-note">
              You must supply your own valid API key and a Model ID enabled on your provider
              account. Endpoints, rate limits, and models depend on your plan and are not free by
              default.
            </p>

            {isCompatibleProvider && (
              <>
                <label className="field-row">
                  <span>Provider Preset (optional)</span>
                  <select
                    aria-label="Compatible Provider Preset"
                    className="select-input"
                    value={matchedPreset?.id ?? 'custom'}
                    onChange={(e) => handlePresetChange(e.target.value)}
                  >
                    <option value="custom">Custom Endpoint</option>
                    {COMPATIBLE_PROVIDER_PRESETS.map((preset) => (
                      <option key={preset.id} value={preset.id}>
                        {preset.displayName}
                      </option>
                    ))}
                  </select>
                </label>

                {matchedPreset && <p className="muted-note">{matchedPreset.docsNote}</p>}

                <label className="field-row">
                  <span>Provider Display Name</span>
                  <input
                    type="text"
                    className="text-input"
                    aria-label="Provider Display Name"
                    placeholder="e.g. OpenRouter, Groq, or Custom Gateway"
                    value={aiDraft.displayName ?? ''}
                    onChange={(e) => setAiDraft({ ...aiDraft, displayName: e.target.value })}
                  />
                </label>
              </>
            )}

            <label className="field-row">
              <span>API Base URL</span>
              <input
                type="url"
                className="text-input"
                aria-label="API Base URL"
                placeholder={
                  isCompatibleProvider
                    ? 'https://your-provider.example.com/v1'
                    : 'https://api.openai.com/v1'
                }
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
                aria-label="Model ID"
                placeholder={
                  matchedPreset?.defaultModel ||
                  (isCompatibleProvider ? 'Enter model ID enabled on your account' : 'gpt-4o-mini')
                }
                value={aiDraft.model}
                onChange={(e) => setAiDraft({ ...aiDraft, model: e.target.value })}
              />
              <datalist id="torqcode-ai-models">
                {suggestedModels.map((modelOption) => (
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
                <strong>
                  API Key ({activeCredential.backend} · {aiDraft.displayName?.trim() || activeDescriptor?.label || aiDraft.providerId})
                </strong>
                <span
                  className={`ai-status-badge${activeCredential.configured ? ' configured' : ' missing'}`}
                >
                  {activeCredential.configured
                    ? `Stored (${activeCredential.maskedHint ?? 'configured'})`
                    : 'Not configured'}
                </span>
              </div>

              <p className="muted-note">
                API keys are stored exclusively in OS secure credential storage ({activeCredential.backend})
                and never written to settings files, task history, prompts, or diagnostic logs.
              </p>

              <div className="ai-key-input-row">
                <input
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  className="text-input"
                  aria-label="API Key"
                  placeholder={
                    activeCredential.configured
                      ? 'Enter a new API key to replace the stored key'
                      : 'Enter your API key'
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
                  {activeCredential.configured ? 'Replace Key' : 'Save Key'}
                </button>
                <button
                  type="button"
                  className="btn-danger"
                  disabled={saving || !activeCredential.configured}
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
