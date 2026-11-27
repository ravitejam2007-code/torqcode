import { detectLanguageFromPath, getBaseName } from '../editor/monacoSetup';
import type {
  EditorGroupIndex,
  EditorGroupState,
  FileTreeEntry,
  OpenBuffer,
  WorkspaceState,
} from '../types/workspace';

export const SCHEMA_VERSION = 2;
export const DEFAULT_SIDEBAR_WIDTH = 260;
export const MIN_SIDEBAR_WIDTH = 180;
export const MAX_SIDEBAR_WIDTH = 520;
export const DEFAULT_EDITOR_SPLIT_RATIO = 50;
export const MIN_EDITOR_SPLIT_RATIO = 20;
export const MAX_EDITOR_SPLIT_RATIO = 80;
export const DEFAULT_TERMINAL_HEIGHT = 220;
export const MIN_TERMINAL_HEIGHT = 120;
export const MAX_TERMINAL_HEIGHT = 500;
export const MAX_RECENT_PROJECTS = 10;
export const MAX_CLOSED_HISTORY = 25;

export interface WorkbenchStoreState {
  initialized: boolean;
  workspaceRoot: string | null;
  rootEntries: FileTreeEntry[];
  childrenByDir: Record<string, FileTreeEntry[]>;
  expandedDirs: Record<string, boolean>;
  loadingDirs: Record<string, boolean>;
  buffersByPath: Record<string, OpenBuffer>;
  groups: [EditorGroupState, EditorGroupState];
  splitOpen: boolean;
  activeGroup: EditorGroupIndex;
  editorSplitRatio: number;
  terminalOpen: boolean;
  terminalHeight: number;
  sidebarWidth: number;
  recentProjects: string[];
  closedFilesHistory: string[];
  statusMessage: string;
  errorMessage: string | null;
}

export type WorkbenchAction =
  | {
      type: 'HYDRATE_COMPLETE';
      workspaceRoot: string | null;
      rootEntries: FileTreeEntry[];
      buffersByPath: Record<string, OpenBuffer>;
      groups: [EditorGroupState, EditorGroupState];
      splitOpen: boolean;
      activeGroup: EditorGroupIndex;
      editorSplitRatio: number;
      terminalOpen: boolean;
      terminalHeight: number;
      sidebarWidth: number;
      recentProjects: string[];
      statusMessage: string;
    }
  | {
      type: 'OPEN_WORKSPACE_SUCCESS';
      workspaceRoot: string;
      rootEntries: FileTreeEntry[];
    }
  | { type: 'REFRESH_ROOT_ENTRIES'; rootEntries: FileTreeEntry[] }
  | { type: 'SET_DIR_LOADING'; dirPath: string; loading: boolean }
  | { type: 'SET_DIR_EXPANDED'; dirPath: string; expanded: boolean }
  | { type: 'SET_DIR_CHILDREN'; dirPath: string; entries: FileTreeEntry[] }
  | { type: 'OPEN_FILE_SUCCESS'; buffer: OpenBuffer; targetGroup?: EditorGroupIndex }
  | { type: 'SELECT_TAB'; path: string; group: EditorGroupIndex }
  | { type: 'SET_ACTIVE_GROUP'; group: EditorGroupIndex }
  | { type: 'TOGGLE_SPLIT_EDITOR' }
  | { type: 'CLOSE_SPLIT_GROUP' }
  | { type: 'SET_EDITOR_SPLIT_RATIO'; ratio: number }
  | { type: 'SET_TERMINAL_OPEN'; open: boolean }
  | { type: 'SET_TERMINAL_HEIGHT'; height: number }
  | { type: 'UPDATE_BUFFER_CONTENT'; path: string; content: string }
  | { type: 'MARK_BUFFER_SAVED'; path: string; savedContent: string }
  | { type: 'CLOSE_TAB'; path: string; group: EditorGroupIndex }
  | { type: 'POP_CLOSED_HISTORY' }
  | { type: 'RENAME_ENTRY'; oldPath: string; newPath: string; newName: string; isDir: boolean }
  | { type: 'DELETE_ENTRY'; targetPath: string; isDir: boolean }
  | { type: 'EXTERNAL_FILE_MODIFIED'; path: string; diskContent: string }
  | { type: 'EXTERNAL_FILE_DELETED'; path: string }
  | { type: 'RESOLVE_EXTERNAL_RELOAD'; path: string; diskContent: string }
  | { type: 'DISMISS_EXTERNAL_WARNING'; path: string }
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
  buffersByPath: {},
  groups: [
    { openFiles: [], activeFile: null },
    { openFiles: [], activeFile: null },
  ],
  splitOpen: false,
  activeGroup: 0,
  editorSplitRatio: DEFAULT_EDITOR_SPLIT_RATIO,
  terminalOpen: false,
  terminalHeight: DEFAULT_TERMINAL_HEIGHT,
  sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
  recentProjects: [],
  closedFilesHistory: [],
  statusMessage: 'Ready',
  errorMessage: null,
};

