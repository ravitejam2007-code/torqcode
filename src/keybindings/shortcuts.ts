export type CoreShortcutAction =
  | 'openFolder'
  | 'newFile'
  | 'saveFile'
  | 'closeTab'
  | 'reopenClosedTab'
  | 'splitEditor'
  | 'focusOtherGroup'
  | 'findInFile'
  | 'searchInProject'
  | 'toggleTerminal'
  | 'openSettings'
  | 'toggleTheme'
  | 'toggleAiChat'
  | 'toggleGitPanel'
  | 'showShortcuts';

export interface ShortcutDefinition {
  action: CoreShortcutAction;
  label: string;
  keyDisplay: string;
  key: string;
  code?: string;
  ctrlOrMeta: boolean;
  shift?: boolean;
  alt?: boolean;
  allowInInputs?: boolean;
  allowInTerminal?: boolean;
}

export const CORE_SHORTCUTS: ShortcutDefinition[] = [
  {
    action: 'saveFile',
    label: 'Save Active File',
    keyDisplay: 'Ctrl+S',
    key: 's',
    ctrlOrMeta: true,
    allowInInputs: true,
    allowInTerminal: false,
  },
  {
    action: 'openFolder',
    label: 'Open Project Folder',
    keyDisplay: 'Ctrl+O',
    key: 'o',
    ctrlOrMeta: true,
    allowInInputs: false,
    allowInTerminal: false,
  },
  {
    action: 'newFile',
    label: 'New File in Workspace',
    keyDisplay: 'Ctrl+N',
    key: 'n',
    ctrlOrMeta: true,
    allowInInputs: false,
    allowInTerminal: false,
  },
  {
    action: 'closeTab',
    label: 'Close Active Tab',
    keyDisplay: 'Ctrl+W',
    key: 'w',
    ctrlOrMeta: true,
    allowInInputs: false,
    allowInTerminal: false,
  },
  {
    action: 'reopenClosedTab',
    label: 'Reopen Closed File',
    keyDisplay: 'Ctrl+Shift+T',
    key: 't',
    ctrlOrMeta: true,
    shift: true,
    allowInInputs: false,
    allowInTerminal: false,
  },
  {
    action: 'splitEditor',
    label: 'Toggle Split Editor',
    keyDisplay: 'Ctrl+\\',
    key: '\\',
    code: 'Backslash',
    ctrlOrMeta: true,
    allowInInputs: false,
    allowInTerminal: false,
  },
  {
    action: 'focusOtherGroup',
    label: 'Switch Editor Group',
    keyDisplay: 'Ctrl+Alt+Right',
    key: 'arrowright',
    ctrlOrMeta: true,
    alt: true,
    allowInInputs: false,
    allowInTerminal: false,
  },
  {
    action: 'findInFile',
    label: 'Find in File',
    keyDisplay: 'Ctrl+F',
    key: 'f',
    ctrlOrMeta: true,
    allowInInputs: false,
    allowInTerminal: false,
  },
  {
    action: 'searchInProject',
    label: 'Search Across Project',
    keyDisplay: 'Ctrl+Shift+F',
    key: 'f',
    ctrlOrMeta: true,
    shift: true,
    allowInInputs: true,
    allowInTerminal: true,
  },
  {
    action: 'toggleTerminal',
    label: 'Toggle Integrated Terminal',
    keyDisplay: 'Ctrl+`',
    key: '`',
    code: 'Backquote',
    ctrlOrMeta: true,
    allowInInputs: true,
    allowInTerminal: true,
  },
  {
    action: 'openSettings',
    label: 'Open Settings',
    keyDisplay: 'Ctrl+,',
    key: ',',
    code: 'Comma',
    ctrlOrMeta: true,
    allowInInputs: true,
    allowInTerminal: true,
  },
  {
    action: 'toggleTheme',
    label: 'Toggle Light/Dark Theme',
    keyDisplay: 'Ctrl+Shift+L',
    key: 'l',
    ctrlOrMeta: true,
    shift: true,
    allowInInputs: false,
    allowInTerminal: false,
  },
  {
    action: 'toggleAiChat',
    label: 'Toggle AI Chat Panel',
    keyDisplay: 'Ctrl+Shift+A',
    key: 'a',
    ctrlOrMeta: true,
    shift: true,
    allowInInputs: true,
    allowInTerminal: true,
  },
  {
    action: 'toggleGitPanel',
    label: 'Toggle Git Source Control',
    keyDisplay: 'Ctrl+Shift+G',
    key: 'g',
    ctrlOrMeta: true,
    shift: true,
    allowInInputs: true,
    allowInTerminal: true,
  },
  {
    action: 'showShortcuts',
    label: 'Show Keyboard Shortcuts',
    keyDisplay: 'F1',
    key: 'f1',
    ctrlOrMeta: false,
    allowInInputs: true,
    allowInTerminal: false,
  },
];

export interface ShortcutMatchContext {
  inInput: boolean;
  inTerminal: boolean;
}

export interface KeyEventLike {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

export function matchShortcut(
  event: KeyEventLike,
  context: ShortcutMatchContext,
): CoreShortcutAction | null {
  const pressedKey = event.key.toLowerCase();
  const hasCtrlOrMeta = event.ctrlKey || event.metaKey;

  for (const def of CORE_SHORTCUTS) {
    if (Boolean(def.ctrlOrMeta) !== hasCtrlOrMeta) {
      continue;
    }
    if (Boolean(def.shift) !== event.shiftKey) {
      continue;
    }
    if (Boolean(def.alt) !== event.altKey) {
      continue;
    }

    const keyMatches =
      pressedKey === def.key || (def.code !== undefined && event.code === def.code);
    if (!keyMatches) {
      continue;
    }

    if (context.inTerminal && !def.allowInTerminal) {
      return null;
    }
    if (context.inInput && !def.allowInInputs) {
      return null;
    }
    return def.action;
  }

  return null;
}
