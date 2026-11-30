import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  aiChatReducer,
  buildOutboundConversation,
  createChatMessage,
  initialAIChatState,
} from './ai/chatState';
import { DEFAULT_EXCLUDE_GLOBS } from './ai/contextExclusions';
import {
  attachAppliedChangeToHistory,
  completeAiTaskRecord,
  createAppliedChangeRecord,
  createPendingAiTaskRecord,
  markAppliedChangeUndone,
  parseAiTaskHistory,
  prependTaskRecord,
  resolveRestoreContentForUndo,
  serializeAiTaskHistory,
  type AIAppliedFileChange,
  type AITaskRecord,
} from './ai/taskHistory';
import { createDefaultProviderRegistry } from './ai/providerRegistry';
import {
  AIProviderError,
  type AIConfigBundle,
  type AIProviderConfig,
  type AIProviderErrorCode,
} from './ai/types';
import {
  DEFAULT_AI_PROVIDER_CONFIG,
  DEFAULT_CREDENTIAL_STATUS,
  parseProviderCommandError,
} from './ai/validation';
import { AIApplyEditModal } from './components/AIApplyEditModal';
import { AIChatPanel } from './components/AIChatPanel';
import { AITaskHistoryModal } from './components/AITaskHistoryModal';
import { DiffViewerModal } from './components/DiffViewerModal';
import { EditorPane } from './components/EditorPane';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FileTree } from './components/FileTree';
import { GitPanel } from './components/GitPanel';
import { MonacoDiffHost } from './components/MonacoDiffHost';
import { SearchPanel } from './components/SearchPanel';
import { SettingsModal, type SettingsModalTab } from './components/SettingsModal';
import { StatusBar } from './components/StatusBar';
import { TabBar } from './components/TabBar';
import { TerminalPanel } from './components/TerminalPanel';
import { disposeUnusedMonacoModels } from './editor/monacoModels';
import { detectLanguageFromPath, getBaseName } from './editor/monacoSetup';
import { matchShortcut } from './keybindings/shortcuts';
import {
  aiApplyFileEdit,
  aiPreviewFileTarget,
  aiUndoFileEdit,
  cancelAiChat,
  createDirectory,
  createFile,
  deleteAiApiKey,
  deleteEntry,
  getAiCredentialStatus,
  gitCommit,
  gitGetDiff,
  gitGetStatus,
  gitStagePaths,
  gitUnstagePaths,
  listDirectory,
  loadAiConfig,
  loadAiTaskHistory,
  loadSettings,
  loadWorkspaceState,
  logDiagnostic,
  onWorkspaceFsChanged,
  openWorkspace,
  pickWorkspaceFolder,
  readTextFile,
  renameEntry,
  revealInExplorer,
  saveAiApiKey,
  saveAiConfig,
  saveAiTaskHistory,
  saveGlobalSettings,
  saveProjectSettings,
  saveWorkspaceState,
  sendAiChat,
  writeTextFile,
} from './services/desktopBridge';
import {
  clampSplitRatio,
  DEFAULT_AI_PANEL_WIDTH,
  DEFAULT_SIDEBAR_WIDTH,
  DEFAULT_TERMINAL_HEIGHT,
  getParentDirPath,
  getRelativeDisplayPath,
  hasDirtyBuffers,
  initialWorkbenchState,
  isBufferDirty,
  pathMatchesTarget,
  remapRenamedPath,
  toPersistedWorkspaceState,
  workbenchReducer,
} from './state/workspaceStore';
import type {
  AiEditPreviewTarget,
  EditorGroupIndex,
  EditorRevealRequest,
  EditorSettings,
  FileTreeEntry,
  GitDiffPayload,
  GitStatusEntry,
  GitStatusSnapshot,
  OpenBuffer,
  PartialEditorSettings,
  SettingsBundle,
} from './types/workspace';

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

const DEFAULT_AI_CONFIG_BUNDLE: AIConfigBundle = {
  config: DEFAULT_AI_PROVIDER_CONFIG,
  credential: DEFAULT_CREDENTIAL_STATUS,
};

