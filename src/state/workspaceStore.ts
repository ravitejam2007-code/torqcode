import type { FileTreeEntry, OpenBuffer, WorkspaceState } from '../types/workspace';

export const SCHEMA_VERSION = 1;
export const DEFAULT_SIDEBAR_WIDTH = 260;
export const MIN_SIDEBAR_WIDTH = 180;
export const MAX_SIDEBAR_WIDTH = 520;

export interface WorkbenchStoreState {
  initialized: boolean;
  workspaceRoot: string | null;
  rootEntries: FileTreeEntry[];
  childrenByDir: Record<string, FileTreeEntry[]>;
  expandedDirs: Record<string, boolean>;
  loadingDirs: Record<string, boolean>;
  buffers: OpenBuffer[];
  activeFile: string | null;
  sidebarWidth: number;
  statusMessage: string;
  errorMessage: string | null;
}

export type WorkbenchAction =
  | {
      type: 'HYDRATE_COMPLETE';
      workspaceRoot: string | null;
      rootEntries: FileTreeEntry[];
      buffers: OpenBuffer[];
      activeFile: string | null;
      sidebarWidth: number;
      statusMessage: string;
    }
  | {
      type: 'OPEN_WORKSPACE_SUCCESS';
      workspaceRoot: string;
      rootEntries: FileTreeEntry[];
    }
  | { type: 'SET_DIR_LOADING'; dirPath: string; loading: boolean }
  | { type: 'SET_DIR_EXPANDED'; dirPath: string; expanded: boolean }
  | { type: 'SET_DIR_CHILDREN'; dirPath: string; entries: FileTreeEntry[] }
  | { type: 'OPEN_FILE_SUCCESS'; buffer: OpenBuffer }
  | { type: 'SELECT_TAB'; path: string }
  | { type: 'UPDATE_BUFFER_CONTENT'; path: string; content: string }
  | { type: 'MARK_BUFFER_SAVED'; path: string; savedContent: string }
  | { type: 'CLOSE_TAB'; path: string }
  | { type: 'SET_SIDEBAR_WIDTH'; width: number }
  | { type: 'SET_STATUS'; statusMessage: string; errorMessage?: string | null }
  | { type: 'SET_ERROR'; errorMessage: string };

export const initialWorkbenchState: WorkbenchStoreState = {
  initialized: false,
  workspaceRoot: null,
  rootEntries: [],
  childrenByDir: {},
  expandedDirs: {},
  loadingDirs: {},
  buffers: [],
  activeFile: null,
  sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
  statusMessage: 'Ready',
  errorMessage: null,
};

export function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width) || width <= 0) {
    return DEFAULT_SIDEBAR_WIDTH;
  }
  return Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, Math.round(width)));
}

export function isBufferDirty(buffer: OpenBuffer): boolean {
  return buffer.content !== buffer.savedContent;
}

export function hasDirtyBuffers(buffers: OpenBuffer[]): boolean {
  return buffers.some(isBufferDirty);
}

export function getNextActiveFileAfterClose(
  buffers: OpenBuffer[],
  closingPath: string,
  currentActive: string | null,
): string | null {
  const idx = buffers.findIndex((b) => b.path === closingPath);
  if (idx === -1) {
    return currentActive;
  }
  const remaining = buffers.filter((b) => b.path !== closingPath);
  if (remaining.length === 0) {
    return null;
  }
  if (currentActive !== closingPath) {
    return currentActive;
  }
  const nextIndex = Math.min(idx, remaining.length - 1);
  return remaining[nextIndex]?.path ?? null;
}

export function toPersistedWorkspaceState(state: {
  workspaceRoot: string | null;
  buffers: OpenBuffer[];
  activeFile: string | null;
  sidebarWidth: number;
}): WorkspaceState {
  return {
    schemaVersion: SCHEMA_VERSION,
    workspaceRoot: state.workspaceRoot,
    openFiles: state.buffers.map((b) => b.path),
    activeFile: state.activeFile,
    sidebarWidth: clampSidebarWidth(state.sidebarWidth),
  };
}