export function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width) || width <= 0) {
    return DEFAULT_SIDEBAR_WIDTH;
  }
  return Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, Math.round(width)));
}

export function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio) || ratio <= 0) {
    return DEFAULT_EDITOR_SPLIT_RATIO;
  }
  return Math.min(MAX_EDITOR_SPLIT_RATIO, Math.max(MIN_EDITOR_SPLIT_RATIO, Math.round(ratio)));
}

export function clampTerminalHeight(height: number): number {
  if (!Number.isFinite(height) || height <= 0) {
    return DEFAULT_TERMINAL_HEIGHT;
  }
  return Math.min(MAX_TERMINAL_HEIGHT, Math.max(MIN_TERMINAL_HEIGHT, Math.round(height)));
}

export function isBufferDirty(buffer: OpenBuffer): boolean {
  return buffer.content !== buffer.savedContent;
}

export function hasDirtyBuffers(buffers: OpenBuffer[]): boolean {
  return buffers.some(isBufferDirty);
}

export function addRecentProject(recent: string[], rootPath: string): string[] {
  const targetLower = rootPath.toLowerCase();
  const filtered = recent.filter((item) => item.toLowerCase() !== targetLower);
  return [rootPath, ...filtered].slice(0, MAX_RECENT_PROJECTS);
}

export function getNextActiveFileAfterClose(
  openFiles: string[],
  closingPath: string,
  currentActive: string | null,
): string | null {
  const idx = openFiles.indexOf(closingPath);
  if (idx === -1) {
    return currentActive;
  }
  const remaining = openFiles.filter((p) => p !== closingPath);
  if (remaining.length === 0) {
    return null;
  }
  if (currentActive !== closingPath) {
    return currentActive;
  }
  const nextIndex = Math.min(idx, remaining.length - 1);
  return remaining[nextIndex] ?? null;
}