export function App() {
  const [state, dispatch] = useReducer(workbenchReducer, initialWorkbenchState);
  const [aiChatState, dispatchAiChat] = useReducer(aiChatReducer, initialAIChatState);
  const [settingsBundle, setSettingsBundle] = useState<SettingsBundle>(DEFAULT_SETTINGS_BUNDLE);
  const [aiConfigBundle, setAiConfigBundle] = useState<AIConfigBundle>(DEFAULT_AI_CONFIG_BUNDLE);
  const [aiLastErrorCode, setAiLastErrorCode] = useState<AIProviderErrorCode | null>(null);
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
  const [gitStatus, setGitStatus] = useState<GitStatusSnapshot | null>(null);
  const [gitLoading, setGitLoading] = useState(false);
  const [gitBusyAction, setGitBusyAction] = useState<string | null>(null);
  const [gitActionError, setGitActionError] = useState<string | null>(null);
  const [diffModalState, setDiffModalState] = useState<{
    open: boolean;
    diff: GitDiffPayload | null;
    loading: boolean;
    error: string | null;
  }>({ open: false, diff: null, loading: false, error: null });
  const [taskHistory, setTaskHistory] = useState<AITaskRecord[]>([]);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [applyModalState, setApplyModalState] = useState<{
    open: boolean;
    code: string;
    language?: string;
    initialPath: string;
    sourceRequestId?: string;
  }>({ open: false, code: '', initialPath: '' });
  const inSessionUndoRef = useRef<Map<string, string>>(new Map());

  const stateRef = useRef(state);
  stateRef.current = state;
  const settingsRef = useRef(settingsBundle);
  settingsRef.current = settingsBundle;
  const aiChatStateRef = useRef(aiChatState);
  aiChatStateRef.current = aiChatState;
  const effectiveAiConfig = aiConfigBundle.config;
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
  const activeAiProvider = providerRegistry.get(effectiveAiConfig.providerId);
  const activeProviderLabel =
    effectiveAiConfig.displayName?.trim() ||
    activeAiProvider?.descriptor.label ||
    effectiveAiConfig.providerId;
  const aiValidation = useMemo(() => {
    if (!activeAiProvider) {
      return {
        valid: false as const,
        errors: [`Unknown AI provider '${effectiveAiConfig.providerId}'.`],
      };
    }
    return activeAiProvider.validateConfig(effectiveAiConfig, aiConfigBundle.credential);
  }, [activeAiProvider, effectiveAiConfig, aiConfigBundle.credential]);

  const effective = settingsBundle.effective;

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

  const refreshGitStatus = useCallback(async () => {
    if (!stateRef.current.workspaceRoot) {
      setGitStatus(null);
      setGitActionError(null);
      return;
    }
    setGitLoading(true);
    try {
      const snapshot = await gitGetStatus();
      setGitStatus(snapshot);
      if (snapshot.error && snapshot.isRepo) {
        setGitActionError(snapshot.error);
      } else {
        setGitActionError(null);
      }
    } catch (err) {
      setGitActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setGitLoading(false);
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

      void loadAiTaskHistory()
        .then((raw) => parseAiTaskHistory(raw))
        .then((records) => {
          if (!cancelled) {
            setTaskHistory(records);
          }
        })
        .catch(() => undefined);

      try {
        const saved = await loadWorkspaceState();
        if (cancelled) {
          return;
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
      void refreshGitStatus();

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
  }, [refreshTree, refreshGitStatus]);

  useEffect(() => {
    if (!state.initialized) {
      return;
    }
    setDiffModalState({ open: false, diff: null, loading: false, error: null });
    void refreshGitStatus();
  }, [state.initialized, state.workspaceRoot, refreshGitStatus]);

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
      void refreshGitStatus();
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      void logDiagnostic('ERROR', `Failed saving file: ${message}`);
      dispatch({ type: 'SET_ERROR', errorMessage: message });
      return false;
    }
  }, [refreshGitStatus]);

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
    void handleSaveGlobalSettings({ ...currentSettings.global, theme: nextTheme });
  }, [effective.theme, handleSaveGlobalSettings]);

  const handleSaveAiConfig = useCallback(async (config: AIProviderConfig) => {
    try {
      const updated = await saveAiConfig(config);
      setAiConfigBundle(updated);
      setAiLastErrorCode(null);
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
      setAiConfigBundle((prev) =>
        prev.config.providerId === providerId ? { ...prev, credential } : prev,
      );
      setAiLastErrorCode(null);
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
      setAiConfigBundle((prev) =>
        prev.config.providerId === providerId ? { ...prev, credential } : prev,
      );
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
    setAiLastErrorCode(null);
    dispatchAiChat({ type: 'CLEAR_CHAT' });
  }, []);

  const commitTaskHistoryUpdate = useCallback(
    (updater: (prev: AITaskRecord[]) => AITaskRecord[]) => {
      setTaskHistory((prev) => {
        const next = updater(prev);
        void saveAiTaskHistory(serializeAiTaskHistory(next)).catch(() => undefined);
        return next;
      });
    },
    [],
  );

  const handleSendAiPrompt = useCallback(
    async (
      rawPrompt: string,
      meta?: { contextSummary?: string; kind?: 'chat' | 'diff-review' },
    ): Promise<boolean> => {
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
      const userMessage = createChatMessage('user', trimmed, { requestId });
      const historyBeforeSend = [...aiChatStateRef.current.messages, userMessage];
      const outboundMessages = buildOutboundConversation(
        historyBeforeSend,
        check.config.systemPrompt,
      );

      const pendingTask = createPendingAiTaskRecord({
        requestId,
        kind: meta?.kind ?? 'chat',
        providerId: check.config.providerId,
        model: check.config.model,
        workspaceRoot: stateRef.current.workspaceRoot,
        prompt: trimmed,
        contextSummary: meta?.contextSummary ?? 'No extra workspace files attached',
      });
      commitTaskHistoryUpdate((prev) => prependTaskRecord(prev, pendingTask));

      const abortController = new AbortController();
      aiAbortRef.current = abortController;
      aiSendingRef.current = true;
      setAiLastErrorCode(null);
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
          requestId,
          model: response.model,
          usage: response.usage,
        });
        setAiLastErrorCode(null);
        dispatchAiChat({ type: 'SUBMIT_SUCCESS', requestId, assistantMessage });
        commitTaskHistoryUpdate((prev) =>
          completeAiTaskRecord(prev, requestId, {
            outcome: 'succeeded',
            responseContent: response.content,
            model: response.model,
          }),
        );
        return true;
      } catch (err) {
        const providerError = parseProviderCommandError(err);
        if (
          abortController.signal.aborted ||
          (providerError instanceof AIProviderError && providerError.code === 'CANCELLED')
        ) {
          setAiLastErrorCode(null);
          dispatchAiChat({ type: 'SUBMIT_CANCELLED', requestId });
          commitTaskHistoryUpdate((prev) =>
            completeAiTaskRecord(prev, requestId, {
              outcome: 'cancelled',
              errorMessage: 'Request cancelled by user.',
            }),
          );
        } else {
          setAiLastErrorCode(providerError.code);
          dispatchAiChat({
            type: 'SUBMIT_ERROR',
            requestId,
            errorMessage: providerError.message,
          });
          commitTaskHistoryUpdate((prev) =>
            completeAiTaskRecord(prev, requestId, {
              outcome: 'failed',
              errorMessage: providerError.message,
            }),
          );
        }
        return true;
      } finally {
        if (aiAbortRef.current === abortController) {
          aiAbortRef.current = null;
        }
        aiSendingRef.current = false;
      }
    },
    [providerRegistry, commitTaskHistoryUpdate],
  );

  const handleViewGitDiff = useCallback(async (entry: GitStatusEntry, staged: boolean) => {
    setDiffModalState({ open: true, diff: null, loading: true, error: null });
    try {
      const payload = await gitGetDiff(entry.path, staged);
      setDiffModalState({ open: true, diff: payload, loading: false, error: null });
    } catch (err) {
      setDiffModalState({
        open: true,
        diff: null,
        loading: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }, []);

  const handleGitStagePaths = useCallback(
    async (paths: string[]) => {
      setGitBusyAction('stage');
      setGitActionError(null);
      try {
        await gitStagePaths(paths);
        await refreshGitStatus();
        dispatch({ type: 'SET_STATUS', statusMessage: `Staged ${paths.length} path(s)` });
      } catch (err) {
        setGitActionError(err instanceof Error ? err.message : String(err));
      } finally {
        setGitBusyAction(null);
      }
    },
    [refreshGitStatus],
  );

  const handleGitUnstagePaths = useCallback(
    async (paths: string[]) => {
      setGitBusyAction('unstage');
      setGitActionError(null);
      try {
        await gitUnstagePaths(paths);
        await refreshGitStatus();
        dispatch({ type: 'SET_STATUS', statusMessage: `Unstaged ${paths.length} path(s)` });
      } catch (err) {
        setGitActionError(err instanceof Error ? err.message : String(err));
      } finally {
        setGitBusyAction(null);
      }
    },
    [refreshGitStatus],
  );

  const handleGitCommit = useCallback(
    async (message: string) => {
      setGitBusyAction('commit');
      setGitActionError(null);
      try {
        const res = await gitCommit(message);
        await refreshGitStatus();
        dispatch({ type: 'SET_STATUS', statusMessage: `Committed: ${res.summary}` });
      } catch (err) {
        setGitActionError(err instanceof Error ? err.message : String(err));
      } finally {
        setGitBusyAction(null);
      }
    },
    [refreshGitStatus],
  );

  const handleApproveSendDiffReview = useCallback(
    async (approvedPrompt: string): Promise<boolean> => {
      if (!stateRef.current.aiChatOpen) {
        dispatch({ type: 'SET_AI_CHAT_OPEN', open: true });
      }
      const targetPath = diffModalState.diff?.path;
      const scope = diffModalState.diff?.staged ? 'staged' : 'working tree';
      const contextSummary = targetPath
        ? `Selected Git diff (${scope}): ${targetPath}`
        : 'Selected Git diff';
      return handleSendAiPrompt(approvedPrompt, {
        kind: 'diff-review',
        contextSummary,
      });
    },
    [handleSendAiPrompt, diffModalState.diff],
  );

  const handleOpenPreviewApplyCode = useCallback(
    (
      code: string,
      options: { language?: string; pathHint?: string | null; messageRequestId?: string },
    ) => {
      const current = stateRef.current;
      const activePath = current.groups[current.activeGroup].activeFile;
      let fallbackRel = '';
      if (options.pathHint) {
        fallbackRel = options.pathHint;
      } else if (current.workspaceRoot && activePath) {
        const rel = getRelativeDisplayPath(current.workspaceRoot, activePath);
        if (rel !== activePath || activePath.toLowerCase().startsWith(current.workspaceRoot.toLowerCase())) {
          fallbackRel = rel.replace(/\\/g, '/');
        }
      }
      setApplyModalState({
        open: true,
        code,
        language: options.language,
        initialPath: fallbackRel,
        sourceRequestId: options.messageRequestId,
      });
    },
    [],
  );

  const handleApplyApprovedAiEdit = useCallback(
    async (params: {
      preview: AiEditPreviewTarget;
      newContent: string;
      summary: string;
      sourceRequestId?: string;
    }) => {
      const currentRoot = stateRef.current.workspaceRoot;
      if (!currentRoot) {
        throw new Error('Open a project folder before applying AI edits.');
      }

      const applied = await aiApplyFileEdit({
        relativePath: params.preview.relativePath,
        expectedBeforeHash: params.preview.currentHash,
        existedBefore: params.preview.exists,
        newContent: params.newContent,
      });

      const createdChange = createAppliedChangeRecord({
        relativePath: applied.relativePath,
        workspaceRoot: currentRoot,
        existedBefore: applied.existedBefore,
        beforeContent: applied.existedBefore ? params.preview.currentContent : null,
        beforeContentHash: applied.beforeHash,
        afterContentHash: applied.afterHash,
        summary: params.summary,
      });

      if (
        createdChange.sessionBeforeContent !== null &&
        !createdChange.change.beforeContentPersisted
      ) {
        inSessionUndoRef.current.set(createdChange.change.id, createdChange.sessionBeforeContent);
      }

      commitTaskHistoryUpdate((prev) =>
        attachAppliedChangeToHistory(prev, params.sourceRequestId, createdChange.change, {
          providerId: effectiveAiConfigRef.current.providerId,
          model: effectiveAiConfigRef.current.model,
          workspaceRoot: currentRoot,
        }),
      );

      // Keep clean open editor buffer and workspace panels synchronized after approved write.
      const existingBuf = Object.values(stateRef.current.buffersByPath).find(
        (b) => b.path.toLowerCase() === applied.absolutePath.toLowerCase(),
      );
      if (existingBuf) {
        dispatch({
          type: 'RESOLVE_EXTERNAL_RELOAD',
          path: existingBuf.path,
          diskContent: params.newContent,
        });
      }
      await refreshTree();
      void refreshGitStatus();
      dispatch({
        type: 'SET_STATUS',
        statusMessage: `Applied approved AI edit to ${applied.relativePath}`,
      });
    },
    [commitTaskHistoryUpdate, refreshTree, refreshGitStatus],
  );

  const handleUndoAiTaskChange = useCallback(
    async (_task: AITaskRecord, change: AIAppliedFileChange) => {
      const current = stateRef.current;
      if (
        !current.workspaceRoot ||
        current.workspaceRoot.toLowerCase() !== change.workspaceRoot.toLowerCase()
      ) {
        throw new Error('Open the matching project folder before undoing this AI edit.');
      }

      const dirtyMatch = Object.values(current.buffersByPath).find((buf) => {
        if (!isBufferDirty(buf)) {
          return false;
        }
        const rel = getRelativeDisplayPath(current.workspaceRoot, buf.path).replace(/\\/g, '/');
        return rel.toLowerCase() === change.relativePath.toLowerCase();
      });
      if (dirtyMatch) {
        throw new Error(
          `Save or discard unsaved editor changes in '${dirtyMatch.name}' before undoing the AI edit.`,
        );
      }

      const resolved = resolveRestoreContentForUndo(change, inSessionUndoRef.current);
      if (!resolved.ok) {
        throw new Error(resolved.error);
      }

      const undone = await aiUndoFileEdit({
        relativePath: change.relativePath,
        expectedCurrentHash: change.afterContentHash,
        restoreExisted: change.existedBefore,
        restoreContent: resolved.restoreContent,
      });

      commitTaskHistoryUpdate((prev) => markAppliedChangeUndone(prev, change.id));

      const openBuf = Object.values(stateRef.current.buffersByPath).find(
        (b) => b.path.toLowerCase() === undone.absolutePath.toLowerCase(),
      );
      if (openBuf) {
        if (undone.restoredExisted && resolved.restoreContent !== null) {
          dispatch({
            type: 'RESOLVE_EXTERNAL_RELOAD',
            path: openBuf.path,
            diskContent: resolved.restoreContent,
          });
        } else if (!undone.restoredExisted) {
          dispatch({ type: 'DELETE_ENTRY', targetPath: openBuf.path, isDir: false });
        }
      }

      await refreshTree();
      void refreshGitStatus();
      dispatch({
        type: 'SET_STATUS',
        statusMessage: `Reverted AI change in ${undone.relativePath}`,
      });
    },
    [commitTaskHistoryUpdate, refreshTree, refreshGitStatus],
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
          dispatch({ type: 'SET_LEFT_SIDEBAR_TAB', tab: 'search' });
          setSearchFocusNonce((n) => n + 1);
          break;
        case 'toggleTerminal':
          dispatch({
            type: 'SET_TERMINAL_OPEN',
            open: !current.terminalOpen,
          });
          break;
        case 'openSettings':
          setSettingsModal({ open: true, tab: 'global' });
          break;
        case 'toggleTheme':
          handleToggleTheme();
          break;
        case 'toggleAiChat':
          dispatch({ type: 'SET_AI_CHAT_OPEN', open: !current.aiChatOpen });
          break;
        case 'toggleGitPanel':
          dispatch({
            type: 'SET_LEFT_SIDEBAR_TAB',
            tab: current.leftSidebarTab === 'git' ? 'explorer' : 'git',
          });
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

  const activeDirty = activeBuffer ? isBufferDirty(activeBuffer) : false;

  const { openRelativePaths, dirtyRelativePaths } = useMemo(() => {
    const root = state.workspaceRoot;
    if (!root) {
      return { openRelativePaths: [] as string[], dirtyRelativePaths: [] as string[] };
    }
    const openRel: string[] = [];
    const dirtyRel: string[] = [];
    const cleanRoot = root.replace(/[\\/]+$/, '').toLowerCase();
    for (const buf of Object.values(state.buffersByPath)) {
      if (!buf.path.toLowerCase().startsWith(cleanRoot)) {
        continue;
      }
      const rel = getRelativeDisplayPath(root, buf.path).replace(/\\/g, '/');
      openRel.push(rel);
      if (isBufferDirty(buf)) {
        dirtyRel.push(rel);
      }
    }
    return { openRelativePaths: openRel, dirtyRelativePaths: dirtyRel };
  }, [state.workspaceRoot, state.buffersByPath]);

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
          <button
            type="button"
            className={`btn-secondary${state.terminalOpen ? ' active-toggle' : ''}`}
            onClick={() =>
              dispatch({
                type: 'SET_TERMINAL_OPEN',
                open: !state.terminalOpen,
              })
            }
            title="Toggle Terminal (Ctrl+`)"
          >
            Terminal
          </button>
          <button
            type="button"
            className={`btn-secondary${state.leftSidebarTab === 'git' ? ' active-toggle' : ''}`}
            onClick={() =>
              dispatch({
                type: 'SET_LEFT_SIDEBAR_TAB',
                tab: state.leftSidebarTab === 'git' ? 'explorer' : 'git',
              })
            }
            title="Toggle Git Source Control (Ctrl+Shift+G)"
          >
            Git
          </button>
          <button
            type="button"
            className={`btn-secondary${state.aiChatOpen ? ' active-toggle' : ''}`}
            onClick={() => dispatch({ type: 'SET_AI_CHAT_OPEN', open: !state.aiChatOpen })}
            title="Toggle AI Chat Panel (Ctrl+Shift+A)"
          >
            AI Chat
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => setHistoryModalOpen(true)}
            title="Inspect AI Task History and Undo Applied Edits"
          >
            AI History ({taskHistory.length})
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

      <main className="main-split">
        <aside className="sidebar-pane" style={{ width: DEFAULT_SIDEBAR_WIDTH }} aria-label="Workspace Sidebar">
          <div className="sidebar-mode-tabs" role="tablist" aria-label="Sidebar Views">
            <button
              type="button"
              role="tab"
              aria-selected={state.leftSidebarTab === 'explorer'}
              className={`sidebar-mode-tab${state.leftSidebarTab === 'explorer' ? ' active' : ''}`}
              onClick={() => dispatch({ type: 'SET_LEFT_SIDEBAR_TAB', tab: 'explorer' })}
            >
              Explorer
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={state.leftSidebarTab === 'search'}
              className={`sidebar-mode-tab${state.leftSidebarTab === 'search' ? ' active' : ''}`}
              onClick={() => dispatch({ type: 'SET_LEFT_SIDEBAR_TAB', tab: 'search' })}
            >
              Search
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={state.leftSidebarTab === 'git'}
              className={`sidebar-mode-tab${state.leftSidebarTab === 'git' ? ' active' : ''}`}
              onClick={() => dispatch({ type: 'SET_LEFT_SIDEBAR_TAB', tab: 'git' })}
            >
              Git
            </button>
          </div>

          <div
            className={`sidebar-tab-panel${state.leftSidebarTab === 'explorer' ? ' active' : ''}`}
            role="tabpanel"
            hidden={state.leftSidebarTab !== 'explorer'}
          >
            <ErrorBoundary
              areaName="Explorer"
              onReset={() => dispatch({ type: 'SET_LEFT_SIDEBAR_TAB', tab: 'explorer' })}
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
          </div>

          <div
            className={`sidebar-tab-panel${state.leftSidebarTab === 'search' ? ' active' : ''}`}
            role="tabpanel"
            hidden={state.leftSidebarTab !== 'search'}
          >
            <ErrorBoundary
              areaName="Search"
              onReset={() => dispatch({ type: 'SET_LEFT_SIDEBAR_TAB', tab: 'explorer' })}
            >
              <SearchPanel
                workspaceRoot={state.workspaceRoot}
                focusTriggerNonce={searchFocusNonce}
                onOpenMatch={(filePath, line, column) =>
                  void handleOpenFile(filePath, state.activeGroup, { line, column })
                }
              />
            </ErrorBoundary>
          </div>

          <div
            className={`sidebar-tab-panel${state.leftSidebarTab === 'git' ? ' active' : ''}`}
            role="tabpanel"
            hidden={state.leftSidebarTab !== 'git'}
          >
            <ErrorBoundary
              areaName="Git Source Control"
              onReset={() => dispatch({ type: 'SET_LEFT_SIDEBAR_TAB', tab: 'explorer' })}
            >
              <GitPanel
                workspaceRoot={state.workspaceRoot}
                status={gitStatus}
                loading={gitLoading}
                busyAction={gitBusyAction}
                actionError={gitActionError}
                onRefresh={() => void refreshGitStatus()}
                onViewDiff={(entry, staged) => void handleViewGitDiff(entry, staged)}
                onStagePaths={handleGitStagePaths}
                onUnstagePaths={handleGitUnstagePaths}
                onCommit={handleGitCommit}
                onDismissError={() => setGitActionError(null)}
              />
            </ErrorBoundary>
          </div>
        </aside>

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

          <ErrorBoundary
            areaName="Integrated Terminal"
            onReset={() => dispatch({ type: 'SET_TERMINAL_OPEN', open: false })}
          >
            <TerminalPanel
              isOpen={state.terminalOpen}
              height={DEFAULT_TERMINAL_HEIGHT}
              theme={effective.theme}
              configuredShell={effective.terminalShell}
              onClosePanel={() => dispatch({ type: 'SET_TERMINAL_OPEN', open: false })}
              onError={(message) => dispatch({ type: 'SET_ERROR', errorMessage: message })}
            />
          </ErrorBoundary>
        </div>

        <ErrorBoundary
          areaName="AI Chat"
          onReset={() => dispatch({ type: 'SET_AI_CHAT_OPEN', open: false })}
        >
          <AIChatPanel
            isOpen={state.aiChatOpen}
            width={DEFAULT_AI_PANEL_WIDTH}
            providerLabel={activeProviderLabel}
            model={effectiveAiConfig.model}
            credentialConfigured={aiConfigBundle.credential.configured}
            configErrors={aiValidation.valid ? [] : aiValidation.errors}
            messages={aiChatState.messages}
            status={aiChatState.status}
            errorMessage={aiChatState.errorMessage}
            errorCode={aiLastErrorCode}
            activeFilePath={activeBuffer?.path ?? null}
            activeFileContent={activeBuffer?.content ?? null}
            hasWorkspace={Boolean(state.workspaceRoot)}
            taskHistoryCount={taskHistory.length}
            onSubmitPrompt={handleSendAiPrompt}
            onCancelRequest={handleCancelAiRequest}
            onClearChat={handleClearAiChat}
            onDismissError={() => {
              setAiLastErrorCode(null);
              dispatchAiChat({ type: 'DISMISS_ERROR' });
            }}
            onOpenSettings={() => setSettingsModal({ open: true, tab: 'ai' })}
            onOpenHistory={() => setHistoryModalOpen(true)}
            onPreviewApplyCode={handleOpenPreviewApplyCode}
            onClosePanel={() => dispatch({ type: 'SET_AI_CHAT_OPEN', open: false })}
          />
        </ErrorBoundary>
      </main>

      <StatusBar
        workspaceRoot={state.workspaceRoot}
        activeBuffer={activeBuffer}
        theme={effective.theme}
        terminalOpen={state.terminalOpen}
        aiChatOpen={state.aiChatOpen}
        gitPanelOpen={state.leftSidebarTab === 'git'}
        gitBranch={gitStatus?.isRepo ? gitStatus.branch : null}
        gitChangesCount={gitStatus?.entries.length ?? 0}
        statusMessage={state.statusMessage}
        errorMessage={state.errorMessage}
        onToggleTerminal={() =>
          dispatch({
            type: 'SET_TERMINAL_OPEN',
            open: !state.terminalOpen,
          })
        }
        onToggleAiChat={() =>
          dispatch({
            type: 'SET_AI_CHAT_OPEN',
            open: !state.aiChatOpen,
          })
        }
        onToggleGitPanel={() =>
          dispatch({
            type: 'SET_LEFT_SIDEBAR_TAB',
            tab: state.leftSidebarTab === 'git' ? 'explorer' : 'git',
          })
        }
        onToggleTheme={handleToggleTheme}
        onOpenSettings={() => setSettingsModal({ open: true, tab: 'global' })}
        onOpenShortcuts={() => setSettingsModal({ open: true, tab: 'shortcuts' })}
      />

      <DiffViewerModal
        isOpen={diffModalState.open}
        diff={diffModalState.diff}
        loading={diffModalState.loading}
        error={diffModalState.error}
        theme={effective.theme}
        providerLabel={activeProviderLabel}
        model={effectiveAiConfig.model}
        excludeGlobs={[...DEFAULT_EXCLUDE_GLOBS]}
        renderDiffHost={(diff, diffTheme, sideBySide) => (
          <MonacoDiffHost diff={diff} theme={diffTheme} sideBySide={sideBySide} />
        )}
        onClose={() => setDiffModalState({ open: false, diff: null, loading: false, error: null })}
        onApproveSendAiReview={handleApproveSendDiffReview}
      />

      <AIApplyEditModal
        isOpen={applyModalState.open}
        workspaceRoot={state.workspaceRoot}
        proposedCode={applyModalState.code}
        language={applyModalState.language}
        initialPath={applyModalState.initialPath}
        openRelativePaths={openRelativePaths}
        dirtyRelativePaths={dirtyRelativePaths}
        sourceRequestId={applyModalState.sourceRequestId}
        theme={effective.theme}
        renderDiffHost={(diff, diffTheme, sideBySide) => (
          <MonacoDiffHost diff={diff} theme={diffTheme} sideBySide={sideBySide} />
        )}
        onPreviewTarget={aiPreviewFileTarget}
        onApplyEdit={handleApplyApprovedAiEdit}
        onClose={() => setApplyModalState({ open: false, code: '', initialPath: '' })}
      />

      <AITaskHistoryModal
        isOpen={historyModalOpen}
        tasks={taskHistory}
        activeWorkspaceRoot={state.workspaceRoot}
        dirtyRelativePaths={dirtyRelativePaths}
        hasSessionSnapshot={(changeId) => inSessionUndoRef.current.has(changeId)}
        onUndoChange={handleUndoAiTaskChange}
        onOpenRelativeFile={(relPath) => {
          const root = stateRef.current.workspaceRoot;
          if (!root) {
            return;
          }
          const sep = root.includes('\\') ? '\\' : '/';
          const cleanRoot = root.replace(/[\\/]+$/, '');
          const abs = `${cleanRoot}${sep}${relPath.replace(/[\\/]+/g, sep)}`;
          void handleOpenFile(abs);
        }}
        onClose={() => setHistoryModalOpen(false)}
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
        onCheckProviderCredential={getAiCredentialStatus}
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
