import { describe, expect, it } from 'vitest';
import {
  addRecentProject,
  clampSplitRatio,
  DEFAULT_SIDEBAR_WIDTH,
  DEFAULT_TERMINAL_HEIGHT,
  getNextActiveFileAfterClose,
  getRelativeDisplayPath,
  hasDirtyBuffers,
  initialWorkbenchState,
  isBufferDirty,
  SCHEMA_VERSION,
  toPersistedWorkspaceState,
  workbenchReducer,
} from '../workspaceStore';
import type { OpenBuffer } from '../../types/workspace';

function sampleBuffer(path: string, content: string, savedContent = content): OpenBuffer {
  return {
    path,
    name: path.split(/[\\/]/).pop() ?? path,
    content,
    savedContent,
    language: 'typescript',
  };
}

describe('workspaceStore', () => {
  it('clamps split editor ratio within safe bounds', () => {
    expect(clampSplitRatio(5)).toBe(20);
    expect(clampSplitRatio(95)).toBe(80);
    expect(clampSplitRatio(0)).toBe(50);
  });

  it('tracks dirty state and serializes compatible v3 workspace state without file bodies', () => {
    const clean = sampleBuffer('C:\\proj\\a.ts', 'const a = 1;');
    const dirty = sampleBuffer('C:\\proj\\b.ts', 'const b = 2;', 'const b = 1;');

    expect(isBufferDirty(clean)).toBe(false);
    expect(isBufferDirty(dirty)).toBe(true);
    expect(hasDirtyBuffers([clean, dirty])).toBe(true);

    const persisted = toPersistedWorkspaceState({
      workspaceRoot: 'C:\\proj',
      groups: [
        { openFiles: ['C:\\proj\\a.ts'], activeFile: 'C:\\proj\\a.ts' },
        { openFiles: ['C:\\proj\\b.ts'], activeFile: 'C:\\proj\\b.ts' },
      ],
      splitOpen: true,
      activeGroup: 1,
      editorSplitRatio: 55,
      terminalOpen: true,
      recentProjects: ['C:\\proj'],
    });

    expect(SCHEMA_VERSION).toBe(3);
    expect(persisted).toEqual({
      schemaVersion: 3,
      workspaceRoot: 'C:\\proj',
      openFiles: ['C:\\proj\\a.ts'],
      activeFile: 'C:\\proj\\a.ts',
      secondaryOpenFiles: ['C:\\proj\\b.ts'],
      secondaryActiveFile: 'C:\\proj\\b.ts',
      splitOpen: true,
      activeGroup: 1,
      editorSplitRatio: 55,
      terminalOpen: true,
      terminalHeight: DEFAULT_TERMINAL_HEIGHT,
      sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
      recentProjects: ['C:\\proj'],
    });
  });

  it('picks adjacent tab when closing active tab and clears when empty', () => {
    expect(
      getNextActiveFileAfterClose(['a.ts', 'b.ts', 'c.ts'], 'b.ts', 'b.ts'),
    ).toBe('c.ts');
    expect(getNextActiveFileAfterClose(['a.ts', 'b.ts'], 'b.ts', 'b.ts')).toBe('a.ts');
    expect(getNextActiveFileAfterClose(['a.ts'], 'a.ts', 'a.ts')).toBeNull();
  });

  it('supports split groups, closed tab history, and merging tabs cleanly on unsplit', () => {
    const opened = workbenchReducer(initialWorkbenchState, {
      type: 'OPEN_FILE_SUCCESS',
      buffer: sampleBuffer('C:\\proj\\a.ts', 'a'),
      targetGroup: 0,
    });
    const split = workbenchReducer(opened, { type: 'TOGGLE_SPLIT_EDITOR' });
    expect(split.splitOpen).toBe(true);
    expect(split.groups[1].activeFile).toBe('C:\\proj\\a.ts');

    const withSecond = workbenchReducer(split, {
      type: 'OPEN_FILE_SUCCESS',
      buffer: sampleBuffer('C:\\proj\\b.ts', 'b'),
      targetGroup: 1,
    });
    const dirtySecond = workbenchReducer(withSecond, {
      type: 'UPDATE_BUFFER_CONTENT',
      path: 'C:\\proj\\b.ts',
      content: 'edited b',
    });

    const unsplit = workbenchReducer(dirtySecond, { type: 'TOGGLE_SPLIT_EDITOR' });
    expect(unsplit.splitOpen).toBe(false);
    expect(unsplit.groups[0].openFiles).toEqual(['C:\\proj\\a.ts', 'C:\\proj\\b.ts']);
    expect(unsplit.buffersByPath['C:\\proj\\b.ts']?.content).toBe('edited b');

    const closed = workbenchReducer(unsplit, {
      type: 'CLOSE_TAB',
      path: 'C:\\proj\\b.ts',
      group: 0,
    });
    expect(closed.closedFilesHistory[0]).toBe('C:\\proj\\b.ts');
  });

  it('updates open buffers safely on rename, delete, and external disk modifications', () => {
    let state = workbenchReducer(initialWorkbenchState, {
      type: 'OPEN_FILE_SUCCESS',
      buffer: sampleBuffer('C:\\proj\\src\\old.ts', 'v1'),
      targetGroup: 0,
    });

    state = workbenchReducer(state, {
      type: 'RENAME_ENTRY',
      oldPath: 'C:\\proj\\src\\old.ts',
      newPath: 'C:\\proj\\src\\new.ts',
      newName: 'new.ts',
      isDir: false,
    });
    expect(state.groups[0].activeFile).toBe('C:\\proj\\src\\new.ts');
    expect(state.buffersByPath['C:\\proj\\src\\new.ts']?.name).toBe('new.ts');

    // Clean buffer auto-reloads external modification
    state = workbenchReducer(state, {
      type: 'EXTERNAL_FILE_MODIFIED',
      path: 'C:\\proj\\src\\new.ts',
      diskContent: 'v2 from disk',
    });
    expect(state.buffersByPath['C:\\proj\\src\\new.ts']?.content).toBe('v2 from disk');
    expect(state.buffersByPath['C:\\proj\\src\\new.ts']?.externallyModified).toBe(false);

    // Dirty buffer preserves local edits and raises conflict flag only when disk diverged from savedContent
    state = workbenchReducer(state, {
      type: 'UPDATE_BUFFER_CONTENT',
      path: 'C:\\proj\\src\\new.ts',
      content: 'unsaved local edit',
    });
    state = workbenchReducer(state, {
      type: 'EXTERNAL_FILE_MODIFIED',
      path: 'C:\\proj\\src\\new.ts',
      diskContent: 'v2 from disk',
    });
    expect(state.buffersByPath['C:\\proj\\src\\new.ts']?.externallyModified).toBeFalsy();

    state = workbenchReducer(state, {
      type: 'EXTERNAL_FILE_MODIFIED',
      path: 'C:\\proj\\src\\new.ts',
      diskContent: 'v3 from disk',
    });
    expect(state.buffersByPath['C:\\proj\\src\\new.ts']?.content).toBe('unsaved local edit');
    expect(state.buffersByPath['C:\\proj\\src\\new.ts']?.externallyModified).toBe(true);

    // Deleting entry removes open tabs
    state = workbenchReducer(state, {
      type: 'DELETE_ENTRY',
      targetPath: 'C:\\proj\\src\\new.ts',
      isDir: false,
    });
    expect(state.groups[0].openFiles).toEqual([]);
  });

  it('remaps expanded directory state when renaming a parent folder', () => {
    let state = workbenchReducer(initialWorkbenchState, {
      type: 'SET_DIR_EXPANDED',
      dirPath: 'C:\\proj\\old_dir',
      expanded: true,
    });
    state = workbenchReducer(state, {
      type: 'RENAME_ENTRY',
      oldPath: 'C:\\proj\\old_dir',
      newPath: 'C:\\proj\\new_dir',
      newName: 'new_dir',
      isDir: true,
    });
    expect(state.expandedDirs['C:\\proj\\old_dir']).toBeUndefined();
    expect(state.expandedDirs['C:\\proj\\new_dir']).toBe(true);
  });

  it('deduplicates recent projects case-insensitively and formats relative paths', () => {
    const recents = addRecentProject(['c:\\proj\\a', 'C:\\proj\\b'], 'C:\\Proj\\A');
    expect(recents).toEqual(['C:\\Proj\\A', 'C:\\proj\\b']);
    expect(
      getRelativeDisplayPath('C:\\Users\\dev\\repo', 'C:\\Users\\dev\\repo\\src\\App.tsx'),
    ).toBe('src\\App.tsx');
  });

  it('hydrates fixed layout dimensions cleanly and supports core panel switching and split ratio', () => {
    const hydrated = workbenchReducer(initialWorkbenchState, {
      type: 'HYDRATE_COMPLETE',
      workspaceRoot: 'C:\\proj',
      rootEntries: [],
      buffersByPath: {},
      groups: [
        { openFiles: [], activeFile: null },
        { openFiles: [], activeFile: null },
      ],
      splitOpen: false,
      activeGroup: 0,
      editorSplitRatio: 95,
      terminalOpen: true,
      recentProjects: ['C:\\proj'],
      statusMessage: 'Restored',
    });

    expect(hydrated.sidebarWidth).toBe(DEFAULT_SIDEBAR_WIDTH);
    expect(hydrated.terminalHeight).toBe(DEFAULT_TERMINAL_HEIGHT);
    expect(hydrated.editorSplitRatio).toBe(80);
    expect(hydrated.terminalOpen).toBe(true);
    expect(hydrated.leftSidebarTab).toBe('explorer');
    expect(hydrated.aiChatOpen).toBe(false);

    const searchTab = workbenchReducer(hydrated, {
      type: 'SET_LEFT_SIDEBAR_TAB',
      tab: 'search',
    });
    expect(searchTab.leftSidebarTab).toBe('search');

    const gitTab = workbenchReducer(searchTab, {
      type: 'SET_LEFT_SIDEBAR_TAB',
      tab: 'git',
    });
    expect(gitTab.leftSidebarTab).toBe('git');

    const withChat = workbenchReducer(gitTab, {
      type: 'SET_AI_CHAT_OPEN',
      open: true,
    });
    expect(withChat.aiChatOpen).toBe(true);

    const closedTerm = workbenchReducer(withChat, {
      type: 'SET_TERMINAL_OPEN',
      open: false,
    });
    expect(closedTerm.terminalOpen).toBe(false);

    const resizedSplit = workbenchReducer(closedTerm, {
      type: 'SET_EDITOR_SPLIT_RATIO',
      ratio: 35,
    });
    expect(resizedSplit.editorSplitRatio).toBe(35);
  });
});
