import { describe, expect, it } from 'vitest';
import {
  addRecentProject,
  clampSidebarWidth,
  clampSplitRatio,
  clampTerminalHeight,
  DEFAULT_SIDEBAR_WIDTH,
  getNextActiveFileAfterClose,
  getRelativeDisplayPath,
  hasDirtyBuffers,
  initialWorkbenchState,
  isBufferDirty,
  MAX_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
  SCHEMA_VERSION,
  toPersistedWorkspaceState,
  workbenchReducer,
} from '../workspaceStore';
import { createDefaultWorkspaceLayout } from '../../workspace/layoutModel';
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
  it('clamps layout dimensions within safe bounds', () => {
    expect(clampSidebarWidth(0)).toBe(DEFAULT_SIDEBAR_WIDTH);
    expect(clampSidebarWidth(40)).toBe(MIN_SIDEBAR_WIDTH);
    expect(clampSidebarWidth(900)).toBe(MAX_SIDEBAR_WIDTH);
    expect(clampSplitRatio(5)).toBe(20);
    expect(clampSplitRatio(95)).toBe(80);
    expect(clampTerminalHeight(10)).toBe(120);
    expect(clampTerminalHeight(999)).toBe(500);
  });

  it('tracks dirty state and serializes v3 workspace state with layout and without file bodies', () => {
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
      terminalHeight: 240,
      sidebarWidth: 280,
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
      terminalHeight: 240,
      sidebarWidth: 280,
      recentProjects: ['C:\\proj'],
      layout: {
        panels: {
          explorer: { dock: 'left', order: 0 },
          search: { dock: 'left', order: 1 },
          'ai-chat': { dock: 'hidden', order: 0 },
          terminal: { dock: 'bottom', order: 0 },
        },
        leftWidth: 280,
        rightWidth: 340,
        bottomHeight: 240,
        activeLeftPanel: 'explorer',
        activeRightPanel: null,
        activeBottomPanel: 'terminal',
      },
      activePresetId: null,
      previousPresetId: null,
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

  it('migrates legacy v1/v2 hydration state and supports v3 panel docking and reset', () => {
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
      editorSplitRatio: 50,
      terminalOpen: true,
      terminalHeight: 260,
      sidebarWidth: 310,
      layout: null,
      recentProjects: ['C:\\proj'],
      statusMessage: 'Restored',
    });

    expect(hydrated.layout.leftWidth).toBe(310);
    expect(hydrated.layout.bottomHeight).toBe(260);
    expect(hydrated.layout.panels.terminal.dock).toBe('bottom');
    expect(hydrated.terminalOpen).toBe(true);

    const movedSearch = workbenchReducer(hydrated, {
      type: 'MOVE_PANEL_TO_DOCK',
      panelId: 'search',
      dock: 'right',
    });
    expect(movedSearch.layout.panels.search.dock).toBe('right');
    expect(movedSearch.layout.activeRightPanel).toBe('search');

    const floatingAi = workbenchReducer(movedSearch, {
      type: 'MOVE_PANEL_TO_DOCK',
      panelId: 'ai-chat',
      dock: 'floating',
      floatingBounds: { x: 100, y: 120, width: 420, height: 380 },
    });
    expect(floatingAi.layout.panels['ai-chat'].dock).toBe('floating');
    expect(floatingAi.layout.panels['ai-chat'].floating?.width).toBe(420);

    const updatedBounds = workbenchReducer(floatingAi, {
      type: 'UPDATE_FLOATING_BOUNDS',
      panelId: 'ai-chat',
      bounds: { x: 9999, y: -10, width: 50, height: 9999 },
      viewport: { width: 1200, height: 800 },
    });
    expect(updatedBounds.layout.panels['ai-chat'].floating?.width).toBe(240);
    expect(updatedBounds.layout.panels['ai-chat'].floating?.y).toBe(44);

    const reset = workbenchReducer(updatedBounds, { type: 'RESET_DEFAULT_LAYOUT' });
    expect(reset.layout).toEqual(createDefaultWorkspaceLayout());
    expect(reset.terminalOpen).toBe(false);
  });

  it('switches presets reversibly while preserving dirty open files across split collapse', () => {
    let state = workbenchReducer(initialWorkbenchState, {
      type: 'OPEN_FILE_SUCCESS',
      buffer: sampleBuffer('C:\\proj\\a.ts', 'a'),
      targetGroup: 0,
    });
    state = workbenchReducer(state, {
      type: 'OPEN_FILE_SUCCESS',
      buffer: sampleBuffer('C:\\proj\\b.ts', 'b'),
      targetGroup: 1,
    });
    state = workbenchReducer(state, {
      type: 'UPDATE_BUFFER_CONTENT',
      path: 'C:\\proj\\b.ts',
      content: 'unsaved b edits',
    });

    const beforeSnapshot = {
      layout: state.layout,
      splitOpen: state.splitOpen,
      editorSplitRatio: state.editorSplitRatio,
      activePresetId: state.activePresetId,
      previousPresetId: state.previousPresetId,
    };

    const singleGroupLayout = createDefaultWorkspaceLayout();
    singleGroupLayout.panels['ai-chat'] = { dock: 'right', order: 0 };
    singleGroupLayout.activeRightPanel = 'ai-chat';

    const applied = workbenchReducer(state, {
      type: 'APPLY_PRESET_LAYOUT',
      presetId: 'focused-coding',
      layout: singleGroupLayout,
      splitOpen: false,
      editorSplitRatio: 50,
      statusMessage: 'Applied preset Focused Coding',
    });

    expect(applied.activePresetId).toBe('focused-coding');
    expect(applied.splitOpen).toBe(false);
    expect(applied.groups[0].openFiles).toEqual(['C:\\proj\\a.ts', 'C:\\proj\\b.ts']);
    expect(applied.buffersByPath['C:\\proj\\b.ts']?.content).toBe('unsaved b edits');

    const reverted = workbenchReducer(applied, {
      type: 'RESTORE_PRESET_SNAPSHOT',
      ...beforeSnapshot,
      statusMessage: 'Reverted preset',
    });
    expect(reverted.activePresetId).toBeNull();
    expect(reverted.buffersByPath['C:\\proj\\b.ts']?.content).toBe('unsaved b edits');
  });
});
