export type DiagnosticLevel = 'INFO' | 'WARN' | 'ERROR';
export type EditorTheme = 'dark' | 'light';
export type WordWrapMode = 'off' | 'on';
export type EditorGroupIndex = 0 | 1;
export type LeftSidebarTab = 'explorer' | 'search' | 'git';

export interface FileTreeEntry {
  name: string;
  path: string;
  isDir: boolean;
}

export interface OpenWorkspaceResult {
  rootPath: string;
  entries: FileTreeEntry[];
}

export interface OpenBuffer {
  path: string;
  name: string;
  content: string;
  savedContent: string;
  language: string;
  externallyModified?: boolean;
  externallyDeleted?: boolean;
}

export interface EditorGroupState {
  openFiles: string[];
  activeFile: string | null;
}

export interface WorkspaceState {
  schemaVersion: number;
  workspaceRoot: string | null;
  openFiles: string[];
  activeFile: string | null;
  secondaryOpenFiles: string[];
  secondaryActiveFile: string | null;
  splitOpen: boolean;
  activeGroup: EditorGroupIndex;
  editorSplitRatio: number;
  terminalOpen: boolean;
  terminalHeight: number;
  sidebarWidth: number;
  recentProjects: string[];
  layout?: unknown;
  activePresetId?: string | null;
  previousPresetId?: string | null;
}

export interface EditorSettings {
  fontSize: number;
  tabSize: number;
  wordWrap: WordWrapMode;
  theme: EditorTheme;
  terminalShell: string;
}

export interface PartialEditorSettings {
  fontSize?: number;
  tabSize?: number;
  wordWrap?: WordWrapMode;
  theme?: EditorTheme;
  terminalShell?: string;
}

export interface SettingsBundle {
  global: EditorSettings;
  project: PartialEditorSettings | null;
  effective: EditorSettings;
  hasWorkspace: boolean;
}

export interface SearchMatch {
  filePath: string;
  relativePath: string;
  line: number;
  column: number;
  lineText: string;
}

export interface SearchResult {
  matches: SearchMatch[];
  totalMatches: number;
  truncated: boolean;
  filesSearched: number;
}

export interface FsChangeEventPayload {
  paths: string[];
  kind: string;
}

export interface TerminalDataPayload {
  id: string;
  data: string;
}

export interface TerminalExitPayload {
  id: string;
  exitCode: number | null;
}

export interface CreateTerminalResult {
  id: string;
  shell: string;
}

export interface EditorRevealRequest {
  path: string;
  group: EditorGroupIndex;
  line: number;
  column: number;
  nonce: number;
}

export interface GitStatusEntry {
  path: string;
  origPath?: string | null;
  indexStatus: string;
  worktreeStatus: string;
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
  conflicted: boolean;
}

export interface GitStatusSnapshot {
  available: boolean;
  isRepo: boolean;
  repoRoot: string | null;
  branch: string;
  ahead: number;
  behind: number;
  hasHead: boolean;
  entries: GitStatusEntry[];
  error: string | null;
}

export interface GitDiffPayload {
  path: string;
  staged: boolean;
  originalLabel: string;
  modifiedLabel: string;
  originalContent: string;
  modifiedContent: string;
  unifiedPatch: string;
  isBinary: boolean;
  truncated: boolean;
}

export interface GitCommitResult {
  branch: string;
  summary: string;
}

export interface AiEditPreviewTarget {
  relativePath: string;
  absolutePath: string;
  exists: boolean;
  currentContent: string;
  currentHash: string | null;
}

export interface AiApplyEditResult {
  relativePath: string;
  absolutePath: string;
  existedBefore: boolean;
  beforeHash: string | null;
  afterHash: string;
  bytesWritten: number;
}

export interface AiUndoEditResult {
  relativePath: string;
  absolutePath: string;
  restoredExisted: boolean;
}
