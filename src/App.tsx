import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  aiChatReducer,
  buildOutboundConversation,
  createChatMessage,
  initialAIChatState,
} from './ai/chatState';
import { createDefaultProviderRegistry } from './ai/providerRegistry';
import { AIProviderError, type AIConfigBundle, type AIProviderConfig } from './ai/types';
import {
  DEFAULT_AI_PROVIDER_CONFIG,
  DEFAULT_CREDENTIAL_STATUS,
  parseProviderCommandError,
} from './ai/validation';
import { AIChatPanel } from './components/AIChatPanel';
import { EditorPane } from './components/EditorPane';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FileTree } from './components/FileTree';
import { FloatingPanelWindow } from './components/FloatingPanelWindow';
import { PanelDock } from './components/PanelDock';
import { PresetManagerModal } from './components/PresetManagerModal';
import { SearchPanel } from './components/SearchPanel';
import { SettingsModal, type SettingsModalTab } from './components/SettingsModal';
import { StatusBar } from './components/StatusBar';
import { TabBar } from './components/TabBar';
import { TerminalPanel } from './components/TerminalPanel';
import { disposeUnusedMonacoModels } from './editor/monacoModels';
import { detectLanguageFromPath, getBaseName } from './editor/monacoSetup';
import { matchShortcut } from './keybindings/shortcuts';
import {
  cancelAiChat,
  createDirectory,
  createFile,
  deleteAiApiKey,
  deleteEntry,
  listDirectory,
  loadAiConfig,
  loadSettings,
  loadWorkspacePresetsJson,
  loadWorkspaceState,
  logDiagnostic,
  onWorkspaceFsChanged,
  openWorkspace,
  pickPresetExportFile,
  pickPresetImportFile,
  pickWorkspaceFolder,
  readPresetExportFile,
  readTextFile,
  renameEntry,
  revealInExplorer,
  saveAiApiKey,
  saveAiConfig,
  saveGlobalSettings,
  saveProjectSettings,
  saveWorkspacePresetsJson,
  saveWorkspaceState,
  sendAiChat,
  writePresetExportFile,
  writeTextFile,
} from './services/desktopBridge';
import {
  clampSplitRatio,
  getParentDirPath,
  hasDirtyBuffers,
  initialWorkbenchState,
  isBufferDirty,
  pathMatchesTarget,
  remapRenamedPath,
  toPersistedWorkspaceState,
  workbenchReducer,
} from './state/workspaceStore';
import type {
  EditorGroupIndex,
  EditorRevealRequest,
  EditorSettings,
  FileTreeEntry,
  OpenBuffer,
  PartialEditorSettings,
  SettingsBundle,
  WorkbenchPanelId,
  WorkspaceLayoutState,
} from './types/workspace';
import {
  clampBottomHeight,
  clampLeftWidth,
  clampRightWidth,
  cloneWorkspaceLayout,
  defaultFloatingBounds,
  getPanelsInDock,
  PANEL_METADATA,
  WORKBENCH_PANEL_IDS,
} from './workspace/layoutModel';
import {
  buildPresetExportBundle,
  buildPresetSnapshot,
  createCustomPreset,
  deleteCustomPreset,
  duplicateWorkflowPreset,
  evaluatePresetCompatibility,
  mergeSavedPresetsWithStarters,
  parseAndValidatePresetImport,
  parseSavedCustomPresets,
  renameCustomPreset,
  serializeCustomPresets,
  STARTER_PRESETS,
  updateCustomPreset,
  type WorkflowPreset,
} from './workspace/presets';

type PendingConfirm =
  | { kind: 'close-tab'; path: string; name: string; group: EditorGroupIndex }
  | { kind: 'switch-folder'; nextPath?: string }
  | { kind: 'delete-entry'; entry: FileTreeEntry }
  | null;

type PromptDialogState =
  | { kind: 'create-file'; parentDir: string; value: string; error?: string }
  | { kind: 'create-dir'; parentDir: string; value: string; error?: string }
  | { kind: 'rename'; entry: FileTreeEntry; value: string; error?: string }
  | null;

const DEFAULT_SETTINGS_BUNDLE: SettingsBundle = {
  global: {
    fontSize: 14,
    tabSize: 2,
    wordWrap: 'off',
    theme: 'dark',
    terminalShell: '',
  },
  project: null,
  effective: {
    fontSize: 14,
    tabSize: 2,
    wordWrap: 'off',
    theme: 'dark',
    terminalShell: '',
  },
  hasWorkspace: false,
};

interface PresetUndoSnapshot {
  layout: WorkspaceLayoutState;
  splitOpen: boolean;
  editorSplitRatio: number;
  activePresetId: string | null;
  previousPresetId: string | null;
  presetSettingsOverride: PartialEditorSettings | null;
  presetAiOverride: { model?: string; systemPrompt?: string } | null;
}

function PanelSlotPortal({
  targetEl,
  children,
}: {
  targetEl: HTMLDivElement | null;
  children: ReactNode;
}) {
  if (!targetEl) {
    return null;
  }
  return createPortal(children, targetEl);
}

const DEFAULT_AI_CONFIG_BUNDLE: AIConfigBundle = {
  config: DEFAULT_AI_PROVIDER_CONFIG,
  credential: DEFAULT_CREDENTIAL_STATUS,
};

