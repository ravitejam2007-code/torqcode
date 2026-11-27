export type DiagnosticLevel = 'INFO' | 'WARN' | 'ERROR';
export type EditorTheme = 'dark' | 'light';
export type WordWrapMode = 'off' | 'on';
export type EditorGroupIndex = 0 | 1;

export type DockZone = 'left' | 'right' | 'bottom' | 'floating' | 'hidden';
export type WorkbenchPanelId = 'explorer' | 'search' | 'ai-chat' | 'terminal';

export interface FloatingBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PanelLayoutState {
  dock: DockZone;
  order: number;
  floating?: FloatingBounds | null;
}

export interface WorkspaceLayoutState {
  panels: Record<WorkbenchPanelId, PanelLayoutState>;
  leftWidth: number;
  rightWidth: number;
  bottomHeight: number;
  activeLeftPanel: WorkbenchPanelId | null;
  activeRightPanel: WorkbenchPanelId | null;
  activeBottomPanel: WorkbenchPanelId | null;
}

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
  layout?: WorkspaceLayoutState | null;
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
