import { describe, expect, it } from 'vitest';
import {
  clampSidebarWidth,
  DEFAULT_SIDEBAR_WIDTH,
  getNextActiveFileAfterClose,
  getRelativeDisplayPath,
  hasDirtyBuffers,
  initialWorkbenchState,
  isBufferDirty,
  MAX_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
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
  it('clamps sidebar width within safe bounds', () => {
    expect(clampSidebarWidth(0)).toBe(DEFAULT_SIDEBAR_WIDTH);
    expect(clampSidebarWidth(40)).toBe(MIN_SIDEBAR_WIDTH);
    expect(clampSidebarWidth(900)).toBe(MAX_SIDEBAR_WIDTH);
    expect(clampSidebarWidth(310)).toBe(310);
  });

  it('tracks dirty state and serializes persisted workspace state without file bodies', () => {
    const clean = sampleBuffer('C:\\proj\\a.ts', 'const a = 1;');
    const dirty = sampleBuffer('C:\\proj\\b.ts', 'const b = 2;', 'const b = 1;');

    expect(isBufferDirty(clean)).toBe(false);
    expect(isBufferDirty(dirty)).toBe(true);
    expect(hasDirtyBuffers([clean, dirty])).toBe(true);

    const persisted = toPersistedWorkspaceState({
      workspaceRoot: 'C:\\proj',
      buffers: [clean, dirty],
      activeFile: dirty.path,
      sidebarWidth: 280,
    });

    expect(persisted).toEqual({
      schemaVersion: 1,
      workspaceRoot: 'C:\\proj',
      openFiles: ['C:\\proj\\a.ts', 'C:\\proj\\b.ts'],
      activeFile: 'C:\\proj\\b.ts',
      sidebarWidth: 280,
    });
  });

  it('picks adjacent tab when closing active tab and clears when empty', () => {
    const a = sampleBuffer('C:\\proj\\a.ts', 'a');
    const b = sampleBuffer('C:\\proj\\b.ts', 'b');
    const c = sampleBuffer('C:\\proj\\c.ts', 'c');

    expect(getNextActiveFileAfterClose([a, b, c], b.path, b.path)).toBe(c.path);
    expect(getNextActiveFileAfterClose([a, b], b.path, b.path)).toBe(a.path);
    expect(getNextActiveFileAfterClose([a], a.path, a.path)).toBeNull();
  });

  it('updates buffer content and clears dirty state on save via reducer', () => {
    const opened = workbenchReducer(initialWorkbenchState, {
      type: 'OPEN_FILE_SUCCESS',
      buffer: sampleBuffer('C:\\proj\\main.ts', 'hello'),
    });
    const edited = workbenchReducer(opened, {
      type: 'UPDATE_BUFFER_CONTENT',
      path: 'C:\\proj\\main.ts',
      content: 'hello world',
    });
    expect(isBufferDirty(edited.buffers[0])).toBe(true);

    const saved = workbenchReducer(edited, {
      type: 'MARK_BUFFER_SAVED',
      path: 'C:\\proj\\main.ts',
      savedContent: 'hello world',
    });
    expect(isBufferDirty(saved.buffers[0])).toBe(false);
  });

  it('formats relative display paths across Windows separators', () => {
    expect(getRelativeDisplayPath('C:\\Users\\dev\\repo', 'C:\\Users\\dev\\repo\\src\\App.tsx')).toBe(
      'src\\App.tsx',
    );
  });
});
