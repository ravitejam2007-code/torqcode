import { describe, expect, it } from 'vitest';
import { matchShortcut } from '../shortcuts';

describe('keyboard shortcut registry', () => {
  it('matches core editor shortcuts outside inputs and terminals', () => {
    expect(
      matchShortcut(
        { key: 's', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false },
        { inInput: false, inTerminal: false },
      ),
    ).toBe('saveFile');

    expect(
      matchShortcut(
        { key: 'T', ctrlKey: true, metaKey: false, shiftKey: true, altKey: false },
        { inInput: false, inTerminal: false },
      ),
    ).toBe('reopenClosedTab');

    expect(
      matchShortcut(
        {
          key: '\\',
          code: 'Backslash',
          ctrlKey: true,
          metaKey: false,
          shiftKey: false,
          altKey: false,
        },
        { inInput: false, inTerminal: false },
      ),
    ).toBe('splitEditor');
  });

  it('prevents terminal input hijacking while allowing global terminal/settings toggles', () => {
    expect(
      matchShortcut(
        { key: 'w', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false },
        { inInput: false, inTerminal: true },
      ),
    ).toBeNull();

    expect(
      matchShortcut(
        {
          key: '`',
          code: 'Backquote',
          ctrlKey: true,
          metaKey: false,
          shiftKey: false,
          altKey: false,
        },
        { inInput: false, inTerminal: true },
      ),
    ).toBe('toggleTerminal');

    expect(
      matchShortcut(
        {
          key: ',',
          code: 'Comma',
          ctrlKey: true,
          metaKey: false,
          shiftKey: false,
          altKey: false,
        },
        { inInput: true, inTerminal: false },
      ),
    ).toBe('openSettings');

    expect(
      matchShortcut(
        {
          key: 'A',
          ctrlKey: true,
          metaKey: false,
          shiftKey: true,
          altKey: false,
        },
        { inInput: true, inTerminal: true },
      ),
    ).toBe('toggleAiChat');

    expect(
      matchShortcut(
        {
          key: 'G',
          ctrlKey: true,
          metaKey: false,
          shiftKey: true,
          altKey: false,
        },
        { inInput: true, inTerminal: true },
      ),
    ).toBe('toggleGitPanel');
  });
});