export function getRelativeDisplayPath(workspaceRoot: string | null, filePath: string): string {
  if (!workspaceRoot) {
    return filePath;
  }
  const normalizedRoot = workspaceRoot.replace(/[\\/]+$/, '');
  if (filePath.toLowerCase().startsWith(normalizedRoot.toLowerCase())) {
    const rest = filePath.slice(normalizedRoot.length).replace(/^[\\/]+/, '');
    return rest || filePath;
  }
  return filePath;
}

export function workbenchReducer(
  state: WorkbenchStoreState,
  action: WorkbenchAction,
): WorkbenchStoreState {
  switch (action.type) {
    case 'HYDRATE_COMPLETE':
      return {
        ...state,
        initialized: true,
        workspaceRoot: action.workspaceRoot,
        rootEntries: action.rootEntries,
        childrenByDir: {},
        expandedDirs: {},
        loadingDirs: {},
        buffers: action.buffers,
        activeFile: action.activeFile,
        sidebarWidth: clampSidebarWidth(action.sidebarWidth),
        statusMessage: action.statusMessage,
        errorMessage: null,
      };

    case 'OPEN_WORKSPACE_SUCCESS':
      return {
        ...state,
        initialized: true,
        workspaceRoot: action.workspaceRoot,
        rootEntries: action.rootEntries,
        childrenByDir: {},
        expandedDirs: {},
        loadingDirs: {},
        buffers: [],
        activeFile: null,
        statusMessage: `Opened folder: ${action.workspaceRoot}`,
        errorMessage: null,
      };

    case 'SET_DIR_LOADING':
      return {
        ...state,
        loadingDirs: { ...state.loadingDirs, [action.dirPath]: action.loading },
      };

    case 'SET_DIR_EXPANDED':
      return {
        ...state,
        expandedDirs: { ...state.expandedDirs, [action.dirPath]: action.expanded },
      };

    case 'SET_DIR_CHILDREN':
      return {
        ...state,
        childrenByDir: { ...state.childrenByDir, [action.dirPath]: action.entries },
        expandedDirs: { ...state.expandedDirs, [action.dirPath]: true },
        loadingDirs: { ...state.loadingDirs, [action.dirPath]: false },
      };

    case 'OPEN_FILE_SUCCESS': {
      const existing = state.buffers.find((b) => b.path === action.buffer.path);
      return {
        ...state,
        buffers: existing ? state.buffers : [...state.buffers, action.buffer],
        activeFile: action.buffer.path,
        statusMessage: `Opened ${action.buffer.name}`,
        errorMessage: null,
      };
    }

    case 'SELECT_TAB':
      if (!state.buffers.some((b) => b.path === action.path)) {
        return state;
      }
      return {
        ...state,
        activeFile: action.path,
        errorMessage: null,
      };

    case 'UPDATE_BUFFER_CONTENT':
      return {
        ...state,
        buffers: state.buffers.map((b) =>
          b.path === action.path ? { ...b, content: action.content } : b,
        ),
        errorMessage: null,
      };

    case 'MARK_BUFFER_SAVED':
      return {
        ...state,
        buffers: state.buffers.map((b) =>
          b.path === action.path
            ? { ...b, content: action.savedContent, savedContent: action.savedContent }
            : b,
        ),
        statusMessage: `Saved ${state.buffers.find((b) => b.path === action.path)?.name ?? 'file'}`,
        errorMessage: null,
      };

    case 'CLOSE_TAB': {
      const nextActive = getNextActiveFileAfterClose(
        state.buffers,
        action.path,
        state.activeFile,
      );
      return {
        ...state,
        buffers: state.buffers.filter((b) => b.path !== action.path),
        activeFile: nextActive,
        errorMessage: null,
      };
    }

    case 'SET_SIDEBAR_WIDTH':
      return {
        ...state,
        sidebarWidth: clampSidebarWidth(action.width),
      };

    case 'SET_STATUS':
      return {
        ...state,
        statusMessage: action.statusMessage,
        errorMessage: action.errorMessage === undefined ? null : action.errorMessage,
      };

    case 'SET_ERROR':
      return {
        ...state,
        errorMessage: action.errorMessage,
      };
  }
}
