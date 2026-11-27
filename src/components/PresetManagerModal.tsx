import { useEffect, useState } from 'react';
import type { AICredentialStatus } from '../ai/types';
import {
  buildPresetExportBundle,
  evaluatePresetCompatibility,
  type WorkflowPreset,
} from '../workspace/presets';
import { PANEL_METADATA, WORKBENCH_PANEL_IDS } from '../workspace/layoutModel';

export interface PresetManagerModalProps {
  isOpen: boolean;
  presets: WorkflowPreset[];
  activePresetId: string | null;
  canRevertPreset: boolean;
  availableProviderIds: string[];
  activeProviderId: string;
  credentialStatus: AICredentialStatus | null;
  onClose: () => void;
  onApplyPreset: (presetId: string) => void;
  onRevertPreset: () => void;
  onResetDefaultLayout: () => void;
  onSaveNewPreset: (name: string, description: string) => Promise<void> | void;
  onRenamePreset: (presetId: string, newName: string) => Promise<void> | void;
  onDuplicatePreset: (presetId: string) => Promise<void> | void;
  onUpdatePreset: (presetId: string) => Promise<void> | void;
  onDeletePreset: (presetId: string) => Promise<void> | void;
  onImportPresetJson: (rawJson: string) => Promise<{ warnings: string[] }>;
  onImportPresetFromFile: () => Promise<{ warnings: string[] } | null>;
  onExportPresetToFile: (preset: WorkflowPreset) => Promise<string | null>;
}