export function App() {
  const [state, dispatch] = useReducer(workbenchReducer, initialWorkbenchState);
  const [aiChatState, dispatchAiChat] = useReducer(aiChatReducer, initialAIChatState);
  const [settingsBundle, setSettingsBundle] = useState<SettingsBundle>(DEFAULT_SETTINGS_BUNDLE);
  const [aiConfigBundle, setAiConfigBundle] = useState<AIConfigBundle>(DEFAULT_AI_CONFIG_BUNDLE);
  const [presets, setPresets] = useState<WorkflowPreset[]>(() => mergeSavedPresetsWithStarters([]));
  const [presetSettingsOverride, setPresetSettingsOverride] =
    useState<PartialEditorSettings | null>(null);
  const [presetAiOverride, setPresetAiOverride] = useState<{
    model?: string;
    systemPrompt?: string;
  } | null>(null);
  const [presetWarnings, setPresetWarnings] = useState<string[]>([]);
  const [presetUndoSnapshot, setPresetUndoSnapshot] = useState<PresetUndoSnapshot | null>(null);
  const [presetModalOpen, setPresetModalOpen] = useState(false);
  const [panelsMenuOpen, setPanelsMenuOpen] = useState(false);
  const [floatingZOrder, setFloatingZOrder] = useState<WorkbenchPanelId[]>([...WORKBENCH_PANEL_IDS]);
  const [slotElements, setSlotElements] = useState<
    Partial<Record<WorkbenchPanelId, HTMLDivElement | null>>
  >({});
  const [hiddenParkingEl, setHiddenParkingEl] = useState<HTMLDivElement | null>(null);
  const [selectedDir, setSelectedDir] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm>(null);
  const [promptDialog, setPromptDialog] = useState<PromptDialogState>(null);
  const [settingsModal, setSettingsModal] = useState<{ open: boolean; tab: SettingsModalTab }>({
    open: false,
    tab: 'global',
  });
  const [recentMenuOpen, setRecentMenuOpen] = useState(false);
  const [searchFocusNonce, setSearchFocusNonce] = useState(0);
  const [findTriggerNonce, setFindTriggerNonce] = useState(0);
  const [revealRequest, setRevealRequest] = useState<EditorRevealRequest | null>(null);

  const registerSlot = useCallback((panelId: WorkbenchPanelId, el: HTMLDivElement | null) => {
    setSlotElements((prev) => (prev[panelId] === el ? prev : { ...prev, [panelId]: el }));
  }, []);

  const bringFloatingToFront = useCallback((panelId: WorkbenchPanelId) => {
    setFloatingZOrder((prev) => [...prev.filter((id) => id !== panelId), panelId]);
  }, []);

  const stateRef = useRef(state);
  stateRef.current = state;
  const settingsRef = useRef(settingsBundle);
  settingsRef.current = settingsBundle;
  const aiChatStateRef = useRef(aiChatState);
  aiChatStateRef.current = aiChatState;
  const effectiveAiConfig = useMemo<AIProviderConfig>(
    () => ({
      ...aiConfigBundle.config,
      ...(presetAiOverride?.model ? { model: presetAiOverride.model } : {}),
      ...(presetAiOverride?.systemPrompt !== undefined
        ? { systemPrompt: presetAiOverride.systemPrompt }
        : {}),
    }),
    [aiConfigBundle.config, presetAiOverride],
  );
  const effectiveAiConfigRef = useRef(effectiveAiConfig);
  effectiveAiConfigRef.current = effectiveAiConfig;
  const aiCredentialRef = useRef(aiConfigBundle.credential);
  aiCredentialRef.current = aiConfigBundle.credential;
  const aiAbortRef = useRef<AbortController | null>(null);
  const aiSendingRef = useRef(false);
  const splitAreaRef = useRef<HTMLDivElement | null>(null);
  const workbenchRef = useRef<HTMLDivElement | null>(null);

  const providerRegistry = useMemo(
    () =>
      createDefaultProviderRegistry({
        sendChat: sendAiChat,
        cancelChat: cancelAiChat,
      }),
    [],
  );
  const providerDescriptors = useMemo(() => providerRegistry.listDescriptors(), [providerRegistry]);
  const availableProviderIds = useMemo(
    () => providerDescriptors.map((d) => d.id),
    [providerDescriptors],
  );
  const activeAiProvider = providerRegistry.get(effectiveAiConfig.providerId);
  const aiValidation = useMemo(() => {
    if (!activeAiProvider) {
      return {
        valid: false as const,
        errors: [`Unknown AI provider '${effectiveAiConfig.providerId}'.`],
      };
    }
    return activeAiProvider.validateConfig(effectiveAiConfig, aiConfigBundle.credential);
  }, [activeAiProvider, effectiveAiConfig, aiConfigBundle.credential]);

  const activePreset = useMemo(
    () => presets.find((p) => p.id === state.activePresetId) ?? null,
    [presets, state.activePresetId],
  );

  const effective = useMemo<EditorSettings>(
    () => ({
      ...settingsBundle.effective,
      ...(presetSettingsOverride ?? {}),
    }),
    [settingsBundle.effective, presetSettingsOverride],
  );

  const primaryBuffer = state.groups[0].activeFile
    ? (state.buffersByPath[state.groups[0].activeFile] ?? null)
    : null;
  const secondaryBuffer = state.groups[1].activeFile
    ? (state.buffersByPath[state.groups[1].activeFile] ?? null)
    : null;
  const activeGroupState = state.groups[state.activeGroup];
  const activeBuffer = activeGroupState.activeFile
    ? (state.buffersByPath[activeGroupState.activeFile] ?? null)
    : null;

  const allBuffersList = useMemo(
    () => Object.values(state.buffersByPath),
    [state.buffersByPath],
  );

  const dirtyPaths = useMemo(() => {
    const set = new Set<string>();
    for (const buf of allBuffersList) {
      if (isBufferDirty(buf)) {
        set.add(buf.path);
      }
    }
    return set;
  }, [allBuffersList]);

  const allOpenPaths = useMemo(() => {
    const unique = new Set<string>([
      ...state.groups[0].openFiles,
      ...state.groups[1].openFiles,
    ]);
    return Array.from(unique);
  }, [state.groups]);

  useEffect(() => {
    disposeUnusedMonacoModels(allOpenPaths);
  }, [allOpenPaths]);

  useEffect(() => {
    document.documentElement.dataset.theme = effective.theme;
  }, [effective.theme]);

  const persistCurrentState = useCallback(
    (override?: {
      workspaceRoot?: string | null;
      groups?: typeof state.groups;
      splitOpen?: boolean;
      activeGroup?: EditorGroupIndex;
      editorSplitRatio?: number;
      terminalOpen?: boolean;
      terminalHeight?: number;
      sidebarWidth?: number;
      recentProjects?: string[];
    }) => {
      const current = stateRef.current;
      if (!current.initialized) {
        return;
      }
      const payload = toPersistedWorkspaceState({
        workspaceRoot:
          override?.workspaceRoot !== undefined ? override.workspaceRoot : current.workspaceRoot,
        groups: override?.groups ?? current.groups,
        splitOpen: override?.splitOpen ?? current.splitOpen,
        activeGroup: override?.activeGroup ?? current.activeGroup,
        editorSplitRatio: override?.editorSplitRatio ?? current.editorSplitRatio,
        terminalOpen: override?.terminalOpen ?? current.terminalOpen,
        terminalHeight: override?.terminalHeight ?? current.terminalHeight,
        sidebarWidth: override?.sidebarWidth ?? current.sidebarWidth,
        layout: current.layout,
        activePresetId: current.activePresetId,
        previousPresetId: current.previousPresetId,
        recentProjects: override?.recentProjects ?? current.recentProjects,
      });
      void saveWorkspaceState(payload);
    },
    [],
  );

  const refreshTree = useCallback(async () => {
    const current = stateRef.current;
    if (!current.workspaceRoot) {
      return;
    }
    try {
      const rootRes = await openWorkspace(current.workspaceRoot);
      dispatch({ type: 'REFRESH_ROOT_ENTRIES', rootEntries: rootRes.entries });
      const expandedEntries = Object.entries(current.expandedDirs).filter(([, open]) => open);
      for (const [dirPath] of expandedEntries) {
        try {
          const entries = await listDirectory(dirPath);
          dispatch({ type: 'SET_DIR_CHILDREN', dirPath, entries });
        } catch {
          dispatch({ type: 'SET_DIR_EXPANDED', dirPath, expanded: false });
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      dispatch({ type: 'SET_ERROR', errorMessage: message });
    }
  }, []);

  // Restore saved workspace state & settings on startup.
  useEffect(() => {
    let cancelled = false;

    async function hydrate() {
      void loadAiConfig()
        .then((bundle) => {
          if (!cancelled) {
            setAiConfigBundle(bundle);
          }
        })
        .catch(() => undefined);

      const loadedPresets = await loadWorkspacePresetsJson()
        .then((raw) => parseSavedCustomPresets(raw))
        .catch(() => mergeSavedPresetsWithStarters([]));
      if (!cancelled) {
        setPresets(loadedPresets);
      }

      try {
        const saved = await loadWorkspaceState();
        if (cancelled) {
          return;
        }

        const matchedActivePreset =
          saved.activePresetId && loadedPresets.some((p) => p.id === saved.activePresetId)
            ? loadedPresets.find((p) => p.id === saved.activePresetId)!
            : null;
        if (matchedActivePreset) {
          setPresetSettingsOverride(matchedActivePreset.editorSettings);
        }

        if (!saved.workspaceRoot) {
          const loadedSettings = await loadSettings().catch(() => DEFAULT_SETTINGS_BUNDLE);
          if (cancelled) {
            return;
          }
          setSettingsBundle(loadedSettings);
          dispatch({
            type: 'HYDRATE_COMPLETE',
            workspaceRoot: null,
            rootEntries: [],
            buffersByPath: {},
            groups: [
              { openFiles: [], activeFile: null },
              { openFiles: [], activeFile: null },
            ],
            splitOpen: false,
            activeGroup: 0,
            editorSplitRatio: saved.editorSplitRatio,
            terminalOpen: saved.terminalOpen,
            terminalHeight: saved.terminalHeight,
            sidebarWidth: saved.sidebarWidth,
            layout: saved.layout,
            activePresetId: matchedActivePreset?.id ?? null,
            previousPresetId: saved.previousPresetId ?? null,
            recentProjects: saved.recentProjects,
            statusMessage: 'Ready — open a project folder to begin',
          });
          return;
        }

        const opened = await openWorkspace(saved.workspaceRoot);
        const loadedSettings = await loadSettings().catch(() => DEFAULT_SETTINGS_BUNDLE);
        const buffersByPath: Record<string, OpenBuffer> = {};

        const loadPaths = async (paths: string[]): Promise<string[]> => {
          const restored: string[] = [];
          for (const filePath of paths) {
            if (buffersByPath[filePath]) {
              restored.push(filePath);
              continue;
            }
            try {
              const content = await readTextFile(filePath);
              buffersByPath[filePath] = {
                path: filePath,
                name: getBaseName(filePath),
                content,
                savedContent: content,
                language: detectLanguageFromPath(filePath),
              };
              restored.push(filePath);
            } catch (fileErr) {
              void logDiagnostic('WARN', `Skipped restoring file: ${String(fileErr)}`);
            }
          }
          return restored;
        };

        const primaryFiles = await loadPaths(saved.openFiles);
        const secondaryFiles = await loadPaths(saved.secondaryOpenFiles);

        if (cancelled) {
          return;
        }

        setSettingsBundle(loadedSettings);
        setSelectedDir(opened.rootPath);

        const primaryActive = primaryFiles.includes(saved.activeFile ?? '')
          ? saved.activeFile
          : (primaryFiles[0] ?? null);
        const secondaryActive = secondaryFiles.includes(saved.secondaryActiveFile ?? '')
          ? saved.secondaryActiveFile
          : (secondaryFiles[0] ?? null);
        const splitOpen = saved.splitOpen || secondaryFiles.length > 0;

        dispatch({
          type: 'HYDRATE_COMPLETE',
          workspaceRoot: opened.rootPath,
          rootEntries: opened.entries,
          buffersByPath,
          groups: [
            { openFiles: primaryFiles, activeFile: primaryActive },
            { openFiles: secondaryFiles, activeFile: secondaryActive },
          ],
          splitOpen,
          activeGroup: splitOpen && saved.activeGroup === 1 ? 1 : 0,
          editorSplitRatio: saved.editorSplitRatio,
          terminalOpen: saved.terminalOpen,
          terminalHeight: saved.terminalHeight,
          sidebarWidth: saved.sidebarWidth,
          layout: saved.layout,
          activePresetId: matchedActivePreset?.id ?? null,
          previousPresetId: saved.previousPresetId ?? null,
          recentProjects: saved.recentProjects,
          statusMessage: `Restored workspace: ${getBaseName(opened.rootPath)}`,
        });
      } catch (err) {
        if (cancelled) {
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        void logDiagnostic('ERROR', `Workspace restore failed: ${message}`);
        const loadedSettings = await loadSettings().catch(() => DEFAULT_SETTINGS_BUNDLE);
        setSettingsBundle(loadedSettings);
        dispatch({
          type: 'HYDRATE_COMPLETE',
          workspaceRoot: null,
          rootEntries: [],
          buffersByPath: {},
          groups: [
            { openFiles: [], activeFile: null },
            { openFiles: [], activeFile: null },
          ],
          splitOpen: false,
          activeGroup: 0,
          editorSplitRatio: 50,
          terminalOpen: false,
          terminalHeight: 220,
          sidebarWidth: 260,
          recentProjects: [],
          statusMessage: 'Ready (previous workspace unavailable)',
        });
      }
    }

    void hydrate();

    return () => {
      cancelled = true;
    };
  }, []);

  // Listen for external file watcher events.
  useEffect(() => {
    let unlisten: (() => void) | null = null;

    void onWorkspaceFsChanged((payload) => {
      const current = stateRef.current;
      if (!current.workspaceRoot) {
        return;
      }

      void refreshTree();

      const loweredChanged = payload.paths.map((p) => p.toLowerCase());
      if (loweredChanged.some((p) => p.endsWith('settings.json'))) {
        void loadSettings().then(setSettingsBundle).catch(() => undefined);
      }

      for (const buf of Object.values(current.buffersByPath)) {
        const bufLower = buf.path.toLowerCase();
        if (!loweredChanged.includes(bufLower)) {
          continue;
        }
        void readTextFile(buf.path)
          .then((diskContent) => {
            dispatch({
              type: 'EXTERNAL_FILE_MODIFIED',
              path: buf.path,
              diskContent,
            });
          })
          .catch(() => {
            dispatch({
              type: 'EXTERNAL_FILE_DELETED',
              path: buf.path,
            });
          });
      }
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      unlisten?.();
    };
  }, [refreshTree]);

  // Persist workspace metadata on structural changes after hydration.
  useEffect(() => {
    if (!state.initialized) {
      return;
    }
    const timer = window.setTimeout(() => {
      persistCurrentState();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [
    state.initialized,
    state.workspaceRoot,
    state.groups,
    state.splitOpen,
    state.activeGroup,
    state.editorSplitRatio,
    state.terminalOpen,
    state.terminalHeight,
    state.sidebarWidth,
    state.layout,
    state.activePresetId,
    state.previousPresetId,
    state.recentProjects,
    persistCurrentState,
  ]);

  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      persistCurrentState();
      if (hasDirtyBuffers(Object.values(stateRef.current.buffersByPath))) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [persistCurrentState]);

  const executeOpenFolder = useCallback(
    async (explicitPath?: string) => {
      try {
        const selected = explicitPath ?? (await pickWorkspaceFolder());
        if (!selected) {
          return;
        }
        const result = await openWorkspace(selected);
        const loadedSettings = await loadSettings().catch(() => settingsRef.current);
        setSettingsBundle(loadedSettings);
        setSelectedDir(result.rootPath);
        setRecentMenuOpen(false);
        dispatch({
          type: 'OPEN_WORKSPACE_SUCCESS',
          workspaceRoot: result.rootPath,
          rootEntries: result.entries,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        void logDiagnostic('ERROR', `Failed to open folder: ${message}`);
        dispatch({ type: 'SET_ERROR', errorMessage: message });
      }
    },
    [],
  );

  const handleRequestOpenFolder = useCallback(
    (explicitPath?: string) => {
      setRecentMenuOpen(false);
      if (hasDirtyBuffers(Object.values(stateRef.current.buffersByPath))) {
        setPendingConfirm({ kind: 'switch-folder', nextPath: explicitPath });
        return;
      }
      void executeOpenFolder(explicitPath);
    },
    [executeOpenFolder],
  );

  const handleToggleDir = useCallback(async (dirPath: string) => {
    const current = stateRef.current;
    const isExpanded = Boolean(current.expandedDirs[dirPath]);
    if (isExpanded) {
      dispatch({ type: 'SET_DIR_EXPANDED', dirPath, expanded: false });
      return;
    }
    if (current.childrenByDir[dirPath]) {
      dispatch({ type: 'SET_DIR_EXPANDED', dirPath, expanded: true });
      return;
    }
    dispatch({ type: 'SET_DIR_LOADING', dirPath, loading: true });
    try {
      const entries = await listDirectory(dirPath);
      dispatch({ type: 'SET_DIR_CHILDREN', dirPath, entries });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      dispatch({ type: 'SET_DIR_LOADING', dirPath, loading: false });
      dispatch({ type: 'SET_ERROR', errorMessage: message });
    }
  }, []);

  const handleOpenFile = useCallback(
    async (
      filePath: string,
      targetGroup?: EditorGroupIndex,
      reveal?: { line: number; column: number },
    ) => {
      const resolvedGroup: EditorGroupIndex = targetGroup ?? stateRef.current.activeGroup;
      const existing = stateRef.current.buffersByPath[filePath];
      if (existing) {
        dispatch({ type: 'OPEN_FILE_SUCCESS', buffer: existing, targetGroup: resolvedGroup });
        if (reveal) {
          setRevealRequest({
            path: filePath,
            group: resolvedGroup,
            line: reveal.line,
            column: reveal.column,
            nonce: Date.now(),
          });
        }
        return;
      }

      try {
        const content = await readTextFile(filePath);
        dispatch({
          type: 'OPEN_FILE_SUCCESS',
          targetGroup: resolvedGroup,
          buffer: {
            path: filePath,
            name: getBaseName(filePath),
            content,
            savedContent: content,
            language: detectLanguageFromPath(filePath),
          },
        });
        if (reveal) {
          setRevealRequest({
            path: filePath,
            group: resolvedGroup,
            line: reveal.line,
            column: reveal.column,
            nonce: Date.now(),
          });
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        void logDiagnostic('WARN', `Failed opening file: ${message}`);
        dispatch({ type: 'SET_ERROR', errorMessage: message });
      }
    },
    [],
  );

  const saveBuffer = useCallback(async (buffer: OpenBuffer): Promise<boolean> => {
    try {
      await writeTextFile(buffer.path, buffer.content);
      dispatch({
        type: 'MARK_BUFFER_SAVED',
        path: buffer.path,
        savedContent: buffer.content,
      });
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      void logDiagnostic('ERROR', `Failed saving file: ${message}`);
      dispatch({ type: 'SET_ERROR', errorMessage: message });
      return false;
    }
  }, []);

  const handleSaveActive = useCallback(() => {
    const current = stateRef.current;
    const activePath = current.groups[current.activeGroup].activeFile;
    const buffer = activePath ? current.buffersByPath[activePath] : undefined;
    if (!buffer) {
      return;
    }
    void saveBuffer(buffer);
  }, [saveBuffer]);

  const handleCloseTab = useCallback((filePath: string, group: EditorGroupIndex) => {
    const current = stateRef.current;
    const buffer = current.buffersByPath[filePath];
    if (!buffer) {
      return;
    }
    const stillOpenElsewhere = current.groups[group === 0 ? 1 : 0].openFiles.includes(filePath);
    if (!stillOpenElsewhere && isBufferDirty(buffer)) {
      setPendingConfirm({ kind: 'close-tab', path: buffer.path, name: buffer.name, group });
      return;
    }
    dispatch({ type: 'CLOSE_TAB', path: filePath, group });
  }, []);

  const handleReopenClosed = useCallback(async () => {
    const nextPath = stateRef.current.closedFilesHistory[0];
    if (!nextPath) {
      dispatch({ type: 'SET_STATUS', statusMessage: 'No recently closed file to reopen' });
      return;
    }
    dispatch({ type: 'POP_CLOSED_HISTORY' });
    await handleOpenFile(nextPath, stateRef.current.activeGroup);
  }, [handleOpenFile]);

  const handleReloadExternal = useCallback(async (filePath: string) => {
    try {
      const diskContent = await readTextFile(filePath);
      dispatch({ type: 'RESOLVE_EXTERNAL_RELOAD', path: filePath, diskContent });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      dispatch({ type: 'SET_ERROR', errorMessage: message });
    }
  }, []);

  const handleSaveGlobalSettings = useCallback(async (nextGlobal: EditorSettings) => {
    try {
      const updated = await saveGlobalSettings(nextGlobal);
      setSettingsBundle(updated);
      dispatch({ type: 'SET_STATUS', statusMessage: 'Saved global settings' });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      dispatch({ type: 'SET_ERROR', errorMessage: message });
      throw err;
    }
  }, []);

  const handleSaveProjectSettings = useCallback(async (nextProject: PartialEditorSettings) => {
    try {
      const updated = await saveProjectSettings(nextProject);
      setSettingsBundle(updated);
      dispatch({ type: 'SET_STATUS', statusMessage: 'Saved project settings' });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      dispatch({ type: 'SET_ERROR', errorMessage: message });
      throw err;
    }
  }, []);

  const handleToggleTheme = useCallback(() => {
    const currentSettings = settingsRef.current;
    const nextTheme = effective.theme === 'dark' ? 'light' : 'dark';
    setPresetSettingsOverride((prev) => {
      if (!prev || prev.theme === undefined) {
        return prev;
      }
      const { theme: _removed, ...rest } = prev;
      return Object.keys(rest).length > 0 ? rest : null;
    });
    void handleSaveGlobalSettings({ ...currentSettings.global, theme: nextTheme });
  }, [effective.theme, handleSaveGlobalSettings]);

  const persistCustomPresets = useCallback(async (nextPresets: WorkflowPreset[]) => {
    const json = serializeCustomPresets(nextPresets);
    await saveWorkspacePresetsJson(json);
    setPresets(nextPresets);
  }, []);

  const handleApplyPreset = useCallback(
    (presetId: string) => {
      const target = presets.find((p) => p.id === presetId) ?? STARTER_PRESETS.find((p) => p.id === presetId);
      if (!target) {
        dispatch({ type: 'SET_ERROR', errorMessage: `Preset '${presetId}' not found.` });
        return;
      }

      const current = stateRef.current;
      setPresetUndoSnapshot({
        layout: cloneWorkspaceLayout(current.layout),
        splitOpen: current.splitOpen,
        editorSplitRatio: current.editorSplitRatio,
        activePresetId: current.activePresetId,
        previousPresetId: current.previousPresetId,
        presetSettingsOverride,
        presetAiOverride,
      });

      const report = evaluatePresetCompatibility(target, {
        availableProviderIds,
        activeProviderId: effectiveAiConfigRef.current.providerId,
        credentialStatus: aiCredentialRef.current,
      });

      setPresetWarnings(
        report.explicitFallbackNotice
          ? [...report.warnings, report.explicitFallbackNotice]
          : report.warnings,
      );

      setPresetSettingsOverride(
        Object.keys(target.editorSettings).length > 0 ? target.editorSettings : null,
      );

      if (
        report.providerAvailable &&
        target.ai.preferredProviderId === effectiveAiConfigRef.current.providerId
      ) {
        setPresetAiOverride({
          model: target.ai.preferredModel,
          systemPrompt: target.ai.systemPrompt,
        });
      } else {
        setPresetAiOverride(
          target.ai.systemPrompt ? { systemPrompt: target.ai.systemPrompt } : null,
        );
      }

      const appliedNotice = report.providerAvailable
        ? `Applied preset '${target.name}' (model: ${
            target.ai.preferredProviderId === effectiveAiConfigRef.current.providerId
              ? target.ai.preferredModel
              : effectiveAiConfigRef.current.model
          })`
        : `Applied preset '${target.name}' (kept active provider '${effectiveAiConfigRef.current.providerId}')`;

      dispatch({
        type: 'APPLY_PRESET_LAYOUT',
        presetId: target.id,
        layout: target.layout,
        splitOpen: target.layout.splitOpen,
        editorSplitRatio: target.layout.editorSplitRatio,
        statusMessage: appliedNotice,
      });
    },
    [presets, availableProviderIds, presetSettingsOverride, presetAiOverride],
  );

  const handleRevertPreset = useCallback(() => {
    if (!presetUndoSnapshot) {
      return;
    }
    const snap = presetUndoSnapshot;
    setPresetUndoSnapshot(null);
    setPresetSettingsOverride(snap.presetSettingsOverride);
    setPresetAiOverride(snap.presetAiOverride);
    setPresetWarnings([]);
    dispatch({
      type: 'RESTORE_PRESET_SNAPSHOT',
      layout: snap.layout,
      splitOpen: snap.splitOpen,
      editorSplitRatio: snap.editorSplitRatio,
      activePresetId: snap.activePresetId,
      previousPresetId: snap.previousPresetId,
      statusMessage: 'Reverted to previous workspace preset/layout',
    });
  }, [presetUndoSnapshot]);

  const handleResetDefaultLayout = useCallback(() => {
    setPresetSettingsOverride(null);
    setPresetAiOverride(null);
    setPresetWarnings([]);
    dispatch({ type: 'RESET_DEFAULT_LAYOUT' });
  }, []);

  const handleSaveNewPreset = useCallback(
    async (name: string, description: string) => {
      const current = stateRef.current;
      const aiCfg = effectiveAiConfigRef.current;
      const next = createCustomPreset(presets, {
        name,
        description,
        layout: {
          ...cloneWorkspaceLayout(current.layout),
          splitOpen: current.splitOpen,
          editorSplitRatio: current.editorSplitRatio,
          requiredTools: [],
        },
        ai: {
          preferredProviderId: aiCfg.providerId,
          preferredModel: aiCfg.model,
          fallbackPolicy: { mode: 'none' },
          systemPrompt: aiCfg.systemPrompt,
          actionPrompts: activePreset?.ai.actionPrompts ?? [],
        },
        contextDefaults: activePreset?.contextDefaults ?? {
          includeCurrentFile: false,
          includeSelection: true,
          excludeGlobs: ['**/.git/**', '**/node_modules/**', '**/target/**', '**/.env*'],
        },
        editorSettings: {
          fontSize: effective.fontSize,
          tabSize: effective.tabSize,
          wordWrap: effective.wordWrap,
          theme: effective.theme,
          ...(effective.terminalShell ? { terminalShell: effective.terminalShell } : {}),
        },
      });
      await persistCustomPresets(next);
    },
    [presets, activePreset, effective, persistCustomPresets],
  );

  const handleRenamePreset = useCallback(
    async (presetId: string, newName: string) => {
      const next = renameCustomPreset(presets, presetId, newName);
      await persistCustomPresets(next);
    },
    [presets, persistCustomPresets],
  );

  const handleDuplicatePreset = useCallback(
    async (presetId: string) => {
      const { presets: next } = duplicateWorkflowPreset(presets, presetId);
      await persistCustomPresets(next);
    },
    [presets, persistCustomPresets],
  );

  const handleUpdatePresetFromCurrent = useCallback(
    async (presetId: string) => {
      const target = presets.find((p) => p.id === presetId);
      if (!target) {
        throw new Error(`Preset '${presetId}' not found.`);
      }
      const current = stateRef.current;
      const aiCfg = effectiveAiConfigRef.current;
      const updated = buildPresetSnapshot({
        id: target.id,
        name: target.name,
        description: target.description,
        builtIn: false,
        layout: current.layout,
        splitOpen: current.splitOpen,
        editorSplitRatio: current.editorSplitRatio,
        requiredTools: target.layout.requiredTools,
        preferredProviderId: aiCfg.providerId,
        preferredModel: aiCfg.model,
        fallbackPolicy: target.ai.fallbackPolicy,
        systemPrompt: aiCfg.systemPrompt,
        actionPrompts: target.ai.actionPrompts,
        contextDefaults: target.contextDefaults,
        editorSettings: {
          fontSize: effective.fontSize,
          tabSize: effective.tabSize,
          wordWrap: effective.wordWrap,
          theme: effective.theme,
          ...(effective.terminalShell ? { terminalShell: effective.terminalShell } : {}),
        },
      });
      const next = updateCustomPreset(presets, presetId, updated);
      await persistCustomPresets(next);
    },
    [presets, effective, persistCustomPresets],
  );

  const handleDeletePreset = useCallback(
    async (presetId: string) => {
      const next = deleteCustomPreset(presets, presetId);
      await persistCustomPresets(next);
      if (stateRef.current.activePresetId === presetId) {
        setPresetSettingsOverride(null);
        setPresetAiOverride(null);
      }
    },
    [presets, persistCustomPresets],
  );

  const handleImportPresetJson = useCallback(
    async (rawJson: string): Promise<{ warnings: string[] }> => {
      const { preset, warnings } = parseAndValidatePresetImport(rawJson, {
        existingIds: presets.map((p) => p.id),
        availableProviderIds,
      });
      const next = [...presets, preset];
      await persistCustomPresets(next);
      return { warnings };
    },
    [presets, availableProviderIds, persistCustomPresets],
  );

  const handleImportPresetFromFile = useCallback(async () => {
    const filePath = await pickPresetImportFile();
    if (!filePath) {
      return null;
    }
    const rawJson = await readPresetExportFile(filePath);
    return handleImportPresetJson(rawJson);
  }, [handleImportPresetJson]);

  const handleExportPresetToFile = useCallback(async (preset: WorkflowPreset) => {
    const filePath = await pickPresetExportFile(`${preset.id}.torqcode-preset.json`);
    if (!filePath) {
      return null;
    }
    const bundle = buildPresetExportBundle(preset);
    await writePresetExportFile(filePath, JSON.stringify(bundle, null, 2));
    return filePath;
  }, []);

  const handleSaveAiConfig = useCallback(async (config: AIProviderConfig) => {
    try {
      const updated = await saveAiConfig(config);
      setAiConfigBundle(updated);
      dispatch({ type: 'SET_STATUS', statusMessage: 'Saved AI provider configuration' });
    } catch (err) {
      const parsed = parseProviderCommandError(err);
      dispatch({ type: 'SET_ERROR', errorMessage: parsed.message });
      throw parsed;
    }
  }, []);

  const handleSaveAiApiKey = useCallback(async (providerId: string, apiKey: string) => {
    try {
      const credential = await saveAiApiKey(providerId, apiKey);
      setAiConfigBundle((prev) => ({ ...prev, credential }));
      dispatch({ type: 'SET_STATUS', statusMessage: 'Stored AI API key in OS credential store' });
    } catch (err) {
      const parsed = parseProviderCommandError(err);
      dispatch({ type: 'SET_ERROR', errorMessage: parsed.message });
      throw parsed;
    }
  }, []);

  const handleDeleteAiApiKey = useCallback(async (providerId: string) => {
    try {
      const credential = await deleteAiApiKey(providerId);
      setAiConfigBundle((prev) => ({ ...prev, credential }));
      dispatch({ type: 'SET_STATUS', statusMessage: 'Removed stored AI API key' });
    } catch (err) {
      const parsed = parseProviderCommandError(err);
      dispatch({ type: 'SET_ERROR', errorMessage: parsed.message });
      throw parsed;
    }
  }, []);

  const handleCancelAiRequest = useCallback(() => {
    aiAbortRef.current?.abort();
  }, []);

  const handleClearAiChat = useCallback(() => {
    aiAbortRef.current?.abort();
    aiSendingRef.current = false;
    dispatchAiChat({ type: 'CLEAR_CHAT' });
  }, []);

  const handleSendAiPrompt = useCallback(
    async (rawPrompt: string): Promise<boolean> => {
      const trimmed = rawPrompt.trim();
      if (!trimmed || aiSendingRef.current || aiChatStateRef.current.status === 'loading') {
        return false;
      }

      const provider = providerRegistry.get(effectiveAiConfigRef.current.providerId);
      if (!provider) {
        setSettingsModal({ open: true, tab: 'ai' });
        return false;
      }

      const check = provider.validateConfig(effectiveAiConfigRef.current, aiCredentialRef.current);
      if (!check.valid) {
        const message = check.errors[0] ?? 'Complete AI provider configuration before sending.';
        dispatch({ type: 'SET_ERROR', errorMessage: message });
        setSettingsModal({ open: true, tab: 'ai' });
        return false;
      }

      const requestId = `req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const userMessage = createChatMessage('user', trimmed);
      const historyBeforeSend = [...aiChatStateRef.current.messages, userMessage];
      const outboundMessages = buildOutboundConversation(
        historyBeforeSend,
        check.config.systemPrompt,
      );

      const abortController = new AbortController();
      aiAbortRef.current = abortController;
      aiSendingRef.current = true;
      dispatchAiChat({ type: 'SUBMIT_START', requestId, userMessage });

      try {
        const response = await provider.sendChat(
          {
            requestId,
            config: check.config,
            messages: outboundMessages,
          },
          { signal: abortController.signal },
        );

        const assistantMessage = createChatMessage('assistant', response.content, {
          model: response.model,
          usage: response.usage,
        });
        dispatchAiChat({ type: 'SUBMIT_SUCCESS', requestId, assistantMessage });
        return true;
      } catch (err) {
        const providerError = parseProviderCommandError(err);
        if (
          abortController.signal.aborted ||
          (providerError instanceof AIProviderError && providerError.code === 'CANCELLED')
        ) {
          dispatchAiChat({ type: 'SUBMIT_CANCELLED', requestId });
        } else {
          dispatchAiChat({
            type: 'SUBMIT_ERROR',
            requestId,
            errorMessage: providerError.message,
          });
        }
        return true;
      } finally {
        if (aiAbortRef.current === abortController) {
          aiAbortRef.current = null;
        }
        aiSendingRef.current = false;
      }
    },
    [providerRegistry],
  );

  const handleSubmitPromptDialog = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      if (!promptDialog) {
        return;
      }
      const trimmed = promptDialog.value.trim();
      if (!trimmed) {
        return;
      }

      try {
        if (promptDialog.kind === 'create-file') {
          const parentDir = promptDialog.parentDir;
          const created = await createFile(parentDir, trimmed);
          setPromptDialog(null);
          await refreshTree();
          if (parentDir !== stateRef.current.workspaceRoot) {
            const entries = await listDirectory(parentDir);
            dispatch({ type: 'SET_DIR_CHILDREN', dirPath: parentDir, entries });
          }
          await handleOpenFile(created.path);
          return;
        }
        if (promptDialog.kind === 'create-dir') {
          const parentDir = promptDialog.parentDir;
          const created = await createDirectory(parentDir, trimmed);
          setPromptDialog(null);
          await refreshTree();
          if (parentDir !== stateRef.current.workspaceRoot) {
            const entries = await listDirectory(parentDir);
            dispatch({ type: 'SET_DIR_CHILDREN', dirPath: parentDir, entries });
          }
          dispatch({ type: 'SET_DIR_EXPANDED', dirPath: created.path, expanded: true });
          return;
        }
        if (promptDialog.kind === 'rename') {
          const targetEntry = promptDialog.entry;
          const renamed = await renameEntry(targetEntry.path, trimmed);
          setPromptDialog(null);
          if (targetEntry.isDir && selectedDir && pathMatchesTarget(selectedDir, targetEntry.path, true)) {
            setSelectedDir(remapRenamedPath(selectedDir, targetEntry.path, renamed.path, true));
          }
          dispatch({
            type: 'RENAME_ENTRY',
            oldPath: targetEntry.path,
            newPath: renamed.path,
            newName: renamed.name,
            isDir: renamed.isDir,
          });
          await refreshTree();
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setPromptDialog((prev) => (prev ? { ...prev, error: message } : null));
        dispatch({ type: 'SET_ERROR', errorMessage: message });
      }
    },
    [promptDialog, selectedDir, refreshTree, handleOpenFile],
  );

  const handleConfirmSaveAndContinue = useCallback(async () => {
    if (!pendingConfirm) {
      return;
    }
    if (pendingConfirm.kind === 'close-tab') {
      const target = stateRef.current.buffersByPath[pendingConfirm.path];
      const group = pendingConfirm.group;
      setPendingConfirm(null);
      if (target) {
        const ok = await saveBuffer(target);
        if (ok) {
          dispatch({ type: 'CLOSE_TAB', path: target.path, group });
        }
      }
      return;
    }
    if (pendingConfirm.kind === 'switch-folder') {
      const nextPath = pendingConfirm.nextPath;
      setPendingConfirm(null);
      for (const buf of Object.values(stateRef.current.buffersByPath).filter(isBufferDirty)) {
        const ok = await saveBuffer(buf);
        if (!ok) {
          return;
        }
      }
      await executeOpenFolder(nextPath);
    }
  }, [pendingConfirm, saveBuffer, executeOpenFolder]);

  const handleConfirmDiscardOrDelete = useCallback(async () => {
    if (!pendingConfirm) {
      return;
    }
    if (pendingConfirm.kind === 'close-tab') {
      dispatch({ type: 'CLOSE_TAB', path: pendingConfirm.path, group: pendingConfirm.group });
      setPendingConfirm(null);
      return;
    }
    if (pendingConfirm.kind === 'switch-folder') {
      const nextPath = pendingConfirm.nextPath;
      setPendingConfirm(null);
      await executeOpenFolder(nextPath);
      return;
    }
    if (pendingConfirm.kind === 'delete-entry') {
      const entry = pendingConfirm.entry;
      setPendingConfirm(null);
      try {
        await deleteEntry(entry.path);
        dispatch({ type: 'DELETE_ENTRY', targetPath: entry.path, isDir: entry.isDir });
        await refreshTree();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        dispatch({ type: 'SET_ERROR', errorMessage: message });
      }
    }
  }, [pendingConfirm, executeOpenFolder, refreshTree]);

  // Global keyboard shortcut dispatch.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const inInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT';
      const inTerminal = Boolean(target?.closest('.terminal-panel'));
      const inMonaco = Boolean(target?.closest('.monaco-editor'));

      const action = matchShortcut(event, { inInput, inTerminal });
      if (!action) {
        return;
      }

      if (action === 'findInFile' && inMonaco) {
        return;
      }

      event.preventDefault();
      const current = stateRef.current;

      switch (action) {
        case 'saveFile':
          handleSaveActive();
          break;
        case 'openFolder':
          handleRequestOpenFolder();
          break;
        case 'newFile':
          if (current.workspaceRoot) {
            setPromptDialog({
              kind: 'create-file',
              parentDir: selectedDir ?? current.workspaceRoot,
              value: '',
            });
          }
          break;
        case 'closeTab': {
          const activePath = current.groups[current.activeGroup].activeFile;
          if (activePath) {
            handleCloseTab(activePath, current.activeGroup);
          }
          break;
        }
        case 'reopenClosedTab':
          void handleReopenClosed();
          break;
        case 'splitEditor':
          dispatch({ type: 'TOGGLE_SPLIT_EDITOR' });
          break;
        case 'focusOtherGroup':
          if (current.splitOpen) {
            dispatch({
              type: 'SET_ACTIVE_GROUP',
              group: current.activeGroup === 0 ? 1 : 0,
            });
          }
          break;
        case 'findInFile':
          setFindTriggerNonce((n) => n + 1);
          break;
        case 'searchInProject':
          dispatch({ type: 'RESTORE_PANEL', panelId: 'search' });
          setSearchFocusNonce((n) => n + 1);
          break;
        case 'toggleTerminal':
          dispatch({
            type: 'SET_TERMINAL_OPEN',
            open: current.layout.panels.terminal.dock === 'hidden',
          });
          break;
        case 'openSettings':
          setSettingsModal({ open: true, tab: 'global' });
          break;
        case 'toggleTheme':
          handleToggleTheme();
          break;
        case 'toggleAiChat':
          if (current.layout.panels['ai-chat'].dock === 'hidden') {
            dispatch({ type: 'RESTORE_PANEL', panelId: 'ai-chat' });
          } else {
            dispatch({ type: 'MOVE_PANEL_TO_DOCK', panelId: 'ai-chat', dock: 'hidden' });
          }
          break;
        case 'openPresets':
          setPresetModalOpen(true);
          break;
        case 'showShortcuts':
          setSettingsModal({ open: true, tab: 'shortcuts' });
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    selectedDir,
    handleSaveActive,
    handleRequestOpenFolder,
    handleCloseTab,
    handleReopenClosed,
    handleToggleTheme,
  ]);

  const handleStartLeftDockResize = useCallback(
    (startEvent: React.MouseEvent<HTMLDivElement>) => {
      startEvent.preventDefault();
      const startX = startEvent.clientX;
      const startWidth = stateRef.current.layout.leftWidth;

      const onMouseMove = (moveEvent: MouseEvent) => {
        dispatch({
          type: 'SET_SIDEBAR_WIDTH',
          width: clampLeftWidth(startWidth + (moveEvent.clientX - startX)),
        });
      };

      const onMouseUp = () => {
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
        persistCurrentState();
      };

      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
    },
    [persistCurrentState],
  );

  const handleStartEditorSplitResize = useCallback(
    (startEvent: React.MouseEvent<HTMLDivElement>) => {
      startEvent.preventDefault();
      const container = splitAreaRef.current;
      if (!container) {
        return;
      }
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) {
        return;
      }

      const onMouseMove = (moveEvent: MouseEvent) => {
        const pct = ((moveEvent.clientX - rect.left) / rect.width) * 100;
        dispatch({ type: 'SET_EDITOR_SPLIT_RATIO', ratio: clampSplitRatio(pct) });
      };

      const onMouseUp = () => {
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
        persistCurrentState();
      };

      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
    },
    [persistCurrentState],
  );

  const handleStartBottomDockResize = useCallback(
    (startEvent: React.MouseEvent<HTMLDivElement>) => {
      startEvent.preventDefault();
      const startY = startEvent.clientY;
      const startHeight = stateRef.current.layout.bottomHeight;

      const onMouseMove = (moveEvent: MouseEvent) => {
        dispatch({
          type: 'SET_TERMINAL_HEIGHT',
          height: clampBottomHeight(startHeight + (startY - moveEvent.clientY)),
        });
      };

      const onMouseUp = () => {
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
        persistCurrentState();
      };

      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
    },
    [persistCurrentState],
  );

  const handleStartRightDockResize = useCallback(
    (startEvent: React.MouseEvent<HTMLDivElement>) => {
      startEvent.preventDefault();
      const startX = startEvent.clientX;
      const startWidth = stateRef.current.layout.rightWidth;

      const onMouseMove = (moveEvent: MouseEvent) => {
        dispatch({
          type: 'SET_RIGHT_DOCK_WIDTH',
          width: clampRightWidth(startWidth + (startX - moveEvent.clientX)),
        });
      };

      const onMouseUp = () => {
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
        persistCurrentState();
      };

      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
    },
    [persistCurrentState],
  );

  const activeDirty = activeBuffer ? isBufferDirty(activeBuffer) : false;
  const leftPanels = useMemo(() => getPanelsInDock(state.layout, 'left'), [state.layout]);
  const rightPanels = useMemo(() => getPanelsInDock(state.layout, 'right'), [state.layout]);
  const bottomPanels = useMemo(() => getPanelsInDock(state.layout, 'bottom'), [state.layout]);
  const floatingPanels = useMemo(() => getPanelsInDock(state.layout, 'floating'), [state.layout]);
  const aiChatDock = state.layout.panels['ai-chat'].dock;
  const terminalDock = state.layout.panels.terminal.dock;
  const activeCompatibility = activePreset
    ? evaluatePresetCompatibility(activePreset, {
        availableProviderIds,
        activeProviderId: effectiveAiConfig.providerId,
        credentialStatus: aiConfigBundle.credential,
      })
    : null;

  return (
    <div ref={workbenchRef} className="workbench" data-theme={effective.theme}>
      <header className="top-bar">
        <div className="top-bar-left">
          <div className="top-bar-brand">Torqcode</div>
          <div className="recent-dropdown-wrap">
            <button
              type="button"
              className="btn-secondary btn-small"
              onClick={() => setRecentMenuOpen((open) => !open)}
            >
              Recent Projects ({state.recentProjects.length})
            </button>
            {recentMenuOpen && (
              <div className="recent-popover" role="menu">
                {state.recentProjects.length === 0 ? (
                  <div className="recent-popover-empty">No recent folders yet.</div>
                ) : (
                  state.recentProjects.map((projectPath) => (
                    <button
                      key={projectPath}
                      type="button"
                      className="recent-popover-item"
                      onClick={() => handleRequestOpenFolder(projectPath)}
                      title={projectPath}
                    >
                      <strong>{getBaseName(projectPath)}</strong>
                      <span>{projectPath}</span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        </div>

        <div className="top-bar-actions">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => handleRequestOpenFolder()}
          >
            Open Folder
          </button>
          {state.workspaceRoot && (
            <button
              type="button"
              className="btn-secondary"
              onClick={() =>
                setPromptDialog({
                  kind: 'create-file',
                  parentDir: selectedDir ?? state.workspaceRoot!,
                  value: '',
                })
              }
              title="New File (Ctrl+N)"
            >
              New File
            </button>
          )}
          <button
            type="button"
            className="btn-primary"
            disabled={!activeBuffer || !activeDirty}
            onClick={handleSaveActive}
            title="Save active file (Ctrl+S)"
          >
            Save
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => dispatch({ type: 'TOGGLE_SPLIT_EDITOR' })}
            title="Split Editor (Ctrl+\)"
          >
            {state.splitOpen ? 'Unsplit' : 'Split'}
          </button>
          <div className="recent-dropdown-wrap">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setPanelsMenuOpen((open) => !open)}
              title="Show, move, or reset workspace panels"
            >
              Panels
            </button>
            {panelsMenuOpen && (
              <div className="recent-popover panels-popover" role="menu">
                {WORKBENCH_PANEL_IDS.map((panelId) => {
                  const dock = state.layout.panels[panelId].dock;
                  return (
                    <button
                      key={panelId}
                      type="button"
                      className="recent-popover-item"
                      onClick={() => {
                        setPanelsMenuOpen(false);
                        dispatch({ type: 'RESTORE_PANEL', panelId });
                      }}
                    >
                      <strong>{PANEL_METADATA[panelId].label}</strong>
                      <span>
                        {dock === 'hidden'
                          ? `Hidden — Restore to ${PANEL_METADATA[panelId].defaultDock}`
                          : `Dock: ${dock}`}
                      </span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  className="recent-popover-item"
                  onClick={() => {
                    setPanelsMenuOpen(false);
                    handleResetDefaultLayout();
                  }}
                >
                  <strong>Reset Default Layout</strong>
                  <span>Restore safe default docks and sizes</span>
                </button>
              </div>
            )}
          </div>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => setPresetModalOpen(true)}
            title="Workspace Presets & Layouts (Ctrl+Alt+P)"
          >
            Preset: {activePreset?.name ?? 'Custom'}
          </button>
          {presetUndoSnapshot && (
            <button
              type="button"
              className="btn-secondary"
              onClick={handleRevertPreset}
              title="Revert previous preset without losing open files"
            >
              Revert Preset
            </button>
          )}
          <button
            type="button"
            className={`btn-secondary${terminalDock !== 'hidden' ? ' active-toggle' : ''}`}
            onClick={() =>
              dispatch({
                type: 'SET_TERMINAL_OPEN',
                open: terminalDock === 'hidden',
              })
            }
            title="Toggle Terminal (Ctrl+`)"
          >
            Terminal
          </button>
          <button
            type="button"
            className={`btn-secondary${aiChatDock !== 'hidden' ? ' active-toggle' : ''}`}
            onClick={() => {
              if (aiChatDock === 'hidden') {
                dispatch({ type: 'RESTORE_PANEL', panelId: 'ai-chat' });
              } else {
                dispatch({ type: 'MOVE_PANEL_TO_DOCK', panelId: 'ai-chat', dock: 'hidden' });
              }
            }}
            title="Toggle AI Chat Panel (Ctrl+Shift+A)"
          >
            AI Chat
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => setSettingsModal({ open: true, tab: 'global' })}
            title="Settings (Ctrl+,)"
          >
            Settings
          </button>
        </div>
      </header>

      {presetWarnings.length > 0 && (
        <div className="preset-warning-banner" role="status">
          <span>
            <strong>Preset notice:</strong> {presetWarnings.join(' · ')}
          </span>
          <button
            type="button"
            className="btn-secondary btn-small"
            onClick={() => setPresetWarnings([])}
          >
            Dismiss
          </button>
        </div>
      )}

      <main className="main-split">
        {leftPanels.length > 0 && (
          <>
            <PanelDock
              dock="left"
              panelIds={leftPanels}
              activePanelId={state.layout.activeLeftPanel}
              size={state.layout.leftWidth}
              onSelectPanel={(panelId) =>
                dispatch({ type: 'SET_DOCK_ACTIVE_PANEL', dock: 'left', panelId })
              }
              onMovePanel={(panelId, dock) =>
                dispatch({ type: 'MOVE_PANEL_TO_DOCK', panelId, dock })
              }
              onReorderPanel={(panelId, direction) =>
                dispatch({ type: 'REORDER_PANEL_IN_DOCK', panelId, direction })
              }
              slotRefCallback={registerSlot}
            />
            <div
              className="split-handle"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize left dock"
              onMouseDown={handleStartLeftDockResize}
            />
          </>
        )}

        <div className="right-workspace-column">
          <ErrorBoundary
            areaName="Editor Workbench"
            onReset={() => dispatch({ type: 'CLOSE_SPLIT_GROUP' })}
          >
            <div ref={splitAreaRef} className="editor-groups-area">
              <section
                className="editor-column"
                style={
                  state.splitOpen
                    ? { width: `${state.editorSplitRatio}%`, flex: 'none' }
                    : { flex: 1 }
                }
              >
                <TabBar
                  groupIndex={0}
                  openFiles={state.groups[0].openFiles}
                  buffersByPath={state.buffersByPath}
                  activeFile={state.groups[0].activeFile}
                  isFocusedGroup={state.activeGroup === 0}
                  splitOpen={state.splitOpen}
                  canReopenClosed={state.closedFilesHistory.length > 0}
                  onSelectTab={(path) => dispatch({ type: 'SELECT_TAB', path, group: 0 })}
                  onCloseTab={(path) => handleCloseTab(path, 0)}
                  onReopenClosed={() => void handleReopenClosed()}
                  onToggleSplit={() => dispatch({ type: 'TOGGLE_SPLIT_EDITOR' })}
                />
                <EditorPane
                  groupIndex={0}
                  activeBuffer={primaryBuffer}
                  theme={effective.theme}
                  fontSize={effective.fontSize}
                  tabSize={effective.tabSize}
                  wordWrap={effective.wordWrap}
                  revealRequest={revealRequest}
                  findTriggerNonce={state.activeGroup === 0 ? findTriggerNonce : 0}
                  onFocusGroup={(group) => dispatch({ type: 'SET_ACTIVE_GROUP', group })}
                  onChangeContent={(path, content) =>
                    dispatch({ type: 'UPDATE_BUFFER_CONTENT', path, content })
                  }
                  onSaveActive={handleSaveActive}
                  onOpenFolder={() => handleRequestOpenFolder()}
                  onReloadExternal={(path) => void handleReloadExternal(path)}
                  onDismissExternal={(path) =>
                    dispatch({ type: 'DISMISS_EXTERNAL_WARNING', path })
                  }
                />
              </section>

              {state.splitOpen && (
                <>
                  <div
                    className="split-handle"
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="Resize split editor"
                    onMouseDown={handleStartEditorSplitResize}
                  />
                  <section className="editor-column" style={{ flex: 1 }}>
                    <TabBar
                      groupIndex={1}
                      openFiles={state.groups[1].openFiles}
                      buffersByPath={state.buffersByPath}
                      activeFile={state.groups[1].activeFile}
                      isFocusedGroup={state.activeGroup === 1}
                      splitOpen={state.splitOpen}
                      canReopenClosed={false}
                      onSelectTab={(path) => dispatch({ type: 'SELECT_TAB', path, group: 1 })}
                      onCloseTab={(path) => handleCloseTab(path, 1)}
                      onReopenClosed={() => undefined}
                      onToggleSplit={() => dispatch({ type: 'TOGGLE_SPLIT_EDITOR' })}
                      onCloseGroup={() => dispatch({ type: 'CLOSE_SPLIT_GROUP' })}
                    />
                    <EditorPane
                      groupIndex={1}
                      activeBuffer={secondaryBuffer}
                      theme={effective.theme}
                      fontSize={effective.fontSize}
                      tabSize={effective.tabSize}
                      wordWrap={effective.wordWrap}
                      revealRequest={revealRequest}
                      findTriggerNonce={state.activeGroup === 1 ? findTriggerNonce : 0}
                      onFocusGroup={(group) => dispatch({ type: 'SET_ACTIVE_GROUP', group })}
                      onChangeContent={(path, content) =>
                        dispatch({ type: 'UPDATE_BUFFER_CONTENT', path, content })
                      }
                      onSaveActive={handleSaveActive}
                      onOpenFolder={() => handleRequestOpenFolder()}
                      onReloadExternal={(path) => void handleReloadExternal(path)}
                      onDismissExternal={(path) =>
                        dispatch({ type: 'DISMISS_EXTERNAL_WARNING', path })
                      }
                    />
                  </section>
                </>
              )}
            </div>
          </ErrorBoundary>

          {bottomPanels.length > 0 && (
            <>
              <div
                className="split-handle-horizontal"
                role="separator"
                aria-orientation="horizontal"
                aria-label="Resize bottom dock"
                onMouseDown={handleStartBottomDockResize}
              />
              <PanelDock
                dock="bottom"
                panelIds={bottomPanels}
                activePanelId={state.layout.activeBottomPanel}
                size={state.layout.bottomHeight}
                onSelectPanel={(panelId) =>
                  dispatch({ type: 'SET_DOCK_ACTIVE_PANEL', dock: 'bottom', panelId })
                }
                onMovePanel={(panelId, dock) =>
                  dispatch({ type: 'MOVE_PANEL_TO_DOCK', panelId, dock })
                }
                onReorderPanel={(panelId, direction) =>
                  dispatch({ type: 'REORDER_PANEL_IN_DOCK', panelId, direction })
                }
                slotRefCallback={registerSlot}
              />
            </>
          )}
        </div>

        {rightPanels.length > 0 && (
          <>
            <div
              className="split-handle"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize right dock"
              onMouseDown={handleStartRightDockResize}
            />
            <PanelDock
              dock="right"
              panelIds={rightPanels}
              activePanelId={state.layout.activeRightPanel}
              size={state.layout.rightWidth}
              onSelectPanel={(panelId) =>
                dispatch({ type: 'SET_DOCK_ACTIVE_PANEL', dock: 'right', panelId })
              }
              onMovePanel={(panelId, dock) =>
                dispatch({ type: 'MOVE_PANEL_TO_DOCK', panelId, dock })
              }
              onReorderPanel={(panelId, direction) =>
                dispatch({ type: 'REORDER_PANEL_IN_DOCK', panelId, direction })
              }
              slotRefCallback={registerSlot}
            />
          </>
        )}
      </main>

      {floatingPanels.map((panelId, idx) => {
        const bounds = state.layout.panels[panelId].floating ?? defaultFloatingBounds(idx);
        const orderIdx = floatingZOrder.indexOf(panelId);
        const zIndex = 45 + (orderIdx === -1 ? idx : orderIdx);
        return (
          <FloatingPanelWindow
            key={panelId}
            panelId={panelId}
            bounds={bounds}
            zIndex={zIndex}
            onFocus={bringFloatingToFront}
            onUpdateBounds={(targetPanel, nextBounds, viewport) =>
              dispatch({
                type: 'UPDATE_FLOATING_BOUNDS',
                panelId: targetPanel,
                bounds: nextBounds,
                viewport,
              })
            }
            onDockPanel={(targetPanel, dock) =>
              dispatch({ type: 'MOVE_PANEL_TO_DOCK', panelId: targetPanel, dock })
            }
            slotRefCallback={registerSlot}
          />
        );
      })}

      <div ref={setHiddenParkingEl} className="hidden-panel-parking" aria-hidden="true" />

      <PanelSlotPortal
        targetEl={
          state.layout.panels.explorer.dock !== 'hidden'
            ? (slotElements.explorer ?? hiddenParkingEl)
            : hiddenParkingEl
        }
      >
        <ErrorBoundary
          areaName="Explorer"
          onReset={() => dispatch({ type: 'MOVE_PANEL_TO_DOCK', panelId: 'explorer', dock: 'hidden' })}
        >
          <FileTree
            workspaceRoot={state.workspaceRoot}
            rootEntries={state.rootEntries}
            childrenByDir={state.childrenByDir}
            expandedDirs={state.expandedDirs}
            loadingDirs={state.loadingDirs}
            activeFile={activeBuffer?.path ?? null}
            selectedDir={selectedDir}
            dirtyPaths={dirtyPaths}
            recentProjects={state.recentProjects}
            onOpenFolder={() => handleRequestOpenFolder()}
            onOpenRecentProject={(p) => handleRequestOpenFolder(p)}
            onSelectDir={(dir) => setSelectedDir(dir)}
            onToggleDir={handleToggleDir}
            onOpenFile={(filePath) => void handleOpenFile(filePath)}
            onOpenFileInSplit={(filePath) => void handleOpenFile(filePath, 1)}
            onCreateFile={(parentDir) =>
              setPromptDialog({ kind: 'create-file', parentDir, value: '' })
            }
            onCreateDirectory={(parentDir) =>
              setPromptDialog({ kind: 'create-dir', parentDir, value: '' })
            }
            onRenameEntry={(entry) =>
              setPromptDialog({ kind: 'rename', entry, value: entry.name })
            }
            onDeleteEntry={(entry) => setPendingConfirm({ kind: 'delete-entry', entry })}
            onRevealEntry={(entry) =>
              void revealInExplorer(entry.path).catch((err) =>
                dispatch({
                  type: 'SET_ERROR',
                  errorMessage: err instanceof Error ? err.message : String(err),
                }),
              )
            }
            onRefreshTree={() => void refreshTree()}
          />
        </ErrorBoundary>
      </PanelSlotPortal>

      <PanelSlotPortal
        targetEl={
          state.layout.panels.search.dock !== 'hidden'
            ? (slotElements.search ?? hiddenParkingEl)
            : hiddenParkingEl
        }
      >
        <ErrorBoundary
          areaName="Search"
          onReset={() => dispatch({ type: 'MOVE_PANEL_TO_DOCK', panelId: 'search', dock: 'hidden' })}
        >
          <SearchPanel
            workspaceRoot={state.workspaceRoot}
            focusTriggerNonce={searchFocusNonce}
            onOpenMatch={(filePath, line, column) =>
              void handleOpenFile(filePath, state.activeGroup, { line, column })
            }
          />
        </ErrorBoundary>
      </PanelSlotPortal>

      <PanelSlotPortal
        targetEl={
          terminalDock !== 'hidden'
            ? (slotElements.terminal ?? hiddenParkingEl)
            : hiddenParkingEl
        }
      >
        <ErrorBoundary
          areaName="Integrated Terminal"
          onReset={() => dispatch({ type: 'SET_TERMINAL_OPEN', open: false })}
        >
          <TerminalPanel
            isOpen={terminalDock !== 'hidden'}
            fillContainer
            theme={effective.theme}
            configuredShell={effective.terminalShell}
            onClosePanel={() => dispatch({ type: 'SET_TERMINAL_OPEN', open: false })}
            onError={(message) => dispatch({ type: 'SET_ERROR', errorMessage: message })}
          />
        </ErrorBoundary>
      </PanelSlotPortal>

      <PanelSlotPortal
        targetEl={
          aiChatDock !== 'hidden'
            ? (slotElements['ai-chat'] ?? hiddenParkingEl)
            : hiddenParkingEl
        }
      >
        <ErrorBoundary
          areaName="AI Chat"
          onReset={() => dispatch({ type: 'MOVE_PANEL_TO_DOCK', panelId: 'ai-chat', dock: 'hidden' })}
        >
          <AIChatPanel
            isOpen={aiChatDock !== 'hidden'}
            fillContainer
            providerLabel={activeAiProvider?.descriptor.label ?? effectiveAiConfig.providerId}
            model={effectiveAiConfig.model}
            credentialConfigured={aiConfigBundle.credential.configured}
            configErrors={aiValidation.valid ? [] : aiValidation.errors}
            messages={aiChatState.messages}
            status={aiChatState.status}
            errorMessage={aiChatState.errorMessage}
            activePresetName={activePreset?.name ?? null}
            actionPrompts={activePreset?.ai.actionPrompts}
            contextDefaults={activePreset?.contextDefaults ?? null}
            explicitFallbackNotice={activeCompatibility?.explicitFallbackNotice ?? null}
            activeFilePath={activeBuffer?.path ?? null}
            activeFileContent={activeBuffer?.content ?? null}
            onSubmitPrompt={handleSendAiPrompt}
            onCancelRequest={handleCancelAiRequest}
            onClearChat={handleClearAiChat}
            onDismissError={() => dispatchAiChat({ type: 'DISMISS_ERROR' })}
            onOpenSettings={() => setSettingsModal({ open: true, tab: 'ai' })}
            onClosePanel={() =>
              dispatch({ type: 'MOVE_PANEL_TO_DOCK', panelId: 'ai-chat', dock: 'hidden' })
            }
          />
        </ErrorBoundary>
      </PanelSlotPortal>

      <StatusBar
        workspaceRoot={state.workspaceRoot}
        activeBuffer={activeBuffer}
        theme={effective.theme}
        terminalOpen={terminalDock !== 'hidden'}
        aiChatOpen={aiChatDock !== 'hidden'}
        activePresetName={activePreset?.name ?? null}
        statusMessage={state.statusMessage}
        errorMessage={state.errorMessage}
        onToggleTerminal={() =>
          dispatch({
            type: 'SET_TERMINAL_OPEN',
            open: terminalDock === 'hidden',
          })
        }
        onToggleAiChat={() => {
          if (aiChatDock === 'hidden') {
            dispatch({ type: 'RESTORE_PANEL', panelId: 'ai-chat' });
          } else {
            dispatch({ type: 'MOVE_PANEL_TO_DOCK', panelId: 'ai-chat', dock: 'hidden' });
          }
        }}
        onOpenPresets={() => setPresetModalOpen(true)}
        onToggleTheme={handleToggleTheme}
        onOpenSettings={() => setSettingsModal({ open: true, tab: 'global' })}
        onOpenShortcuts={() => setSettingsModal({ open: true, tab: 'shortcuts' })}
      />

      <PresetManagerModal
        isOpen={presetModalOpen}
        presets={presets}
        activePresetId={state.activePresetId}
        canRevertPreset={presetUndoSnapshot !== null}
        availableProviderIds={availableProviderIds}
        activeProviderId={effectiveAiConfig.providerId}
        credentialStatus={aiConfigBundle.credential}
        onClose={() => setPresetModalOpen(false)}
        onApplyPreset={handleApplyPreset}
        onRevertPreset={handleRevertPreset}
        onResetDefaultLayout={handleResetDefaultLayout}
        onSaveNewPreset={handleSaveNewPreset}
        onRenamePreset={handleRenamePreset}
        onDuplicatePreset={handleDuplicatePreset}
        onUpdatePreset={handleUpdatePresetFromCurrent}
        onDeletePreset={handleDeletePreset}
        onImportPresetJson={handleImportPresetJson}
        onImportPresetFromFile={handleImportPresetFromFile}
        onExportPresetToFile={handleExportPresetToFile}
      />

      <SettingsModal
        isOpen={settingsModal.open}
        initialTab={settingsModal.tab}
        bundle={settingsBundle}
        aiConfigBundle={aiConfigBundle}
        providerDescriptors={providerDescriptors}
        onClose={() => setSettingsModal((prev) => ({ ...prev, open: false }))}
        onSaveGlobal={handleSaveGlobalSettings}
        onSaveProject={handleSaveProjectSettings}
        onSaveAiConfig={handleSaveAiConfig}
        onSaveAiApiKey={handleSaveAiApiKey}
        onDeleteAiApiKey={handleDeleteAiApiKey}
      />

      {promptDialog && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Explorer Input">
          <form className="modal-card" onSubmit={(e) => void handleSubmitPromptDialog(e)}>
            <h3>
              {promptDialog.kind === 'create-file'
                ? 'New File'
                : promptDialog.kind === 'create-dir'
                  ? 'New Folder'
                  : `Rename "${promptDialog.entry.name}"`}
            </h3>
            <p className="muted-note">
              {promptDialog.kind === 'rename'
                ? `In ${getBaseName(getParentDirPath(promptDialog.entry.path))}`
                : `In ${getBaseName(promptDialog.parentDir)}`}
            </p>
            <input
              type="text"
              autoFocus
              className="text-input modal-input"
              placeholder={
                promptDialog.kind === 'create-dir' ? 'folder-name' : 'filename.ts'
              }
              value={promptDialog.value}
              onChange={(e) =>
                setPromptDialog({ ...promptDialog, value: e.target.value, error: undefined })
              }
            />
            {promptDialog.error && <div className="search-error">{promptDialog.error}</div>}
            <div className="modal-actions">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setPromptDialog(null)}
              >
                Cancel
              </button>
              <button type="submit" className="btn-primary" disabled={!promptDialog.value.trim()}>
                {promptDialog.kind === 'rename' ? 'Rename' : 'Create'}
              </button>
            </div>
          </form>
        </div>
      )}

      {pendingConfirm && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Confirmation">
          <div className="modal-card">
            <h3>
              {pendingConfirm.kind === 'delete-entry' ? 'Confirm Delete' : 'Unsaved Changes'}
            </h3>
            <p>
              {pendingConfirm.kind === 'close-tab'
                ? `"${pendingConfirm.name}" has unsaved changes. Save before closing?`
                : pendingConfirm.kind === 'switch-folder'
                  ? 'You have unsaved changes in open files. Save before opening another folder?'
                  : `Permanently delete "${pendingConfirm.entry.name}"${pendingConfirm.entry.isDir ? ' and its contents' : ''}?`}
            </p>
            <div className="modal-actions">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setPendingConfirm(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn-danger"
                onClick={() => void handleConfirmDiscardOrDelete()}
              >
                {pendingConfirm.kind === 'delete-entry' ? 'Delete' : 'Discard'}
              </button>
              {pendingConfirm.kind !== 'delete-entry' && (
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => void handleConfirmSaveAndContinue()}
                >
                  Save &amp; Continue
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