export function toPersistedWorkspaceState(state: {
  workspaceRoot: string | null;
  groups: [EditorGroupState, EditorGroupState];
  splitOpen: boolean;
  activeGroup: EditorGroupIndex;
  editorSplitRatio: number;
  terminalOpen: boolean;
  terminalHeight: number;
  sidebarWidth: number;
  recentProjects: string[];
}): WorkspaceState {
  return {
    schemaVersion: SCHEMA_VERSION,
    workspaceRoot: state.workspaceRoot,
    openFiles: state.groups[0].openFiles,
    activeFile: state.groups[0].activeFile,
    secondaryOpenFiles: state.groups[1].openFiles,
    secondaryActiveFile: state.groups[1].activeFile,
    splitOpen: state.splitOpen,
    activeGroup: state.splitOpen ? state.activeGroup : 0,
    editorSplitRatio: clampSplitRatio(state.editorSplitRatio),
    terminalOpen: state.terminalOpen,
    terminalHeight: clampTerminalHeight(state.terminalHeight),
    sidebarWidth: clampSidebarWidth(state.sidebarWidth),
    recentProjects: state.recentProjects.slice(0, MAX_RECENT_PROJECTS),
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

export function getParentDirPath(targetPath: string): string {
  const cleaned = targetPath.replace(/[\\/]+$/, '');
  const idx = Math.max(cleaned.lastIndexOf('\\'), cleaned.lastIndexOf('/'));
  if (idx <= 0) {
    return cleaned;
  }
  return cleaned.slice(0, idx);
}

export function pathMatchesTarget(candidate: string, targetPath: string, isDir: boolean): boolean {
  const candLower = candidate.toLowerCase();
  const targetLower = targetPath.replace(/[\\/]+$/, '').toLowerCase();
  if (candLower === targetLower) {
    return true;
  }
  if (!isDir) {
    return false;
  }
  return candLower.startsWith(`${targetLower}\\`) || candLower.startsWith(`${targetLower}/`);
}

export function remapRenamedPath(
  candidate: string,
  oldPath: string,
  newPath: string,
  isDir: boolean,
): string {
  if (!pathMatchesTarget(candidate, oldPath, isDir)) {
    return candidate;
  }
  const cleanOld = oldPath.replace(/[\\/]+$/, '');
  const cleanNew = newPath.replace(/[\\/]+$/, '');
  if (candidate.length === cleanOld.length) {
    return cleanNew;
  }
  return `${cleanNew}${candidate.slice(cleanOld.length)}`;
}

function findMatchingBufferPath(
  buffersByPath: Record<string, OpenBuffer>,
  targetPath: string,
): string | null {
  if (buffersByPath[targetPath]) {
    return targetPath;
  }
  const lower = targetPath.toLowerCase();
  for (const key of Object.keys(buffersByPath)) {
    if (key.toLowerCase() === lower) {
      return key;
    }
  }
  return null;
}

function pruneUnusedBuffers(
  buffersByPath: Record<string, OpenBuffer>,
  groups: [EditorGroupState, EditorGroupState],
): Record<string, OpenBuffer> {
  const inUse = new Set([...groups[0].openFiles, ...groups[1].openFiles]);
  const next: Record<string, OpenBuffer> = {};
  for (const [path, buf] of Object.entries(buffersByPath)) {
    if (inUse.has(path)) {
      next[path] = buf;
    }
  }
  return next;
}

function pushClosedHistory(history: string[], path: string): string[] {
  const lower = path.toLowerCase();
  const deduped = history.filter((item) => item.toLowerCase() !== lower);
  return [path, ...deduped].slice(0, MAX_CLOSED_HISTORY);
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
        buffersByPath: action.buffersByPath,
        groups: action.groups,
        splitOpen: action.splitOpen,
        activeGroup: action.activeGroup,
        editorSplitRatio: clampSplitRatio(action.editorSplitRatio),
        terminalOpen: action.terminalOpen,
        terminalHeight: clampTerminalHeight(action.terminalHeight),
        sidebarWidth: clampSidebarWidth(action.sidebarWidth),
        recentProjects: action.recentProjects,
        closedFilesHistory: [],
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
        buffersByPath: {},
        groups: [
          { openFiles: [], activeFile: null },
          { openFiles: [], activeFile: null },
        ],
        splitOpen: false,
        activeGroup: 0,
        recentProjects: addRecentProject(state.recentProjects, action.workspaceRoot),
        closedFilesHistory: [],
        statusMessage: `Opened folder: ${action.workspaceRoot}`,
        errorMessage: null,
      };

    case 'REFRESH_ROOT_ENTRIES':
      return {
        ...state,
        rootEntries: action.rootEntries,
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
      const targetGroup: EditorGroupIndex = action.targetGroup ?? state.activeGroup;
      const existingBuffer = state.buffersByPath[action.buffer.path];
      const nextBuffers = existingBuffer
        ? state.buffersByPath
        : { ...state.buffersByPath, [action.buffer.path]: action.buffer };

      const nextGroups: [EditorGroupState, EditorGroupState] = [
        { ...state.groups[0], openFiles: [...state.groups[0].openFiles] },
        { ...state.groups[1], openFiles: [...state.groups[1].openFiles] },
      ];
      if (!nextGroups[targetGroup].openFiles.includes(action.buffer.path)) {
        nextGroups[targetGroup].openFiles.push(action.buffer.path);
      }
      nextGroups[targetGroup].activeFile = action.buffer.path;

      return {
        ...state,
        buffersByPath: nextBuffers,
        groups: nextGroups,
        splitOpen: targetGroup === 1 ? true : state.splitOpen,
        activeGroup: targetGroup,
        closedFilesHistory: state.closedFilesHistory.filter(
          (p) => p.toLowerCase() !== action.buffer.path.toLowerCase(),
        ),
        statusMessage: `Opened ${action.buffer.name}`,
        errorMessage: null,
      };
    }

    case 'SELECT_TAB': {
      const groupState = state.groups[action.group];
      if (!groupState.openFiles.includes(action.path)) {
        return state;
      }
      const nextGroups: [EditorGroupState, EditorGroupState] = [
        { ...state.groups[0] },
        { ...state.groups[1] },
      ];
      nextGroups[action.group].activeFile = action.path;
      return {
        ...state,
        groups: nextGroups,
        activeGroup: action.group,
        errorMessage: null,
      };
    }

    case 'SET_ACTIVE_GROUP':
      if (!state.splitOpen && action.group === 1) {
        return state;
      }
      return {
        ...state,
        activeGroup: action.group,
      };

    case 'TOGGLE_SPLIT_EDITOR': {
      if (!state.splitOpen) {
        const nextGroups: [EditorGroupState, EditorGroupState] = [
          { ...state.groups[0], openFiles: [...state.groups[0].openFiles] },
          { ...state.groups[1], openFiles: [...state.groups[1].openFiles] },
        ];
        const primaryActive = nextGroups[0].activeFile;
        if (primaryActive && nextGroups[1].openFiles.length === 0) {
          nextGroups[1].openFiles.push(primaryActive);
          nextGroups[1].activeFile = primaryActive;
        }
        return {
          ...state,
          groups: nextGroups,
          splitOpen: true,
          activeGroup: 1,
          statusMessage: 'Split editor opened',
        };
      }

      const mergedOpen = [...state.groups[0].openFiles];
      for (const path of state.groups[1].openFiles) {
        if (!mergedOpen.includes(path)) {
          mergedOpen.push(path);
        }
      }
      const nextActive =
        state.groups[0].activeFile ?? state.groups[1].activeFile ?? mergedOpen[0] ?? null;

      return {
        ...state,
        groups: [
          { openFiles: mergedOpen, activeFile: nextActive },
          { openFiles: [], activeFile: null },
        ],
        splitOpen: false,
        activeGroup: 0,
        statusMessage: 'Split editor closed',
      };
    }

    case 'CLOSE_SPLIT_GROUP': {
      if (!state.splitOpen) {
        return state;
      }
      const mergedOpen = [...state.groups[0].openFiles];
      for (const path of state.groups[1].openFiles) {
        if (!mergedOpen.includes(path)) {
          mergedOpen.push(path);
        }
      }
      const nextActive =
        state.groups[0].activeFile ?? state.groups[1].activeFile ?? mergedOpen[0] ?? null;
      return {
        ...state,
        groups: [
          { openFiles: mergedOpen, activeFile: nextActive },
          { openFiles: [], activeFile: null },
        ],
        splitOpen: false,
        activeGroup: 0,
      };
    }

    case 'SET_EDITOR_SPLIT_RATIO':
      return {
        ...state,
        editorSplitRatio: clampSplitRatio(action.ratio),
      };

    case 'SET_TERMINAL_OPEN':
      return {
        ...state,
        terminalOpen: action.open,
      };

    case 'SET_TERMINAL_HEIGHT':
      return {
        ...state,
        terminalHeight: clampTerminalHeight(action.height),
      };

    case 'UPDATE_BUFFER_CONTENT': {
      const existing = state.buffersByPath[action.path];
      if (!existing) {
        return state;
      }
      return {
        ...state,
        buffersByPath: {
          ...state.buffersByPath,
          [action.path]: { ...existing, content: action.content },
        },
        errorMessage: null,
      };
    }

    case 'MARK_BUFFER_SAVED': {
      const existing = state.buffersByPath[action.path];
      if (!existing) {
        return state;
      }
      return {
        ...state,
        buffersByPath: {
          ...state.buffersByPath,
          [action.path]: {
            ...existing,
            content: action.savedContent,
            savedContent: action.savedContent,
            externallyModified: false,
            externallyDeleted: false,
          },
        },
        statusMessage: `Saved ${existing.name}`,
        errorMessage: null,
      };
    }

    case 'CLOSE_TAB': {
      const targetGroup = state.groups[action.group];
      if (!targetGroup.openFiles.includes(action.path)) {
        return state;
      }

      const nextOpen = targetGroup.openFiles.filter((p) => p !== action.path);
      const nextActive = getNextActiveFileAfterClose(
        targetGroup.openFiles,
        action.path,
        targetGroup.activeFile,
      );

      const nextGroups: [EditorGroupState, EditorGroupState] = [
        { ...state.groups[0] },
        { ...state.groups[1] },
      ];
      nextGroups[action.group] = { openFiles: nextOpen, activeFile: nextActive };

      let nextSplitOpen = state.splitOpen;
      let nextActiveGroup = state.activeGroup;
      if (action.group === 1 && nextOpen.length === 0) {
        nextSplitOpen = false;
        nextActiveGroup = 0;
      }

      const nextBuffers = pruneUnusedBuffers(state.buffersByPath, nextGroups);

      return {
        ...state,
        buffersByPath: nextBuffers,
        groups: nextGroups,
        splitOpen: nextSplitOpen,
        activeGroup: nextActiveGroup,
        closedFilesHistory: pushClosedHistory(state.closedFilesHistory, action.path),
        errorMessage: null,
      };
    }

    case 'POP_CLOSED_HISTORY':
      return {
        ...state,
        closedFilesHistory: state.closedFilesHistory.slice(1),
      };

    case 'RENAME_ENTRY': {
      const nextBuffers: Record<string, OpenBuffer> = {};
      for (const [path, buf] of Object.entries(state.buffersByPath)) {
        const mappedPath = remapRenamedPath(path, action.oldPath, action.newPath, action.isDir);
        if (mappedPath !== path) {
          nextBuffers[mappedPath] = {
            ...buf,
            path: mappedPath,
            name: action.isDir ? buf.name : action.newName,
            language: action.isDir ? buf.language : detectLanguageFromPath(mappedPath),
          };
        } else {
          nextBuffers[path] = buf;
        }
      }

      const remapGroup = (g: EditorGroupState): EditorGroupState => ({
        openFiles: g.openFiles.map((p) =>
          remapRenamedPath(p, action.oldPath, action.newPath, action.isDir),
        ),
        activeFile: g.activeFile
          ? remapRenamedPath(g.activeFile, action.oldPath, action.newPath, action.isDir)
          : null,
      });

      const nextHistory = state.closedFilesHistory.map((p) =>
        remapRenamedPath(p, action.oldPath, action.newPath, action.isDir),
      );

      const nextExpanded: Record<string, boolean> = {};
      for (const [dirPath, open] of Object.entries(state.expandedDirs)) {
        const mapped = remapRenamedPath(dirPath, action.oldPath, action.newPath, action.isDir);
        nextExpanded[mapped] = open;
      }

      const nextChildren: Record<string, FileTreeEntry[]> = {};
      for (const [dirPath, entries] of Object.entries(state.childrenByDir)) {
        const mapped = remapRenamedPath(dirPath, action.oldPath, action.newPath, action.isDir);
        nextChildren[mapped] = entries;
      }

      return {
        ...state,
        buffersByPath: nextBuffers,
        groups: [remapGroup(state.groups[0]), remapGroup(state.groups[1])],
        expandedDirs: nextExpanded,
        childrenByDir: nextChildren,
        closedFilesHistory: nextHistory,
        statusMessage: `Renamed to ${action.newName}`,
        errorMessage: null,
      };
    }

    case 'DELETE_ENTRY': {
      const filterGroup = (g: EditorGroupState): EditorGroupState => {
        const remaining = g.openFiles.filter(
          (p) => !pathMatchesTarget(p, action.targetPath, action.isDir),
        );
        const activeDeleted =
          g.activeFile !== null && pathMatchesTarget(g.activeFile, action.targetPath, action.isDir);
        return {
          openFiles: remaining,
          activeFile: activeDeleted ? (remaining[0] ?? null) : g.activeFile,
        };
      };

      const nextGroups: [EditorGroupState, EditorGroupState] = [
        filterGroup(state.groups[0]),
        filterGroup(state.groups[1]),
      ];

      let nextSplitOpen = state.splitOpen;
      let nextActiveGroup = state.activeGroup;
      if (state.splitOpen && nextGroups[1].openFiles.length === 0) {
        nextSplitOpen = false;
        nextActiveGroup = 0;
      }

      const nextBuffers = pruneUnusedBuffers(state.buffersByPath, nextGroups);
      const nextHistory = state.closedFilesHistory.filter(
        (p) => !pathMatchesTarget(p, action.targetPath, action.isDir),
      );

      const nextExpanded: Record<string, boolean> = {};
      for (const [dirPath, open] of Object.entries(state.expandedDirs)) {
        if (!pathMatchesTarget(dirPath, action.targetPath, action.isDir)) {
          nextExpanded[dirPath] = open;
        }
      }

      const nextChildren: Record<string, FileTreeEntry[]> = {};
      for (const [dirPath, entries] of Object.entries(state.childrenByDir)) {
        if (!pathMatchesTarget(dirPath, action.targetPath, action.isDir)) {
          nextChildren[dirPath] = entries;
        }
      }

      return {
        ...state,
        buffersByPath: nextBuffers,
        groups: nextGroups,
        splitOpen: nextSplitOpen,
        activeGroup: nextActiveGroup,
        expandedDirs: nextExpanded,
        childrenByDir: nextChildren,
        closedFilesHistory: nextHistory,
        statusMessage: `Deleted ${getBaseName(action.targetPath)}`,
        errorMessage: null,
      };
    }

    case 'EXTERNAL_FILE_MODIFIED': {
      const matchedKey = findMatchingBufferPath(state.buffersByPath, action.path);
      if (!matchedKey) {
        return state;
      }
      const existing = state.buffersByPath[matchedKey];
      if (!existing) {
        return state;
      }

      if (action.diskContent === existing.savedContent) {
        if (!existing.externallyModified && !existing.externallyDeleted) {
          return state;
        }
        return {
          ...state,
          buffersByPath: {
            ...state.buffersByPath,
            [matchedKey]: {
              ...existing,
              externallyModified: false,
              externallyDeleted: false,
            },
          },
        };
      }

      if (!isBufferDirty(existing)) {
        return {
          ...state,
          buffersByPath: {
            ...state.buffersByPath,
            [matchedKey]: {
              ...existing,
              content: action.diskContent,
              savedContent: action.diskContent,
              externallyModified: false,
              externallyDeleted: false,
            },
          },
          statusMessage: `Reloaded external change: ${existing.name}`,
        };
      }

      return {
        ...state,
        buffersByPath: {
          ...state.buffersByPath,
          [matchedKey]: {
            ...existing,
            externallyModified: true,
            externallyDeleted: false,
          },
        },
        statusMessage: `External change detected on unsaved file: ${existing.name}`,
      };
    }

    case 'EXTERNAL_FILE_DELETED': {
      const matchedKey = findMatchingBufferPath(state.buffersByPath, action.path);
      if (!matchedKey) {
        return state;
      }
      const existing = state.buffersByPath[matchedKey];
      if (!existing) {
        return state;
      }
      return {
        ...state,
        buffersByPath: {
          ...state.buffersByPath,
          [matchedKey]: {
            ...existing,
            externallyDeleted: true,
          },
        },
        statusMessage: `File deleted externally: ${existing.name}`,
      };
    }

    case 'RESOLVE_EXTERNAL_RELOAD': {
      const existing = state.buffersByPath[action.path];
      if (!existing) {
        return state;
      }
      return {
        ...state,
        buffersByPath: {
          ...state.buffersByPath,
          [action.path]: {
            ...existing,
            content: action.diskContent,
            savedContent: action.diskContent,
            externallyModified: false,
            externallyDeleted: false,
          },
        },
        statusMessage: `Reloaded ${existing.name} from disk`,
      };
    }

    case 'DISMISS_EXTERNAL_WARNING': {
      const existing = state.buffersByPath[action.path];
      if (!existing) {
        return state;
      }
      return {
        ...state,
        buffersByPath: {
          ...state.buffersByPath,
          [action.path]: {
            ...existing,
            externallyModified: false,
            externallyDeleted: false,
          },
        },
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