export function PresetManagerModal({
  isOpen,
  presets,
  activePresetId,
  canRevertPreset,
  availableProviderIds,
  activeProviderId,
  credentialStatus,
  onClose,
  onApplyPreset,
  onRevertPreset,
  onResetDefaultLayout,
  onSaveNewPreset,
  onRenamePreset,
  onDuplicatePreset,
  onUpdatePreset,
  onDeletePreset,
  onImportPresetJson,
  onImportPresetFromFile,
  onExportPresetToFile,
}: PresetManagerModalProps) {
  const [selectedId, setSelectedId] = useState<string>(
    activePresetId ?? presets[0]?.id ?? 'focused-coding',
  );
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [renameDraft, setRenameDraft] = useState('');
  const [importJsonDraft, setImportJsonDraft] = useState('');
  const [exportPreview, setExportPreview] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [noticeText, setNoticeText] = useState<string | null>(null);
  const [importWarnings, setImportWarnings] = useState<string[]>([]);

  useEffect(() => {
    if (isOpen) {
      const target =
        presets.find((p) => p.id === (activePresetId ?? selectedId)) ?? presets[0];
      if (target) {
        setSelectedId(target.id);
        setRenameDraft(target.name);
      }
      setErrorText(null);
      setNoticeText(null);
      setImportWarnings([]);
      setExportPreview('');
    }
  }, [isOpen, activePresetId]);

  const selectedPreset = presets.find((p) => p.id === selectedId) ?? presets[0] ?? null;

  useEffect(() => {
    if (selectedPreset) {
      setRenameDraft(selectedPreset.name);
    }
  }, [selectedPreset?.id]);

  if (!isOpen) {
    return null;
  }

  const compatibility = selectedPreset
    ? evaluatePresetCompatibility(selectedPreset, {
        availableProviderIds,
        activeProviderId,
        credentialStatus,
      })
    : null;

  async function runAction(task: () => Promise<void> | void, successMsg?: string) {
    setBusy(true);
    setErrorText(null);
    setNoticeText(null);
    try {
      await task();
      if (successMsg) {
        setNoticeText(successMsg);
      }
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  function handleShowExportPreview(preset: WorkflowPreset) {
    const bundle = buildPresetExportBundle(preset);
    const json = JSON.stringify(bundle, null, 2);
    setExportPreview(json);
    setNoticeText(`Generated sanitized export JSON for '${preset.name}' (no API secrets included).`);
    setErrorText(null);
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Workspace Layouts and Presets"
    >
      <div className="modal-card modal-presets">
        <div className="modal-header">
          <h3>Workspace Layouts &amp; Workflow Presets</h3>
          <div className="modal-header-actions">
            {canRevertPreset && (
              <button
                type="button"
                className="btn-secondary btn-small"
                onClick={() => {
                  onRevertPreset();
                  setNoticeText('Reverted to previous workspace preset/layout without closing files.');
                }}
              >
                Revert Previous Preset
              </button>
            )}
            <button
              type="button"
              className="btn-secondary btn-small"
              onClick={() => {
                onResetDefaultLayout();
                setNoticeText('Restored safe default layout.');
              }}
            >
              Reset Default Layout
            </button>
            <button type="button" className="btn-secondary btn-small" onClick={onClose}>
              Close
            </button>
          </div>
        </div>

        {errorText && <div className="search-error" role="alert">{errorText}</div>}
        {noticeText && <div className="modal-notice">{noticeText}</div>}
        {importWarnings.length > 0 && (
          <div className="preset-warning-box" role="status">
            <strong>Import Notices:</strong>
            <ul>
              {importWarnings.map((w, i) => (
                <li key={`${w}-${i}`}>{w}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="preset-modal-grid">
          <div className="preset-list-column">
            <div className="preset-section-label">Available Presets ({presets.length})</div>
            <div className="preset-list" role="listbox" aria-label="Workflow presets">
              {presets.map((preset) => {
                const isSelected = selectedPreset?.id === preset.id;
                const isActive = activePresetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`preset-list-item${isSelected ? ' selected' : ''}`}
                    onClick={() => {
                      setSelectedId(preset.id);
                      setExportPreview('');
                      setErrorText(null);
                    }}
                  >
                    <div className="preset-list-title-row">
                      <strong>{preset.name}</strong>
                      <div className="preset-badges">
                        {isActive && <span className="preset-badge active">Active</span>}
                        <span className="preset-badge">
                          {preset.builtIn ? 'Starter' : 'Custom'}
                        </span>
                      </div>
                    </div>
                    <span className="preset-list-desc">{preset.description || 'Custom workspace preset'}</span>
                  </button>
                );
              })}
            </div>

            <form
              className="preset-create-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (!newName.trim()) {
                  setErrorText('Enter a preset name to save the current workspace.');
                  return;
                }
                void runAction(async () => {
                  await onSaveNewPreset(newName.trim(), newDesc.trim());
                  setNewName('');
                  setNewDesc('');
                }, `Saved current layout & settings as preset '${newName.trim()}'.`);
              }}
            >
              <div className="preset-section-label">Save Current Workspace as Preset</div>
              <input
                type="text"
                className="text-input"
                placeholder="New preset name..."
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
              <input
                type="text"
                className="text-input"
                placeholder="Short description (optional)"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
              />
              <button
                type="submit"
                className="btn-primary btn-small"
                disabled={busy || !newName.trim()}
              >
                Save New Preset
              </button>
            </form>
          </div>

          <div className="preset-detail-column">
            {selectedPreset && compatibility && (
              <>
                <div className="preset-detail-card">
                  <div className="preset-detail-header">
                    <div>
                      <h4>{selectedPreset.name}</h4>
                      <p className="muted-note">{selectedPreset.description}</p>
                    </div>
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => {
                        onApplyPreset(selectedPreset.id);
                        setNoticeText(
                          `Applied '${selectedPreset.name}'. Open files and unsaved edits preserved.`,
                        );
                      }}
                    >
                      Apply Preset
                    </button>
                  </div>

                  <div className="preset-summary-grid">
                    <div>
                      <strong>Panels:</strong>{' '}
                      {WORKBENCH_PANEL_IDS.map(
                        (id) =>
                          `${PANEL_METADATA[id].label}:${selectedPreset.layout.panels[id].dock}`,
                      ).join(' · ')}
                    </div>
                    <div>
                      <strong>Editor Split:</strong>{' '}
                      {selectedPreset.layout.splitOpen
                        ? `Split (${selectedPreset.layout.editorSplitRatio}%)`
                        : 'Single group'}
                    </div>
                    <div>
                      <strong>Preferred AI:</strong> {selectedPreset.ai.preferredProviderId} /{' '}
                      {selectedPreset.ai.preferredModel}
                    </div>
                    <div>
                      <strong>Context Policy:</strong> include file=
                      {String(selectedPreset.contextDefaults.includeCurrentFile)}, selection=
                      {String(selectedPreset.contextDefaults.includeSelection)}, exclusions=
                      {selectedPreset.contextDefaults.excludeGlobs.length}
                    </div>
                  </div>

                  {compatibility.warnings.length > 0 && (
                    <div className="preset-warning-box">
                      <strong>Compatibility Notices:</strong>
                      <ul>
                        {compatibility.warnings.map((w, idx) => (
                          <li key={`${w}-${idx}`}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {compatibility.explicitFallbackNotice && (
                    <div className="muted-note">{compatibility.explicitFallbackNotice}</div>
                  )}

                  <div className="preset-action-row">
                    <button
                      type="button"
                      className="btn-secondary btn-small"
                      disabled={busy}
                      onClick={() =>
                        void runAction(
                          () => onDuplicatePreset(selectedPreset.id),
                          `Duplicated '${selectedPreset.name}'.`,
                        )
                      }
                    >
                      Duplicate
                    </button>
                    {!selectedPreset.builtIn && (
                      <>
                        <button
                          type="button"
                          className="btn-secondary btn-small"
                          disabled={busy}
                          onClick={() =>
                            void runAction(
                              () => onUpdatePreset(selectedPreset.id),
                              `Updated '${selectedPreset.name}' from current workspace.`,
                            )
                          }
                        >
                          Update from Current
                        </button>
                        <button
                          type="button"
                          className="btn-danger btn-small"
                          disabled={busy}
                          onClick={() =>
                            void runAction(
                              () => onDeletePreset(selectedPreset.id),
                              `Deleted preset '${selectedPreset.name}'.`,
                            )
                          }
                        >
                          Delete
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      className="btn-secondary btn-small"
                      disabled={busy}
                      onClick={() => handleShowExportPreview(selectedPreset)}
                    >
                      Preview Export JSON
                    </button>
                    <button
                      type="button"
                      className="btn-secondary btn-small"
                      disabled={busy}
                      onClick={() =>
                        void runAction(async () => {
                          const savedPath = await onExportPresetToFile(selectedPreset);
                          if (savedPath) {
                            setNoticeText(`Exported preset safely to ${savedPath}`);
                          }
                        })
                      }
                    >
                      Export to File...
                    </button>
                  </div>

                  {!selectedPreset.builtIn && (
                    <div className="preset-rename-row">
                      <input
                        type="text"
                        className="text-input"
                        aria-label="Rename custom preset"
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                      />
                      <button
                        type="button"
                        className="btn-secondary btn-small"
                        disabled={busy || !renameDraft.trim() || renameDraft.trim() === selectedPreset.name}
                        onClick={() =>
                          void runAction(
                            () => onRenamePreset(selectedPreset.id, renameDraft.trim()),
                            `Renamed preset to '${renameDraft.trim()}'.`,
                          )
                        }
                      >
                        Rename
                      </button>
                    </div>
                  )}
                </div>

                {exportPreview && (
                  <div className="preset-export-box">
                    <div className="preset-section-label">Sanitized Export Bundle (`torqcode.preset.v1`)</div>
                    <textarea
                      readOnly
                      rows={5}
                      className="text-input diagnostics-pre"
                      value={exportPreview}
                    />
                  </div>
                )}

                <div className="preset-import-box">
                  <div className="preset-header-row">
                    <span className="preset-section-label">Import Untrusted Preset JSON</span>
                    <button
                      type="button"
                      className="btn-secondary btn-small"
                      disabled={busy}
                      onClick={() =>
                        void runAction(async () => {
                          const res = await onImportPresetFromFile();
                          if (res) {
                            setImportWarnings(res.warnings);
                            setNoticeText('Imported preset from file cleanly (secrets excluded).');
                          }
                        })
                      }
                    >
                      Import File...
                    </button>
                  </div>
                  <textarea
                    rows={4}
                    className="text-input"
                    placeholder="Paste torqcode.preset.v1 JSON here to validate & import..."
                    value={importJsonDraft}
                    onChange={(e) => setImportJsonDraft(e.target.value)}
                  />
                  <div className="modal-actions">
                    <button
                      type="button"
                      className="btn-secondary btn-small"
                      disabled={busy || !importJsonDraft.trim()}
                      onClick={() =>
                        void runAction(async () => {
                          const res = await onImportPresetJson(importJsonDraft);
                          setImportWarnings(res.warnings);
                          setImportJsonDraft('');
                        }, 'Validated and imported workflow preset.')
                      }
                    >
                      Validate &amp; Import Pasted JSON
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
