import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { EditorPane } from './components/EditorPane';
import { FileTree } from './components/FileTree';
import { StatusBar } from './components/StatusBar';
import { TabBar } from './components/TabBar';
import { detectLanguageFromPath, getBaseName } from './editor/monacoSetup';
import {
  listDirectory,
  loadWorkspaceState,
  logDiagnostic,
  openWorkspace,
  pickWorkspaceFolder,
  readTextFile,
  saveWorkspaceState,
  writeTextFile,
} from './services/desktopBridge';
import {
  clampSidebarWidth,
  hasDirtyBuffers,
  initialWorkbenchState,
  isBufferDirty,
  toPersistedWorkspaceState,
  workbenchReducer,
} from './state/workspaceStore';
import type { OpenBuffer } from './types/workspace';

type PendingConfirm =
  | { kind: 'close-tab'; path: string; name: string }
  | { kind: 'switch-folder' }
  | null;

export function App() {
  const [state, dispatch] = useReducer(workbenchReducer, initialWorkbenchState);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm>(null);

  const stateRef = useRef(state);
  stateRef.current = state;

  const activeBuffer = useMemo(
    () => state.buffers.find((b) => b.path === state.activeFile) ?? null,
    [state.buffers, state.activeFile],
  );

  const dirtyPaths = useMemo(() => {
    const set = new Set<string>();
    for (const buf of state.buffers) {
      if (isBufferDirty(buf)) {
        set.add(buf.path);
      }
    }
    return set;
  }, [state.buffers]);

  const openPaths = useMemo(() => state.buffers.map((b) => b.path), [state.buffers]);

  const persistCurrentState = useCallback(
    (override?: {
      workspaceRoot?: string | null;
      buffers?: OpenBuffer[];
      activeFile?: string | null;
      sidebarWidth?: number;
    }) => {
      const current = stateRef.current;
      if (!current.initialized) {
        return;
      }
      const payload = toPersistedWorkspaceState({
        workspaceRoot:
          override?.workspaceRoot !== undefined ? override.workspaceRoot : current.workspaceRoot,
        buffers: override?.buffers ?? current.buffers,
        activeFile:
          override?.activeFile !== undefined ? override.activeFile : current.activeFile,
        sidebarWidth: override?.sidebarWidth ?? current.sidebarWidth,
      });
      void saveWorkspaceState(payload);
    },
    [],
  );

  // Restore saved workspace state once on startup.
  useEffect(() => {
    let cancelled = false;

    async function hydrate() {
      try {
        const saved = await loadWorkspaceState();
        if (cancelled) {
          return;
        }

        if (!saved.workspaceRoot) {
          dispatch({
            type: 'HYDRATE_COMPLETE',
            workspaceRoot: null,
            rootEntries: [],
            buffers: [],
            activeFile: null,
            sidebarWidth: saved.sidebarWidth,
            statusMessage: 'Ready — open a project folder to begin',
          });
          return;
        }

        const opened = await openWorkspace(saved.workspaceRoot);
        const restoredBuffers: OpenBuffer[] = [];

        for (const filePath of saved.openFiles) {
          try {
            const content = await readTextFile(filePath);
            restoredBuffers.push({
              path: filePath,
              name: getBaseName(filePath),
              content,
              savedContent: content,
              language: detectLanguageFromPath(filePath),
            });
          } catch (fileErr) {
            void logDiagnostic('WARN', `Skipped restoring file: ${String(fileErr)}`);
          }
        }

        if (cancelled) {
          return;
        }

        const validActive = restoredBuffers.some((b) => b.path === saved.activeFile)
          ? saved.activeFile
          : (restoredBuffers[0]?.path ?? null);

        dispatch({
          type: 'HYDRATE_COMPLETE',
          workspaceRoot: opened.rootPath,
          rootEntries: opened.entries,
          buffers: restoredBuffers,
          activeFile: validActive,
          sidebarWidth: saved.sidebarWidth,
          statusMessage: `Restored workspace: ${getBaseName(opened.rootPath)}`,
        });
      } catch (err) {
        if (cancelled) {
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        void logDiagnostic('ERROR', `Workspace restore failed: ${message}`);
        dispatch({
          type: 'HYDRATE_COMPLETE',
          workspaceRoot: null,
          rootEntries: [],
          buffers: [],
          activeFile: null,
          sidebarWidth: 260,
          statusMessage: 'Ready (previous workspace unavailable)',
        });
      }
    }

    void hydrate();

    return () => {
      cancelled = true;
    };
  }, []);

  // Persist workspace metadata on structural changes after initialization.
  useEffect(() => {
    if (!state.initialized) {
      return;
    }
    const timer = window.setTimeout(() => {
      persistCurrentState();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [state.initialized, state.workspaceRoot, openPaths, state.activeFile, state.sidebarWidth, persistCurrentState]);

  useEffect(() => {
    const handleBeforeUnload = () => {
      persistCurrentState();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [persistCurrentState]);

  const executeOpenFolder = useCallback(async () => {
    try {
      const selected = await pickWorkspaceFolder();
      if (!selected) {
        return;
      }
      const result = await openWorkspace(selected);
      dispatch({
        type: 'OPEN_WORKSPACE_SUCCESS',
        workspaceRoot: result.rootPath,
        rootEntries: result.entries,
      });
      persistCurrentState({
        workspaceRoot: result.rootPath,
        buffers: [],
        activeFile: null,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      void logDiagnostic('ERROR', `Failed to open folder: ${message}`);
      dispatch({ type: 'SET_ERROR', errorMessage: message });
    }
  }, [persistCurrentState]);

  const handleRequestOpenFolder = useCallback(() => {
    if (hasDirtyBuffers(stateRef.current.buffers)) {
      setPendingConfirm({ kind: 'switch-folder' });
      return;
    }
    void executeOpenFolder();
  }, [executeOpenFolder]);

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

  const handleOpenFile = useCallback(async (filePath: string) => {
    const existing = stateRef.current.buffers.find((b) => b.path === filePath);
    if (existing) {
      dispatch({ type: 'SELECT_TAB', path: filePath });
      return;
    }
    try {
      const content = await readTextFile(filePath);
      dispatch({
        type: 'OPEN_FILE_SUCCESS',
        buffer: {
          path: filePath,
          name: getBaseName(filePath),
          content,
          savedContent: content,
          language: detectLanguageFromPath(filePath),
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      void logDiagnostic('WARN', `Failed opening file: ${message}`);
      dispatch({ type: 'SET_ERROR', errorMessage: message });
    }
  }, []);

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
    const buffer = current.buffers.find((b) => b.path === current.activeFile);
    if (!buffer) {
      return;
    }
    void saveBuffer(buffer);
  }, [saveBuffer]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        handleSaveActive();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSaveActive]);

  const handleCloseTab = useCallback((filePath: string) => {
    const buffer = stateRef.current.buffers.find((b) => b.path === filePath);
    if (!buffer) {
      return;
    }
    if (isBufferDirty(buffer)) {
      setPendingConfirm({ kind: 'close-tab', path: buffer.path, name: buffer.name });
      return;
    }
    dispatch({ type: 'CLOSE_TAB', path: filePath });
  }, []);

  const handleConfirmSaveAndContinue = useCallback(async () => {
    if (!pendingConfirm) {
      return;
    }
    if (pendingConfirm.kind === 'close-tab') {
      const target = stateRef.current.buffers.find((b) => b.path === pendingConfirm.path);
      setPendingConfirm(null);
      if (target) {
        const ok = await saveBuffer(target);
        if (ok) {
          dispatch({ type: 'CLOSE_TAB', path: target.path });
        }
      }
      return;
    }

    setPendingConfirm(null);
    const dirtyList = stateRef.current.buffers.filter(isBufferDirty);
    for (const buf of dirtyList) {
      const ok = await saveBuffer(buf);
      if (!ok) {
        return;
      }
    }
    await executeOpenFolder();
  }, [pendingConfirm, saveBuffer, executeOpenFolder]);

  const handleConfirmDiscard = useCallback(() => {
    if (!pendingConfirm) {
      return;
    }
    if (pendingConfirm.kind === 'close-tab') {
      dispatch({ type: 'CLOSE_TAB', path: pendingConfirm.path });
      setPendingConfirm(null);
      return;
    }
    setPendingConfirm(null);
    void executeOpenFolder();
  }, [pendingConfirm, executeOpenFolder]);

  const handleStartResize = useCallback((startEvent: React.MouseEvent<HTMLDivElement>) => {
    startEvent.preventDefault();
    const startX = startEvent.clientX;
    const startWidth = stateRef.current.sidebarWidth;

    const onMouseMove = (moveEvent: MouseEvent) => {
      const nextWidth = clampSidebarWidth(startWidth + (moveEvent.clientX - startX));
      dispatch({ type: 'SET_SIDEBAR_WIDTH', width: nextWidth });
    };

    const onMouseUp = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      persistCurrentState();
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  }, [persistCurrentState]);

  const activeDirty = activeBuffer ? isBufferDirty(activeBuffer) : false;

  return (
    <div className="workbench">
      <header className="top-bar">
        <div className="top-bar-brand">Torqcode</div>
        <div className="top-bar-actions">
          <button type="button" className="btn-secondary" onClick={handleRequestOpenFolder}>
            Open Folder
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={!activeBuffer || !activeDirty}
            onClick={handleSaveActive}
            title="Save active file (Ctrl+S)"
          >
            Save
          </button>
        </div>
      </header>

      <main className="main-split">
        <div className="sidebar-pane" style={{ width: state.sidebarWidth }}>
          <FileTree
            workspaceRoot={state.workspaceRoot}
            rootEntries={state.rootEntries}
            childrenByDir={state.childrenByDir}
            expandedDirs={state.expandedDirs}
            loadingDirs={state.loadingDirs}
            activeFile={state.activeFile}
            dirtyPaths={dirtyPaths}
            onOpenFolder={handleRequestOpenFolder}
            onToggleDir={handleToggleDir}
            onOpenFile={handleOpenFile}
          />
        </div>

        <div
          className="split-handle"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
          onMouseDown={handleStartResize}
        />

        <section className="editor-column">
          <TabBar
            buffers={state.buffers}
            activeFile={state.activeFile}
            onSelectTab={(path) => dispatch({ type: 'SELECT_TAB', path })}
            onCloseTab={handleCloseTab}
          />
          <EditorPane
            activeBuffer={activeBuffer}
            openPaths={openPaths}
            onChangeContent={(path, content) =>
              dispatch({ type: 'UPDATE_BUFFER_CONTENT', path, content })
            }
            onSaveActive={handleSaveActive}
            onOpenFolder={handleRequestOpenFolder}
          />
        </section>
      </main>

      <StatusBar
        workspaceRoot={state.workspaceRoot}
        activeBuffer={activeBuffer}
        statusMessage={state.statusMessage}
        errorMessage={state.errorMessage}
      />

      {pendingConfirm && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Unsaved changes">
          <div className="modal-card">
            <h3>Unsaved Changes</h3>
            <p>
              {pendingConfirm.kind === 'close-tab'
                ? `"${pendingConfirm.name}" has unsaved changes. Save before closing?`
                : 'You have unsaved changes in open files. Save before opening another folder?'}
            </p>
            <div className="modal-actions">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setPendingConfirm(null)}
              >
                Cancel
              </button>
              <button type="button" className="btn-danger" onClick={handleConfirmDiscard}>
                Discard
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={() => void handleConfirmSaveAndContinue()}
              >
                Save &amp; Continue
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
